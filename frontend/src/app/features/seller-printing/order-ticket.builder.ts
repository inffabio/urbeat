import { formatSaoPauloDateTime } from '../../core/utils/sao-paulo-date.helper';
import { FulfillmentType } from '../../shared/enums/fulfillment-type.enum';
import { PaymentMethod } from '../../shared/enums/payment-method.enum';
import {
  buildItemDetailLines,
  formatBrl,
  itemNameLines,
  itemPriceLines,
  sanitizeText,
  truncateToWidth,
  wrapWords,
} from './printable-item.mapper';
import { PrintableOrder, PrinterPaperWidth, PrintingConfig } from './seller-printing.models';

/**
 * One line of the thermal ticket. Every ESC/POS transport (Bluetooth SPP, BLE, Wi-Fi socket and the
 * backend proxy) renders this same array through `encodeTicketLines`, and the browser adapter
 * renders it as HTML, so no paper path can drift from the others — before this builder existed the
 * Bluetooth ticket printed the customer phone and the Wi-Fi one did not, and neither printed the
 * delivery address or the order note that the local .NET agent has always printed.
 */
export interface TicketLine {
  text: string;
  align: 'left' | 'center' | 'right';
  /** ESC/POS `ESC E` — used for the order code when highlighted, the role header and the total. */
  bold?: boolean;
  /** ESC/POS `GS !` — reserved for the store name in the logo header. */
  doubleSize?: boolean;
}

/** Mirrors `OrderTicketFormatter` caps, so the paper ticket reads the same on every path. */
const MAX_CODE_LENGTH = 40;
const MAX_NAME_LENGTH = 60;
const MAX_PHONE_LENGTH = 25;
const MAX_DRIVER_LENGTH = 60;
// The order snapshot permits 420 characters across address fields plus separators.
const MAX_ADDRESS_LENGTH = 512;
const MAX_ADDRESS_LINES = 64;
const MAX_ORDER_NOTES_LENGTH = 300;
const MAX_ORDER_NOTES_LINES = 6;
const MAX_SUMMARY_LENGTH = 160;
const MAX_SUMMARY_LINES = 4;
const MAX_FOOTER_LENGTH = 120;
const MAX_FOOTER_LINES = 3;
/** The test page prints the device it went to (MAC, IP:port or BLE name) — a long one is cut. */
const MAX_TARGET_LENGTH = 120;
/**
 * Upper bound on printed items, mirrored by `OrderTicketFormatter.MaxItems` in the print agent. A
 * long order must not turn one ticket into metres of paper, but it must never be cut silently — the
 * renderers print how many were left out.
 */
export const MAX_ITEMS = 50;

export function paymentLabel(method: number | undefined): string {
  switch (method) {
    case PaymentMethod.PixOnline: return 'Pix online';
    case PaymentMethod.CardOnline: return 'Cartao online';
    case PaymentMethod.CashOnDelivery: return 'Dinheiro';
    case PaymentMethod.CardOnDelivery: return 'Cartao na entrega';
    case PaymentMethod.PixOnDelivery: return 'Pix na maquininha';
    case PaymentMethod.DebitOnDelivery: return 'Debito';
    case PaymentMethod.CreditOnDelivery: return 'Credito';
    default: return '-';
  }
}

/** `FulfillmentType` is Delivery = 1, PickUp = 2 — not zero-based. */
export function fulfillmentLabel(type: number | undefined): string {
  switch (type) {
    case FulfillmentType.Delivery: return 'Entrega';
    case FulfillmentType.PickUp: return 'Retirada';
    default: return '';
  }
}

/**
 * Builds the full order ticket in the same order as `OrderTicketFormatter.AppendTicket`:
 * role header → order code → customer, phone, driver, payment, fulfillment, address, order note →
 * divider → items → divider → total → divider → footer and copy counter.
 *
 * `copy` is zero-based; the "Via x de y" line only appears when more than one copy was requested.
 */
export function buildOrderTicketLines(
  order: PrintableOrder,
  config: PrintingConfig,
  role: string,
  copy = 0,
): TicketLine[] {
  const width = paperWidthOf(config);
  const lines: TicketLine[] = [];

  // Store header, mirroring `OrderTicketFormatter.AppendStoreHeader`: the store name when the
  // seller filled it in, otherwise the printer name older configurations already used.
  const storeHeader = sanitizeText(config.storeName, MAX_NAME_LENGTH)
    || sanitizeText(config.printerName, MAX_NAME_LENGTH);
  if (config.printLogo && storeHeader) {
    // `doubleSize` is `GS ! 0x11`: every glyph takes two columns, so a header truncated to the full
    // paper width would occupy 64 columns on 32-column paper and wrap onto a second physical line.
    lines.push({ text: truncateToWidth(storeHeader, doubleSizeBudget(width)), align: 'center', doubleSize: true });
    lines.push({ text: '-'.repeat(width), align: 'left' });
  }

  if (role) {
    lines.push({ text: role, align: 'center', bold: true });
  }

  const code = sanitizeText(order.code, MAX_CODE_LENGTH);
  lines.push({ text: 'PEDIDO', align: 'center' });
  const identifier = `# ${code || '-'}`;
  for (let offset = 0; offset < identifier.length; offset += width) {
    lines.push({ text: identifier.slice(offset, offset + width), align: 'center', bold: config.highlightOrderNumber });
  }

  const customerName = sanitizeText(order.customerName, MAX_NAME_LENGTH);
  lines.push({ text: truncateToWidth(`Cliente: ${customerName || 'Cliente'}`, width), align: 'left' });

  // Content toggles from the dashboard. Each one suppresses only its own line; the rest of the
  // ticket keeps printing, matching the .NET agent's gates.
  const phone = sanitizeText(order.customerPhoneNumber, MAX_PHONE_LENGTH);
  if (config.printPhoneNumber && phone.length > 0) {
    lines.push({ text: truncateToWidth(`Telefone: ${phone}`, width), align: 'left' });
  }

  const driver = sanitizeText(order.deliveryDriverName, MAX_DRIVER_LENGTH);
  if (config.printDeliveryDriver && driver.length > 0) {
    lines.push({ text: truncateToWidth(`Entregador: ${driver}`, width), align: 'left' });
  }

  if (order.paymentMethod !== undefined) {
    lines.push({ text: truncateToWidth(`Pagamento: ${paymentLabel(order.paymentMethod)}`, width), align: 'left' });
  }

  const fulfillment = fulfillmentLabel(order.fulfillmentType);
  if (fulfillment) {
    lines.push({ text: truncateToWidth(`Tipo: ${fulfillment}`, width), align: 'left' });
  }

  // Wrapped as one string, prefix included — the same shape `OrderTicketFormatter` wraps, so the
  // address breaks on the same words on both renderers.
  const address = sanitizeText(order.addressSummary, MAX_ADDRESS_LENGTH);
  if (config.printAddress && address.length > 0) {
    for (const line of wrapWords(`Endereco: ${address}`, width, MAX_ADDRESS_LINES)) {
      lines.push({ text: line, align: 'left' });
    }
  }

  const notes = sanitizeText(order.notes, MAX_ORDER_NOTES_LENGTH);
  if (config.printOrderNotes && notes.length > 0) {
    for (const line of wrapWords(`Obs: ${notes}`, width, MAX_ORDER_NOTES_LINES)) {
      lines.push({ text: line, align: 'left' });
    }
  }

  lines.push({ text: '', align: 'left' });
  lines.push({ text: '-'.repeat(width), align: 'left' });
  lines.push(...itemLines(order, config, width));
  lines.push({ text: '-'.repeat(width), align: 'left' });
  if (order.subtotal != null) lines.push({ text: `Subtotal ${formatBrl(order.subtotal)}`, align: 'right' });
  if (order.fulfillmentType === FulfillmentType.Delivery && order.deliveryFee != null) {
    lines.push({ text: `Entrega ${formatBrl(order.deliveryFee)}`, align: 'right' });
  }
  lines.push({ text: `TOTAL ${formatBrl(order.total)}`, align: 'right', bold: true });
  lines.push({ text: '-'.repeat(width), align: 'left' });

  const footer = sanitizeText(config.footerText, MAX_FOOTER_LENGTH);
  if (footer.length > 0) {
    for (const line of wrapWords(footer, width, MAX_FOOTER_LINES)) {
      lines.push({ text: line, align: 'center' });
    }
  }

  if (config.copies > 1) {
    lines.push({ text: `Via ${copy + 1} de ${config.copies}`, align: 'center' });
  }

  return lines;
}

function itemLines(order: PrintableOrder, config: PrintingConfig, width: number): TicketLine[] {
  const lines: TicketLine[] = [];
  // An item whose sanitized name is empty has nothing to print; the .NET agent drops the whole
  // block, so the adapters must not print an orphan price line for it.
  const printable = (order.items ?? []).filter((item) => itemNameLines(item, width).length > 0);

  if (printable.length === 0) {
    const summary = sanitizeText(order.itemsSummary, MAX_SUMMARY_LENGTH);
    if (summary.length > 0) {
      for (const line of wrapWords(summary, width, MAX_SUMMARY_LINES)) {
        lines.push({ text: line, align: 'left' });
      }
    }
    return lines;
  }

  for (const item of printable.slice(0, MAX_ITEMS)) {
    for (const nameLine of itemNameLines(item, width)) {
      lines.push({ text: nameLine, align: 'left' });
    }

    for (const detail of buildItemDetailLines(item, width, config.printItemOptions)) {
      lines.push({ text: detail.text, align: 'left', bold: detail.emphasis });
    }

    for (const priceLine of itemPriceLines(item, width, config.itemPriceLayout)) {
      lines.push({ text: priceLine, align: 'left' });
    }
  }

  // Never drop content silently: whoever reads the ticket must know it is incomplete.
  const skipped = printable.length - MAX_ITEMS;
  if (skipped > 0) {
    for (const line of wrapWords(`... (+${skipped} itens nao impressos)`, width, 2)) {
      lines.push({ text: line, align: 'left' });
    }
  }

  return lines;
}

/**
 * Role header of a copy. Empty toggles mean "print the ticket once, without a role header" — the
 * counter copy is the default because a ticket nobody asked for still has to leave the printer.
 */
export function ticketRoles(config: PrintingConfig): string[] {
  const roles: string[] = [];
  if (config.printKitchenCopy) roles.push('*** COZINHA ***');
  if (config.printCounterCopy) roles.push('*** BALCAO ***');
  if (config.printCustomerReceipt) roles.push('*** CLIENTE ***');
  return roles.length > 0 ? roles : [''];
}

/**
 * Test page every ESC/POS transport prints. It used to be hand-written inside each adapter, which
 * is how the Bluetooth page lost the target line the Wi-Fi page had: the seller could not tell
 * which printer a stack of test tickets came from. `targetLabel` is that line, already formatted by
 * the transport ("Wi-Fi: 10.0.0.7:9100", "Bluetooth: 66:11:22:33:44:55"); an empty label omits it.
 */
export function buildTestTicketLines(
  config: PrintingConfig,
  copy = 0,
  targetLabel = '',
): TicketLine[] {
  const width = columnsFor(config.paperWidth);
  const lines: TicketLine[] = [];

  const storeHeader = sanitizeText(config.storeName, MAX_NAME_LENGTH)
    || sanitizeText(config.printerName, MAX_NAME_LENGTH);
  if (config.printLogo && storeHeader) {
    lines.push({ text: truncateToWidth(storeHeader, doubleSizeBudget(width)), align: 'center', doubleSize: true });
    lines.push({ text: '-'.repeat(width), align: 'left' });
  }

  lines.push({ text: 'urbeat - TESTE', align: 'center', bold: true });
  lines.push({ text: 'Impressora configurada!', align: 'left' });

  const printerName = sanitizeText(config.printerName, MAX_NAME_LENGTH);
  if (printerName.length > 0) {
    lines.push({ text: truncateToWidth(printerName, width), align: 'left' });
  }

  const target = sanitizeText(targetLabel, MAX_TARGET_LENGTH);
  if (target.length > 0) {
    lines.push({ text: truncateToWidth(target, width), align: 'left' });
  }

  lines.push({ text: formatSaoPauloDateTime(new Date()), align: 'left' });

  if (config.copies > 1) {
    lines.push({ text: `Via ${copy + 1} de ${config.copies}`, align: 'center' });
  }

  const footer = sanitizeText(config.footerText, MAX_FOOTER_LENGTH);
  if (footer.length > 0) {
    for (const line of wrapWords(footer, width, MAX_FOOTER_LINES)) {
      lines.push({ text: line, align: 'center' });
    }
  }

  return lines;
}

/** ESC/POS column count of the paper: 58mm is the classic POS-58/TM-163 width, 80mm the wide one. */
export function columnsFor(paperWidth: PrinterPaperWidth): number {
  return paperWidth === '80mm' ? 48 : 32;
}

function paperWidthOf(config: PrintingConfig): number {
  return columnsFor(config.paperWidth);
}

/**
 * Columns available to a line printed with `GS ! 0x11` (double width). The two ESC/POS adapters
 * and the test pages all use this, so a double-sized header can never overflow the paper.
 */
export function doubleSizeBudget(width: number): number {
  return Math.max(1, Math.floor(width / 2));
}
