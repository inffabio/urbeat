import { buildOrderTicketLines, buildTestTicketLines, ticketRoles } from '../order-ticket.builder';
import { PrintableOrder, PrintingConfig } from '../seller-printing.models';
import { PrinterAdapter } from '../adapters/printer-adapter.abstract';
import { encodeTicketLines } from './escpos-encoder';

/**
 * Base for every transport that writes raw ESC/POS bytes: Bluetooth SPP, Bluetooth LE, a TCP
 * socket on port 9100 and (still) the backend proxy. Each subclass only says how to open its wire
 * and what to print on the test page — the ticket layout, the copy/role loop and the command
 * sequence are written once, here, so a new transport cannot print a different ticket.
 *
 * Kept free of constructor dependencies so subclasses stay `@Injectable({ providedIn: 'root' })`
 * with Angular's normal inject() calls.
 */
export abstract class EscPosAdapterBase extends PrinterAdapter {
  /** Writes one complete, already-encoded ticket. Errors must reject with a seller-readable message. */
  protected abstract send(bytes: Uint8Array, config: PrintingConfig): Promise<void>;

  /** Device line of the test page ("Wi-Fi: 10.0.0.7:9100"); empty string omits the line. */
  protected abstract targetLabel(config: PrintingConfig): string;

  /**
   * Fails before a single ticket is sent when the store configuration cannot work (a Wi-Fi printer
   * with no address). Transport-specific and synchronous on purpose: nothing may be printed on the
   * wrong device just because the error surfaced later.
   */
  protected validate(_config: PrintingConfig): void {}

  override async printTestPage(config: PrintingConfig): Promise<void> {
    this.validate(config);
    const label = this.targetLabel(config);
    for (let copy = 0; copy < config.copies; copy++) {
      await this.send(encodeTicketLines(buildTestTicketLines(config, copy, label), config.autoCut), config);
    }
  }

  override async printOrder(order: PrintableOrder, config: PrintingConfig): Promise<void> {
    this.validate(config);
    // Copies are outer and roles inner: a two-copy kitchen/counter ticket must leave the printer
    // as COZINHA, BALCAO, COZINHA, BALCAO — the order the two hand-written adapters already used.
    for (let copy = 0; copy < config.copies; copy++) {
      for (const role of ticketRoles(config)) {
        await this.send(encodeTicketLines(buildOrderTicketLines(order, config, role, copy), config.autoCut), config);
      }
    }
  }
}
