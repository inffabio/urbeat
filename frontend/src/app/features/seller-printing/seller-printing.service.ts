import { HttpClient, HttpContext, HttpHeaders } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SKIP_GLOBAL_ERROR_TOAST } from '../../core/interceptors/server-access.context';
import { detectPlatform } from '../../core/utils/platform.helper';
import { ApiService } from '../../core/services/api.service';
import { OrderService } from '../../core/services/order.service';
import { OrderDetails } from '../../shared/models/order.model';
import { PaymentMethod } from '../../shared/enums/payment-method.enum';
import { BluetoothPrinterAdapter } from './bluetooth-printer.adapter';
import { toPrintableItem } from './printable-item.mapper';
import { PrinterAdapterRegistry } from './printer-adapter-registry';
import { httpErrorMessage } from './printer-http-error';
import { buildSelectablePrinters, PrinterCatalogEntry } from './printer-catalog';
import { adapterIdForConnection, LocalAgentStatus, PrintAgentAttentionJob, PrintAgentAttentionJobsResponse, PrintAgentPairingCode, PrintAgentReprintResponse, PrintAgentStatus, PrintDeliveryMode, PrintableOrder, PrintableOrderItem, PrintingConfig, PrintResult, PrinterConnectionType, PrinterPaperWidth, PrinterPresetResponse } from './seller-printing.models';

const STORAGE_KEY = 'urbeat:seller-printing-config';
const LOCAL_AGENT_TOKEN_STORAGE = 'urbeat:local-agent-token';
const LOCAL_AGENT_BASE_URL = 'http://127.0.0.1:43111';

interface StorePrintingConfigResponse {
  printerPresetId?: string;
  printerCatalogId?: string | null;
  printerName?: string;
  connectionType?: string | null;
  macAddress?: string | null;
  deliveryMode?: string | null;
  wifiIpAddress?: string | null;
  wifiPort?: number;
  paperWidth?: string;
  copies?: number;
  autoPrint?: boolean;
  autoCut?: boolean;
  printKitchenCopy?: boolean;
  printCounterCopy?: boolean;
  printCustomerReceipt?: boolean;
  printLogo?: boolean;
  highlightOrderNumber?: boolean;
  printPhoneNumber?: boolean;
  printAddress?: boolean;
  printOrderNotes?: boolean;
  printDeliveryDriver?: boolean;
  printItemOptions?: boolean;
  itemPriceLayout?: string;
  footerText?: string | null;
}

interface LocalAgentHealthResponse {
  status?: string;
  mode?: string;
}

interface LocalAgentPairResponse {
  token?: string;
}

interface LocalAgentPrintResponse {
  status?: 'queued' | 'sent' | 'failed' | 'unknown' | 'ambiguous';
  message?: string;
  jobId?: string;
}

interface LocalAgentPrinterCatalogResponse {
  installedPrinters?: string[];
}

const DEFAULT_CONFIG: PrintingConfig = {
  presetId: '',
  printerName: '',
  storeName: '',
  connectionType: 'android-bluetooth',
  paperWidth: '58mm',
  copies: 1,
  autoCut: false,
  autoPrint: false,
  printKitchenCopy: true,
  printCounterCopy: true,
  printCustomerReceipt: false,
  printLogo: false,
  highlightOrderNumber: true,
  footerText: 'Obrigado pela preferencia.',
  savedMacAddress: '',
  wifiIpAddress: '',
  wifiPort: 9100,
  deliveryMode: 'browser',
  printPhoneNumber: true,
  printAddress: true,
  printOrderNotes: true,
  printDeliveryDriver: true,
  printItemOptions: true,
  itemPriceLayout: 'auto',
  adapterId: 'escpos-bluetooth',
  logoUrl: '',
};

/** Same cap the local agent's formatter applies to the store header. */
const MAX_STORE_NAME_LENGTH = 60;

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Dotted IPv4 literal; configuration saved before the Wi-Fi field existed kept the IP as a "MAC". */
export function isIpv4Literal(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4
    && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/**
 * RFC 1918 IPv4 only — mirrors `PrinterConfigController.IsPrivateIpv4`. The printer lives on the
 * store LAN: `PUT /api/printer-config/store` answers 400 for anything else, so the client must
 * refuse the same values before sending them.
 */
export function isPrivateIpv4(value: string): boolean {
  if (!isIpv4Literal(value)) return false;

  const [first, second] = value.split('.').map(Number);
  return first === 10
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
}

@Injectable({ providedIn: 'root' })
export class SellerPrintingService {
  private readonly api = inject(ApiService);
  private readonly http = inject(HttpClient);
  private readonly orderService = inject(OrderService);
  private readonly bt = inject(BluetoothPrinterAdapter);
  private readonly registry = inject(PrinterAdapterRegistry);
  private localAgentTokenPromise: Promise<string> | null = null;

  readonly presets = signal<PrinterPresetResponse[]>([]);
  private presetsLoaded = false;
  private presetsRequest: Promise<void> | null = null;
  readonly platform = signal(detectPlatform());
  readonly installedPrinters = signal<string[]>([]);
  readonly catalogEntries = computed<PrinterCatalogEntry[]>(() =>
    buildSelectablePrinters(this.platform(), this.installedPrinters()),
  );
  // Declared after the signals it derives from: the local fallback resolves the transport against
  // the catalog while this field initializes.
  readonly config = signal<PrintingConfig>(this.loadLocalFallback());
  readonly lastResult = signal<PrintResult | null>(null);
  /** Why the last save did not reach the server; `null` means the store configuration is in sync. */
  readonly saveError = signal<string | null>(null);
  readonly loadingPresets = signal(false);
  readonly agentHealth = signal<LocalAgentStatus>({
    available: false,
    mode: 'local-agent',
    printers: [],
    message: 'Agente local indisponivel neste desktop.',
  });
  /**
   * Pairing state of the Android device. `null` until the first successful read or when the request
   * failed — the page shows an unknown state instead of "not paired" on a network error.
   */
  readonly agentStatus = signal<PrintAgentStatus | null>(null);
  readonly agentPairingCode = signal<PrintAgentPairingCode | null>(null);
  readonly agentBusy = signal(false);
  readonly agentError = signal<string | null>(null);
  /**
   * Tickets the phone could not print. Empty is the healthy answer; `agentAttentionFailed` tells the
   * card that the empty list means "we could not ask" instead of "nothing to reprint".
   */
  readonly agentAttention = signal<PrintAgentAttentionJob[]>([]);
  readonly agentAttentionFailed = signal(false);
  /** Cursor of the ticket being reprinted now; blocks a second tap on any row. */
  readonly agentReprintingCursor = signal<number | null>(null);
  /** Confirmation of the last successful reprint, shown once under the list. */
  readonly agentReprintNotice = signal<string | null>(null);

  get bluetoothState() {
    return this.bt.state;
  }

  get isCapacitorAndroid(): boolean {
    return this.bt.isAvailable();
  }

  async loadPresets(): Promise<void> {
    if (this.presetsLoaded) return;
    if (!this.presetsRequest) {
      this.presetsRequest = this.fetchPresets().finally(() => { this.presetsRequest = null; });
    }
    await this.presetsRequest;
  }

  private async fetchPresets(): Promise<void> {
    this.loadingPresets.set(true);
    try {
      const list = await firstValueFrom(this.api.get<PrinterPresetResponse[]>('/api/printer-config/presets'));
      this.presets.set(list);
      this.presetsLoaded = true;
    } catch {
      // Not marked as loaded: the next caller retries, and until then the printer implies nothing.
      this.presets.set([]);
    } finally {
      this.loadingPresets.set(false);
    }
  }

  async loadStoreConfig(): Promise<void> {
    // The preset decides the transport when the store row has none, so the config cannot be mapped
    // before the preset list arrives — otherwise the derived transport depends on which response
    // came first (and on a slow network it silently becomes the platform default).
    await this.loadPresets();

    try {
      const remote = await firstValueFrom(this.api.get<StorePrintingConfigResponse>('/api/printer-config/store'));
      const merged = this.normalizeConfig({
        ...this.loadLocalFallback(),
        ...this.mapRemoteConfig(remote),
        logoUrl: this.config().logoUrl,
      });
      this.config.set(merged);
      this.saveLocal(merged);
    } catch {
      const local = this.loadLocalFallback();
      this.config.set(local);
    }
  }

  /** Reads who is paired to this store and whether the device polled inside the online window. */
  async loadAgentStatus(): Promise<void> {
    try {
      const context = new HttpContext().set(SKIP_GLOBAL_ERROR_TOAST, true);
      this.agentStatus.set(await firstValueFrom(
        this.api.get<PrintAgentStatus>('/api/seller/printing/agent/status', undefined, context),
      ));
      this.agentError.set(null);
    } catch {
      this.agentStatus.set(null);
    }
  }

  /**
   * Issues a single-use pairing code. The previous outstanding code is invalidated server-side, so
   * the seller can just press again when the first one expires.
   */
  async issueAgentPairingCode(): Promise<PrintAgentPairingCode | null> {
    if (this.agentBusy()) return null;

    this.agentBusy.set(true);
    this.agentError.set(null);
    try {
      const issued = await firstValueFrom(
        this.api.post<PrintAgentPairingCode>('/api/seller/printing/agent/pairing-code', null),
      );
      this.agentPairingCode.set(issued);
      return issued;
    } catch (error) {
      this.agentPairingCode.set(null);
      this.agentError.set(httpErrorMessage(error) ?? 'Nao foi possivel gerar o codigo de pareamento.');
      return null;
    } finally {
      this.agentBusy.set(false);
    }
  }

  /**
   * Revokes the paired device and puts the jobs it holds back in the queue. Returns `false` only
   * when the server refused; the page keeps the old status so the seller knows it did not happen.
   */
  async unpairAgent(): Promise<boolean> {
    if (this.agentBusy()) return false;

    this.agentBusy.set(true);
    this.agentError.set(null);
    try {
      await firstValueFrom(this.api.delete<void>('/api/seller/printing/agent'));
      this.agentPairingCode.set(null);
      this.agentStatus.set({ paired: false, deviceName: null, platform: null, appVersion: null, lastSeenAtUtc: null, isOnline: false });
      // The list belongs to the phone that held the queue; it is reloaded when the next one pairs.
      this.agentAttention.set([]);
      this.agentAttentionFailed.set(false);
      this.agentReprintNotice.set(null);
      return true;
    } catch (error) {
      this.agentError.set(httpErrorMessage(error) ?? 'Nao foi possivel desconectar o aparelho.');
      return false;
    } finally {
      this.agentBusy.set(false);
    }
  }

  /** Tickets the paired phone reported as failed or ambiguous; the device never retries them. */
  async loadAgentAttentionJobs(): Promise<void> {
    try {
      const response = await firstValueFrom(
        this.api.get<PrintAgentAttentionJobsResponse>('/api/seller/printing/agent/jobs'),
      );
      this.agentAttention.set(response.items ?? []);
      this.agentAttentionFailed.set(false);
    } catch {
      this.agentAttentionFailed.set(true);
    }
  }

  /**
   * Asks the server to queue a fresh copy of a failed/ambiguous ticket. The copy is a new job, so the
   * original row stays as the record of the failure; tapping twice is safe because the server returns
   * the copy it already queued while the phone has not claimed it yet.
   */
  async reprintAgentJob(cursor: number): Promise<boolean> {
    if (this.agentReprintingCursor() !== null) return false;

    this.agentReprintingCursor.set(cursor);
    this.agentError.set(null);
    this.agentReprintNotice.set(null);
    try {
      await firstValueFrom(
        this.api.post<PrintAgentReprintResponse>(`/api/seller/printing/agent/jobs/${cursor}/reprint`, null),
      );
      this.agentReprintNotice.set('Reimpressao enviada para o celular.');
      return true;
    } catch (error) {
      this.agentError.set(httpErrorMessage(error) ?? 'Nao foi possivel reimprimir o cupom.');
      return false;
    } finally {
      this.agentReprintingCursor.set(null);
    }
  }

  setLogoUrl(url: string): void {
    this.config.update((c) => ({ ...c, logoUrl: url }));
  }

  /**
   * The store name lives on the store, not on the printer configuration, so the shell pushes it
   * here whenever the store loads. Copies and other manually edited settings are preserved.
   */
  setStoreName(name: string | null | undefined): void {
    const normalized = (name ?? '').trim().slice(0, MAX_STORE_NAME_LENGTH);
    const current = this.config();
    if (normalized === current.storeName) return;

    const next = { ...current, storeName: normalized };
    this.config.set(next);
    this.saveLocal(next);
  }

  /**
   * Persists locally right away and syncs with the server. Returns `false` when the server did not
   * accept the configuration — the page then shows `saveError` instead of pretending it was saved.
   */
  async saveConfig(config: PrintingConfig): Promise<boolean> {
    const normalized = this.normalizeConfig(config);
    this.config.set(normalized);
    this.saveLocal(normalized);

    // The server only accepts a private IPv4 for the Wi-Fi printer. Sending an invalid one would
    // 400 and, worse, drag every other setting on the screen down with it.
    if (normalized.connectionType === 'wifi'
      && normalized.wifiIpAddress.length > 0
      && !isPrivateIpv4(normalized.wifiIpAddress)) {
      this.saveError.set('Informe um IP de rede local valido (ex.: 192.168.0.100).');
      return false;
    }

    try {
      await firstValueFrom(this.api.put('/api/printer-config/store', this.toApiPayload(normalized)));
      this.saveError.set(null);
      return true;
    } catch (error) {
      // localStorage keeps this device working, but the seller has to know the store was not synced.
      this.saveError.set(httpErrorMessage(error)
        ?? 'Configuracao salva neste dispositivo, mas nao sincronizada com o servidor.');
      return false;
    }
  }

  async refreshLocalAgent(): Promise<void> {
    try {
      const [health, printers] = await Promise.all([
        firstValueFrom(this.http.get<LocalAgentHealthResponse>(`${LOCAL_AGENT_BASE_URL}/health`)),
        this.loadLocalAgentPrinters(),
      ]);

      this.installedPrinters.set(printers);
      this.agentHealth.set({
        available: true,
        mode: 'local-agent',
        printers,
        message: health?.status === 'ok'
          ? 'Agente local detectado e pronto para impressao automatica no desktop.'
          : 'Agente local respondeu, mas requer verificacao.',
      });
    } catch {
      this.installedPrinters.set([]);
      this.agentHealth.set({
        available: false,
        mode: 'local-agent',
        printers: [],
        message: 'Agente local indisponivel. No desktop, prefira local-agent quando estiver instalado; se nao, use Wi-Fi ou browser print manual.',
      });
    }
  }

  async loadLocalAgentPrinters(): Promise<string[]> {
    try {
      const printers = await this.withLocalAgentAuth((headers) =>
        firstValueFrom(this.http.get<string[] | LocalAgentPrinterCatalogResponse>(
          `${LOCAL_AGENT_BASE_URL}/printers`,
          { headers },
        )),
      );
      if (Array.isArray(printers)) {
        return printers;
      }
      return Array.isArray(printers?.installedPrinters) ? printers.installedPrinters : [];
    } catch {
      return [];
    }
  }

  private async ensureLocalAgentToken(): Promise<string> {
    const stored = this.readLocalAgentToken();
    if (stored) return stored;
    if (this.localAgentTokenPromise) return this.localAgentTokenPromise;

    this.localAgentTokenPromise = firstValueFrom(this.http.post<LocalAgentPairResponse>(
      `${LOCAL_AGENT_BASE_URL}/pair`,
      {},
      { headers: new HttpHeaders({ 'X-Urbeat-Pair': '1' }) },
    ))
      .then((response) => {
        const token = response?.token?.trim() ?? '';
        if (!token) {
          throw new Error('O agente local não retornou um token de pareamento.');
        }
        localStorage.setItem(LOCAL_AGENT_TOKEN_STORAGE, token);
        return token;
      })
      .finally(() => {
        this.localAgentTokenPromise = null;
      });

    return this.localAgentTokenPromise;
  }

  private localAgentHeaders(token: string): HttpHeaders {
    return new HttpHeaders({ 'X-Urbeat-Local-Token': token });
  }

  private readLocalAgentToken(): string {
    try {
      return localStorage.getItem(LOCAL_AGENT_TOKEN_STORAGE)?.trim() ?? '';
    } catch {
      return '';
    }
  }

  private clearLocalAgentToken(): void {
    try {
      localStorage.removeItem(LOCAL_AGENT_TOKEN_STORAGE);
    } catch {
      // Best-effort; a new pairing attempt follows.
    }
  }

  private isUnauthorized(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'status' in error
      && (error as { status?: number }).status === 401;
  }

  private async withLocalAgentAuth<T>(call: (headers: HttpHeaders) => Promise<T>): Promise<T> {
    const token = await this.ensureLocalAgentToken();
    try {
      return await call(this.localAgentHeaders(token));
    } catch (error) {
      if (!this.isUnauthorized(error)) throw error;
      this.clearLocalAgentToken();
      const renewedToken = await this.ensureLocalAgentToken();
      return call(this.localAgentHeaders(renewedToken));
    }
  }

  async scanDevices(): Promise<void> {
    if (!this.bt.isAvailable()) return;
    try {
      await this.bt.ensureEnabled();
      const paired = await this.bt.listDevices();
      this.bt.state.set({ ...this.bt.state(), devices: paired });
      await this.bt.scanUnpaired();
    } catch (error) {
      this.bt.state.set({ ...this.bt.state(), status: 'error', lastError: (error as Error).message });
    }
  }

  async connectToPrinter(macAddress: string): Promise<void> {
    await this.bt.connect(macAddress);
  }

  async disconnectPrinter(): Promise<void> {
    await this.bt.disconnect();
  }

  async openBluetoothSettings(): Promise<void> {
    await this.bt.openBluetoothSettings();
  }

  async autoPrintOrder(orderId: string): Promise<void> {
    if (!this.config().autoPrint) return;
    await this.printAcceptedOrder(orderId);
  }

  async printAcceptedOrder(orderId: string): Promise<void> {
    try {
      const details = await firstValueFrom(this.orderService.getStoreOrder(orderId));
      await this.printOrderFromDetails(details);
    } catch {
      // silent: print is best-effort
    }
  }

  /**
   * Prints the full order. `operationKey` keeps the agent-side idempotency for the automatic
   * acceptance flow; `options.deliveryDriverName` overrides the snapshot when the caller already
   * knows the assigned motoboy (manual reprints), while existing two-argument calls stay valid.
   */
  printOrderFromDetails(
    details: OrderDetails,
    operationKey?: string,
    options?: { deliveryDriverName?: string },
  ): Promise<PrintResult> {
    const items: PrintableOrderItem[] = (details.items ?? []).map(toPrintableItem);

    const addressParts = [
      details.addressStreet, details.addressNumber, details.addressComplement,
      details.addressNeighborhood, details.addressCity, details.addressReference,
    ].filter(Boolean).join(', ');

    const deliveryDriverName = (options?.deliveryDriverName ?? details.deliveryDriverName ?? '').trim();

    const order: PrintableOrder = {
      orderId: details.id,
      operationKey,
      code: details.code,
      customerName: details.customerName,
      customerPhoneNumber: details.customerPhoneNumber,
      deliveryDriverName: deliveryDriverName || undefined,
      fulfillmentType: details.fulfillmentType,
      paymentMethod: details.paymentMethod,
      status: details.status,
      itemsSummary: details.items?.map((item) => `${item.quantity}x ${item.productName}`).join(', '),
      items,
      subtotal: details.subtotal,
      deliveryFee: details.deliveryFee,
      total: details.total,
      createdAtUtc: details.createdAtUtc,
      addressSummary: addressParts || undefined,
      notes: details.notes,
    };

    return this.printReceipt(order);
  }

  async printTestReceipt(): Promise<PrintResult> {
    const cfg = this.config();

    if (cfg.connectionType === 'local-agent') {
      return this.printTestThroughLocalAgent(cfg);
    }

    const adapter = this.registry.get(cfg.adapterId);

    if (adapter?.isAvailable()) {
      try {
        if (adapter.connect && cfg.savedMacAddress && this.bt.state().status !== 'connected') {
          await adapter.connect(cfg.savedMacAddress);
        }
        await adapter.printTestPage(cfg);
        const result: PrintResult = {
          ok: true,
          mode: cfg.connectionType,
          message: `Teste enviado para ${this.printTargetLabel(cfg)}.`,
          printedAtUtc: new Date().toISOString(),
        };
        this.lastResult.set(result);
        return result;
      } catch (error) {
        const result: PrintResult = {
          ok: false,
          mode: cfg.connectionType,
          message: (error as Error).message,
          printedAtUtc: new Date().toISOString(),
        };
        this.lastResult.set(result);
        return result;
      }
    }

    const fallbackOrder: PrintableOrder = {
      code: 'TESTE',
      customerName: 'Cliente exemplo',
      customerPhoneNumber: '11999999999',
      paymentMethod: PaymentMethod.PixOnline,
      items: [
        { name: 'X-Burger', quantity: 1, unitPrice: 25.0 },
        { name: 'Coca-Cola 350ml', quantity: 1, unitPrice: 7.9 },
      ],
      total: 32.9,
      createdAtUtc: new Date().toISOString(),
    };
    const result = await this.printReceipt(fallbackOrder);
    this.lastResult.set(result);
    return result;
  }

  async printReceipt(order: PrintableOrder): Promise<PrintResult> {
    const cfg = this.config();

    if (cfg.connectionType === 'local-agent') {
      return this.printOrderThroughLocalAgent(order, cfg);
    }

    const adapter = this.registry.get(cfg.adapterId);

    if (!adapter) {
      const result: PrintResult = { ok: false, mode: 'mock', message: 'Adapter nao encontrado.', printedAtUtc: new Date().toISOString() };
      this.lastResult.set(result);
      return result;
    }

    try {
      await adapter.printOrder(order, cfg);
      const result: PrintResult = {
        ok: true,
        mode: cfg.connectionType,
        // The browser fallback has no printer name to show; `printTargetLabel` names it without
        // claiming a browser printer on the transports that do have a configured device.
        message: `Pedido #${order.code} enviado para ${this.printTargetLabel(cfg)}.`,
        printedAtUtc: new Date().toISOString(),
      };
      this.lastResult.set(result);
      return result;
    } catch (error) {
      const result: PrintResult = {
        ok: false,
        mode: cfg.connectionType,
        message: (error as Error).message,
        printedAtUtc: new Date().toISOString(),
      };
      this.lastResult.set(result);
      return result;
    }
  }

  private normalizeConfig(config: PrintingConfig): PrintingConfig {
    const connectionType = this.normalizeConnectionType(config.connectionType);
    const { wifiIpAddress, savedMacAddress } = this.migrateWifiAddress(config, connectionType);

    return {
      ...DEFAULT_CONFIG,
      ...config,
      storeName: (config.storeName ?? '').trim().slice(0, MAX_STORE_NAME_LENGTH),
      connectionType,
      // Absent means this device never recorded a choice — older local state, or a caller that does
      // not track it — so the transport is treated as derived and is not pinned for the store. The
      // page is the only place that sets the flag, and it always sets it explicitly.
      connectionTypeExplicit: config.connectionTypeExplicit ?? false,
      paperWidth: this.normalizePaperWidth(config.paperWidth),
      adapterId: adapterIdForConnection(connectionType),
      copies: Math.min(5, Math.max(1, config.copies || 1)),
      footerText: (config.footerText ?? '').slice(0, 120),
      savedMacAddress,
      wifiIpAddress,
      wifiPort: this.normalizeWifiPort(config.wifiPort),
      deliveryMode: this.normalizeDeliveryMode(config.deliveryMode),
      itemPriceLayout: config.itemPriceLayout === 'two-lines' ? 'two-lines' : 'auto',
    };
  }

  /**
   * Older Wi-Fi setups stored the printer address in `savedMacAddress`. Moving it once keeps the
   * seller's existing printer working after the field was split out, and clearing the MAC stops the
   * migration from resurrecting an address the seller deliberately erased.
   */
  private migrateWifiAddress(
    config: PrintingConfig,
    connectionType: PrinterConnectionType,
  ): { wifiIpAddress: string; savedMacAddress: string } {
    const savedMacAddress = (config.savedMacAddress ?? '').trim();
    const wifiIpAddress = (config.wifiIpAddress ?? '').trim();
    if (wifiIpAddress.length > 0 || connectionType !== 'wifi') {
      return { wifiIpAddress, savedMacAddress };
    }

    return isIpv4Literal(savedMacAddress)
      ? { wifiIpAddress: savedMacAddress, savedMacAddress: '' }
      : { wifiIpAddress, savedMacAddress };
  }

  private normalizeWifiPort(port: number | undefined): number {
    return Number.isInteger(port) && (port ?? 0) >= 1 && (port ?? 0) <= 65535
      ? (port as number)
      : DEFAULT_CONFIG.wifiPort;
  }

  private normalizeDeliveryMode(mode: string | undefined): PrintDeliveryMode {
    return mode === 'server-agent' ? 'server-agent' : 'browser';
  }

  private saveLocal(config: PrintingConfig): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  }

  private loadLocalFallback(): PrintingConfig {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return this.normalizeConfig({ ...DEFAULT_CONFIG, ...JSON.parse(raw) });
    } catch { /* vazio */ }
    return this.normalizeConfig({ ...DEFAULT_CONFIG });
  }

  private mapRemoteConfig(remote: StorePrintingConfigResponse | null | undefined): Partial<PrintingConfig> {
    if (!remote) {
      return {};
    }

    const preset = this.presets().find((item) => item.id === remote.printerPresetId);
    const catalog = this.catalogEntries().find((entry) => entry.id === remote.printerCatalogId);
    // Each candidate is validated on its own: a value a future server writes must fall through to
    // the next source instead of collapsing the whole chain to the device default.
    const remoteType = this.validConnectionType(remote.connectionType)
      ?? this.validConnectionType(preset?.connectionType)
      ?? this.validConnectionType(catalog?.connectionType)
      ?? DEFAULT_CONFIG.connectionType;
    // The row is one per store, so it is the store default — not an instruction for every device.
    // A device whose seller picked the transport here keeps it; the phone on Bluetooth and the
    // kitchen tablet on Wi-Fi stay on their own choice. Rows saved before the field existed have
    // no value, so the preset (and then the device) still decide.
    const current = this.config();
    const connectionType = current.connectionTypeExplicit ? current.connectionType : remoteType;

    return {
      // The catalog id is the printer the seller picked from the local catalog; the preset id is
      // the server row. Prefer the catalog id so a stored `installed:...` / `generic-pos-...`
      // selection survives a reload.
      presetId: remote.printerCatalogId || remote.printerPresetId || '',
      printerName: remote.printerName ?? preset?.name ?? '',
      connectionType,
      connectionTypeExplicit: current.connectionTypeExplicit ?? false,
      // The server stores the width the seller chose, so it wins over the preset default.
      paperWidth: this.normalizePaperWidth(remote.paperWidth ?? preset?.paperWidth ?? this.config().paperWidth),
      copies: remote.copies ?? DEFAULT_CONFIG.copies,
      autoCut: remote.autoCut ?? DEFAULT_CONFIG.autoCut,
      autoPrint: remote.autoPrint ?? DEFAULT_CONFIG.autoPrint,
      printKitchenCopy: remote.printKitchenCopy ?? DEFAULT_CONFIG.printKitchenCopy,
      printCounterCopy: remote.printCounterCopy ?? DEFAULT_CONFIG.printCounterCopy,
      printCustomerReceipt: remote.printCustomerReceipt ?? DEFAULT_CONFIG.printCustomerReceipt,
      printLogo: remote.printLogo ?? DEFAULT_CONFIG.printLogo,
      highlightOrderNumber: remote.highlightOrderNumber ?? DEFAULT_CONFIG.highlightOrderNumber,
      printPhoneNumber: remote.printPhoneNumber ?? DEFAULT_CONFIG.printPhoneNumber,
      printAddress: remote.printAddress ?? DEFAULT_CONFIG.printAddress,
      printOrderNotes: remote.printOrderNotes ?? DEFAULT_CONFIG.printOrderNotes,
      printDeliveryDriver: remote.printDeliveryDriver ?? DEFAULT_CONFIG.printDeliveryDriver,
      printItemOptions: remote.printItemOptions ?? DEFAULT_CONFIG.printItemOptions,
      itemPriceLayout: remote.itemPriceLayout === 'two-lines' ? 'two-lines' : DEFAULT_CONFIG.itemPriceLayout,
      footerText: remote.footerText ?? DEFAULT_CONFIG.footerText,
      savedMacAddress: remote.macAddress ?? '',
      // A `null` here means the server never stored an address (including a PUT that failed):
      // keep what the seller already has on this device instead of blanking the field.
      wifiIpAddress: remote.wifiIpAddress ?? this.config().wifiIpAddress,
      wifiPort: remote.wifiPort ?? DEFAULT_CONFIG.wifiPort,
      // Store-level, unlike the transport: a device never overrides the delivery channel locally,
      // because the backend already decided it on every accepted order.
      deliveryMode: this.normalizeDeliveryMode(remote.deliveryMode ?? undefined),
      // The adapter follows the transport in use. It is never inherited from the preset: a preset
      // picked for Wi-Fi may be used over Bluetooth afterwards, and inheriting its adapter would
      // print through the wrong device while the screen says Bluetooth.
      adapterId: adapterIdForConnection(connectionType),
    };
  }

  /** Narrows a value coming from the server or a preset to the transports the clients implement. */
  private validConnectionType(connectionType: PrinterConnectionType | string | null | undefined): PrinterConnectionType | undefined {
    switch (connectionType) {
      case 'android-bluetooth':
      case 'browser-print':
      case 'mock':
      case 'wifi':
      case 'local-agent':
        return connectionType;
      default:
        return undefined;
    }
  }

  private normalizeConnectionType(connectionType: PrinterConnectionType | string | undefined): PrinterConnectionType {
    return this.validConnectionType(connectionType) ?? DEFAULT_CONFIG.connectionType;
  }

  private normalizePaperWidth(paperWidth: PrinterPaperWidth | string | undefined): PrinterPaperWidth {
    return paperWidth === '80mm' ? '80mm' : '58mm';
  }

  /**
   * Profile id sent to the local agent and used in the idempotency key. `generic-pos-58-wifi` is no
   * longer offered by the catalog but stays here on purpose: `LocalPrinterDiscovery` still declares
   * it, and a store whose saved `printerCatalogId` predates the current catalog must keep the same
   * profile — the idempotency key changes if this mapping changes.
   *
   * Catalog profiles never follow a paper-width change: the catalog id identifies the device and
   * feeds the idempotency key, while the agent honours `paperWidth` from the same payload as the
   * authoritative layout width. Only the generic fallback (no catalog preset) derives from
   * `paperWidth`, and that mapping must stay stable too — changing it would invalidate the operation
   * keys of every store using it.
   */
  printerProfile(config: PrintingConfig = this.config()): string {
    if (config.presetId === 'generic-pos-58-usb'
      || config.presetId === 'generic-pos-58-wifi'
      || config.presetId === 'generic-pos-80-wifi'
      || config.presetId === 'generic-pos-58-bluetooth-android'
      || config.presetId === 'epson-tm-m30iii'
      || config.presetId === 'epson-tm-t20iii') {
      return config.presetId;
    }

    if (config.paperWidth === '80mm') {
      return 'thermal-80';
    }

    return 'pos-58';
  }

  private async printTestThroughLocalAgent(config: PrintingConfig): Promise<PrintResult> {
    try {
      const response = await this.withLocalAgentAuth((headers) =>
        firstValueFrom(this.http.post<LocalAgentPrintResponse>(`${LOCAL_AGENT_BASE_URL}/print/test`, {
          printerName: config.printerName,
          printerProfile: this.printerProfile(config),
          paperWidth: config.paperWidth,
          autoCut: config.autoCut,
          copies: config.copies,
          footerText: config.footerText,
        }, { headers })),
      );

      const result: PrintResult = {
        ok: response.status === 'queued' || response.status === 'sent',
        mode: 'local-agent',
        message: response.message ?? `Teste enviado para ${config.printerName || 'a impressora do agente local'}.`,
        printedAtUtc: new Date().toISOString(),
        retryable: response.status !== 'ambiguous',
        uncertain: response.status === 'ambiguous',
      };
      this.lastResult.set(result);
      return result;
    } catch (error) {
      const result: PrintResult = {
        ok: false,
        mode: 'local-agent',
        message: (error as Error).message,
        printedAtUtc: new Date().toISOString(),
      };
      this.lastResult.set(result);
      return result;
    }
  }

  private async printOrderThroughLocalAgent(order: PrintableOrder, config: PrintingConfig): Promise<PrintResult> {
    try {
      const response = await this.withLocalAgentAuth((headers) =>
        firstValueFrom(this.http.post<LocalAgentPrintResponse>(`${LOCAL_AGENT_BASE_URL}/print/order`, {
          printerName: config.printerName,
          orderId: order.orderId ?? '',
          operationKey: order.operationKey ?? '',
          printerProfile: this.printerProfile(config),
          paperWidth: config.paperWidth,
          autoCut: config.autoCut,
          copies: config.copies,
          printKitchenCopy: config.printKitchenCopy,
          printCounterCopy: config.printCounterCopy,
          printCustomerReceipt: config.printCustomerReceipt,
          printLogo: config.printLogo,
          storeName: config.storeName || null,
          printPhoneNumber: config.printPhoneNumber,
          printAddress: config.printAddress,
          printOrderNotes: config.printOrderNotes,
          printDeliveryDriver: config.printDeliveryDriver,
          printItemOptions: config.printItemOptions,
          itemPriceLayout: config.itemPriceLayout,
          footerText: config.footerText,
          order,
        }, { headers })),
      );

      const result: PrintResult = {
        ok: response.status === 'queued' || response.status === 'sent',
        mode: 'local-agent',
        message: response.message ?? `Pedido #${order.code} enviado para ${config.printerName || 'o agente local'}.`,
        printedAtUtc: new Date().toISOString(),
        retryable: response.status !== 'ambiguous',
        uncertain: response.status === 'ambiguous',
      };
      this.lastResult.set(result);
      return result;
    } catch (error) {
      const result: PrintResult = {
        ok: false,
        mode: 'local-agent',
        message: (error as Error).message,
        printedAtUtc: new Date().toISOString(),
      };
      this.lastResult.set(result);
      return result;
    }
  }

  /**
   * What to call the destination in a success toast. Only the browser fallback may be described
   * without a name — every other transport prints to a configured device, and saying "a impressora
   * do navegador" there would point the seller at a printer that was never involved.
   */
  private printTargetLabel(cfg: PrintingConfig): string {
    const name = cfg.printerName.trim();
    if (name) return name;
    return cfg.connectionType === 'browser-print' ? 'a impressora do navegador' : 'a impressora da loja';
  }

  private toApiPayload(config: PrintingConfig): Record<string, unknown> {
    // `presetId` holds either a server preset GUID or a local catalog id (`generic-pos-58-usb`,
    // `installed:...`); only the GUID belongs in `printerPresetId`, the rest is the catalog id.
    const isServerPreset = GUID_PATTERN.test(config.presetId);

    return {
      printerPresetId: isServerPreset ? config.presetId : undefined,
      printerCatalogId: isServerPreset ? null : config.presetId || null,
      printerName: config.printerName,
      // The Android agent needs a concrete store transport even when it came from a preset: the
      // server freezes this value into each job and returns it when the phone pairs. Browser-mode
      // transports remain device-specific unless explicitly selected.
      connectionType: config.connectionTypeExplicit || config.deliveryMode === 'server-agent'
        ? config.connectionType : null,
      macAddress: config.savedMacAddress || null,
      // Never send an address the server would reject: an invalid value would 400 and take every
      // other setting on the screen with it. A valid one is kept even for a non-Wi-Fi connection,
      // so switching printers back and forth does not erase what the seller typed.
      wifiIpAddress: isPrivateIpv4(config.wifiIpAddress) ? config.wifiIpAddress : null,
      wifiPort: config.wifiPort,
      deliveryMode: config.deliveryMode,
      paperWidth: config.paperWidth,
      copies: config.copies,
      autoPrint: config.autoPrint,
      autoCut: config.autoCut,
      printKitchenCopy: config.printKitchenCopy,
      printCounterCopy: config.printCounterCopy,
      printCustomerReceipt: config.printCustomerReceipt,
      printLogo: config.printLogo,
      highlightOrderNumber: config.highlightOrderNumber,
      printPhoneNumber: config.printPhoneNumber,
      printAddress: config.printAddress,
      printOrderNotes: config.printOrderNotes,
      printDeliveryDriver: config.printDeliveryDriver,
      printItemOptions: config.printItemOptions,
      itemPriceLayout: config.itemPriceLayout,
      footerText: config.footerText || null,
    };
  }
}
