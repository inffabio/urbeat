import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BluetoothPrinterAdapter } from '../bluetooth-printer.adapter';
import { PrintingConfig } from '../seller-printing.models';
import { EscPosBluetoothAdapter } from './escpos-bluetooth.adapter';

describe('EscPosBluetoothAdapter', () => {
  let adapter: EscPosBluetoothAdapter;
  let sendEscPos: jest.Mock;

  const config: PrintingConfig = {
    presetId: '', printerName: 'POS-58 BT', connectionType: 'android-bluetooth',
    paperWidth: '58mm', copies: 1, autoCut: false, autoPrint: false,
    printKitchenCopy: false, printCounterCopy: false, printCustomerReceipt: false,
    printLogo: false, highlightOrderNumber: true, footerText: '',
    storeName: '', wifiIpAddress: '', wifiPort: 9100,
    printPhoneNumber: true, printAddress: true, printOrderNotes: true,
    printDeliveryDriver: true, printItemOptions: true, itemPriceLayout: 'auto',
    savedMacAddress: '', adapterId: 'escpos-bluetooth',
  };

  const sentText = (): string => {
    const bytes = sendEscPos.mock.calls[0][0] as Uint8Array;
    return Buffer.from(bytes).toString('latin1');
  };

  /** The text as the paper shows it: ESC/POS commands removed, one entry per printed line. */
  const printedLines = (): string[] =>
    sentText()
      .replace(/\u001b@|\u001b[aEd].|\u001d!./g, '')
      .split('\n');

  beforeEach(() => {
    sendEscPos = jest.fn().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [{
        provide: BluetoothPrinterAdapter,
        useValue: {
          isAvailable: () => true,
          platform: 'android',
          state: signal({ status: 'disconnected', devices: [] }),
          sendEscPos,
        },
      }],
    });
    adapter = TestBed.inject(EscPosBluetoothAdapter);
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

  it('prints the item variation, options and item note for the kitchen', async () => {
    await adapter.printOrder({
      code: 'URB-3',
      customerName: 'Joao',
      total: 33,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [{
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 33,
        variationName: 'Grande',
        optionNames: ['Bacon', 'Cheddar'],
        notes: 'sem cebola',
      }],
    }, config);

    const text = sentText();
    expect(text).toContain('X-Burger (Grande)');
    expect(text).toContain('  + Bacon');
    expect(text).toContain('  + Cheddar');
    expect(text).toContain('  ! SEM CEBOLA');
    expect(text).toContain('  1 x R$ 33,00 = R$ 33,00');
  });

  it('keeps the bare item layout when the item has no details', async () => {
    await adapter.printOrder({
      code: 'URB-4',
      customerName: 'Joao',
      total: 25,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
      items: [{ name: 'X-Burger', quantity: 1, unitPrice: 25 }],
    }, config);

    const text = sentText();
    // Name line immediately followed by the price line — no qualifier, no indented detail.
    expect(text).toContain('X-Burger\n  1 x R$ 25,00 = R$ 25,00\n');
    expect(text).not.toContain('X-Burger (');
    expect(text).not.toContain('  + ');
    expect(text).not.toContain('  ! ');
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
    // The init sequence belongs to the adapter; customer text must not add another (or a cut).
    expect(text.indexOf('\u001b')).toBe(0);
    expect(text.lastIndexOf('\u001b@')).toBe(0);
    expect(text).not.toContain('\u001bd');
    expect(text).toContain('  + Bacon@d sem cebola');
    expect(text).toContain('  ! @D SEM CEBOLA');
  });

  it('prints the fulfillment type so the counter knows it is a pickup', async () => {
    await adapter.printOrder({
      code: 'URB-5',
      customerName: 'Joao',
      fulfillmentType: 2,
      total: 25,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, config);

    expect(sentText()).toContain('Tipo: Retirada');
    expect(sentText()).not.toContain('Tipo: Entrega');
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

  it('keeps the double-sized header inside half the paper', async () => {
    await adapter.printOrder({
      code: 'URB-14',
      customerName: 'Joao',
      total: 10,
      createdAtUtc: '2026-08-20T00:00:00.000Z',
    }, { ...config, printLogo: true, storeName: 'Lanchonete do Ze e da Maria', printerName: 'POS-58 BT' });

    const header = printedLines()[0];
    // 16 columns on 58mm paper: GS ! doubles every glyph, so 32 would wrap.
    expect(header).toHaveLength(16);
    expect(header.endsWith('...')).toBe(true);
    expect(printedLines()).not.toContain('POS-58 BT');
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
});
