import { Injectable } from '@angular/core';
import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { detectPlatform } from '../../../core/utils/platform.helper';

/** Must match `@CapacitorPlugin(name = ...)` on the Android plugin class. */
export const NATIVE_PRINT_AGENT_PLUGIN = 'PrintAgent';

/**
 * Why the agent can or cannot run on this device, one cause per value.
 *
 * The distinction matters to the seller: a browser open on the store's Android phone and an iPhone
 * both lack the agent, but only the first one has an app to install and a reason to be surprised.
 */
export type NativePrintAgentSupportState = 'supported' | 'android-browser' | 'other-platform' | 'plugin-missing';

/** The three outcomes the ack endpoint accepts, as the agent reports them back. */
export type NativePrintAgentOutcome = 'completed' | 'failed' | 'ambiguous';

/** The store transport that needs the Android Bluetooth grant before the agent can print. */
export const ANDROID_BLUETOOTH_TRANSPORT = 'android-bluetooth';

export interface NativePrintAgentStatus {
  paired: boolean;
  deviceName: string;
  storeId: string;
  apiBaseUrl: string;
  /**
   * The store's printer transport at pairing time (`wifi`, `android-bluetooth`, …), or empty when
   * the store had no printer row. Only the Bluetooth one needs a runtime permission to print.
   */
  connectionType: string;
  running: boolean;
  /** `UNAUTHORIZED`, `NOT_PAIRED`, `LEASE_LOST`, `PRINT_INTERRUPTED`, or a transport failure. */
  lastErrorCode: string;
  lastErrorMessage: string;
  /** ISO-8601 UTC instant of the last time the server answered, or empty. */
  lastSeenAtUtc: string;
  lastPrintedCursor: number;
  lastOutcome: string;
}

export interface NativePrintAgentJobResult {
  cursor: number;
  orderCode: string;
  outcome: NativePrintAgentOutcome;
  message: string;
}

/** One line of the phone's own list: the same fields the service records when a job ends. */
export interface NativePrintAgentHistoryEntry {
  cursor: number;
  orderCode: string;
  outcome: NativePrintAgentOutcome | string;
  message: string;
  /** ISO-8601 UTC instant of when the ticket was recorded. */
  timestampUtc: string;
}

/** A page of the local history, newest first, and whether an older page exists behind it. */
export interface NativePrintAgentHistoryPage {
  items: NativePrintAgentHistoryEntry[];
  hasMore: boolean;
}

/** What the phone returns without being asked — kept in step with `PrintAgentHistoryStore`. */
export const NATIVE_PRINT_AGENT_HISTORY_PAGE_SIZE = 20;
export const NATIVE_PRINT_AGENT_HISTORY_MAX_PAGE_SIZE = 100;

export interface NativePrintAgentHistoryQuery {
  limit?: number;
  /** The oldest cursor the screen already holds; the page comes back strictly older than it. */
  beforeCursor?: number;
}

/**
 * The `agentStatus` event carries only what the service knows about itself: `statusSnapshot()` on
 * the Android side never repeats the device identity, which comes from `status()`. Everyone who
 * consumes it merges it over the last full status.
 */
export type NativePrintAgentStatusEvent = Partial<NativePrintAgentStatus>;

export interface NativePrintAgentNotificationState {
  granted: boolean;
  sdkInt: number;
  missing: string[];
}

/**
 * Whether Android may still kill this app to save power. Asked at pairing time and re-read when the
 * seller comes back from the system screen, because the answer only exists after they choose.
 */
export interface NativePrintAgentBatteryState {
  exempt: boolean;
  sdkInt: number;
}

interface PrintAgentNative {
  pair(options: { code: string; apiBaseUrl: string }): Promise<NativePrintAgentStatus>;
  unpair(): Promise<NativePrintAgentStatus>;
  startAgent(options: { apiBaseUrl: string }): Promise<NativePrintAgentStatus>;
  stopAgent(): Promise<NativePrintAgentStatus>;
  getStatus(): Promise<NativePrintAgentStatus>;
  checkNotificationPermission(): Promise<NativePrintAgentNotificationState>;
  requestNotificationPermission(): Promise<NativePrintAgentNotificationState>;
  checkBluetoothPermission(): Promise<NativePrintAgentNotificationState>;
  requestBluetoothPermission(): Promise<NativePrintAgentNotificationState>;
  checkBatteryExemption(): Promise<NativePrintAgentBatteryState>;
  requestBatteryExemption(): Promise<NativePrintAgentBatteryState>;
  getHistory(options: { limit?: number; beforeCursor?: number }): Promise<{ items: NativePrintAgentHistoryEntry[] }>;
  addListener(
    eventName: 'agentStatus' | 'printed' | 'agentError' | 'historyChanged',
    listener: (payload: NativePrintAgentJobResult | NativePrintAgentStatusEvent | Record<string, never>) => void,
  ): Promise<PluginListenerHandle>;
}

/**
 * The paired Android phone that prints while the dashboard is closed.
 *
 * The iPad is where the seller works, but an iPad cannot reach the store's printer on the LAN and
 * definitely cannot print with the screen off. A cheap Android phone lying next to the printer can:
 * this client pairs it once, starts the foreground service, and relays what it prints.
 *
 * Android only. iOS keeps the WebApi transport, so every method here throws a readable error in a
 * browser or on an iPhone rather than pretending to have started something.
 */
@Injectable({ providedIn: 'root' })
export class NativePrintAgentClient {
  /** True only when this build contains the agent plugin and the platform can host it. */
  isSupported(): boolean {
    return this.supportState() === 'supported';
  }

  /**
   * Why this device cannot host the agent, for the screen to say instead of a generic refusal.
   *
   * The Android phone that will host the agent reaches this page through the dashboard, which also
   * opens fine in Chrome — and there `isPluginAvailable` is false for a reason the seller can fix by
   * opening the app. An iPhone or a desktop has no app to install at all, so it gets its own answer.
   */
  supportState(): NativePrintAgentSupportState {
    const platform = Capacitor.getPlatform();
    if (Capacitor.isNativePlatform()) {
      if (platform !== 'android') return 'other-platform';
      return Capacitor.isPluginAvailable(NATIVE_PRINT_AGENT_PLUGIN) ? 'supported' : 'plugin-missing';
    }

    return detectPlatform() === 'android' ? 'android-browser' : 'other-platform';
  }

  /** Exchanges the six-character code from the dashboard for a device token. */
  async pair(code: string, apiBaseUrl: string): Promise<NativePrintAgentStatus> {
    const trimmed = code.trim().toUpperCase();
    if (trimmed.length !== 6) {
      throw new Error('Digite o codigo de 6 caracteres que aparece no painel.');
    }

    try {
      return await this.plugin().pair({ code: trimmed, apiBaseUrl });
    } catch (error) {
      throw new Error(this.describe(error));
    }
  }

  async unpair(): Promise<NativePrintAgentStatus> {
    try {
      return await this.plugin().unpair();
    } catch (error) {
      throw new Error(this.describe(error));
    }
  }

  async start(apiBaseUrl: string): Promise<NativePrintAgentStatus> {
    try {
      return await this.plugin().startAgent({ apiBaseUrl });
    } catch (error) {
      throw new Error(this.describe(error));
    }
  }

  async stop(): Promise<NativePrintAgentStatus> {
    try {
      return await this.plugin().stopAgent();
    } catch (error) {
      throw new Error(this.describe(error));
    }
  }

  async status(): Promise<NativePrintAgentStatus> {
    try {
      return await this.plugin().getStatus();
    } catch (error) {
      throw new Error(this.describe(error));
    }
  }

  /** Android 13+ needs the seller to allow notifications before the service can show its badge. */
  async ensureNotificationPermission(): Promise<boolean> {
    try {
      const current = await this.plugin().checkNotificationPermission();
      if (current.granted) return true;

      const requested = await this.plugin().requestNotificationPermission();
      return requested.granted;
    } catch {
      // The notification is a courtesy; printing works without it.
      return false;
    }
  }

  /**
   * Whether this phone must be allowed Bluetooth before it can print. Asked at pairing time, while
   * the screen is in front of the seller: the agent prints with the panel closed, and Android 12+
   * rejects the socket with no one there to answer a dialog.
   */
  needsBluetoothPermission(status: NativePrintAgentStatus): boolean {
    return status.paired && status.connectionType === ANDROID_BLUETOOTH_TRANSPORT;
  }

  /** Android 12+ needs the seller to allow Bluetooth before the agent can reach the printer. */
  async ensureBluetoothPermission(): Promise<boolean> {
    try {
      const current = await this.plugin().checkBluetoothPermission();
      if (current.granted) return true;

      const requested = await this.plugin().requestBluetoothPermission();
      return requested.granted;
    } catch {
      // Unreadable grant: treat as denied so the screen tells the seller to check the settings.
      return false;
    }
  }

  /** Reports the battery grant without opening anything. */
  async checkBatteryExemption(): Promise<NativePrintAgentBatteryState> {
    try {
      return await this.plugin().checkBatteryExemption();
    } catch {
      // An unreadable grant is not a denial worth blocking the screen on; the pairing copy already
      // says what happens when the phone is optimised, and the heartbeat covers the rest.
      return { exempt: true, sdkInt: 0 };
    }
  }

  /**
   * Opens Android's own "may this app keep running with the screen off?" dialog.
   *
   * Resolves with the state read *before* the seller answers, on purpose: the dialog is
   * asynchronous and takes the app out of the foreground. The screen re-reads the grant when the
   * seller comes back, which is the only moment the answer exists.
   */
  async requestBatteryExemption(): Promise<NativePrintAgentBatteryState> {
    try {
      return await this.plugin().requestBatteryExemption();
    } catch (error) {
      throw new Error(this.describe(error));
    }
  }

  /**
   * The tickets this phone printed, newest first — the list the standalone app opens on.
   *
   * Read from the phone's own store, so it works with the agent stopped and keeps what came out
   * before the last restart. `hasMore` is derived from a full page rather than asked for, which
   * costs at most one extra empty request at the end of the list.
   */
  async getHistory(query: NativePrintAgentHistoryQuery = {}): Promise<NativePrintAgentHistoryPage> {
    const limit = this.normalizePageSize(query.limit);
    const beforeCursor = this.normalizeCursor(query.beforeCursor);

    const options: { limit?: number; beforeCursor?: number } = {};
    if (limit !== null) options.limit = limit;
    if (beforeCursor !== null) options.beforeCursor = beforeCursor;

    try {
      const page = await this.plugin().getHistory(options);
      const items = Array.isArray(page?.items) ? page.items : [];
      return { items, hasMore: items.length >= (limit ?? NATIVE_PRINT_AGENT_HISTORY_PAGE_SIZE) };
    } catch (error) {
      throw new Error(this.describe(error));
    }
  }

  /**
   * A finished job just landed in the phone's list. The payload is empty on purpose: whoever shows
   * the list re-reads it, because the page they hold decides whether the new line belongs on top.
   */
  async onHistoryChanged(handler: () => void): Promise<PluginListenerHandle> {
    return this.plugin().addListener('historyChanged', () => handler());
  }

  /** Subscribes to the service's reports; every listener must be removed on destroy. */
  async onStatusChanged(handler: (status: NativePrintAgentStatusEvent) => void): Promise<PluginListenerHandle> {
    return this.plugin().addListener('agentStatus', (payload) => handler(payload as NativePrintAgentStatusEvent));
  }

  async onPrinted(handler: (result: NativePrintAgentJobResult) => void): Promise<PluginListenerHandle> {
    return this.plugin().addListener('printed', (payload) => handler(payload as NativePrintAgentJobResult));
  }

  async onAgentError(handler: (result: NativePrintAgentJobResult) => void): Promise<PluginListenerHandle> {
    return this.plugin().addListener('agentError', (payload) => handler(payload as NativePrintAgentJobResult));
  }

  private plugin(): PrintAgentNative {
    if (!this.isSupported()) {
      throw Object.assign(
        new Error('O agente de impressao para Android so existe no app Android.'),
        { code: 'NOT_SUPPORTED' },
      );
    }

    return registerPlugin<PrintAgentNative>(NATIVE_PRINT_AGENT_PLUGIN);
  }

  /**
   * The phone already clamps, but a NaN or a negative from the screen would travel as garbage and
   * come back as a default page the screen misreads; drop it here and let the phone apply its own.
   */
  private normalizePageSize(limit: number | undefined): number | null {
    if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) return null;
    return Math.min(Math.floor(limit), NATIVE_PRINT_AGENT_HISTORY_MAX_PAGE_SIZE);
  }

  private normalizeCursor(beforeCursor: number | undefined): number | null {
    if (typeof beforeCursor !== 'number' || !Number.isFinite(beforeCursor) || beforeCursor <= 0) return null;
    return Math.floor(beforeCursor);
  }

  /**
   * The native side already writes the sentence the seller should read, so its message wins. The
   * code matters only when the message is missing — a rejection without text is a bug, not a hint.
   */
  private describe(error: unknown): string {
    const message = (error as { message?: unknown } | null)?.message;
    if (typeof message === 'string' && message.length > 0) return message;

    switch ((error as { code?: unknown } | null)?.code) {
      case 'NOT_SUPPORTED':
        return 'O agente de impressao para Android so existe no app Android.';
      case 'INVALID_CODE':
        return 'Codigo invalido ou expirado. Gere um novo codigo no painel.';
      case 'TOKEN_UNREADABLE':
        return 'O Android nao deixou guardar a credencial deste aparelho. Tente parear de novo.';
      case 'NETWORK':
        return 'Nao foi possivel falar com o servidor. Confira a internet do celular.';
      case 'NOT_PAIRED':
        return 'Este celular ainda nao esta pareado com a loja.';
      case 'BATTERY_SETTINGS_UNAVAILABLE':
        return 'O Android nao abriu a tela de bateria. Libere em Configuracoes > Apps > urbeat > Bateria.';
      default:
        return 'Nao foi possivel configurar a impressao neste aparelho.';
    }
  }
}

/** Human sentence for a status the service reports about itself. */
export function describeAgentError(code: string, fallback: string): string {
  switch (code) {
    case 'UNAUTHORIZED':
      return 'Este celular foi desconectado da loja. Gere um novo codigo e pareie de novo.';
    case 'NOT_PAIRED':
      return 'Este celular nao esta pareado com a loja.';
    case 'LEASE_LOST':
      return 'Um cupom perdeu a reserva antes da confirmacao e nao sera reimpresso sozinho.';
    case 'PRINT_INTERRUPTED':
      return 'Uma impressao foi interrompida e pode ter saido parcialmente. Confira a impressora.';
    case 'WATCHDOG_UNAVAILABLE':
      return 'O Android nao deixou agendar a verificacao periodica. Mantenha o app aberto para imprimir.';
    default:
      return fallback;
  }
}
