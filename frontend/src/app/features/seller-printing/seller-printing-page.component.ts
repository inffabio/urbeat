import { CommonModule } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { alertCircleOutline, bluetoothOutline, desktopOutline, linkOutline, phonePortraitOutline, printOutline, searchOutline, serverOutline } from 'ionicons/icons';
import { ConfigSubnavComponent } from '../seller-shell/config-subnav.component';
import { PrinterCatalogEntry } from './printer-catalog';
import { adapterIdForConnection, LocalAgentStatus, PrinterConnectionType, PrinterItemPriceLayout, PrinterPaperWidth, PrintingConfig, PrintResult, PrinterPresetResponse } from './seller-printing.models';
import { isPrivateIpv4, SellerPrintingService } from './seller-printing.service';

/** Every boolean the receipt screen owns; all of them are plain on/off settings. */
type ReceiptFlagKey = keyof Pick<
  PrintingConfig,
  | 'autoCut'
  | 'autoPrint'
  | 'printKitchenCopy'
  | 'printCounterCopy'
  | 'printCustomerReceipt'
  | 'printLogo'
  | 'highlightOrderNumber'
  | 'printPhoneNumber'
  | 'printAddress'
  | 'printOrderNotes'
  | 'printDeliveryDriver'
  | 'printItemOptions'
>;

interface ConnectionOption {
  value: PrinterConnectionType;
  label: string;
  hint: string;
}

interface PlatformRecommendation {
  title: string;
  recommendation: string;
  detail: string;
  tone?: 'recommended' | 'warning';
}

addIcons({
  'alert-circle-outline': alertCircleOutline,
  'bluetooth-outline': bluetoothOutline,
  'desktop-outline': desktopOutline,
  'link-outline': linkOutline,
  'phone-portrait-outline': phonePortraitOutline,
  'print-outline': printOutline,
  'search-outline': searchOutline,
  'server-outline': serverOutline,
});

@Component({
  selector: 'app-seller-printing-page',
  standalone: true,
  imports: [CommonModule, FormsModule, IonIcon, ConfigSubnavComponent],
  templateUrl: './seller-printing-page.component.html',
  styleUrls: ['./seller-printing-page.component.scss'],
})
export class SellerPrintingPageComponent implements OnInit {
  readonly printing = inject(SellerPrintingService);
  readonly form = signal<PrintingConfig>({ ...this.printing.config() });
  readonly testing = signal(false);
  readonly lastResult = signal<PrintResult | null>(this.printing.lastResult());
  /**
   * True while the typed address is not a private IPv4. The server rejects it with 400, so the
   * field says so before anything is sent — and the rest of the screen keeps saving.
   */
  readonly wifiIpInvalid = computed(() => {
    const config = this.form();
    return config.connectionType === 'wifi'
      && config.wifiIpAddress.length > 0
      && !isPrivateIpv4(config.wifiIpAddress);
  });
  readonly headerStatus = computed(() => {
    if (this.testing()) return 'Teste em andamento';
    if (this.lastResult()?.ok) return 'Ultimo teste concluido';
    if (this.lastResult()) return 'Ultimo teste com alerta';
    return 'Configuracao da loja atual';
  });
  /** The receipt preview is sized by the same column count the builders use. */
  readonly previewHint = computed(() => {
    const columns = this.form().paperWidth === '80mm' ? 48 : 32;
    return `Papel ${this.form().paperWidth} · ${columns} colunas`;
  });

  readonly connectionOptions: ConnectionOption[] = [
    {
      value: 'android-bluetooth',
      label: 'Bluetooth para Android',
      hint: 'Opcao principal para app Android com impressoras termicas como a POS-58.',
    },
    {
      value: 'wifi',
      label: 'Wi-Fi para iPhone, iPad, Android e desktops',
      hint: 'Impressora ESC/POS na mesma rede local. No app (Android, iPhone e iPad) os dados saem do proprio aparelho para a impressora.',
    },
    {
      value: 'local-agent',
      label: 'Local agent para desktop automatico',
      hint: 'Modo desktop automatico preferencial quando o agente local estiver instalado em Windows, Linux ou macOS.',
    },
    {
      value: 'browser-print',
      label: 'Impressao pelo navegador (fallback/manual)',
      hint: 'Sem kiosk ou silent print, o navegador abre o fluxo manual/interativo de impressao.',
    },
    {
      value: 'mock',
      label: 'Simulador',
      hint: 'Usado apenas para validar layout e fluxo sem hardware.',
    },
  ];
  readonly platformRecommendations: PlatformRecommendation[] = [
    {
      title: 'Android',
      recommendation: 'Bluetooth preferencial',
      detail: 'Melhor caminho para POS-58 e similares no app Android nativo. Salve a impressora atual da loja e conecte antes do teste.',
      tone: 'recommended',
    },
    {
      title: 'iPhone, iPad e Android no app',
      recommendation: 'Wi-Fi direto do aparelho',
      detail: 'Use impressora ESC/POS na mesma rede local: o app envia os dados do proprio aparelho para a impressora, sem escolha manual.',
      tone: 'recommended',
    },
    {
      title: 'Windows, Linux e macOS no navegador',
      recommendation: 'Wi-Fi pela WebApi',
      detail: 'Sem o agente local, os dados saem da WebApi — a impressora precisa estar na mesma rede dela. Instalado o agente, ele vira o caminho preferencial.',
      tone: 'warning',
    },
    {
      title: 'Windows, Linux e macOS com agente instalado',
      recommendation: 'local-agent como modo desktop automatico preferencial',
      detail: 'Quando o agente local estiver ativo no desktop da loja, ele vira o caminho automatico preferencial para POS-58 e outras termicas instaladas na maquina.',
      tone: 'recommended',
    },
    {
      title: 'Desktop pelo navegador',
      recommendation: 'Fallback manual/interativo',
      detail: 'So fica realmente automatico em kiosk ou silent print. Fora disso, o navegador pode abrir dialogo e pedir confirmacao.',
      tone: 'warning',
    },
  ];

  async ngOnInit(): Promise<void> {
    await Promise.all([this.printing.loadPresets(), this.printing.loadStoreConfig()]);
    await this.printing.refreshLocalAgent();
    this.form.set({ ...this.printing.config() });
  }

  get presets(): PrinterPresetResponse[] {
    return [...this.printing.presets()].sort((a, b) => this.presetPriority(b) - this.presetPriority(a));
  }

  get btState() {
    return this.printing.bluetoothState().status;
  }

  get btDevices() {
    return this.printing.bluetoothState().devices;
  }

  get isCapacitorAndroid() {
    return this.printing.isCapacitorAndroid;
  }

  get selectedConnectionOption(): ConnectionOption {
    return this.connectionOptions.find((option) => option.value === this.form().connectionType) ?? this.connectionOptions[0];
  }

  get agentHealth(): LocalAgentStatus {
    return this.printing.agentHealth();
  }

  get catalogProfiles(): PrinterCatalogEntry[] {
    return this.printing.catalogEntries().filter((entry) => entry.source === 'catalog');
  }

  get installedCatalogEntries(): PrinterCatalogEntry[] {
    return this.printing.catalogEntries().filter((entry) => entry.source === 'installed');
  }

  readonly selectedCatalogEntryId = computed(() => {
    const current = this.form();
    const match = this.printing.catalogEntries().find(
      (entry) => entry.name === current.printerName && entry.connectionType === current.connectionType,
    );
    return match?.id ?? '';
  });

  selectCatalogPrinter(entryId: string): void {
    const entry = this.printing.catalogEntries().find((item) => item.id === entryId);
    if (!entry) return;

    this.form.update((config) => ({
      ...config,
      presetId: entry.id,
      printerName: entry.name,
      connectionType: entry.connectionType,
      connectionTypeExplicit: false,
      paperWidth: entry.paperWidth,
      adapterId: adapterIdForConnection(entry.connectionType),
    }));
    this.persist(this.form());

    if (entry.connectionType === 'local-agent') {
      void this.printing.refreshLocalAgent();
    }
  }

  applyPreset(preset: PrinterPresetResponse): void {
    const config: PrintingConfig = {
      ...this.form(),
      presetId: preset.id,
      printerName: preset.name,
      connectionType: preset.connectionType as PrinterConnectionType,
      connectionTypeExplicit: false,
      paperWidth: preset.paperWidth as PrinterPaperWidth,
      // Derived from the transport, like everywhere else: the preset's own adapter id is only a
      // hint, and inheriting it is what let a Wi-Fi adapter follow a Bluetooth choice.
      adapterId: adapterIdForConnection(preset.connectionType as PrinterConnectionType),
    };
    this.form.set(config);
    this.persist(config);
  }

  updateConnectionType(value: PrinterConnectionType): void {
    // The seller chose this transport on this device: it beats the store default on reload and is
    // the only case worth saving to the server.
    this.form.update((c) => ({
      ...c,
      connectionType: value,
      connectionTypeExplicit: true,
      adapterId: adapterIdForConnection(value),
    }));
    this.persist(this.form());
    if (value === 'local-agent') {
      void this.printing.refreshLocalAgent();
    }
  }

  updatePaperWidth(value: PrinterPaperWidth): void {
    this.form.update((c) => ({ ...c, paperWidth: value }));
    this.persist(this.form());
  }

  updatePrinterName(value: string): void {
    this.form.update((config) => ({ ...config, printerName: value }));
    this.persist(this.form());
  }

  /** Store name printed in the receipt header; the printer name is only the fallback. */
  updateStoreName(value: string): void {
    this.form.update((config) => ({ ...config, storeName: value }));
    this.persist(this.form());
  }

  /**
   * Typing an address passes through half-finished states ("192.168.0."). Persisting each keystroke
   * would send a request the server answers with 400, so only valid (or empty) values are saved —
   * one request per completed edit, and none while the seller is still typing.
   */
  updateWifiIpAddress(value: string): void {
    this.form.update((config) => ({ ...config, wifiIpAddress: value.trim() }));

    const address = this.form().wifiIpAddress;
    if (address.length > 0 && !isPrivateIpv4(address)) return;

    this.persist(this.form());
  }

  updateWifiPort(value: number | string): void {
    const port = Math.trunc(Number(value));
    this.form.update((config) => ({
      ...config,
      wifiPort: Number.isFinite(port) && port >= 1 && port <= 65535 ? port : config.wifiPort,
    }));
    this.persist(this.form());
  }

  updateItemPriceLayout(value: PrinterItemPriceLayout): void {
    this.form.update((config) => ({ ...config, itemPriceLayout: value }));
    this.persist(this.form());
  }

  updateCopies(value: number): void {
    this.form.update((c) => ({ ...c, copies: value >= 1 && value <= 5 ? value : 1 }));
    this.persist(this.form());
  }

  updateFlag(key: ReceiptFlagKey, value: boolean): void {
    this.form.update((c) => ({ ...c, [key]: value }));
    this.persist(this.form());
  }

  updateFooter(value: string): void {
    this.form.update((c) => ({ ...c, footerText: value }));
    this.persist(this.form());
  }

  async scanDevices(): Promise<void> {
    await this.printing.scanDevices();
  }

  async connectDevice(mac: string): Promise<void> {
    await this.printing.connectToPrinter(mac);
    this.lastResult.set({
      ok: true,
      mode: 'android-bluetooth',
      message: 'Conectado a impressora.',
      printedAtUtc: new Date().toISOString(),
    });
  }

  async disconnectDevice(): Promise<void> {
    await this.printing.disconnectPrinter();
  }

  async openBluetoothSettings(): Promise<void> {
    try {
      await this.printing.openBluetoothSettings();
    } catch (error) {
      this.lastResult.set({
        ok: false,
        mode: 'android-bluetooth',
        message: (error as Error).message,
        printedAtUtc: new Date().toISOString(),
      });
    }
  }

  async testPrint(): Promise<void> {
    if (this.testing()) return;
    this.persist(this.form());
    this.testing.set(true);
    try {
      const result = await this.printing.printTestReceipt();
      this.lastResult.set(result);
    } finally {
      this.testing.set(false);
    }
  }

  async refreshLocalAgent(): Promise<void> {
    await this.printing.refreshLocalAgent();
  }

  selectLocalAgentPrinter(printerName: string): void {
    this.form.update((config) => ({ ...config, printerName }));
    this.persist(this.form());
  }

  private persist(config: PrintingConfig): void {
    this.printing.saveConfig(config);
  }

  isRecommendedPreset(preset: PrinterPresetResponse): boolean {
    return this.presetPriority(preset) >= 100;
  }

  presetBadges(preset: PrinterPresetResponse): string[] {
    const badges = [preset.paperWidth, this.connectionLabel(preset.connectionType as PrinterConnectionType)];
    if (this.isRecommendedPreset(preset)) badges.unshift('Recomendado');
    return badges;
  }

  private presetPriority(preset: PrinterPresetResponse): number {
    const text = `${preset.name} ${preset.description} ${preset.manufacturer}`.toLowerCase();
    let score = 0;

    if (text.includes('pos-58')) score += 100;
    if (preset.paperWidth === '58mm') score += 10;
    if (preset.connectionType === 'local-agent') score += 8;
    if (preset.connectionType === 'android-bluetooth') score += 5;

    return score;
  }

  private connectionLabel(connectionType: PrinterConnectionType): string {
    switch (connectionType) {
      case 'android-bluetooth':
        return 'Bluetooth';
      case 'wifi':
        return 'Wi-Fi';
      case 'local-agent':
        return 'Local agent';
      case 'browser-print':
        return 'Browser print';
      default:
        return 'Simulador';
    }
  }
}
