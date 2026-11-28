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
import { PrintableOrder, PrintingConfig } from './seller-printing.models';

/**
 * One line of the thermal ticket. Both ESC/POS adapters (Bluetooth and Wi-Fi) render this same
 * array, so the two paper paths can no longer drift apart — before this builder existed the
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
const MAX_ADDRESS_LENGTH = 160;
const MAX_ADDRESS_LINES = 3;
const MAX_ORDER_NOTES_LENGTH = 300;
const MAX_ORDER_NOTES_LINES = 6;
const MAX_SUMMARY_LENGTH = 160;
const MAX_SUMMARY_LINES = 4;
const MAX_FOOTER_LENGTH = 120;
const MAX_FOOTER_LINES = 3;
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
  // The title text is fixed: `OrderTicketFormatter` always prints "PEDIDO #..." and never receives
  // `highlightOrderNumber`, so the flag may only change emphasis — never the content.
  const title = `PEDIDO #${code || '-'}`;
  lines.push({ text: truncateToWidth(title, width), align: 'center', bold: config.highlightOrderNumber });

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

  lines.push({ text: '-'.repeat(width), align: 'left' });
  lines.push(...itemLines(order, config, width));
  lines.push({ text: '-'.repeat(width), align: 'left' });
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

function paperWidthOf(config: PrintingConfig): number {
  return config.paperWidth === '80mm' ? 48 : 32;
}

/**
 * Columns available to a line printed with `GS ! 0x11` (double width). The two ESC/POS adapters
 * and the test pages all use this, so a double-sized header can never overflow the paper.
 */
export function doubleSizeBudget(width: number): number {
  return Math.max(1, Math.floor(width / 2));
}
