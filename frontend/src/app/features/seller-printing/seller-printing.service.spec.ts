import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Observable, throwError, of } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import { SKIP_GLOBAL_ERROR_TOAST } from '../../core/interceptors/server-access.context';
import { OrderService } from '../../core/services/order.service';
import { FulfillmentType } from '../../shared/enums/fulfillment-type.enum';
import { OrderStatus } from '../../shared/enums/order-status.enum';
import { PaymentMethod } from '../../shared/enums/payment-method.enum';
import { SellerPrintingService } from './seller-printing.service';
import { PrinterAdapterRegistry } from './printer-adapter-registry';

describe('SellerPrintingService', () => {
  let apiServiceMock: { get: jest.Mock; put: jest.Mock; post: jest.Mock; delete: jest.Mock };
  let orderServiceMock: { getStoreOrder: jest.Mock };
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('urbeat:local-agent-token', 'test-local-token');
    apiServiceMock = {
      get: jest.fn().mockReturnValue(of([])),
      put: jest.fn().mockReturnValue(of({})),
      post: jest.fn().mockReturnValue(of({})),
      delete: jest.fn().mockReturnValue(of(undefined)),
    };
    orderServiceMock = { getStoreOrder: jest.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ApiService, useValue: apiServiceMock },
        { provide: OrderService, useValue: orderServiceMock },
      ],
    });
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTesting.verify();
  });

  const flushMicrotasks = async (): Promise<void> => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  };

  it('loads default config from localStorage fallback', () => {
    const service = TestBed.inject(SellerPrintingService);
    expect(service.config().adapterId).toBe('escpos-bluetooth');
    expect(service.config().copies).toBe(1);
    expect(service.config().footerText).toContain('Obrigado');
  });

  it('saves config to localStorage', () => {
    const service = TestBed.inject(SellerPrintingService);
    service.saveConfig({ ...service.config(), copies: 3, footerText: 'Volte sempre' });

    const raw = localStorage.getItem('urbeat:seller-printing-config');
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!);
    expect(parsed.copies).toBe(3);
    expect(parsed.footerText).toBe('Volte sempre');
  });

  it('normalizes copies to range 1-5', () => {
    const service = TestBed.inject(SellerPrintingService);
    service.saveConfig({ ...service.config(), copies: 10 });
    expect(service.config().copies).toBe(5);
    service.saveConfig({ ...service.config(), copies: 0 });
    expect(service.config().copies).toBe(1);
  });

  it('truncates footer text to 120 chars', () => {
    const service = TestBed.inject(SellerPrintingService);
    const long = 'x'.repeat(200);
    service.saveConfig({ ...service.config(), footerText: long });
    expect(service.config().footerText.length).toBeLessThanOrEqual(120);
  });

  it('registry provides mock adapter as fallback', () => {
    const service = TestBed.inject(SellerPrintingService);
    expect(service.config().adapterId).toBeTruthy();
  });

  it('prefers local-agent for desktop POS-58 setup and honours the store autoCut choice', async () => {
    apiServiceMock.get.mockImplementation((url: string) => {
      if (url === '/api/printer-config/store') {
        return of({
          printerPresetId: 'preset-pos58',
          printerName: 'POS-58 Balcao',
          copies: 1,
          autoCut: true,
          autoPrint: true,
          printKitchenCopy: true,
          printCounterCopy: true,
          printCustomerReceipt: false,
          printLogo: false,
          highlightOrderNumber: true,
          footerText: 'Obrigado',
        });
      }

      if (url === '/api/printer-config/presets') {
        return of([
          {
            id: 'preset-pos58',
            name: 'POS-58 Balcao',
            manufacturer: 'Generica',
            connectionType: 'local-agent',
            paperWidth: '58mm',
            commandSet: 'esc-pos',
            adapterId: 'local-agent',
            description: 'Modo desktop automatico via agente local',
            isActive: true,
          },
        ]);
      }

      return of([]);
    });

    const service = TestBed.inject(SellerPrintingService);

    await service.loadPresets();
    await service.loadStoreConfig();

    expect(service.config().connectionType).toBe('local-agent');
    expect(service.config().paperWidth).toBe('58mm');
    // Auto cut is a store decision now: 58mm no longer overrides what the seller saved.
    expect(service.config().autoCut).toBe(true);
    expect(service.config().adapterId).toBe('local-agent');
  });

  it('falls back to local config when store config is unavailable', async () => {
    apiServiceMock.get.mockImplementation((url: string) => {
      if (url === '/api/printer-config/store') {
        return throwError(() => new Error('offline'));
      }

      return of([]);
    });

    localStorage.setItem('urbeat:seller-printing-config', JSON.stringify({
      connectionType: 'local-agent',
      paperWidth: '58mm',
      autoCut: true,
      printerName: 'POS-58 Loja',
    }));

    const service = TestBed.inject(SellerPrintingService);
    await service.loadStoreConfig();

    expect(service.config().connectionType).toBe('local-agent');
    // The local config is the source of truth while the server is unreachable, autoCut included.
    expect(service.config().autoCut).toBe(true);
  });

  it('sends the whole receipt configuration to the store endpoint', async () => {
    const service = TestBed.inject(SellerPrintingService);
    service.saveConfig({
      ...service.config(),
      connectionType: 'wifi',
      // What `updateConnectionType` sets when the seller picks the transport on this device.
      connectionTypeExplicit: true,
      wifiIpAddress: '192.168.1.42',
      wifiPort: 9101,
      storeName: 'Pizzaria do Ze',
      printPhoneNumber: false,
      printAddress: false,
      printOrderNotes: false,
      printDeliveryDriver: false,
      printItemOptions: false,
      itemPriceLayout: 'two-lines',
      paperWidth: '80mm',
      deliveryMode: 'server-agent',
    });
    await flushMicrotasks();

    const payload = apiServiceMock.put.mock.calls[0][1] as Record<string, unknown>;

    expect(payload).toMatchObject({
      connectionType: 'wifi',
      wifiIpAddress: '192.168.1.42',
      wifiPort: 9101,
      paperWidth: '80mm',
      deliveryMode: 'server-agent',
      printPhoneNumber: false,
      printAddress: false,
      printOrderNotes: false,
      printDeliveryDriver: false,
      printItemOptions: false,
      itemPriceLayout: 'two-lines',
    });
  });

  it('treats a store row without a delivery mode as the browser queue', async () => {
    apiServiceMock.get.mockImplementation((url: string) => {
      if (url === '/api/printer-config/store') {
        // Rows written before the channel existed have no field at all.
        return of({ printerPresetId: null, printerName: 'POS-58', connectionType: 'wifi', paperWidth: '58mm' });
      }
      return of([]);
    });

    const service = TestBed.inject(SellerPrintingService);
    await service.loadStoreConfig();

    expect(service.config().deliveryMode).toBe('browser');
  });

  it('lets the saved connection type win over the preset so one preset serves several devices', async () => {
    apiServiceMock.get.mockImplementation((url: string) => {
      if (url === '/api/printer-config/store') {
        return of({
          printerPresetId: 'preset-pos58',
          printerName: 'POS-58 Balcao',
          connectionType: 'wifi',
          wifiIpAddress: '192.168.0.50',
        });
      }

      if (url === '/api/printer-config/presets') {
        return of([{
          id: 'preset-pos58',
          name: 'POS-58 Balcao',
          manufacturer: 'Generica',
          connectionType: 'android-bluetooth',
          paperWidth: '58mm',
          commandSet: 'esc-pos',
          adapterId: 'escpos-bluetooth',
          description: 'POS-58',
          isActive: true,
        }]);
      }

      return of([]);
    });

    const service = TestBed.inject(SellerPrintingService);
    await service.loadPresets();
    await service.loadStoreConfig();

    expect(service.config().connectionType).toBe('wifi');
    expect(service.config().adapterId).toBe('wifi-escpos');
  });

  it('derives the connection type from the preset when the store row predates the field', async () => {
    apiServiceMock.get.mockImplementation((url: string) => {
      if (url === '/api/printer-config/store') {
        return of({ printerPresetId: 'preset-pos58', printerName: 'POS-58 Balcao', connectionType: null });
      }

      if (url === '/api/printer-config/presets') {
        return of([{
          id: 'preset-pos58',
          name: 'POS-58 Balcao',
          manufacturer: 'Generica',
          connectionType: 'android-bluetooth',
          paperWidth: '58mm',
          commandSet: 'esc-pos',
          adapterId: 'escpos-bluetooth',
          description: 'POS-58',
          isActive: true,
        }]);
      }

      return of([]);
    });

    const service = TestBed.inject(SellerPrintingService);
    await service.loadPresets();
    await service.loadStoreConfig();

    // A null must not blank the transport: an older row keeps printing through the preset.
    expect(service.config().connectionType).toBe('android-bluetooth');
    expect(service.config().adapterId).toBe('escpos-bluetooth');
  });

  it('never inherits the preset adapter when the saved transport uses another one', async () => {
    apiServiceMock.get.mockImplementation((url: string) => {
      if (url === '/api/printer-config/store') {
        return of({
          printerPresetId: 'preset-wifi',
          printerName: 'POS Wi-Fi',
          connectionType: 'android-bluetooth',
        });
      }

      if (url === '/api/printer-config/presets') {
        return of([{
          id: 'preset-wifi',
          name: 'POS Wi-Fi',
          manufacturer: 'Generica',
          connectionType: 'wifi',
          paperWidth: '58mm',
          commandSet: 'esc-pos',
          adapterId: 'wifi-escpos',
          description: 'Wi-Fi',
          isActive: true,
        }]);
      }

      return of([]);
    });

    const service = TestBed.inject(SellerPrintingService);
    await service.loadPresets();
    await service.loadStoreConfig();

    // The screen says Bluetooth, so the adapter must be the Bluetooth one; keeping the preset's
    // `wifi-escpos` would print through the network while claiming to use Bluetooth.
    expect(service.config().connectionType).toBe('android-bluetooth');
    expect(service.config().adapterId).toBe('escpos-bluetooth');
  });

  it('falls through to the preset when the saved transport is not one this client knows', async () => {
    apiServiceMock.get.mockImplementation((url: string) => {
      if (url === '/api/printer-config/store') {
        return of({ printerPresetId: 'preset-wifi', printerName: 'POS Wi-Fi', connectionType: 'usb' });
      }

      if (url === '/api/printer-config/presets') {
        return of([{
          id: 'preset-wifi',
          name: 'POS Wi-Fi',
          manufacturer: 'Generica',
          connectionType: 'wifi',
          paperWidth: '58mm',
          commandSet: 'esc-pos',
          adapterId: 'wifi-escpos',
          description: 'Wi-Fi',
          isActive: true,
        }]);
      }

      return of([]);
    });

    const service = TestBed.inject(SellerPrintingService);
    await service.loadStoreConfig();

    // A transport added by a newer server must not collapse to the platform default.
    expect(service.config().connectionType).toBe('wifi');
    expect(service.config().adapterId).toBe('wifi-escpos');
  });

  it('loads the presets before mapping the store config even when the caller does not', async () => {
    const requested: string[] = [];
    apiServiceMock.get.mockImplementation((url: string) => {
      requested.push(url);
      if (url === '/api/printer-config/store') {
        return of({ printerPresetId: 'preset-pos58', printerName: 'POS-58 Balcao', connectionType: null });
      }

      if (url === '/api/printer-config/presets') {
        return of([{
          id: 'preset-pos58',
          name: 'POS-58 Balcao',
          manufacturer: 'Generica',
          connectionType: 'android-bluetooth',
          paperWidth: '58mm',
          commandSet: 'esc-pos',
          adapterId: 'escpos-bluetooth',
          description: 'POS-58',
          isActive: true,
        }]);
      }

      return of([]);
    });

    const service = TestBed.inject(SellerPrintingService);
    await service.loadStoreConfig();

    expect(requested).toEqual(['/api/printer-config/presets', '/api/printer-config/store']);
    expect(service.config().connectionType).toBe('android-bluetooth');
  });

  it('keeps the transport this device chose instead of the store default', async () => {
    localStorage.setItem('urbeat:seller-printing-config', JSON.stringify({
      connectionType: 'wifi',
      connectionTypeExplicit: true,
      wifiIpAddress: '192.168.0.50',
    }));
    apiServiceMock.get.mockImplementation((url: string) => {
      if (url === '/api/printer-config/store') {
        return of({ printerPresetId: 'preset-pos58', printerName: 'POS-58 Balcao', connectionType: 'android-bluetooth' });
      }

      return of([]);
    });

    const service = TestBed.inject(SellerPrintingService);
    await service.loadStoreConfig();

    // One row per store: another device saving Bluetooth must not switch this one away from Wi-Fi.
    expect(service.config().connectionType).toBe('wifi');
    expect(service.config().adapterId).toBe('wifi-escpos');
  });

  it('does not pin a derived transport in the store row', async () => {
    const service = TestBed.inject(SellerPrintingService);

    // Mirrors the page's `selectCatalogPrinter`: the catalog implies local-agent, and that choice
    // must not be frozen for the other devices, so the payload leaves the transport unset and each
    // client derives its own.
    service.saveConfig({
      ...service.config(),
      presetId: 'generic-pos-58-usb',
      connectionType: 'local-agent',
      adapterId: 'local-agent',
      copies: 2,
    });
    await flushMicrotasks();

    const payload = apiServiceMock.put.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.printerCatalogId).toBe('generic-pos-58-usb');
    expect(payload.connectionType).toBeNull();
  });

  it('sends the derived Bluetooth transport for the Android agent', async () => {
    const service = TestBed.inject(SellerPrintingService);

    await service.saveConfig({
      ...service.config(),
      presetId: 'generic-pos-58-bluetooth-android',
      connectionType: 'android-bluetooth',
      connectionTypeExplicit: false,
      deliveryMode: 'server-agent',
      savedMacAddress: 'AA:BB:CC:DD:EE:FF',
    });

    expect(apiServiceMock.put.mock.calls[0][1]).toEqual(expect.objectContaining({
      connectionType: 'android-bluetooth',
      macAddress: 'AA:BB:CC:DD:EE:FF',
      deliveryMode: 'server-agent',
    }));
  });

  it('pins the transport the seller explicitly chose', async () => {
    const service = TestBed.inject(SellerPrintingService);

    service.saveConfig({ ...service.config(), connectionType: 'wifi', connectionTypeExplicit: true });
    await flushMicrotasks();

    const payload = apiServiceMock.put.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.connectionType).toBe('wifi');
  });

  it('does not pin a transport inherited from local state saved before the choice existed', async () => {
    localStorage.setItem('urbeat:seller-printing-config', JSON.stringify({
      presetId: 'generic-pos-58-usb',
      connectionType: 'local-agent',
      adapterId: 'local-agent',
    }));

    const service = TestBed.inject(SellerPrintingService);
    // No `connectionTypeExplicit` in the stored state: it is a derivation, not a seller decision.
    expect(service.config().connectionTypeExplicit).toBe(false);

    service.saveConfig({ ...service.config(), copies: 2 });
    await flushMicrotasks();

    const payload = apiServiceMock.put.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.connectionType).toBeNull();
  });

  it('splits the overloaded presetId between a server preset GUID and a catalog id', async () => {
    const service = TestBed.inject(SellerPrintingService);
    const guid = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

    service.saveConfig({ ...service.config(), presetId: 'generic-pos-58-usb' });
    await flushMicrotasks();
    service.saveConfig({ ...service.config(), presetId: guid });
    await flushMicrotasks();

    const [catalogCall, presetCall] = apiServiceMock.put.mock.calls.map((call) => call[1] as Record<string, unknown>);

    expect(catalogCall.printerPresetId).toBeUndefined();
    expect(catalogCall.printerCatalogId).toBe('generic-pos-58-usb');
    expect(presetCall.printerPresetId).toBe(guid);
    expect(presetCall.printerCatalogId).toBeNull();
  });

  it('migrates a Wi-Fi address saved in the old MAC field', () => {
    localStorage.setItem('urbeat:seller-printing-config', JSON.stringify({
      connectionType: 'wifi',
      savedMacAddress: '192.168.0.100',
    }));

    const service = TestBed.inject(SellerPrintingService);

    expect(service.config().wifiIpAddress).toBe('192.168.0.100');
    expect(service.config().savedMacAddress).toBe('');
  });

  it('keeps a real Bluetooth MAC in the MAC field', () => {
    localStorage.setItem('urbeat:seller-printing-config', JSON.stringify({
      connectionType: 'android-bluetooth',
      savedMacAddress: '66:11:22:33:44:55',
    }));

    const service = TestBed.inject(SellerPrintingService);

    expect(service.config().savedMacAddress).toBe('66:11:22:33:44:55');
    expect(service.config().wifiIpAddress).toBe('');
  });

  it('normalizes an invalid Wi-Fi port back to 9100', () => {
    localStorage.setItem('urbeat:seller-printing-config', JSON.stringify({
      connectionType: 'wifi',
      wifiPort: 70000,
    }));

    const service = TestBed.inject(SellerPrintingService);

    expect(service.config().wifiPort).toBe(9100);
  });

  it('refuses to send a Wi-Fi address outside the store LAN and says why', async () => {
    const service = TestBed.inject(SellerPrintingService);

    const saved = await service.saveConfig({ ...service.config(), connectionType: 'wifi', wifiIpAddress: '8.8.8.8' });

    expect(saved).toBe(false);
    // No PUT at all: the server would answer 400 and the seller would lose the other settings.
    expect(apiServiceMock.put).not.toHaveBeenCalled();
    expect(service.saveError()).toContain('IP de rede local valido');
  });

  it('never puts an address the server would reject into the payload', async () => {
    const service = TestBed.inject(SellerPrintingService);

    // A non-Wi-Fi connection still carries the typed address, so switching printers back and forth
    // must not erase it — but an invalid one must not travel either.
    await service.saveConfig({ ...service.config(), connectionType: 'local-agent', wifiIpAddress: '192.168.0.' });
    expect((apiServiceMock.put.mock.calls[0][1] as Record<string, unknown>).wifiIpAddress).toBeNull();

    await service.saveConfig({ ...service.config(), connectionType: 'local-agent', wifiIpAddress: '10.0.0.7' });
    expect((apiServiceMock.put.mock.calls[1][1] as Record<string, unknown>).wifiIpAddress).toBe('10.0.0.7');
  });

  it('keeps the local Wi-Fi address when the server stored none', async () => {
    localStorage.setItem('urbeat:seller-printing-config', JSON.stringify({
      connectionType: 'wifi',
      wifiIpAddress: '192.168.0.100',
    }));
    apiServiceMock.get.mockImplementation((url: string) => {
      if (url === '/api/printer-config/presets') return of([]);
      return of({
        printerName: 'POS-58',
        wifiIpAddress: null,
        paperWidth: '58mm',
      });
    });

    const service = TestBed.inject(SellerPrintingService);
    await service.loadStoreConfig();

    // A `null` used to blank the field: the seller saw an empty address and every Wi-Fi print failed.
    expect(service.config().wifiIpAddress).toBe('192.168.0.100');
  });

  it('surfaces the server message when the store config cannot be saved', async () => {
    apiServiceMock.put.mockReturnValue(throwError(() => ({ error: { ok: false, message: 'Apenas IPs de rede local sao permitidos.' } })));
    const service = TestBed.inject(SellerPrintingService);

    const saved = await service.saveConfig({ ...service.config(), connectionType: 'wifi', wifiIpAddress: '192.168.0.100' });

    expect(saved).toBe(false);
    expect(service.saveError()).toBe('Apenas IPs de rede local sao permitidos.');
  });

  it('still saves locally and warns when the server is unreachable', async () => {
    apiServiceMock.put.mockReturnValue(throwError(() => new Error('offline')));
    const service = TestBed.inject(SellerPrintingService);

    const saved = await service.saveConfig({ ...service.config(), copies: 4 });

    expect(saved).toBe(false);
    // The device keeps printing, but the seller must know the store was not updated.
    expect(service.config().copies).toBe(4);
    expect(JSON.parse(localStorage.getItem('urbeat:seller-printing-config')!).copies).toBe(4);
    expect(service.saveError()).toContain('nao sincronizada com o servidor');
  });

  it('clears the sync error once a later save succeeds', async () => {
    apiServiceMock.put.mockReturnValueOnce(throwError(() => new Error('offline')));
    const service = TestBed.inject(SellerPrintingService);

    await service.saveConfig({ ...service.config(), copies: 2 });
    expect(service.saveError()).not.toBeNull();

    const saved = await service.saveConfig({ ...service.config(), copies: 3 });

    expect(saved).toBe(true);
    expect(service.saveError()).toBeNull();
  });

  it('stores the store name pushed by the shell without touching the printer settings', () => {
    const service = TestBed.inject(SellerPrintingService);
    service.saveConfig({ ...service.config(), copies: 3 });

    service.setStoreName('  Pizzaria do Ze  ');

    expect(service.config().storeName).toBe('Pizzaria do Ze');
    expect(service.config().copies).toBe(3);
  });

  it('prints accepted orders using the current config even when auto print is off', async () => {
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: 'order-1',
      code: '123',
      customerName: 'Maria',
      customerPhoneNumber: '11999999999',
      storeId: 'store-1',
      fulfillmentType: 0,
      status: 1,
      paymentMethod: 0,
      subtotal: 30,
      deliveryFee: 0,
      total: 30,
      createdAtUtc: '2026-08-04T03:30:00.000Z',
      items: [],
      history: [],
    }));

    const service = TestBed.inject(SellerPrintingService);
    const printReceiptSpy = jest.spyOn(service, 'printReceipt').mockResolvedValue({
      ok: true,
      mode: 'android-bluetooth',
      message: 'ok',
      printedAtUtc: '2026-08-04T03:35:00.000Z',
    });

    await service.printAcceptedOrder('order-1');

    expect(orderServiceMock.getStoreOrder).toHaveBeenCalledWith('order-1');
    expect(printReceiptSpy).toHaveBeenCalledWith(expect.objectContaining({
      code: '123',
      createdAtUtc: '2026-08-04T03:30:00.000Z',
    }));
  });

  it('pairs with the local agent before calling protected endpoints', async () => {
    localStorage.removeItem('urbeat:local-agent-token');
    const service = TestBed.inject(SellerPrintingService);
    service.platform.set('windows');

    const refresh = service.refreshLocalAgent();
    httpTesting.expectOne('http://127.0.0.1:43111/health').flush({ status: 'ok', mode: 'local-agent' });
    const pair = httpTesting.expectOne('http://127.0.0.1:43111/pair');
    expect(pair.request.headers.get('X-Urbeat-Pair')).toBe('1');
    pair.flush({ token: 'paired-token' });
    await flushMicrotasks();
    const printers = httpTesting.expectOne('http://127.0.0.1:43111/printers');
    expect(printers.request.headers.get('X-Urbeat-Local-Token')).toBe('paired-token');
    printers.flush({ recommendedProfiles: [], installedPrinters: ['POS-58 USB'] });
    await refresh;

    expect(localStorage.getItem('urbeat:local-agent-token')).toBe('paired-token');
    expect(service.installedPrinters()).toEqual(['POS-58 USB']);
  });

  it('loads installed printers and exposes a platform-filtered catalog from the local agent', async () => {
    const service = TestBed.inject(SellerPrintingService);
    service.platform.set('windows');

    const refresh = service.refreshLocalAgent();
    httpTesting.expectOne('http://127.0.0.1:43111/health').flush({ status: 'ok', mode: 'local-agent' });
    await flushMicrotasks();
    const printers = httpTesting.expectOne('http://127.0.0.1:43111/printers');
    expect(printers.request.headers.get('X-Urbeat-Local-Token')).toBe('test-local-token');
    printers.flush({
      recommendedProfiles: [
        { profileId: 'pos-58', displayName: 'POS-58', paperWidth: '58mm', supportsAutoCut: false, preferredConnection: 'android-bluetooth|wifi' },
      ],
      installedPrinters: ['POS-58 USB'],
    });
    await refresh;

    expect(service.installedPrinters()).toEqual(['POS-58 USB']);
    expect(service.catalogEntries().some((entry) => entry.source === 'installed' && entry.name === 'POS-58 USB')).toBe(true);
  });

  it('excludes installed printers and generic Bluetooth from the catalog on Android', async () => {
    const service = TestBed.inject(SellerPrintingService);
    service.platform.set('android');

    const refresh = service.refreshLocalAgent();
    httpTesting.expectOne('http://127.0.0.1:43111/health').flush({ status: 'ok', mode: 'local-agent' });
    await flushMicrotasks();
    const printers = httpTesting.expectOne('http://127.0.0.1:43111/printers');
    expect(printers.request.headers.get('X-Urbeat-Local-Token')).toBe('test-local-token');
    printers.flush({ recommendedProfiles: [], installedPrinters: ['POS-58 USB'] });
    await refresh;

    expect(service.installedPrinters()).toEqual(['POS-58 USB']);
    expect(service.catalogEntries().some((entry) => entry.source === 'installed')).toBe(false);
    expect(service.catalogEntries().some((entry) => entry.transport === 'android-bluetooth')).toBe(true);
  });

  it('forwards the idempotency operation key to the local agent', async () => {
    const service = TestBed.inject(SellerPrintingService);
    service.saveConfig({
      ...service.config(),
      connectionType: 'local-agent',
      adapterId: 'local-agent',
      printerName: 'POS-58 USB',
    });

    const print = service.printOrderFromDetails({
      id: 'order-1',
      code: 'URB-1',
      storeId: 'store-1',
      fulfillmentType: FulfillmentType.PickUp,
      status: OrderStatus.Preparing,
      paymentMethod: PaymentMethod.PixOnline,
      subtotal: 10,
      deliveryFee: 0,
      total: 10,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [],
      history: [],
    }, 'order:order-1:accept:2026-10-19T12:00:00Z:seq:2:printer:POS-58-USB:profile:pos-58');
    await flushMicrotasks();

    const request = httpTesting.expectOne('http://127.0.0.1:43111/print/order');
    expect(request.request.headers.get('X-Urbeat-Local-Token')).toBe('test-local-token');
    expect(request.request.body.operationKey).toBe(
      'order:order-1:accept:2026-10-19T12:00:00Z:seq:2:printer:POS-58-USB:profile:pos-58',
    );
    request.flush({ status: 'sent', message: 'ok' });

    await expect(print).resolves.toEqual(expect.objectContaining({ ok: true }));
  });

  it('sends the device profile and the dashboard paper width as separate fields', async () => {
    const service = TestBed.inject(SellerPrintingService);
    service.saveConfig({
      ...service.config(),
      connectionType: 'local-agent',
      adapterId: 'local-agent',
      printerName: 'POS-58 USB',
      presetId: 'generic-pos-58-usb',
      paperWidth: '80mm',
    });

    const print = service.printOrderFromDetails({
      id: 'order-1',
      code: 'URB-1',
      storeId: 'store-1',
      fulfillmentType: FulfillmentType.PickUp,
      status: OrderStatus.Preparing,
      paymentMethod: PaymentMethod.PixOnline,
      subtotal: 10,
      deliveryFee: 0,
      total: 10,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [],
      history: [],
    });
    await flushMicrotasks();

    const request = httpTesting.expectOne('http://127.0.0.1:43111/print/order');
    // The profile identifies the device and feeds the idempotency key, so a paper change must not
    // rewrite it; the agent lays the ticket out for the width the seller sees in the dashboard.
    expect(request.request.body.printerProfile).toBe('generic-pos-58-usb');
    expect(request.request.body.paperWidth).toBe('80mm');
    request.flush({ status: 'sent', message: 'ok' });

    await expect(print).resolves.toEqual(expect.objectContaining({ ok: true }));
  });

  it('carries the assigned motoboy name into the printable order', async () => {
    const service = TestBed.inject(SellerPrintingService);
    const printSpy = jest.spyOn(service, 'printReceipt').mockResolvedValue({
      ok: true,
      mode: 'browser-print',
      message: 'ok',
      printedAtUtc: '2026-08-20T00:00:00.000Z',
    });

    await service.printOrderFromDetails({
      id: 'order-1',
      code: 'URB-1',
      storeId: 'store-1',
      fulfillmentType: FulfillmentType.Delivery,
      status: OrderStatus.Ready,
      paymentMethod: PaymentMethod.PixOnline,
      subtotal: 10,
      deliveryFee: 0,
      total: 10,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      deliveryDriverName: 'Ana Motoboy',
      addressStreet: 'Rua Exemplo',
      addressNumber: '12',
      addressComplement: 'Apartamento 42',
      addressNeighborhood: 'Centro',
      addressCity: 'Cidade',
      addressState: 'SP',
      addressPostalCode: '12345-678',
      addressReference: 'Perto da praça',
      items: [],
      history: [],
    });

    expect(printSpy).toHaveBeenCalledWith(expect.objectContaining({
      deliveryDriverName: 'Ana Motoboy',
      subtotal: 10,
      deliveryFee: 0,
      addressSummary: 'Rua Exemplo, 12, Apartamento 42, Centro, Cidade, Perto da praça',
    }));
  });

  it('carries the item details into the printable order', async () => {
    const service = TestBed.inject(SellerPrintingService);
    const printSpy = jest.spyOn(service, 'printReceipt').mockResolvedValue({
      ok: true,
      mode: 'local-agent',
      message: 'ok',
      printedAtUtc: '2026-08-20T00:00:00.000Z',
    });

    await service.printOrderFromDetails({
      id: 'order-3',
      code: 'URB-3',
      storeId: 'store-1',
      fulfillmentType: FulfillmentType.PickUp,
      status: OrderStatus.Ready,
      paymentMethod: PaymentMethod.Cash,
      subtotal: 33,
      deliveryFee: 0,
      total: 33,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [{
        id: 'item-1',
        productName: 'X-Burger',
        quantity: 1,
        unitPrice: 33,
        totalPrice: 33,
        variationName: 'Grande',
        weightGrams: 600,
        optionPrices: [
          { name: 'Bacon', price: 3 },
          { name: 'Cheddar', price: 0 },
        ],
        notes: 'sem cebola',
      }],
      history: [],
    });

    expect(printSpy).toHaveBeenCalledWith(expect.objectContaining({
      items: [{
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 33,
        variationName: 'Grande',
        weightGrams: 600,
        optionNames: ['Bacon', 'Cheddar'],
        notes: 'sem cebola',
      }],
    }));
  });

  it('accepts an explicit motoboy name and operation key without breaking existing callers', async () => {
    const service = TestBed.inject(SellerPrintingService);
    const printSpy = jest.spyOn(service, 'printReceipt').mockResolvedValue({
      ok: true,
      mode: 'browser-print',
      message: 'ok',
      printedAtUtc: '2026-08-20T00:00:00.000Z',
    });

    await service.printOrderFromDetails({
      id: 'order-2',
      code: 'URB-2',
      storeId: 'store-1',
      fulfillmentType: FulfillmentType.Delivery,
      status: OrderStatus.Ready,
      paymentMethod: PaymentMethod.PixOnline,
      subtotal: 10,
      deliveryFee: 0,
      total: 10,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [],
      history: [],
    }, 'manual:URB-2:2026-08-20T00:00:00Z', { deliveryDriverName: 'Bia Motoboy' });

    expect(printSpy).toHaveBeenCalledWith(expect.objectContaining({
      operationKey: 'manual:URB-2:2026-08-20T00:00:00Z',
      deliveryDriverName: 'Bia Motoboy',
    }));
  });

  it('reports a failed local-agent job as a failed print result', async () => {
    const service = TestBed.inject(SellerPrintingService);
    service.saveConfig({
      ...service.config(),
      connectionType: 'local-agent',
      adapterId: 'local-agent',
      printerName: 'POS-58 USB',
    });

    const print = service.printReceipt({
      code: 'URB-TEST123',
      total: 10,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    });
    await flushMicrotasks();

    const request = httpTesting.expectOne('http://127.0.0.1:43111/print/order');
    expect(request.request.headers.get('X-Urbeat-Local-Token')).toBe('test-local-token');
    request.flush({ status: 'failed', message: 'Impressora sem papel' });

    await expect(print).resolves.toEqual(expect.objectContaining({
      ok: false,
      message: 'Impressora sem papel',
    }));
  });

  describe('success toast destination', () => {
    /**
     * Registers a stand-in over the transport under test so the toast can be asserted without a
     * real printer, Bluetooth bond or print dialog.
     */
    const stubAdapter = (id: string) => {
      const adapter = {
        id,
        name: 'stub',
        manufacturer: 'stub',
        description: 'stub',
        isAvailable: () => true,
        platform: () => 'web' as const,
        printTestPage: jest.fn().mockResolvedValue(undefined),
        printOrder: jest.fn().mockResolvedValue(undefined),
      };
      TestBed.inject(PrinterAdapterRegistry).register(adapter as never);
      return adapter;
    };

    it('names the browser dialog when the transport is the browser and there is no printer name', async () => {
      const service = TestBed.inject(SellerPrintingService);
      stubAdapter('browser-print');
      service.saveConfig({
        ...service.config(),
        connectionType: 'browser-print',
        adapterId: 'browser-print',
        printerName: '',
      });

      const result = await service.printReceipt({
        code: 'URB-77',
        total: 10,
        createdAtUtc: '2026-11-30T18:00:00.000Z',
      });

      expect(result.message).toBe('Pedido #URB-77 enviado para a impressora do navegador.');
    });

    it('never calls a Wi-Fi printer the browser printer when no name was typed', async () => {
      const service = TestBed.inject(SellerPrintingService);
      stubAdapter('wifi-escpos');
      service.saveConfig({
        ...service.config(),
        connectionType: 'wifi',
        adapterId: 'wifi-escpos',
        printerName: '',
      });

      const result = await service.printReceipt({
        code: 'URB-78',
        total: 10,
        createdAtUtc: '2026-11-30T18:00:00.000Z',
      });

      expect(result.message).toBe('Pedido #URB-78 enviado para a impressora da loja.');
    });

    it('uses the configured printer name when there is one', async () => {
      const service = TestBed.inject(SellerPrintingService);
      stubAdapter('wifi-escpos');
      service.saveConfig({
        ...service.config(),
        connectionType: 'wifi',
        adapterId: 'wifi-escpos',
        printerName: ' Elgin i9 ',
      });

      const result = await service.printReceipt({
        code: 'URB-79',
        total: 10,
        createdAtUtc: '2026-11-30T18:00:00.000Z',
      });

      expect(result.message).toBe('Pedido #URB-79 enviado para Elgin i9.');
    });

    it('applies the same naming to the test page', async () => {
      const service = TestBed.inject(SellerPrintingService);
      stubAdapter('browser-print');
      service.saveConfig({
        ...service.config(),
        connectionType: 'browser-print',
        adapterId: 'browser-print',
        printerName: '',
      });

      const result = await service.printTestReceipt();

      expect(result.message).toBe('Teste enviado para a impressora do navegador.');
    });
  });

  describe('Android print agent', () => {
    it('reads the pairing state from the seller endpoint', async () => {
      apiServiceMock.get.mockImplementation((url: string) => {
        if (url === '/api/seller/printing/agent/status') {
          return of({
            paired: true,
            deviceName: 'Celular da cozinha',
            platform: 'android',
            appVersion: '1.2.0',
            lastSeenAtUtc: '2026-11-30T18:00:00.000Z',
            isOnline: true,
          });
        }
        return of([]);
      });

      const service = TestBed.inject(SellerPrintingService);
      await service.loadAgentStatus();

      expect(service.agentStatus()).toEqual(expect.objectContaining({
        paired: true,
        deviceName: 'Celular da cozinha',
        isOnline: true,
      }));
      expect(service.agentError()).toBeNull();
    });

    it('reads the agent status without triggering the global error toast', async () => {
      apiServiceMock.get.mockReturnValue(of({ paired: false, isOnline: false }));

      const service = TestBed.inject(SellerPrintingService);
      await service.loadAgentStatus();

      const context = apiServiceMock.get.mock.calls[0][2];
      expect(context?.get(SKIP_GLOBAL_ERROR_TOAST)).toBe(true);
    });

    it('reports an unknown state instead of "not paired" when the status read fails', async () => {
      apiServiceMock.get.mockImplementation(() => throwError(() => new Error('offline')));

      const service = TestBed.inject(SellerPrintingService);
      await service.loadAgentStatus();

      expect(service.agentStatus()).toBeNull();
    });

    it('issues a pairing code through POST and keeps it for the screen', async () => {
      apiServiceMock.post.mockReturnValue(of({ code: 'K7M2QP', expiresAtUtc: '2026-11-30T18:05:00.000Z' }));

      const service = TestBed.inject(SellerPrintingService);
      const issued = await service.issueAgentPairingCode();

      expect(apiServiceMock.post).toHaveBeenCalledWith('/api/seller/printing/agent/pairing-code', null);
      expect(issued).toEqual({ code: 'K7M2QP', expiresAtUtc: '2026-11-30T18:05:00.000Z' });
      expect(service.agentPairingCode()?.code).toBe('K7M2QP');
      expect(service.agentBusy()).toBe(false);
    });

    it('revokes the device and clears the pairing state on unpair', async () => {
      apiServiceMock.delete.mockReturnValue(of(undefined));

      const service = TestBed.inject(SellerPrintingService);
      service.agentPairingCode.set({ code: 'K7M2QP', expiresAtUtc: '2026-11-30T18:05:00.000Z' });

      await expect(service.unpairAgent()).resolves.toBe(true);

      expect(apiServiceMock.delete).toHaveBeenCalledWith('/api/seller/printing/agent');
      expect(service.agentPairingCode()).toBeNull();
      expect(service.agentStatus()?.paired).toBe(false);
    });

    it('keeps the old status when the server refuses the unpair', async () => {
      apiServiceMock.delete.mockReturnValue(throwError(() => new Error('409')));

      const service = TestBed.inject(SellerPrintingService);
      const previous = { paired: true, deviceName: 'Celular', platform: 'android', appVersion: '1.0.0', lastSeenAtUtc: null, isOnline: true };
      service.agentStatus.set(previous);

      await expect(service.unpairAgent()).resolves.toBe(false);

      expect(service.agentStatus()).toEqual(previous);
      expect(service.agentError()).toBeTruthy();
    });

    it('lists the tickets the phone could not print', async () => {
      const failed = {
        cursor: 41,
        orderId: '0b6f0c4c-1111-4a63-9a8f-2a4d3c3f9d10',
        orderCode: 'A1024',
        status: 'failed' as const,
        attemptCount: 2,
        lastError: 'Sem papel',
        acceptedAtUtc: '2026-11-30T18:00:00.000Z',
        updatedAtUtc: '2026-11-30T18:01:00.000Z',
      };
      apiServiceMock.get.mockReturnValue(of({ items: [failed] }));

      const service = TestBed.inject(SellerPrintingService);
      await service.loadAgentAttentionJobs();

      expect(apiServiceMock.get).toHaveBeenCalledWith('/api/seller/printing/agent/jobs');
      expect(service.agentAttention()).toEqual([failed]);
      expect(service.agentAttentionFailed()).toBe(false);
    });

    it('asks for a reprint of the failed ticket and reports the notice', async () => {
      apiServiceMock.post.mockReturnValue(of({ cursor: 57 }));

      const service = TestBed.inject(SellerPrintingService);
      const accepted = await service.reprintAgentJob(41);

      expect(accepted).toBe(true);
      expect(apiServiceMock.post).toHaveBeenCalledWith('/api/seller/printing/agent/jobs/41/reprint', null);
      expect(service.agentReprintNotice()).toBe('Reimpressao enviada para o celular.');
      expect(service.agentReprintingCursor()).toBeNull();
      expect(service.agentError()).toBeNull();
    });

    it('shows the server reason when the reprint is refused', async () => {
      apiServiceMock.post.mockReturnValue(
        throwError(() => ({ error: { detail: 'A loja não tem impressora configurada.' } })),
      );

      const service = TestBed.inject(SellerPrintingService);
      const accepted = await service.reprintAgentJob(41);

      expect(accepted).toBe(false);
      expect(service.agentError()).toBe('A loja não tem impressora configurada.');
      expect(service.agentReprintNotice()).toBeNull();
      expect(service.agentReprintingCursor()).toBeNull();
    });

    it('does not fire a second reprint while the first one is in flight', async () => {
      let settle: (value: { cursor: number }) => void = () => undefined;
      apiServiceMock.post.mockReturnValue(new Observable<{ cursor: number }>((subscriber) => {
        settle = (value) => {
          subscriber.next(value);
          subscriber.complete();
        };
      }));

      const service = TestBed.inject(SellerPrintingService);
      const first = service.reprintAgentJob(41);
      await expect(service.reprintAgentJob(57)).resolves.toBe(false);
      settle({ cursor: 58 });

      await expect(first).resolves.toBe(true);
      expect(apiServiceMock.post).toHaveBeenCalledTimes(1);
      expect(service.agentReprintingCursor()).toBeNull();
    });
  });
});
