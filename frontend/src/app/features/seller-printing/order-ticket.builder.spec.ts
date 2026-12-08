import { FulfillmentType } from '../../shared/enums/fulfillment-type.enum';
import { PaymentMethod } from '../../shared/enums/payment-method.enum';
import {
  buildOrderTicketLines,
  buildTestTicketLines,
  columnsFor,
  fulfillmentLabel,
  paymentLabel,
  ticketRoles,
} from './order-ticket.builder';
import { PrintableOrder, PrintingConfig } from './seller-printing.models';

const config: PrintingConfig = {
  presetId: '', printerName: '', connectionType: 'android-bluetooth',
  paperWidth: '58mm', copies: 1, autoCut: false, autoPrint: false,
  printKitchenCopy: false, printCounterCopy: false, printCustomerReceipt: false,
  printLogo: false, highlightOrderNumber: true, footerText: '',
  storeName: '', wifiIpAddress: '', wifiPort: 9100,
  printPhoneNumber: true, printAddress: true, printOrderNotes: true,
  printDeliveryDriver: true, printItemOptions: true, itemPriceLayout: 'auto',
  savedMacAddress: '', adapterId: 'escpos-bluetooth',
};

const order: PrintableOrder = {
  code: 'URB-1',
  customerName: 'Joao',
  customerPhoneNumber: '11999998888',
  deliveryDriverName: 'Ana Motoboy',
  fulfillmentType: FulfillmentType.Delivery,
  paymentMethod: PaymentMethod.CashOnDelivery,
  addressSummary: 'Rua das Flores, 100, Centro, Sao Paulo',
  notes: 'Tocar a campainha',
  total: 33,
  createdAtUtc: '2026-11-27T12:00:00Z',
  items: [{ name: 'X-Burger', quantity: 1, unitPrice: 33 }],
};

const texts = (lines: ReturnType<typeof buildOrderTicketLines>): string[] => lines.map((line) => line.text);

describe('order-ticket.builder', () => {
  it('prints the authoritative subtotal and delivery fee before the total', () => {
    const pricedOrder = { ...order, subtotal: 28, deliveryFee: 5 };
    const lines = texts(buildOrderTicketLines(pricedOrder, config, ''));
    expect(lines).toContain('Subtotal R$ 28,00');
    expect(lines).toContain('Entrega R$ 5,00');
    expect(lines).toContain('TOTAL R$ 33,00');
  });

  describe('labels', () => {
    it('maps every payment method to the same text the .NET agent prints', () => {
      expect(paymentLabel(PaymentMethod.PixOnline)).toBe('Pix online');
      expect(paymentLabel(PaymentMethod.CardOnline)).toBe('Cartao online');
      expect(paymentLabel(PaymentMethod.CashOnDelivery)).toBe('Dinheiro');
      expect(paymentLabel(PaymentMethod.CardOnDelivery)).toBe('Cartao na entrega');
      expect(paymentLabel(PaymentMethod.PixOnDelivery)).toBe('Pix na maquininha');
      expect(paymentLabel(PaymentMethod.DebitOnDelivery)).toBe('Debito');
      expect(paymentLabel(PaymentMethod.CreditOnDelivery)).toBe('Credito');
      expect(paymentLabel(undefined)).toBe('-');
    });

    it('maps the fulfillment type, which is 1-based', () => {
      expect(fulfillmentLabel(FulfillmentType.Delivery)).toBe('Entrega');
      expect(fulfillmentLabel(FulfillmentType.PickUp)).toBe('Retirada');
      expect(fulfillmentLabel(undefined)).toBe('');
    });
  });

  describe('header', () => {
    it('separates the order code and preserves long codes without cutting them', () => {
      const code = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ12345678901234';
      const lines = buildOrderTicketLines({ ...order, code }, config, '');
      expect(lines[0].text).toBe('PEDIDO');
      const codeLines = lines.slice(1, lines.findIndex((line) => line.text.startsWith('Cliente:')));
      expect(codeLines.map((line) => line.text).join('')).toBe(`# ${code}`);
      expect(codeLines.every((line) => line.text.length <= 32 && line.bold)).toBe(true);
      const divider = lines.findIndex((line) => line.text === '-'.repeat(32));
      expect(lines[divider - 1].text).toBe('');
    });

    it('prints the customer, phone, driver, payment, fulfillment, address and order note', () => {
      const lines = texts(buildOrderTicketLines(order, config, ''));

      expect(lines).toContain('# URB-1');
      expect(lines).toContain('Cliente: Joao');
      expect(lines).toContain('Telefone: 11999998888');
      expect(lines).toContain('Entregador: Ana Motoboy');
      expect(lines).toContain('Pagamento: Dinheiro');
      expect(lines).toContain('Tipo: Entrega');
      expect(lines.join('\n')).toContain('Endereco: Rua das Flores, 100,');
      expect(lines).toContain('Obs: Tocar a campainha');
    });

    it('keeps the same field order as the local agent', () => {
      const lines = texts(buildOrderTicketLines(order, config, ''));

      expect(lines.slice(0, 10)).toEqual([
        'PEDIDO',
        '# URB-1',
        'Cliente: Joao',
        'Telefone: 11999998888',
        'Entregador: Ana Motoboy',
        'Pagamento: Dinheiro',
        'Tipo: Entrega',
        'Endereco: Rua das Flores, 100,',
        'Centro, Sao Paulo',
        'Obs: Tocar a campainha',
      ]);
    });

    it('falls back to "Cliente" when no name was sent', () => {
      const lines = texts(buildOrderTicketLines({ code: 'URB-2', total: 10, createdAtUtc: '' }, config, ''));

      expect(lines).toContain('Cliente: Cliente');
      expect(lines.some((line) => line.startsWith('Telefone:'))).toBe(false);
      expect(lines.some((line) => line.startsWith('Entregador:'))).toBe(false);
      expect(lines.some((line) => line.startsWith('Pagamento:'))).toBe(false);
      expect(lines.some((line) => line.startsWith('Tipo:'))).toBe(false);
    });

    it('keeps the title text and only drops the emphasis when the order number is not highlighted', () => {
      const lines = buildOrderTicketLines(order, { ...config, highlightOrderNumber: false }, '');

      expect(texts(lines)).toContain('# URB-1');
      expect(lines.find((line) => line.text === '# URB-1')?.bold).toBe(false);
    });

    it('prints the role header above the order code', () => {
      const lines = texts(buildOrderTicketLines(order, config, '*** COZINHA ***'));

      expect(lines.slice(0, 3)).toEqual(['*** COZINHA ***', 'PEDIDO', '# URB-1']);
    });

    it('prints the store name and a divider when the logo header is enabled', () => {
      const lines = texts(buildOrderTicketLines(order, {
        ...config, printLogo: true, printerName: 'Burger do Ze',
      }, ''));

      expect(lines[0]).toBe('Burger do Ze');
      expect(lines[1]).toBe('-'.repeat(32));
    });

    it('prefers the store name over the printer name in the header', () => {
      const lines = texts(buildOrderTicketLines(order, {
        ...config, printLogo: true, printerName: 'POS-58 Balcao', storeName: 'Pizzaria do Ze',
      }, ''));

      expect(lines[0]).toBe('Pizzaria do Ze');
    });

    it('keeps a double-sized header inside half the paper, on both widths', () => {
      // `GS !` doubles the glyph width: a header cut to the full width would wrap onto a second
      // physical line. The budget is the columns the paper actually shows.
      const longName = 'Lanchonete do Ze e da Maria';

      for (const paperWidth of ['58mm', '80mm'] as const) {
        const lines = buildOrderTicketLines(order, { ...config, printLogo: true, storeName: longName, paperWidth }, '');
        const header = lines.find((line) => line.doubleSize);
        const columns = paperWidth === '80mm' ? 48 : 32;

        expect(header?.text.length).toBeLessThanOrEqual(columns / 2);
        expect(header?.text.endsWith('...')).toBe(true);
      }
    });

    it('omits the header when the logo option is off even with a store name set', () => {
      const lines = texts(buildOrderTicketLines(order, {
        ...config, printLogo: false, storeName: 'Pizzaria do Ze',
      }, ''));

      expect(lines[0]).toBe('PEDIDO');
      expect(lines).not.toContain('Pizzaria do Ze');
    });

    it('suppresses only the line whose toggle is off', () => {
      const lines = texts(buildOrderTicketLines(order, {
        ...config,
        printPhoneNumber: false,
        printDeliveryDriver: false,
        printAddress: false,
        printOrderNotes: false,
      }, ''));

      expect(lines).not.toContain('Telefone: 11999998888');
      expect(lines).not.toContain('Entregador: Ana Motoboy');
      expect(lines.some((line) => line.startsWith('Endereco:'))).toBe(false);
      expect(lines.some((line) => line.startsWith('Obs:'))).toBe(false);

      // The rest of the ticket keeps printing.
      expect(lines).toContain('Cliente: Joao');
      expect(lines).toContain('Pagamento: Dinheiro');
      expect(lines).toContain('Tipo: Entrega');
      expect(lines).toContain('X-Burger');
    });

    it.each(['58mm', '80mm'] as const)('preserves a long address and its complement on %s paper', (paperWidth) => {
      const address = `${'Rua Exemplo '.repeat(15)}123, Apartamento 42 Bloco B, Bairro Centro, Cidade Final`;
      const lines = texts(buildOrderTicketLines({ ...order, addressSummary: address }, { ...config, paperWidth }, ''));
      const start = lines.findIndex((line) => line.startsWith('Endereco:'));
      const end = lines.findIndex((line) => line.startsWith('Obs:'));
      expect(lines.slice(start, end).join(' ').replace('Endereco: ', '')).toBe(address);
    });

    it('wraps a long address before the order note', () => {
      const address = 'Rua Muito Comprida Das Flores Numero Cento e Vinte e Tres Apartamento Dois Bloco B Bairro Jardim Primavera Cidade Sao Paulo Estado SP';
      const lines = texts(buildOrderTicketLines({ ...order, addressSummary: address }, config, ''));
      const start = lines.findIndex((line) => line.startsWith('Endereco:'));
      const end = lines.findIndex((line) => line.startsWith('Obs:'));
      expect(lines.slice(start, end).join(' ').replace('Endereco: ', '')).toBe(address);
      expect(lines.every((line) => line.length <= 32)).toBe(true);
    });

    it('wraps the order note over at most six lines and marks the cut', () => {
      const lines = texts(buildOrderTicketLines({
        ...order,
        notes: Array.from({ length: 40 }, (_, index) => `nota${index}`).join(' '),
      }, config, ''));

      const start = lines.findIndex((line) => line.startsWith('Obs:'));
      expect(start).toBeGreaterThanOrEqual(0);
      expect(lines[start + 5].endsWith('...')).toBe(true);
      // A blank line separates the customer block from the divider.
      expect(lines[start + 6]).toBe('');
      expect(lines[start + 7]).toBe('-'.repeat(32));
      expect(lines.every((line) => line.length <= 32)).toBe(true);
    });

    it('caps the phone so a pasted blob cannot blow up the header', () => {
      const lines = texts(buildOrderTicketLines({ ...order, customerPhoneNumber: '9'.repeat(80) }, config, ''));

      // The value is capped at 25 chars (already marked with "..."), then the whole line is fitted
      // to the paper — two ellipses never survive next to each other, the last cut wins.
      const phoneLine = lines.find((line) => line.startsWith('Telefone:'));
      expect(phoneLine).toHaveLength(32);
      expect(phoneLine?.endsWith('...')).toBe(true);
      expect(phoneLine).toBe(`Telefone: ${'9'.repeat(19)}...`);
    });
  });

  describe('body', () => {
    it('itemizes the order between two dividers and right-aligns the total', () => {
      const lines = buildOrderTicketLines(order, config, '');
      const text = texts(lines);

      const itemIndex = text.indexOf('X-Burger');
      const totalIndex = text.indexOf('TOTAL R$ 33,00');

      expect(text[itemIndex - 1]).toBe('-'.repeat(32));
      expect(text[itemIndex + 1]).toBe('  1 x R$ 33,00 = R$ 33,00');
      expect(text[totalIndex - 1]).toBe('-'.repeat(32));
      expect(text[totalIndex + 1]).toBe('-'.repeat(32));
      expect(lines[totalIndex]).toMatchObject({ align: 'right', bold: true });
    });

    it('falls back to the items summary when the payload has no items', () => {
      const text = texts(buildOrderTicketLines({
        code: 'URB-3', total: 20, createdAtUtc: '', itemsSummary: '3x X-Burger, 1x Coca',
      }, config, ''));

      expect(text).toContain('3x X-Burger, 1x Coca');
    });

    it('prints nothing in the body when there is neither an item nor a summary', () => {
      const lines = buildOrderTicketLines({ code: 'URB-4', total: 0, createdAtUtc: '' }, config, '');

      expect(texts(lines).filter((line) => line.startsWith('-'))).toHaveLength(3);
    });

    it('drops an item whose sanitized name is empty instead of printing an orphan price line', () => {
      const text = texts(buildOrderTicketLines({
        ...order,
        items: [{ name: '\u0001\u0002', quantity: 1, unitPrice: 10 }],
        itemsSummary: '1x Fantasma',
      }, config, ''));

      expect(text).toContain('1x Fantasma');
      expect(text.some((line) => line.includes('R$ 10,00 ='))).toBe(false);
    });

    it('drops a nameless item even when it carries a variation or weight', () => {
      const text = texts(buildOrderTicketLines({
        ...order,
        items: [
          { name: ' ', quantity: 1, unitPrice: 10, variationName: 'Grande' },
          { name: '', quantity: 1, unitPrice: 20, weightGrams: 600 },
        ],
        itemsSummary: '1x Fantasma',
      }, config, ''));

      // The qualifier alone (" (Grande)") would be an orphan line the .NET agent never prints.
      expect(text).toContain('1x Fantasma');
      expect(text.some((line) => line.includes('(Grande)'))).toBe(false);
      expect(text.some((line) => line.includes('R$ 10,00 ='))).toBe(false);
      expect(text.some((line) => line.includes('R$ 20,00 ='))).toBe(false);
    });

    it('announces the items it could not print', () => {
      const items = Array.from({ length: 52 }, (_, index) => ({ name: `Item ${index}`, quantity: 1, unitPrice: 1 }));
      const text = texts(buildOrderTicketLines({ ...order, items, total: 52 }, config, ''));

      expect(text).toContain('... (+2 itens nao impressos)');
    });

    it('prints the item options by default and drops only them when disabled', () => {
      const withOptions = { ...order, items: [{ name: 'X-Burger', quantity: 1, unitPrice: 33, optionNames: ['Bacon'], notes: 'sem cebola' }] };

      const printed = texts(buildOrderTicketLines(withOptions, config, ''));
      const suppressed = texts(buildOrderTicketLines(withOptions, { ...config, printItemOptions: false }, ''));

      expect(printed).toContain('  + Bacon');
      expect(suppressed).not.toContain('  + Bacon');
      // The item note is not an option: it keeps printing so the kitchen still sees it.
      expect(suppressed).toContain('  ! SEM CEBOLA');
    });

    it('keeps an item price on one line while it fits the paper', () => {
      const text = texts(buildOrderTicketLines(order, config, ''));

      expect(text).toContain('  1 x R$ 33,00 = R$ 33,00');
    });

    it('always splits the item price into two lines when the layout asks for it', () => {
      const text = texts(buildOrderTicketLines(order, { ...config, itemPriceLayout: 'two-lines' }, ''));
      const total = 'R$ 33,00';

      expect(text).toContain('  1 x R$ 33,00');
      expect(text).toContain(' '.repeat(32 - total.length) + total);
    });

    it('lays the ticket out over 48 columns on 80mm paper', () => {
      const text = texts(buildOrderTicketLines(order, { ...config, paperWidth: '80mm' }, ''));

      expect(text).toContain('-'.repeat(48));
      expect(text.every((line) => line.length <= 48)).toBe(true);
    });
  });

  describe('trailer', () => {
    it('prints the footer centred and the copy counter when there is more than one copy', () => {
      const lines = buildOrderTicketLines(order, { ...config, copies: 2, footerText: 'Volte sempre' }, '', 1);

      expect(lines[lines.length - 2]).toMatchObject({ text: 'Volte sempre', align: 'center' });
      expect(lines[lines.length - 1]).toMatchObject({ text: 'Via 2 de 2', align: 'center' });
    });

    it('omits the copy counter on a single-copy ticket', () => {
      const text = texts(buildOrderTicketLines(order, config, ''));

      expect(text.some((line) => line.startsWith('Via '))).toBe(false);
    });

    it('wraps the footer instead of letting the printer clip it', () => {
      const text = texts(buildOrderTicketLines(order, {
        ...config, footerText: 'Obrigado pela preferencia e volte sempre que quiser',
      }, ''));

      expect(text).toContain('Obrigado pela preferencia e');
      expect(text.every((line) => line.length <= 32)).toBe(true);
    });
  });

  it('never emits a control character, so no text field can reach the printer as a command', () => {
    const attack = '\u001b@\u001bd\u0003\r\nsem cebola';
    const lines = buildOrderTicketLines({
      ...order,
      customerName: attack,
      addressSummary: attack,
      notes: attack,
      items: [{ name: attack, quantity: 1, unitPrice: 1, optionNames: [attack], notes: attack }],
    }, config, '');

    for (const line of lines) {
      expect(line.text).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    }
  });

  it('never exceeds the paper width at 80mm either', () => {
    const lines = buildOrderTicketLines(order, { ...config, paperWidth: '80mm' }, '');

    expect(lines.every((line) => line.text.length <= 48)).toBe(true);
    expect(lines.filter((line) => line.text.startsWith('---'))).toHaveLength(3);
    expect(lines.find((line) => line.text.startsWith('---'))?.text).toHaveLength(48);
  });

  describe('paper and roles', () => {
    it('maps the paper width to the columns the printer prints', () => {
      expect(columnsFor('58mm')).toBe(32);
      expect(columnsFor('80mm')).toBe(48);
    });

    it('prints every role the store enabled, in kitchen → counter → customer order', () => {
      expect(ticketRoles({
        ...config,
        printCustomerReceipt: true,
        printCounterCopy: true,
        printKitchenCopy: true,
      })).toEqual(['*** COZINHA ***', '*** BALCAO ***', '*** CLIENTE ***']);
    });

    it('prints a single header-less ticket when no role is enabled', () => {
      expect(ticketRoles(config)).toEqual(['']);
    });
  });

  describe('test page', () => {
    it('identifies urbeat, the printer and the configured target', () => {
      const lines = texts(buildTestTicketLines(
        { ...config, printerName: 'POS-58 Balcao' },
        0,
        'Wi-Fi: 10.0.0.7:9101',
      ));

      expect(lines[0]).toBe('urbeat - TESTE');
      expect(lines).toContain('Impressora configurada!');
      expect(lines).toContain('POS-58 Balcao');
      expect(lines).toContain('Wi-Fi: 10.0.0.7:9101');
      expect(lines.some((line) => /\d{2}\/\d{2}\/\d{4}/.test(line))).toBe(true);
    });

    it('omits the target line when the transport has no device to name', () => {
      const lines = texts(buildTestTicketLines({ ...config, printerName: 'POS-58' }, 0, ''));

      expect(lines).toEqual(['urbeat - TESTE', 'Impressora configurada!', 'POS-58', expect.any(String)]);
    });

    it('counts the vias only when more than one copy was requested', () => {
      expect(texts(buildTestTicketLines(config, 1, ''))).not.toContain('Via 2 de 1');
      expect(texts(buildTestTicketLines({ ...config, copies: 2 }, 1, ''))).toContain('Via 2 de 2');
    });

    it('uses the same double-sized store header as the order ticket', () => {
      const lines = buildTestTicketLines({
        ...config, printLogo: true, storeName: 'Lanchonete do Ze e da Maria',
      }, 0, '');

      expect(lines[0].doubleSize).toBe(true);
      expect(lines[0].align).toBe('center');
      expect(lines[0].text).toHaveLength(16);
      expect(lines[1].text).toBe('-'.repeat(32));
    });

    it('never lets the target label exceed the paper width', () => {
      for (const paperWidth of ['58mm', '80mm'] as const) {
        const lines = buildTestTicketLines({ ...config, paperWidth }, 0, `Bluetooth: ${'66:'.repeat(40)}`);
        const columns = columnsFor(paperWidth);

        expect(lines.every((line) => line.text.length <= columns)).toBe(true);
        expect(lines.find((line) => line.text.startsWith('Bluetooth:'))?.text.endsWith('...')).toBe(true);
      }
    });

    it('never emits a control character from the target label either', () => {
      const lines = buildTestTicketLines(config, 0, '\u001b@\u001bd\u0003 alvo');

      for (const line of lines) {
        expect(line.text).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
      }
    });
  });
});
