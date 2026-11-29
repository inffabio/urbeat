import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { SellerPrintingPageComponent } from './seller-printing-page.component';
import { SellerPrintingService } from './seller-printing.service';
import { AdminStoreSessionService } from '../../core/services/admin-store-session.service';

describe('SellerPrintingPageComponent', () => {
  let printingServiceMock: SellerPrintingService;

  beforeEach(async () => {
    localStorage.clear();
    printingServiceMock = {
      presets: signal([]),
      config: signal({
        presetId: '',
        printerName: 'POS-58 Balcao',
        connectionType: 'local-agent',
        paperWidth: '58mm',
        copies: 1,
        autoCut: false,
        autoPrint: true,
        printKitchenCopy: true,
        printCounterCopy: true,
        printCustomerReceipt: false,
        printLogo: false,
        highlightOrderNumber: true,
        storeName: 'Pizzaria do Ze',
        printPhoneNumber: true,
        printAddress: true,
        printOrderNotes: true,
        printDeliveryDriver: true,
        printItemOptions: true,
        itemPriceLayout: 'auto',
        wifiIpAddress: '',
        wifiPort: 9100,
        footerText: 'Obrigado pela preferencia.',
        savedMacAddress: '',
        adapterId: 'local-agent',
        logoUrl: '',
      }),
      lastResult: signal(null),
      saveError: signal<string | null>(null),
      loadingPresets: signal(false),
      agentHealth: signal({ available: true, mode: 'local-agent', printers: ['POS-58 Balcao'], message: 'Agente local detectado.' }),
      catalogEntries: signal([
        { id: 'generic-pos-58-bluetooth-android', name: 'Generica 58mm Bluetooth', manufacturer: 'Generica', paperWidth: '58mm', protocol: 'esc-pos', transport: 'android-bluetooth', connectionType: 'android-bluetooth', platforms: ['android'], source: 'catalog' },
        { id: 'generic-pos-58-usb', name: 'Generica 58mm USB', manufacturer: 'Generica', paperWidth: '58mm', protocol: 'esc-pos', transport: 'usb', connectionType: 'local-agent', platforms: ['windows', 'linux'], source: 'catalog' },
        { id: 'installed:POS-58 USB', name: 'POS-58 USB', manufacturer: 'Instalada', paperWidth: '58mm', protocol: 'esc-pos', transport: 'usb', connectionType: 'local-agent', platforms: ['windows', 'linux'], source: 'installed' },
      ]),
      bluetoothState: signal({ status: 'disconnected', devices: [], connectedDevice: null, lastError: null }),
      isCapacitorAndroid: false,
      loadPresets: jest.fn().mockResolvedValue(undefined),
      loadStoreConfig: jest.fn().mockResolvedValue(undefined),
      refreshLocalAgent: jest.fn().mockResolvedValue(undefined),
      saveConfig: jest.fn(async (config) => {
        printingServiceMock.config.set(config);
        return true;
      }),
      scanDevices: jest.fn().mockResolvedValue(undefined),
      connectToPrinter: jest.fn().mockResolvedValue(undefined),
      disconnectPrinter: jest.fn().mockResolvedValue(undefined),
      openBluetoothSettings: jest.fn().mockResolvedValue(undefined),
      printTestReceipt: jest.fn().mockResolvedValue({ ok: true, mode: 'local-agent', message: 'ok', printedAtUtc: '2026-08-04T03:35:00.000Z' }),
      printAcceptedOrder: jest.fn().mockResolvedValue(undefined),
      printOrderFromDetails: jest.fn(),
      printReceipt: jest.fn(),
      loadLocalAgentPrinters: jest.fn().mockReturnValue(of(['POS-58 Balcao'])),
    } as unknown as SellerPrintingService;

    await TestBed.configureTestingModule({
      imports: [SellerPrintingPageComponent],
      providers: [
        provideRouter([]),
        { provide: SellerPrintingService, useValue: printingServiceMock },
        { provide: AdminStoreSessionService, useValue: { session: () => null, isAdminMode: () => false } },
      ],
    }).compileComponents();
  });

  it('renders the printing configuration page', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Impressao');
    expect(fixture.nativeElement.textContent).toContain('Preset da impressora');
    expect(fixture.nativeElement.textContent).toContain('POS-58');
  });

  it('explains that the configuration is saved for the current store and highlights the platform recommendations', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;

    expect(text).toContain('configuracao da impressora da loja atual');
    expect(text).toContain('Android');
    expect(text).toContain('Bluetooth preferencial');
    expect(text).toContain('iPhone, iPad e Android no app');
    expect(text).toContain('Wi-Fi direto do aparelho');
    expect(text).toContain('local-agent');
  });

  it('warns that browser print is manual outside kiosk or silent print', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('kiosk');
    expect(fixture.nativeElement.textContent).toContain('silent print');
    expect(fixture.nativeElement.textContent).toContain('manual/interativo');
  });

  it('spells out the final operational rules for store, platform and accepted-order printing', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;

    expect(text).toContain('loja atual do dashboard');
    expect(text).toContain('58mm sem guilhotina');
    expect(text).toContain('iPhone, iPad e Android no app imprimem direto por Wi-Fi');
    expect(text).toContain('Ao aceitar um pedido, a impressao automatica usa esta configuracao atual da loja');
  });

  it('highlights local-agent as the preferred desktop automatic mode', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;

    expect(text).toContain('modo desktop automatico preferencial');
    expect(text).toContain('Agente local detectado');
    expect(text).toContain('Windows, Linux e macOS');
  });

  it('has form controls for connection, paper, and copies', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const selects = fixture.nativeElement.querySelectorAll('select');
    expect(selects.length).toBeGreaterThanOrEqual(3);
  });

  it('has test print button and auto-saves on change', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Imprimir teste');
    fixture.componentInstance.updateCopies(2);
    const service = TestBed.inject(SellerPrintingService);
    expect(service.config().copies).toBe(2);
  });

  it('shows toggle options for kitchen, counter and customer copies', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Via cozinha');
    expect(fixture.nativeElement.textContent).toContain('Via balcao');
    expect(fixture.nativeElement.textContent).toContain('Via cliente');
  });

  it('shows footer text input', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const textarea = fixture.nativeElement.querySelector('textarea');
    expect(textarea).toBeTruthy();
  });

  it('leaves auto cut as a free store setting on 58mm paper', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updatePaperWidth('58mm');
    fixture.componentInstance.updateFlag('autoCut', true);

    expect(fixture.componentInstance.form().autoCut).toBe(true);

    fixture.componentInstance.updateFlag('autoCut', false);

    expect(fixture.componentInstance.form().autoCut).toBe(false);
  });

  it('keeps auto cut enabled when the store switches to 80mm paper', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateFlag('autoCut', true);
    fixture.componentInstance.updatePaperWidth('80mm');

    expect(fixture.componentInstance.form().autoCut).toBe(true);
    expect(fixture.componentInstance.form().paperWidth).toBe('80mm');
  });

  it('never disables the auto cut checkbox in the template', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const boxes = Array.from(
      fixture.nativeElement.querySelectorAll('input[type=checkbox]'),
    ) as HTMLInputElement[];

    expect(boxes.length).toBeGreaterThan(0);
    expect(boxes.every((box) => !box.disabled)).toBe(true);
  });

  it('renders a listbox for explicit printer selection with catalog and installed groups', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const select = fixture.nativeElement.querySelector('select.printer-select');
    expect(select).not.toBeNull();

    const groups = select.querySelectorAll('optgroup');
    expect(groups.length).toBe(2);

    expect(select.textContent).toContain('Generica 58mm USB');
    expect(select.textContent).toContain('POS-58 USB');
  });

  it('applies a catalog selection to the form and persists it', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.selectCatalogPrinter('generic-pos-58-usb');

    expect(fixture.componentInstance.form().printerName).toBe('Generica 58mm USB');
    expect(fixture.componentInstance.form().connectionType).toBe('local-agent');
    expect(fixture.componentInstance.form().paperWidth).toBe('58mm');
    expect(fixture.componentInstance.form().adapterId).toBe('local-agent');
    expect(fixture.componentInstance.form().presetId).toBe('generic-pos-58-usb');
    // The catalog implies the transport: it must not be pinned for the other devices.
    expect(fixture.componentInstance.form().connectionTypeExplicit).toBe(false);

    const service = TestBed.inject(SellerPrintingService);
    expect(service.saveConfig).toHaveBeenCalled();
  });

  it('marks the transport as chosen only when the seller changes the connection', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateConnectionType('wifi');

    expect(fixture.componentInstance.form().connectionType).toBe('wifi');
    expect(fixture.componentInstance.form().connectionTypeExplicit).toBe(true);
    expect(fixture.componentInstance.form().adapterId).toBe('wifi-escpos');
  });

  it('applies a preset without pinning its transport and derives the adapter from it', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateConnectionType('wifi');
    fixture.componentInstance.applyPreset({
      id: 'preset-pos58',
      name: 'POS-58 Balcao',
      manufacturer: 'Generica',
      connectionType: 'android-bluetooth',
      paperWidth: '58mm',
      commandSet: 'esc-pos',
      // The server's hint; the transport is what the page must follow.
      adapterId: 'wifi-escpos',
      description: 'POS-58',
      isActive: true,
    });

    expect(fixture.componentInstance.form().connectionType).toBe('android-bluetooth');
    expect(fixture.componentInstance.form().connectionTypeExplicit).toBe(false);
    expect(fixture.componentInstance.form().adapterId).toBe('escpos-bluetooth');
  });

  it('ignores unknown catalog selections', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const before = { ...fixture.componentInstance.form() };
    fixture.componentInstance.selectCatalogPrinter('does-not-exist');

    expect(fixture.componentInstance.form()).toEqual(before);
  });

  it('edits and persists the store name printed in the receipt header', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateStoreName('  Pizzaria do Ze  ');

    // The form keeps what was typed; the service trims and caps it on save.
    expect(fixture.componentInstance.form().storeName).toBe('  Pizzaria do Ze  ');
    expect(TestBed.inject(SellerPrintingService).saveConfig).toHaveBeenCalled();
  });

  it('exposes Wi-Fi address and port only for the Wi-Fi connection', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('input[placeholder="192.168.0.100"]')).toBeNull();

    fixture.componentInstance.updateConnectionType('wifi');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('input[placeholder="192.168.0.100"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('input[placeholder="9100"]')).not.toBeNull();
  });

  it('rejects out-of-range Wi-Fi ports and keeps the previous value', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateWifiPort(9100);
    fixture.componentInstance.updateWifiPort(70000);

    expect(fixture.componentInstance.form().wifiPort).toBe(9100);

    fixture.componentInstance.updateWifiPort('515');

    expect(fixture.componentInstance.form().wifiPort).toBe(515);
  });

  it('renders a receipt content section with the five optional lines and the price layout', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;

    expect(text).toContain('Conteudo do cupom');
    expect(text).toContain('Telefone do cliente');
    expect(text).toContain('Nome do entregador');
    expect(text).toContain('Endereco de entrega');
    expect(text).toContain('Observacao do pedido');
    expect(text).toContain('Adicionais e opcoes dos itens');
    expect(text).toContain('Preco dos itens');
  });

  it('persists the item price layout choice', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateItemPriceLayout('two-lines');

    expect(fixture.componentInstance.form().itemPriceLayout).toBe('two-lines');
    expect(TestBed.inject(SellerPrintingService).saveConfig).toHaveBeenCalled();
  });

  it('mirrors the configured paper width in the preview column count and width', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.previewHint()).toContain('32 colunas');

    fixture.componentInstance.updatePaperWidth('80mm');
    fixture.detectChanges();

    expect(fixture.componentInstance.previewHint()).toContain('48 colunas');
    expect(fixture.nativeElement.querySelector('.receipt').classList).toContain('wide');
  });

  it('does not save a half-typed Wi-Fi address the server would answer with 400', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateConnectionType('wifi');
    const saveConfig = TestBed.inject(SellerPrintingService).saveConfig as jest.Mock;
    saveConfig.mockClear();

    // Typing "192.168.0.100" passes through incomplete states the server rejects as 400.
    fixture.componentInstance.updateWifiIpAddress('192.168.0.');
    fixture.componentInstance.updateWifiIpAddress('192.168.0.1.');

    expect(saveConfig).not.toHaveBeenCalled();
    // The typed text stays on screen: the seller is not fighting the field while typing.
    expect(fixture.componentInstance.form().wifiIpAddress).toBe('192.168.0.1.');

    fixture.componentInstance.updateWifiIpAddress('192.168.0.100');

    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0][0].wifiIpAddress).toBe('192.168.0.100');
  });

  it('saves an emptied Wi-Fi address so the seller can clear a mistyped one', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateConnectionType('wifi');
    const saveConfig = TestBed.inject(SellerPrintingService).saveConfig as jest.Mock;
    saveConfig.mockClear();

    fixture.componentInstance.updateWifiIpAddress('');

    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.form().wifiIpAddress).toBe('');
  });

  it('flags an address outside the store LAN instead of sending it', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateConnectionType('wifi');
    fixture.componentInstance.updateWifiIpAddress('8.8.8.8');
    fixture.detectChanges();

    expect(fixture.componentInstance.wifiIpInvalid()).toBe(true);

    const input = fixture.nativeElement.querySelector('input[placeholder="192.168.0.100"]') as HTMLInputElement;
    expect(input.classList).toContain('is-invalid');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(fixture.nativeElement.textContent).toContain('Este valor ainda nao foi salvo');

    fixture.componentInstance.updateWifiIpAddress('192.168.0.100');
    fixture.detectChanges();

    expect(fixture.componentInstance.wifiIpInvalid()).toBe(false);
    expect(input.classList).not.toContain('is-invalid');
  });

  it('shows a sync failure banner when the server rejects the configuration', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    (TestBed.inject(SellerPrintingService).saveError as ReturnType<typeof signal>).set(
      'Configuracao salva neste dispositivo, mas nao sincronizada com o servidor.',
    );
    fixture.detectChanges();

    const banner = fixture.nativeElement.querySelector('[role="alert"]') as HTMLElement;
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain('Configuracao nao sincronizada com o servidor');
    expect(banner.textContent).toContain('salva neste dispositivo');
  });
});
