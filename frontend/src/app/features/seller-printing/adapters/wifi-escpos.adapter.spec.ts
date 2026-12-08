import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { ApiService } from '../../../core/services/api.service';
import { NativeEscPosSocketClient } from '../native/native-escpos-socket.client';
import { PrintingConfig } from '../seller-printing.models';
import { WifiEscPosAdapter } from './wifi-escpos.adapter';

describe('WifiEscPosAdapter', () => {
  let adapter: WifiEscPosAdapter;
  let apiMock: { post: jest.Mock };
  let socketMock: { isSupported: jest.Mock; platform: jest.Mock; ping: jest.Mock; send: jest.Mock };

  const config: PrintingConfig = {
    presetId: '', printerName: 'POS-58 Wi-Fi', connectionType: 'wifi',
    paperWidth: '58mm', copies: 1, autoCut: false, autoPrint: false,
    printKitchenCopy: false, printCounterCopy: false, printCustomerReceipt: false,
    printLogo: false, highlightOrderNumber: true, footerText: '',
    storeName: '', wifiIpAddress: '192.168.0.100', wifiPort: 9100,
    printPhoneNumber: true, printAddress: true, printOrderNotes: true,
    printDeliveryDriver: true, printItemOptions: true, itemPriceLayout: 'auto',
    savedMacAddress: '', adapterId: 'wifi-escpos',
  };

  const sentText = (): string => {
    const body = apiMock.post.mock.calls[0][1] as { base64Data: string };
    return Buffer.from(body.base64Data, 'base64').toString('latin1');
  };

  /** The text as the paper shows it: ESC/POS commands removed, one entry per printed line. */
  const printedLines = (): string[] =>
    sentText()
      .replace(/\u001b@|\u001b[aEd].|\u001d!./g, '')
      .split('\n');

  beforeEach(() => {
    apiMock = { post: jest.fn().mockReturnValue(of({ ok: true, message: 'ok' })) };
    socketMock = {
      isSupported: jest.fn().mockReturnValue(false),
      platform: jest.fn().mockReturnValue(null),
      ping: jest.fn().mockResolvedValue(true),
      send: jest.fn().mockResolvedValue(undefined),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: ApiService, useValue: apiMock },
        { provide: NativeEscPosSocketClient, useValue: socketMock },
      ],
    });
    adapter = TestBed.inject(WifiEscPosAdapter);
  });

  it('prints the assigned motoboy name when informed', async () => {
    await adapter.printOrder({
      code: 'URB-1',
      customerName: 'Joao',
      deliveryDriverName: 'Ana Motoboy',
      total: 30,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, config);

    expect(sentText()).toContain('Entregador: Ana Motoboy');
  });

  it('keeps the legacy receipt when no driver is assigned', async () => {
    await adapter.printOrder({
      code: 'URB-2',
      customerName: 'Joao',
      total: 30,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, config);

    expect(sentText()).toContain('Cliente: Joao');
    expect(sentText()).not.toContain('Entregador');
  });

  it('prints the items with their details instead of only the summary', async () => {
    await adapter.printOrder({
      code: 'URB-3',
      customerName: 'Joao',
      total: 33,
      itemsSummary: '1x X-Burger',
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [{
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 33,
        weightGrams: 600,
        optionNames: ['Bacon'],
        notes: 'sem cebola',
      }],
    }, config);

    const text = sentText();
    expect(text).toContain('X-Burger (600 g)');
    expect(text).toContain('  + Bacon');
    expect(text).toContain('  ! SEM CEBOLA');
    expect(text).toContain('  1 x R$ 33,00 = R$ 33,00');
    expect(text).not.toContain('1x X-Burger');
  });

  it('falls back to the items summary when the payload has no items', async () => {
    await adapter.printOrder({
      code: 'URB-4',
      customerName: 'Joao',
      total: 25,
      itemsSummary: '3x X-Burger, 1x Coca',
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, config);

    expect(sentText()).toContain('3x X-Burger, 1x Coca');
  });

  it('wraps a long item name over two lines', async () => {
    await adapter.printOrder({
      code: 'URB-6',
      customerName: 'Joao',
      total: 40,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [{ name: 'X-Burger Especial da Casa com Bacon e Cheddar', quantity: 1, unitPrice: 40 }],
    }, config);

    expect(sentText()).toContain('X-Burger Especial da Casa com\nBacon e Cheddar');
  });

  it('splits the price line when it does not fit the paper width', async () => {
    await adapter.printOrder({
      code: 'URB-7',
      customerName: 'Joao',
      total: 12345,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [{ name: 'X-Burger', quantity: 10, unitPrice: 1234.5 }],
    }, config);

    expect(sentText()).toContain(`  10 x R$ 1.234,50\n${' '.repeat(20)}R$ 12.345,00`);
  });

  it('never lets customer text reach the printer as ESC/POS commands', async () => {
    const attack = '\u001b@\u001bd\u0003\r\nsem cebola';

    await adapter.printOrder({
      code: 'URB-8',
      customerName: 'Joao',
      total: 25,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [{
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 25,
        optionNames: [`Bacon${attack}`],
        notes: `\ud800${attack}`,
      }],
    }, config);

    const text = sentText();
    expect(text.indexOf('\u001b')).toBe(0);
    expect(text.lastIndexOf('\u001b@')).toBe(0);
    expect(text).not.toContain('\u001bd');
    expect(text).toContain('  + Bacon@d sem cebola');
    expect(text).toContain('  ! @D SEM CEBOLA');
  });

  it('prints payment and the fulfillment type', async () => {
    await adapter.printOrder({
      code: 'URB-5',
      customerName: 'Joao',
      paymentMethod: 3,
      fulfillmentType: 2,
      total: 25,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, config);

    const text = sentText();
    expect(text).toContain('Pagamento: Dinheiro');
    expect(text).toContain('Tipo: Retirada');
  });

  it('prints everything the local agent prints: phone, address and the order note', async () => {
    await adapter.printOrder({
      code: 'URB-9',
      customerName: 'Joao',
      customerPhoneNumber: '11999998888',
      deliveryDriverName: 'Ana Motoboy',
      paymentMethod: 3,
      fulfillmentType: 1,
      addressSummary: 'Rua das Flores, 100, Centro, Sao Paulo',
      notes: 'Tocar a campainha',
      total: 33,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [{ name: 'X-Burger', quantity: 1, unitPrice: 33 }],
    }, config);

    // The header order is the contract with `OrderTicketFormatter.AppendTicket`.
    expect(printedLines().slice(0, 9)).toEqual([
      'PEDIDO',
      '# URB-9',
      'Cliente: Joao',
      'Telefone: 11999998888',
      'Entregador: Ana Motoboy',
      'Pagamento: Dinheiro',
      'Tipo: Entrega',
      'Endereco: Rua das Flores, 100,',
      'Centro, Sao Paulo',
    ]);
    expect(printedLines()).toContain('Obs: Tocar a campainha');
  });

  it('closes the ticket with a divider after the total and the "Via x de y" counter', async () => {
    await adapter.printOrder({
      code: 'URB-10',
      customerName: 'Joao',
      total: 33,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, { ...config, copies: 2, footerText: 'Volte sempre' });

    const lines = printedLines();
    const total = lines.indexOf('TOTAL R$ 33,00');

    expect(lines.slice(total, total + 4)).toEqual([
      'TOTAL R$ 33,00',
      '-'.repeat(32),
      'Volte sempre',
      'Via 1 de 2',
    ]);
  });

  it('stays within 48 columns on 80mm paper', async () => {
    await adapter.printOrder({
      code: 'URB-11',
      customerName: 'Joao',
      addressSummary: 'Avenida Doutor Antenor Navarro Guimaraes, 1234, Bairro Jardim das Acacias, Sao Paulo',
      total: 33,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, { ...config, paperWidth: '80mm' });

    const lines = printedLines();
    expect(lines.every((line) => line.length <= 48)).toBe(true);
    expect(lines).toContain('-'.repeat(48));
  });

  it('refuses to print when the store never configured a Wi-Fi address', async () => {
    await expect(adapter.printOrder({
      code: 'URB-12',
      customerName: 'Joao',
      total: 10,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, { ...config, wifiIpAddress: '' })).rejects.toThrow('Informe o IP da impressora Wi-Fi');

    // No request is sent: printing on the wrong host is worse than failing loudly.
    expect(apiMock.post).not.toHaveBeenCalled();
  });

  it('sends the configured port instead of assuming 9100', async () => {
    await adapter.printOrder({
      code: 'URB-13',
      customerName: 'Joao',
      total: 10,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, { ...config, wifiIpAddress: '10.0.0.7', wifiPort: 9101 });

    expect(apiMock.post.mock.calls[0][1]).toMatchObject({ ipAddress: '10.0.0.7', port: 9101 });
  });

  it('prints the store name in the header when the logo option is on', async () => {
    await adapter.printOrder({
      code: 'URB-14',
      customerName: 'Joao',
      total: 10,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, { ...config, printLogo: true, storeName: 'Pizzaria do Ze', printerName: 'POS-58 Wi-Fi' });

    const lines = printedLines();
    expect(lines[0]).toBe('Pizzaria do Ze');
    expect(lines).not.toContain('POS-58 Wi-Fi');
  });

  it('cuts a long store name so the double-sized header stays on one line', async () => {
    await adapter.printOrder({
      code: 'URB-15',
      customerName: 'Joao',
      total: 10,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, { ...config, printLogo: true, storeName: 'Lanchonete do Ze e da Maria' });

    // GS ! doubles the glyph width: 16 columns on 58mm paper, never 32.
    const header = printedLines()[0];
    expect(header).toHaveLength(16);
    expect(header.endsWith('...')).toBe(true);
  });

  it('shows the configured address and port on the test page', async () => {
    await adapter.printTestPage({ ...config, wifiIpAddress: '10.0.0.7', wifiPort: 9101 });

    expect(sentText()).toContain('Wi-Fi: 10.0.0.7:9101');
  });

  it('shows the server message instead of the raw HTTP failure when the print is rejected', async () => {
    // The API answers 400 as problem+json, which Angular wraps in an HttpErrorResponse.
    apiMock.post.mockReturnValue(throwError(() => ({
      status: 400,
      message: 'Http failure response for /api/printer-config/wifi-print: 400 OK',
      error: { status: 400, title: 'Bad Request', detail: 'Falha ao conectar na impressora: Connection refused.' },
    })));

    await expect(adapter.printTestPage(config))
      .rejects.toThrow('Falha ao conectar na impressora: Connection refused.');
  });

  it('falls back to a readable message when the rejection carries no text', async () => {
    apiMock.post.mockReturnValue(throwError(() => ({ status: 500, message: 'Http failure response for ...: 500 OK' })));

    await expect(adapter.printTestPage(config))
      .rejects.toThrow('Falha ao enviar a impressao para a impressora Wi-Fi.');
  });

  describe('with the native socket in the app', () => {
    /** The bytes the plugin received, as the paper would show them. */
    const nativeText = (): string =>
      Buffer.from(socketMock.send.mock.calls[0][1] as Uint8Array).toString('latin1');

    beforeEach(() => socketMock.isSupported.mockReturnValue(true));

    it('leaves the phone straight to the printer instead of asking the WebApi', async () => {
      await adapter.printOrder({
        code: 'URB-16',
        customerName: 'Joao',
        total: 25,
        createdAtUtc: '2026-08-20T00:00:00.000Z',
      }, { ...config, wifiIpAddress: '10.0.0.7', wifiPort: 9101 });

      // The API in the OCI cannot dial into the store's LAN, so it must not even be tried.
      expect(apiMock.post).not.toHaveBeenCalled();
      expect(socketMock.send).toHaveBeenCalledTimes(1);
      expect(socketMock.send.mock.calls[0][0]).toEqual({ host: '10.0.0.7', port: 9101 });
      expect(nativeText()).toContain('PEDIDO');
      expect(nativeText()).toContain('# URB-16');
    });

    it('shows the native failure instead of a generic print error', async () => {
      socketMock.send.mockRejectedValue(new Error('A impressora Wi-Fi nao respondeu em 10.0.0.7:9101.'));

      await expect(adapter.printTestPage({ ...config, wifiIpAddress: '10.0.0.7', wifiPort: 9101 }))
        .rejects.toThrow('A impressora Wi-Fi nao respondeu em 10.0.0.7:9101.');
    });

    it('refuses a blank address before opening a socket to the local device', async () => {
      await expect(adapter.printTestPage({ ...config, wifiIpAddress: '' }))
        .rejects.toThrow('Informe o IP da impressora Wi-Fi');

      expect(socketMock.send).not.toHaveBeenCalled();
      expect(apiMock.post).not.toHaveBeenCalled();
    });
  });

  describe('the platform it reports', () => {
    it('names the phone that will print, so the catalog knows where the socket runs', () => {
      socketMock.platform.mockReturnValue('ios');
      expect(adapter.platform()).toBe('ios');

      socketMock.platform.mockReturnValue('android');
      expect(adapter.platform()).toBe('android');
    });

    it('stays "web" in the browser and on desktops, where the backend prints', () => {
      expect(adapter.platform()).toBe('web');
    });
  });
});
