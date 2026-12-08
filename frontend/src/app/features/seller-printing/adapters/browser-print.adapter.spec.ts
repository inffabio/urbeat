import { TestBed } from '@angular/core/testing';
import { BrowserPrintAdapter } from './browser-print.adapter';
import { PrintingConfig } from '../seller-printing.models';

describe('BrowserPrintAdapter', () => {
  let adapter: BrowserPrintAdapter;
  let popupSpy: jest.Mock;

  const defaultConfig: PrintingConfig = {
    presetId: '', printerName: 'Test', connectionType: 'browser-print',
    paperWidth: '58mm', copies: 1, autoCut: false, autoPrint: false,
    printKitchenCopy: true, printCounterCopy: false, printCustomerReceipt: false,
    printLogo: false, highlightOrderNumber: true, footerText: 'Obrigado',
    storeName: '', wifiIpAddress: '', wifiPort: 9100,
    printPhoneNumber: true, printAddress: true, printOrderNotes: true,
    printDeliveryDriver: true, printItemOptions: true, itemPriceLayout: 'auto',
    savedMacAddress: '', adapterId: 'browser-print',
  };

  beforeEach(() => {
    TestBed.configureTestingModule({});
    adapter = TestBed.inject(BrowserPrintAdapter);

    popupSpy = jest.fn().mockReturnValue({
      document: {
        write: jest.fn(),
        close: jest.fn(),
      },
      focus: jest.fn(),
      print: jest.fn(),
    });
    window.open = popupSpy;
  });

  it('is always available', () => {
    expect(adapter.isAvailable()).toBe(true);
  });

  it('returns web platform', () => {
    expect(adapter.platform()).toBe('web');
  });

  it('opens popup with order code in the receipt', async () => {
    await adapter.printOrder({
      code: 'ABC123', customerName: 'Joao', customerPhoneNumber: '11999999999',
      itemsSummary: '1x X-Burger',
      total: 32.9, createdAtUtc: '2026-07-30T14:00:00Z',
    }, defaultConfig);

    expect(popupSpy).toHaveBeenCalled();
    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('ABC123');
    expect(html).toContain('Joao');
    expect(html).toContain('X-Burger');
  });

  it('prints subtotal and delivery fee from the order', async () => {
    await adapter.printOrder({ code: 'ABC123', fulfillmentType: 1, subtotal: 28, deliveryFee: 5, total: 33, createdAtUtc: '2026-07-30T14:00:00Z' }, defaultConfig);
    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toMatch(/Subtotal R\$\s?28,00/);
    expect(html).toMatch(/Entrega R\$\s?5,00/);
  });

  it('keeps padding inside the paper width and wraps long text', async () => {
    await adapter.printOrder({ code: 'ABC123', total: 30, createdAtUtc: '2026-07-30T14:00:00Z' }, defaultConfig);
    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('box-sizing: border-box');
    expect(html).toContain('overflow-wrap: anywhere');
  });

  it('prints the assigned motoboy name when informed', async () => {
    await adapter.printOrder({
      code: 'ABC123', customerName: 'Joao', deliveryDriverName: 'Ana Motoboy',
      total: 32.9, createdAtUtc: '2026-07-30T14:00:00Z',
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('Entregador');
    expect(html).toContain('Ana Motoboy');
  });

  it('omits the motoboy line when no driver is assigned', async () => {
    await adapter.printOrder({
      code: 'ABC123', customerName: 'Joao',
      total: 32.9, createdAtUtc: '2026-07-30T14:00:00Z',
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).not.toContain('Entregador');
  });

  it('prints the order-level note, like the local agent and the ESC/POS adapters', async () => {
    await adapter.printOrder({
      code: 'ABC123', customerName: 'Joao', notes: 'Tocar a campainha',
      total: 30, createdAtUtc: '2026-07-30T14:00:00Z',
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('Obs: Tocar a campainha');
  });

  it('omits the order note when the customer left none', async () => {
    await adapter.printOrder({
      code: 'ABC123', customerName: 'Joao',
      total: 30, createdAtUtc: '2026-07-30T14:00:00Z',
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).not.toContain('Obs:');
  });

  it('prints multiple copies', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, copies: 2 });

    expect(popupSpy).toHaveBeenCalledTimes(2);
  });

  it('adds kitchen label when kitchen copy enabled', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('COZINHA');
  });

  it('does not show kitchen label when disabled', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, printKitchenCopy: false });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).not.toContain('COZINHA');
  });

  it('gives the highlighted order code readable spacing', async () => {
    await adapter.printOrder({ code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString() }, defaultConfig);
    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('letter-spacing: 1px');
    expect(html).toContain('font-weight:700');
    expect(html).not.toContain('font-weight:900');
  });

  it('applies highlight to order code when enabled', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, highlightOrderNumber: true });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('font-size:22px;font-weight:700');
  });

  it('uses smaller code without highlight when disabled', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, highlightOrderNumber: false });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).not.toContain('font-weight:900');
  });

  it('includes footer text in receipt', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, footerText: 'Volte sempre!' });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('Volte sempre!');
  });

  it('shows fulfillment and payment in tags', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
      fulfillmentType: 1, paymentMethod: 1, addressSummary: 'Rua A, 123',
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('Entrega');
    expect(html).toContain('Pix online');
    expect(html).toContain('Rua A, 123');
  });

  it('labels a pickup order as Retirada instead of leaving it blank', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
      fulfillmentType: 2,
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('Retirada');
    expect(html).not.toContain('Entrega');
  });

  it('renders the item qualifier, options and note in an extras row', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 33, createdAtUtc: new Date().toISOString(),
      items: [{
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 33,
        variationName: 'Grande',
        optionNames: ['Bacon', 'Cheddar'],
        notes: 'sem cebola',
      }],
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('X-Burger (Grande)');
    expect(html).toContain('+ Bacon');
    expect(html).toContain('+ Cheddar');
    expect(html).toContain('<strong>! SEM CEBOLA</strong>');
    expect(html).toContain('class="extras"');
  });

  it('drops a nameless item instead of printing an orphan price row', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 10, createdAtUtc: new Date().toISOString(),
      items: [{ name: ' ', quantity: 1, unitPrice: 10, variationName: 'Grande' }],
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).not.toContain('(Grande)');
    expect(html).not.toContain('class="linetotal"');
  });

  it('does not emit an extras row when the item has no details', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 25, createdAtUtc: new Date().toISOString(),
      items: [{ name: 'X-Burger', quantity: 1, unitPrice: 25 }],
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('X-Burger');
    expect(html).not.toContain('class="extras"');
  });

  it('escapes item details so customer input cannot inject markup', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 25, createdAtUtc: new Date().toISOString(),
      items: [{ name: 'X-Burger', quantity: 1, unitPrice: 25, notes: '<script>alert(1)</script>' }],
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;SCRIPT&gt;');
  });

  it('prints the store name in the header when the logo option is on', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, printLogo: true, storeName: 'Pizzaria do Ze' });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('<h2');
    expect(html).toContain('Pizzaria do Ze');
    // The printer name is a device label, not a store header.
    expect(html).not.toContain('Test');
  });

  it('omits the header when the logo option is off even with a store name set', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, printLogo: false, storeName: 'Pizzaria do Ze' });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).not.toContain('Pizzaria do Ze');
  });

  it('suppresses only the line whose toggle is off', async () => {
    await adapter.printOrder({
      code: 'ABC123', customerName: 'Joao', customerPhoneNumber: '11999998888',
      deliveryDriverName: 'Ana Motoboy', notes: 'Tocar a campainha', addressSummary: 'Rua A, 123',
      total: 30, createdAtUtc: new Date().toISOString(),
    }, {
      ...defaultConfig,
      printPhoneNumber: false,
      printDeliveryDriver: false,
      printAddress: false,
      printOrderNotes: false,
    });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).not.toContain('11999998888');
    expect(html).not.toContain('Ana Motoboy');
    expect(html).not.toContain('Rua A, 123');
    expect(html).not.toContain('Obs:');
    // The rest of the ticket keeps printing.
    expect(html).toContain('Joao');
    expect(html).toContain('Total');
  });

  it('drops only the item options when that toggle is off', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 33, createdAtUtc: new Date().toISOString(),
      items: [{
        name: 'X-Burger', quantity: 1, unitPrice: 33,
        optionNames: ['Bacon'], notes: 'sem cebola',
      }],
    }, { ...defaultConfig, printItemOptions: false });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).not.toContain('+ Bacon');
    // The item note is not an option: the kitchen still needs it.
    expect(html).toContain('<strong>! SEM CEBOLA</strong>');
  });

  it('splits the item price into its own row when the layout asks for it', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 66, createdAtUtc: new Date().toISOString(),
      items: [{ name: 'X-Burger', quantity: 2, unitPrice: 33 }],
    }, { ...defaultConfig, itemPriceLayout: 'two-lines' });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('<td class="qty">2x</td><td></td>');
    expect(html).toContain('<td colspan="3" class="linetotal">');
  });

  it('keeps the item price on the item row under the automatic layout', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 66, createdAtUtc: new Date().toISOString(),
      items: [{ name: 'X-Burger', quantity: 2, unitPrice: 33 }],
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('<td class="name">X-Burger</td><td class="qty">2x</td><td class="linetotal">');
    expect(html).not.toContain('<td colspan="3" class="linetotal">');
  });

  it('declares the configured paper size on the print page', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, paperWidth: '80mm' });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('@page { size: 80mm auto; margin: 0; }');
    expect(html).toContain('style="width:80mm"');
  });

  it('uses wider paper for 80mm config', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, paperWidth: '80mm' });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('80mm');
  });

  it('uses narrow paper for 58mm config', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, paperWidth: '58mm' });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('58mm');
  });

  it('caps a very long order at MAX_ITEMS and says how many were left out', async () => {
    const items = Array.from({ length: 52 }, (_, i) => ({ name: `Item ${i + 1}`, quantity: 1, unitPrice: 10 }));

    await adapter.printOrder({
      code: 'ABC123', total: 520, createdAtUtc: new Date().toISOString(), items,
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html).toContain('Item 50');
    expect(html).not.toContain('Item 51');
    expect(html).toContain('... (+2 itens nao impressos)');
  });

  it('does not spend a capped slot on an item with no printable name', async () => {
    const items = [
      { name: '   ', quantity: 1, unitPrice: 10 },
      ...Array.from({ length: 50 }, (_, i) => ({ name: `Item ${i + 1}`, quantity: 1, unitPrice: 10 })),
    ];

    await adapter.printOrder({
      code: 'ABC123', total: 500, createdAtUtc: new Date().toISOString(), items,
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    // 50 printable items fill the cap exactly; the nameless one never counted.
    expect(html).toContain('Item 50');
    expect(html).not.toContain('itens nao impressos');
  });

  it('resolves silently when popup is blocked', async () => {
    window.open = jest.fn().mockReturnValue(null);

    await expect(adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, defaultConfig)).resolves.toBeUndefined();
  });

  it('ends every ticket with the paper margin the next print needs', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, defaultConfig);

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    // Six feed blocks mirror the ESC/POS tail: the ticket stops a little below its last line.
    expect(html.match(/<div class="feed"><\/div>/g)).toHaveLength(6);
  });

  it('keeps the same margin with auto cut on, since the browser cannot cut', async () => {
    await adapter.printOrder({
      code: 'ABC123', total: 30, createdAtUtc: new Date().toISOString(),
    }, { ...defaultConfig, autoCut: true });

    const html = popupSpy.mock.results[0].value.document.write.mock.calls[0][0] as string;
    expect(html.match(/<div class="feed"><\/div>/g)).toHaveLength(6);
  });
});
