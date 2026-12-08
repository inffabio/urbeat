import { PrintableOrder, PrintingConfig } from '../seller-printing.models';
import { EscPosAdapterBase } from './escpos-adapter.base';

const config: PrintingConfig = {
  presetId: '', printerName: 'POS-58', connectionType: 'wifi',
  paperWidth: '58mm', copies: 1, autoCut: false, autoPrint: false,
  printKitchenCopy: false, printCounterCopy: false, printCustomerReceipt: false,
  printLogo: false, highlightOrderNumber: true, footerText: '',
  storeName: '', wifiIpAddress: '10.0.0.7', wifiPort: 9100,
  printPhoneNumber: true, printAddress: true, printOrderNotes: true,
  printDeliveryDriver: true, printItemOptions: true, itemPriceLayout: 'auto',
  savedMacAddress: '', adapterId: 'fake',
};

const order: PrintableOrder = {
  code: 'URB-1', customerName: 'Joao', total: 33, createdAtUtc: '2026-11-27T12:00:00Z',
  items: [{ name: 'X-Burger', quantity: 1, unitPrice: 33 }],
};

const printedText = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');

/** Concrete transport used only to observe what the base class writes and in which order. */
class FakeEscPosAdapter extends EscPosAdapterBase {
  override readonly id = 'fake';
  override readonly name = 'Fake';
  override readonly manufacturer = 'Test';
  override readonly description = 'Test transport';
  readonly sent: Uint8Array[] = [];
  label = '';
  validateCalls = 0;
  validateError: Error | null = null;

  override isAvailable(): boolean { return true; }
  override platform() { return 'web' as const; }

  protected override validate(): void {
    this.validateCalls++;
    if (this.validateError) throw this.validateError;
  }

  protected override targetLabel(): string { return this.label; }

  protected override async send(bytes: Uint8Array): Promise<void> {
    this.sent.push(bytes);
  }
}

describe('EscPosAdapterBase', () => {
  let adapter: FakeEscPosAdapter;

  beforeEach(() => {
    adapter = new FakeEscPosAdapter();
  });

  describe('printOrder', () => {
    it('sends one encoded ticket per copy and per role, copies outermost', async () => {
      await adapter.printOrder(order, {
        ...config,
        copies: 2,
        printKitchenCopy: true,
        printCounterCopy: true,
      });

      const tickets = adapter.sent.map(printedText);
      expect(tickets).toHaveLength(4);
      expect(tickets[0]).toContain('*** COZINHA ***');
      expect(tickets[0]).toContain('Via 1 de 2');
      expect(tickets[1]).toContain('*** BALCAO ***');
      expect(tickets[1]).toContain('Via 1 de 2');
      expect(tickets[2]).toContain('*** COZINHA ***');
      expect(tickets[2]).toContain('Via 2 de 2');
      expect(tickets[3]).toContain('*** BALCAO ***');
      expect(tickets[3]).toContain('Via 2 de 2');
    });

    it('prints a single header-less ticket when every role toggle is off', async () => {
      await adapter.printOrder(order, config);

      expect(adapter.sent).toHaveLength(1);
      const text = printedText(adapter.sent[0]);
      expect(text).toContain('PEDIDO');
      expect(text).toContain('# URB-1');
      expect(text).not.toContain('***');
      expect(text).not.toContain('Via ');
    });

    it('passes the store auto-cut setting through to the encoder', async () => {
      await adapter.printOrder(order, { ...config, autoCut: false });
      expect(printedText(adapter.sent[0])).not.toContain('\u001bd');

      adapter.sent.length = 0;
      await adapter.printOrder(order, { ...config, autoCut: true });
      expect(printedText(adapter.sent[0])).toContain('\u001bd\u0003');
    });

    it('validates before the first ticket leaves the printer', async () => {
      adapter.validateError = new Error('Informe o IP da impressora Wi-Fi');

      await expect(adapter.printOrder(order, config)).rejects.toThrow('Informe o IP');
      expect(adapter.validateCalls).toBe(1);
      expect(adapter.sent).toHaveLength(0);
    });
  });

  describe('printTestPage', () => {
    it('prints the target line the transport provides', async () => {
      adapter.label = 'Wi-Fi: 10.0.0.7:9100';

      await adapter.printTestPage(config);

      const text = printedText(adapter.sent[0]);
      expect(text).toContain('urbeat - TESTE');
      expect(text).toContain('Impressora configurada!');
      expect(text).toContain('POS-58');
      expect(text).toContain('Wi-Fi: 10.0.0.7:9100');
    });

    it('honours the copy count and counts the vias', async () => {
      await adapter.printTestPage({ ...config, copies: 2 });

      expect(adapter.sent).toHaveLength(2);
      expect(printedText(adapter.sent[0])).toContain('Via 1 de 2');
      expect(printedText(adapter.sent[1])).toContain('Via 2 de 2');
    });

    it('validates before printing the test page too', async () => {
      adapter.validateError = new Error('sem endereco');

      await expect(adapter.printTestPage(config)).rejects.toThrow('sem endereco');
      expect(adapter.sent).toHaveLength(0);
    });
  });
});
