import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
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
        deliveryMode: 'browser',
        footerText: 'Obrigado pela preferencia.',
        savedMacAddress: '',
        adapterId: 'local-agent',
        logoUrl: '',
      }),
      lastResult: signal(null),
      saveError: signal<string | null>(null),
      loadingPresets: signal(false),
      agentHealth: signal({ available: true, mode: 'local-agent', printers: ['POS-58 Balcao'], message: 'Agente local detectado.' }),
      agentStatus: signal(null),
      agentPairingCode: signal(null),
      agentBusy: signal(false),
      agentError: signal<string | null>(null),
      agentAttention: signal([]),
      agentAttentionFailed: signal(false),
      agentReprintingCursor: signal<number | null>(null),
      agentReprintNotice: signal<string | null>(null),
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
      loadAgentStatus: jest.fn().mockResolvedValue(undefined),
      issueAgentPairingCode: jest.fn().mockResolvedValue(null),
      unpairAgent: jest.fn().mockResolvedValue(false),
      loadAgentAttentionJobs: jest.fn().mockResolvedValue(undefined),
      reprintAgentJob: jest.fn().mockResolvedValue(true),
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

  afterEach(() => {
    // The autosave tests install fake timers; leaving them on would freeze the next fixture.
    jest.useRealTimers();
  });

  it('connects when the seller taps the paired printer name', async () => {
    Object.defineProperty(printingServiceMock, 'isCapacitorAndroid', { value: true, configurable: true });
    printingServiceMock.bluetoothState.set({ status: 'disconnected', devices: [{ name: 'Impressora Bluetooth', address: 'AA:BB:CC:DD:EE:FF', paired: true }], connectedDevice: null, lastError: null });
    const fixture = await openPage();
    fixture.componentInstance.updateConnectionType('android-bluetooth');
    fixture.detectChanges();
    const nameButton = fixture.nativeElement.querySelector('.device-name') as HTMLButtonElement;
    expect(nameButton).not.toBeNull();
    nameButton.click();
    await fixture.whenStable();
    expect(printingServiceMock.connectToPrinter).toHaveBeenCalledWith('AA:BB:CC:DD:EE:FF');
  });

  it('shows the selected printer after the phone agent releases the socket', async () => {
    Object.defineProperty(printingServiceMock, 'isCapacitorAndroid', { value: true, configurable: true });
    printingServiceMock.bluetoothState.set({ status: 'disconnected', devices: [{ name: 'KA-1445', address: 'AA:BB:CC:DD:EE:FF', paired: true }], connectedDevice: null, lastError: null });
    const fixture = await openPage();
    fixture.componentInstance.updateConnectionType('android-bluetooth');
    fixture.componentInstance.updateDeliveryMode('server-agent');
    await fixture.componentInstance.connectDevice('AA:BB:CC:DD:EE:FF');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.device-card').textContent).toContain('Selecionada');
    expect(printingServiceMock.disconnectPrinter).toHaveBeenCalled();
  });

  it('shows connection progress only on the target printer and clears it after failure', async () => {
    Object.defineProperty(printingServiceMock, 'isCapacitorAndroid', { value: true, configurable: true });
    printingServiceMock.bluetoothState.set({ status: 'disconnected', devices: [
      { name: 'Primeira', address: 'AA:BB:CC:DD:EE:01', paired: true },
      { name: 'Segunda', address: 'AA:BB:CC:DD:EE:02', paired: true },
    ], connectedDevice: null, lastError: null });
    let rejectConnection!: (error: Error) => void;
    (printingServiceMock.connectToPrinter as jest.Mock).mockImplementation(() => new Promise((_, reject) => { rejectConnection = reject; }));
    const fixture = await openPage();
    fixture.componentInstance.updateConnectionType('android-bluetooth');
    const pending = fixture.componentInstance.connectDevice('AA:BB:CC:DD:EE:01');
    fixture.detectChanges();
    const cards = fixture.nativeElement.querySelectorAll('.device-card');
    expect(cards[0].textContent).toContain('Conectando');
    expect(cards[1].textContent).not.toContain('Conectando');
    rejectConnection(new Error('Falha Bluetooth'));
    await pending;
    fixture.detectChanges();
    expect(cards[0].textContent).not.toContain('Conectando');
    expect(fixture.nativeElement.textContent).toContain('Falha Bluetooth');
  });

  it('persists the connected Bluetooth address together with pending form edits', async () => {
    const fixture = await openPage();
    jest.useFakeTimers();
    const save = printingServiceMock.saveConfig as jest.Mock;
    save.mockClear();
    fixture.componentInstance.updateFooter('Novo rodape');

    await fixture.componentInstance.connectDevice('AA:BB:CC:DD:EE:FF');

    expect(fixture.componentInstance.form().savedMacAddress).toBe('AA:BB:CC:DD:EE:FF');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]).toEqual(expect.objectContaining({
      savedMacAddress: 'AA:BB:CC:DD:EE:FF', footerText: 'Novo rodape',
    }));
    jest.advanceTimersByTime(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('queues the connected address behind an ongoing save', async () => {
    const fixture = await openPage();
    const save = printingServiceMock.saveConfig as jest.Mock;
    save.mockClear();
    let finishFirst!: (saved: boolean) => void;
    save.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finishFirst = resolve; }));
    fixture.componentInstance.updateCopies(2);
    await fixture.componentInstance.connectDevice('AA:BB:CC:DD:EE:FF');
    expect(save).toHaveBeenCalledTimes(1);
    finishFirst(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][0]).toEqual(expect.objectContaining({
      savedMacAddress: 'AA:BB:CC:DD:EE:FF', copies: 2,
    }));
  });

  it('releases the Bluetooth connection after selecting a printer for the phone agent', async () => {
    const fixture = await openPage();
    fixture.componentInstance.updateConnectionType('android-bluetooth');
    fixture.componentInstance.updateDeliveryMode('server-agent');
    expect(fixture.componentInstance.form().connectionType).toBe('android-bluetooth');
    await fixture.componentInstance.connectDevice('AA:BB:CC:DD:EE:FF');
    expect(printingServiceMock.disconnectPrinter).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.form().savedMacAddress).toBe('AA:BB:CC:DD:EE:FF');
  });

  it('does not save an address when Bluetooth connection fails', async () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();
    const save = printingServiceMock.saveConfig as jest.Mock;
    save.mockClear();
    (printingServiceMock.connectToPrinter as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    await expect(fixture.componentInstance.connectDevice('AA:BB:CC:DD:EE:FF')).resolves.toBeUndefined();
    expect(fixture.componentInstance.lastResult()).toEqual(expect.objectContaining({ ok: false, message: 'offline' }));
    expect(fixture.componentInstance.form().savedMacAddress).toBe('');
    expect(save).not.toHaveBeenCalled();
  });

  it('reports a failed disconnect without saving the selected address', async () => {
    const fixture = await openPage();
    fixture.componentInstance.updateConnectionType('android-bluetooth');
    fixture.componentInstance.updateDeliveryMode('server-agent');
    (printingServiceMock.saveConfig as jest.Mock).mockClear();
    (printingServiceMock.disconnectPrinter as jest.Mock).mockRejectedValueOnce(new Error('socket ocupado'));
    await expect(fixture.componentInstance.connectDevice('AA:BB:CC:DD:EE:FF')).resolves.toBeUndefined();
    expect(fixture.componentInstance.form().savedMacAddress).toBe('');
    expect(fixture.componentInstance.lastResult()).toEqual(expect.objectContaining({ ok: false, message: 'socket ocupado' }));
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

  it('states that auto cut is off by default and that the ticket still ends with a margin', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(fixture.componentInstance.form().autoCut).toBe(false);
    expect(text).toContain('Corte automatico (guilhotina)');
    expect(text).toContain('Corte desligado (padrao)');
  });

  it('says the browser transport cannot cut the paper when auto cut is on', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateConnectionType('browser-print');
    fixture.componentInstance.updateFlag('autoCut', true);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('A impressao pelo navegador nao corta o papel.');
    expect(text).toContain('margem de papel');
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

  /**
   * The page persists on its own, and `ngOnInit` re-reads the stored config asynchronously. Angular
   * does not track that init promise, so `whenStable` alone can resolve while the late merge is
   * still pending. Waiting for its last step (`loadAgentStatus`) matters: a save issued before the
   * merge would be followed by the init persisting the edited snapshot itself.
   */
  async function openPage(): Promise<ComponentFixture<SellerPrintingPageComponent>> {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();
    const loadAgentStatus = TestBed.inject(SellerPrintingService).loadAgentStatus as jest.Mock;
    for (let i = 0; i < 20 && loadAgentStatus.mock.calls.length === 0; i += 1) {
      await Promise.resolve();
    }
    await settlePromises();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  function saveConfigMock(): jest.Mock {
    return TestBed.inject(SellerPrintingService).saveConfig as jest.Mock;
  }

  /** Runs the reactions of already-resolved promises without moving the fake clock. */
  async function settlePromises(): Promise<void> {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  }

  it('persists the store name in the receipt header after the typing pause', async () => {
    const fixture = await openPage();
    jest.useFakeTimers();
    const saveConfig = saveConfigMock();
    saveConfig.mockClear();

    fixture.componentInstance.updateStoreName('  Pizzaria do Ze  ');

    // The form keeps what was typed; the service trims and caps it on save.
    expect(fixture.componentInstance.form().storeName).toBe('  Pizzaria do Ze  ');
    expect(saveConfig).not.toHaveBeenCalled();

    jest.advanceTimersByTime(700);

    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0][0].storeName).toBe('  Pizzaria do Ze  ');
  });

  it('treats re-typing inside the pause as one edit, not one PUT per keystroke', async () => {
    const fixture = await openPage();
    jest.useFakeTimers();
    const saveConfig = saveConfigMock();
    saveConfig.mockClear();

    fixture.componentInstance.updateStoreName('Pizzaria');
    jest.advanceTimersByTime(400);
    fixture.componentInstance.updateStoreName('Pizzaria do Ze');
    jest.advanceTimersByTime(400);

    expect(saveConfig).not.toHaveBeenCalled();

    jest.advanceTimersByTime(300);

    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0][0].storeName).toBe('Pizzaria do Ze');
  });

  it('saves one snapshot when the seller moves between the free-text fields', async () => {
    const fixture = await openPage();
    jest.useFakeTimers();
    const saveConfig = saveConfigMock();
    saveConfig.mockClear();

    fixture.componentInstance.updatePrinterName('POS-80 Balcao');
    fixture.componentInstance.updateFooter('Obrigado e volte sempre!');
    fixture.componentInstance.updateStoreName('Pizzaria do Ze');

    jest.advanceTimersByTime(700);

    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        printerName: 'POS-80 Balcao',
        footerText: 'Obrigado e volte sempre!',
        storeName: 'Pizzaria do Ze',
      }),
    );
  });

  it('cancels the pending text save when a discrete control saves right away', async () => {
    const fixture = await openPage();
    jest.useFakeTimers();
    const saveConfig = saveConfigMock();
    saveConfig.mockClear();

    fixture.componentInstance.updateStoreName('Pizzaria Nova');
    fixture.componentInstance.updateCopies(2);

    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0][0]).toEqual(
      expect.objectContaining({ storeName: 'Pizzaria Nova', copies: 2 }),
    );

    jest.advanceTimersByTime(700);

    // The debounce was cancelled: the newest form already went out with the immediate save.
    expect(saveConfig).toHaveBeenCalledTimes(1);
  });

  it('keeps a change made while the stored configuration is still loading', async () => {
    const printing = TestBed.inject(SellerPrintingService);
    let finishLoading: () => void = () => undefined;
    (printing.loadStoreConfig as jest.Mock).mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        finishLoading = resolve;
      }),
    );
    const saveConfig = saveConfigMock();
    saveConfig.mockClear();

    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    // The seller changes a setting before the server answers.
    fixture.componentInstance.updateCopies(4);

    // The stored configuration arrives late, still holding the value from before the edit.
    printing.config.set({ ...printing.config(), copies: 1, storeName: 'Pizzaria Antiga' });
    finishLoading();
    await fixture.whenStable();
    await settlePromises();

    // The late load must not undo the edit...
    expect(fixture.componentInstance.form().copies).toBe(4);
    // ...while the fields the seller did not touch still come from the stored configuration.
    expect(fixture.componentInstance.form().storeName).toBe('Pizzaria Antiga');
    // And the restored edit is what the last save carries, not the stale copy.
    expect(saveConfig.mock.calls.at(-1)![0]).toEqual(
      expect.objectContaining({ copies: 4, storeName: 'Pizzaria Antiga' }),
    );

    fixture.destroy();
  });

  it('sends the saves in edit order, so the newest value is the last one stored', async () => {
    const fixture = await openPage();
    const saveConfig = saveConfigMock();
    saveConfig.mockClear();

    const finishes: Array<(saved: boolean) => void> = [];
    saveConfig.mockImplementation((config) => {
      printingServiceMock.config.set(config);
      return new Promise<boolean>((resolve) => finishes.push(resolve));
    });

    fixture.componentInstance.updateCopies(2);
    fixture.componentInstance.updateFlag('autoPrint', false);

    // Serialized: the newer snapshot cannot leave while the older one is still on the wire, so the
    // server can never end up with the older value after the newer one.
    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0][0].copies).toBe(2);

    finishes[0](true);
    await settlePromises();

    expect(saveConfig).toHaveBeenCalledTimes(2);
    expect(saveConfig.mock.calls[1][0]).toEqual(expect.objectContaining({ copies: 2, autoPrint: false }));

    finishes[1](true);
    await settlePromises();
    fixture.detectChanges();

    expect(printingServiceMock.config().autoPrint).toBe(false);
    expect(fixture.componentInstance.saving()).toBe(false);
    fixture.destroy();
  });

  it('flushes the pending text save when the page is left mid-typing', async () => {
    const fixture = await openPage();
    jest.useFakeTimers();
    const saveConfig = saveConfigMock();
    saveConfig.mockClear();

    fixture.componentInstance.updateFooter('Novo rodape');
    expect(saveConfig).not.toHaveBeenCalled();

    fixture.destroy();

    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0][0].footerText).toBe('Novo rodape');

    jest.advanceTimersByTime(700);

    // No second save from a timer that should have been cleared with the page.
    expect(saveConfig).toHaveBeenCalledTimes(1);
  });

  it('shows the autosave status next to the page header', async () => {
    const fixture = await openPage();
    const pill = fixture.nativeElement.querySelector('.autosave-pill') as HTMLElement;

    expect(pill).not.toBeNull();
    expect(pill.getAttribute('role')).toBe('status');
    expect(pill.getAttribute('aria-live')).toBe('polite');
    // Before any confirmation the badge may only promise the mode, not claim a save happened.
    expect(pill.textContent).toContain('Salvamento automatico ativado');
  });

  it('reports saving and then the São Paulo time of the last sync', async () => {
    const fixture = await openPage();
    let finish: (saved: boolean) => void = () => undefined;
    saveConfigMock().mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
    );

    fixture.componentInstance.updateCopies(2);
    fixture.detectChanges();

    let pill = fixture.nativeElement.querySelector('.autosave-pill') as HTMLElement;
    expect(pill.getAttribute('data-tone')).toBe('saving');
    expect(pill.textContent).toContain('Salvando...');

    finish(true);
    await settlePromises();
    fixture.detectChanges();

    pill = fixture.nativeElement.querySelector('.autosave-pill') as HTMLElement;
    expect(pill.getAttribute('data-tone')).toBe('saved');
    expect(pill.textContent).toContain('Salvo automaticamente · ');
    expect(pill.textContent).toMatch(/\d{2}:\d{2}/);
  });

  it('keeps the badge in saving state until the newest in-flight save finishes', async () => {
    const fixture = await openPage();
    let finishFirst: (saved: boolean) => void = () => undefined;
    let finishSecond: (saved: boolean) => void = () => undefined;
    saveConfigMock()
      .mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          finishFirst = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          finishSecond = resolve;
        }),
      );

    fixture.componentInstance.updateCopies(2);
    fixture.componentInstance.updateFlag('autoPrint', false);
    fixture.detectChanges();

    // The first save succeeded, but the second one is still on the wire with a newer value.
    finishFirst(true);
    await settlePromises();
    fixture.detectChanges();

    let pill = fixture.nativeElement.querySelector('.autosave-pill') as HTMLElement;
    expect(pill.getAttribute('data-tone')).toBe('saving');

    finishSecond(true);
    await settlePromises();
    fixture.detectChanges();

    pill = fixture.nativeElement.querySelector('.autosave-pill') as HTMLElement;
    expect(pill.getAttribute('data-tone')).toBe('saved');
  });

  it('reports a rejected save instead of claiming the configuration is saved', async () => {
    const fixture = await openPage();
    saveConfigMock().mockRejectedValueOnce(new Error('offline'));

    fixture.componentInstance.updateCopies(2);
    await settlePromises();
    fixture.detectChanges();

    const pill = fixture.nativeElement.querySelector('.autosave-pill') as HTMLElement;
    expect(fixture.componentInstance.saving()).toBe(false);
    expect(pill.getAttribute('data-tone')).toBe('error');
    expect(pill.textContent).toContain('Falha ao salvar');
  });

  it('marks the badge as saved on this device only when the server rejects the config', async () => {
    const fixture = await openPage();

    (TestBed.inject(SellerPrintingService).saveError as ReturnType<typeof signal>).set(
      'Configuracao salva neste dispositivo, mas nao sincronizada com o servidor.',
    );
    fixture.detectChanges();

    const pill = fixture.nativeElement.querySelector('.autosave-pill') as HTMLElement;
    expect(pill.getAttribute('data-tone')).toBe('error');
    expect(pill.textContent).toContain('Salvo neste dispositivo');

    // The reason stays in the existing alert banner.
    const banner = fixture.nativeElement.querySelector('[role="alert"]') as HTMLElement;
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain('Configuracao nao sincronizada com o servidor');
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

  it('does not save a half-typed Wi-Fi address the server would answer with 400', async () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateConnectionType('wifi');
    // Writes are serialized: let the transport change settle before counting the next one.
    await settlePromises();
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

  it('saves an emptied Wi-Fi address so the seller can clear a mistyped one', async () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateConnectionType('wifi');
    // Writes are serialized: let the transport change settle before counting the next one.
    await settlePromises();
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

  it('still saves the other settings while the Wi-Fi address is half-typed', async () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateConnectionType('wifi');
    fixture.componentInstance.updateWifiIpAddress('192.168.0.100');
    // Writes are serialized: let both saves land before counting the next one.
    await settlePromises();

    const saveConfig = TestBed.inject(SellerPrintingService).saveConfig as jest.Mock;
    saveConfig.mockClear();

    // Mid-edit the address itself is not sendable...
    fixture.componentInstance.updateWifiIpAddress('192.168.0.');
    await settlePromises();
    expect(saveConfig).not.toHaveBeenCalled();

    // ...but the rest of the screen keeps saving, and the last complete address rides along so the
    // printer on the server is not blanked while the seller finishes typing.
    fixture.componentInstance.updateCopies(3);
    await settlePromises();

    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0][0]).toEqual(
      expect.objectContaining({ copies: 3, wifiIpAddress: '192.168.0.100' }),
    );
    // What the seller typed stays on screen, untouched.
    expect(fixture.componentInstance.form().wifiIpAddress).toBe('192.168.0.');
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

  it('saves the delivery mode as a store-level choice', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateDeliveryMode('server-agent');

    expect(fixture.componentInstance.form().deliveryMode).toBe('server-agent');
    const saveConfig = TestBed.inject(SellerPrintingService).saveConfig as jest.Mock;
    expect(saveConfig).toHaveBeenCalledWith(expect.objectContaining({ deliveryMode: 'server-agent' }));
  });

  it('offers the Android agent as the channel that prints with the panel closed', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;

    expect(text).toContain('Quem imprime o pedido aceito');
    expect(text).toContain('Celular Android pareado');
    expect(text).toContain('Agente Android');
    expect(text).toContain('sem precisar deste painel aberto');
  });

  it('warns that a server-agent store without auto print receives nothing', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateFlag('autoPrint', false);
    fixture.componentInstance.updateDeliveryMode('server-agent');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('A impressao automatica esta desligada');
  });

  it('labels auto print by the acceptance trigger, not by the order arrival', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const text: string = fixture.nativeElement.textContent;

    expect(text).toContain('Imprimir automaticamente ao aceitar o pedido');
    expect(text).not.toContain('ao chegar novo pedido');
  });

  it('warns that panel printing waits for the panel to open, and only on that channel', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateFlag('autoPrint', true);
    fixture.componentInstance.updateDeliveryMode('browser');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent)
      .toContain('com o painel fechado, os pedidos aceitos ficam na fila');

    fixture.componentInstance.updateDeliveryMode('server-agent');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent)
      .not.toContain('com o painel fechado, os pedidos aceitos ficam na fila');
  });

  it('shows the unpaired state with the code button', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const service = TestBed.inject(SellerPrintingService);
    (service.agentStatus as ReturnType<typeof signal>).set({
      paired: false, deviceName: null, platform: null, appVersion: null, lastSeenAtUtc: null, isOnline: false,
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Nenhum aparelho pareado');
    expect(text).toContain('Gerar codigo de pareamento');
    expect(text).not.toContain('Desconectar aparelho');
  });

  it('shows the paired phone and offers to unpair instead of issuing another code', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const service = TestBed.inject(SellerPrintingService);
    (service.agentStatus as ReturnType<typeof signal>).set({
      paired: true,
      deviceName: 'Celular da cozinha',
      platform: 'android',
      appVersion: '1.2.0',
      lastSeenAtUtc: '2026-11-30T18:00:00.000Z',
      isOnline: true,
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Celular da cozinha');
    expect(text).toContain('Online agora');
    expect(text).toContain('Desconectar aparelho');
    expect(text).not.toContain('Gerar codigo de pareamento');
  });

  it('shows the pairing code with its expiry in São Paulo time', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const service = TestBed.inject(SellerPrintingService);
    (service.agentPairingCode as ReturnType<typeof signal>).set({
      code: 'K7M2QP',
      expiresAtUtc: '2026-11-30T18:00:00.000Z',
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('K7M2QP');
    expect(text).toContain('Valido ate');
    // 18:00 UTC is 15:00 in São Paulo.
    expect(text).toContain('15:00');
  });

  it('issues a pairing code and stops watching once the page is destroyed', async () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const service = TestBed.inject(SellerPrintingService);
    (service.issueAgentPairingCode as jest.Mock).mockResolvedValue({
      code: 'ABC234',
      expiresAtUtc: '2026-11-30T18:00:00.000Z',
    });

    await fixture.componentInstance.requestPairingCode();

    expect(service.issueAgentPairingCode).toHaveBeenCalled();
    fixture.destroy();
  });

  it('points the seller to the screen that types the code on the Android phone', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const link = fixture.nativeElement.querySelector('a.agent-phone-link') as HTMLAnchorElement | null;

    expect(link?.getAttribute('href')).toBe('/app/impressao/celular');
    expect(link?.textContent).toContain('celular Android');
  });

  it('lists the tickets the phone could not print and reprints them on demand', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const service = TestBed.inject(SellerPrintingService);
    fixture.componentInstance.updateDeliveryMode('server-agent');
    (service.agentAttention as ReturnType<typeof signal>).set([
      {
        cursor: 41,
        orderId: '0b6f0c4c-1111-4a63-9a8f-2a4d3c3f9d10',
        orderCode: 'A1024',
        status: 'ambiguous',
        attemptCount: 1,
        lastError: 'Sem confirmacao do spooler',
        acceptedAtUtc: '2026-11-30T18:00:00.000Z',
        updatedAtUtc: '2026-11-30T18:01:00.000Z',
      },
    ]);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Cupons que o celular nao conseguiu imprimir');
    expect(text).toContain('Pedido A1024');
    expect(text).toContain('Sem confirmacao de impressao');
    expect(text).toContain('Sem confirmacao do spooler');

    const button = fixture.nativeElement.querySelector('button.agent-reprint-btn') as HTMLButtonElement | null;
    expect(button?.textContent).toContain('Reimprimir');

    button?.click();

    expect(service.reprintAgentJob).toHaveBeenCalledWith(41);
  });

  it('names a certain failure differently from an unknown outcome', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const base = {
      cursor: 41,
      orderId: '0b6f0c4c-1111-4a63-9a8f-2a4d3c3f9d10',
      orderCode: 'A1024',
      attemptCount: 1,
      lastError: null,
      acceptedAtUtc: '2026-11-30T18:00:00.000Z',
      updatedAtUtc: null,
    };

    expect(component.agentJobStatusLabel({ ...base, status: 'failed' })).toBe('Nao imprimiu');
    expect(component.agentJobStatusLabel({ ...base, status: 'ambiguous' })).toBe('Sem confirmacao de impressao');
    // Falls back to the acceptance instant when the phone never touched the job.
    expect(component.agentJobWhenLabel({ ...base, status: 'failed' })).toContain('15:00');
  });

  it('keeps the ticket list hidden outside the phone channel', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const service = TestBed.inject(SellerPrintingService);
    (service.agentAttention as ReturnType<typeof signal>).set([
      {
        cursor: 41,
        orderId: '0b6f0c4c-1111-4a63-9a8f-2a4d3c3f9d10',
        orderCode: 'A1024',
        status: 'failed',
        attemptCount: 1,
        lastError: null,
        acceptedAtUtc: '2026-11-30T18:00:00.000Z',
        updatedAtUtc: null,
      },
    ]);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('Cupons que o celular nao conseguiu imprimir');
  });

  it('says so when the failed-ticket list could not be read', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const service = TestBed.inject(SellerPrintingService);
    fixture.componentInstance.updateDeliveryMode('server-agent');
    (service.agentAttentionFailed as ReturnType<typeof signal>).set(true);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Nao foi possivel ler os cupons que o celular nao imprimiu');
  });

  it('asks for the failed tickets only on the phone channel', async () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const service = TestBed.inject(SellerPrintingService);
    (service.loadAgentAttentionJobs as jest.Mock).mockClear();

    fixture.componentInstance.updateDeliveryMode('browser');
    expect(service.loadAgentAttentionJobs).not.toHaveBeenCalled();

    fixture.componentInstance.updateDeliveryMode('server-agent');
    expect(service.loadAgentAttentionJobs).toHaveBeenCalledTimes(1);
  });

  it('switches the connection to Wi-Fi when the phone channel is chosen', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    // The mock stores a local-agent printer; the phone agent only prints over the store LAN.
    expect(fixture.componentInstance.form().connectionType).toBe('local-agent');

    fixture.componentInstance.updateDeliveryMode('server-agent');

    const config = fixture.componentInstance.form();
    expect(config.deliveryMode).toBe('server-agent');
    expect(config.connectionType).toBe('wifi');
    expect(config.connectionTypeExplicit).toBe(true);
    expect(config.adapterId).toBe('wifi-escpos');
    const saveConfig = TestBed.inject(SellerPrintingService).saveConfig as jest.Mock;
    expect(saveConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({ deliveryMode: 'server-agent', connectionType: 'wifi' }),
    );
  });

  it('sends accepted orders back to the panel when a transport the phone cannot drive is chosen', async () => {
    const fixture = await openPage();

    fixture.componentInstance.updateDeliveryMode('server-agent');
    fixture.componentInstance.updateConnectionType('local-agent');
    // Writes are serialized: the transport change above is the newest snapshot, so wait for the
    // queue to reach the wire before checking what was sent last.
    await settlePromises();

    const config = fixture.componentInstance.form();
    expect(config.connectionType).toBe('local-agent');
    expect(config.deliveryMode).toBe('browser');
    const saveConfig = TestBed.inject(SellerPrintingService).saveConfig as jest.Mock;
    expect(saveConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectionType: 'local-agent', deliveryMode: 'browser' }),
    );
  });

  it('keeps the phone channel when the transport chosen is Wi-Fi', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateDeliveryMode('server-agent');
    fixture.componentInstance.updateConnectionType('wifi');

    expect(fixture.componentInstance.form().deliveryMode).toBe('server-agent');
    expect(fixture.componentInstance.form().connectionType).toBe('wifi');
  });

  it('keeps the phone channel when the transport chosen is Bluetooth', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateDeliveryMode('server-agent');
    fixture.componentInstance.updateConnectionType('android-bluetooth');

    expect(fixture.componentInstance.form().deliveryMode).toBe('server-agent');
    expect(fixture.componentInstance.form().connectionType).toBe('android-bluetooth');
    expect(fixture.componentInstance.form().adapterId).toBe('escpos-bluetooth');
  });

  it('pins Wi-Fi when the phone channel is chosen over a transport it cannot drive', () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.updateConnectionType('local-agent');
    fixture.componentInstance.updateDeliveryMode('server-agent');

    expect(fixture.componentInstance.form().connectionType).toBe('wifi');
    expect(fixture.componentInstance.form().deliveryMode).toBe('server-agent');
  });

  it('fixes a stored phone-channel row that still points at a non-Wi-Fi printer', async () => {
    const service = TestBed.inject(SellerPrintingService);
    service.config.update((config) => ({
      ...config,
      deliveryMode: 'server-agent',
      connectionType: 'browser-print',
      connectionTypeExplicit: false,
      adapterId: 'browser-print',
    }));

    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    await fixture.componentInstance.ngOnInit();

    expect(fixture.componentInstance.form().connectionType).toBe('wifi');
    const saveConfig = service.saveConfig as jest.Mock;
    expect(saveConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({ deliveryMode: 'server-agent', connectionType: 'wifi' }),
    );
  });

  it('re-reads the ticket list after a reprint so a printed row disappears', async () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const service = TestBed.inject(SellerPrintingService);
    fixture.componentInstance.updateDeliveryMode('server-agent');
    (service.loadAgentAttentionJobs as jest.Mock).mockClear();

    const queued = await fixture.componentInstance.reprintAgentJob(41);

    expect(queued).toBe(true);
    expect(service.reprintAgentJob).toHaveBeenCalledWith(41);
    expect(service.loadAgentAttentionJobs).toHaveBeenCalledTimes(1);
  });

  it('re-reads the ticket list even when the server refuses the duplicate', async () => {
    const fixture = TestBed.createComponent(SellerPrintingPageComponent);
    fixture.detectChanges();

    const service = TestBed.inject(SellerPrintingService);
    fixture.componentInstance.updateDeliveryMode('server-agent');
    (service.reprintAgentJob as jest.Mock).mockResolvedValue(false);
    (service.loadAgentAttentionJobs as jest.Mock).mockClear();

    const queued = await fixture.componentInstance.reprintAgentJob(41);

    expect(queued).toBe(false);
    expect(service.loadAgentAttentionJobs).toHaveBeenCalledTimes(1);
  });
});
