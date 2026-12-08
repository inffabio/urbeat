import { Injectable } from '@angular/core';
import { formatSaoPauloDateTime, formatSaoPauloTime } from '../../../core/utils/sao-paulo-date.helper';
import { FulfillmentType } from '../../../shared/enums/fulfillment-type.enum';
import { OrderStatus } from '../../../shared/enums/order-status.enum';
import { PaymentMethod } from '../../../shared/enums/payment-method.enum';
import { MAX_ITEMS } from '../order-ticket.builder';
import { buildItemDetailLines, composeItemName } from '../printable-item.mapper';
import { PrintableOrder, PrintingConfig } from '../seller-printing.models';
import { AdapterPlatform, PrinterAdapter } from './printer-adapter.abstract';

/**
 * Blank space left after the last printed line, in 12px blocks. It mirrors the ESC/POS tail
 * (four line feeds to clear the tear bar, then two more after an optional cut), so a browser
 * receipt stops a little below the end of the ticket on every transport — with a margin for the
 * next print instead of starting the next one against this one.
 */
const PAPER_FEED_LINES = 6;

@Injectable({ providedIn: 'root' })
export class BrowserPrintAdapter extends PrinterAdapter {
  override readonly id = 'browser-print';
  override readonly name = 'Impressora do navegador';
  override readonly manufacturer = 'Sistema';
  override readonly description = 'Imprime via navegador. No Windows com Chrome --kiosk-printing imprime direto sem dialogo.';

  override isAvailable(): boolean {
    return true;
  }

  override platform(): AdapterPlatform {
    return 'web';
  }

  override async printTestPage(config: PrintingConfig): Promise<void> {
    const w = config.paperWidth === '58mm' ? '58mm' : '80mm';
    const html = this.wrapHtml(w, [
      this.tag('h1', { align: 'center', size: '18px' }, 'urbeat - TESTE'),
      this.tag('div', { cls: 'line' }),
      this.tag('p', {}, `Impressora: ${this.esc(config.printerName)}`),
      this.tag('p', {}, formatSaoPauloDateTime(new Date())),
      this.tag('div', { cls: 'line' }),
      this.tag('p', {}, this.esc(config.footerText)),
      ...this.feedLines(PAPER_FEED_LINES),
    ], this.posStyles(w));

    for (let i = 0; i < config.copies; i++) {
      await this.silentPrint(html);
    }
  }

  override async printOrder(order: PrintableOrder, config: PrintingConfig): Promise<void> {
    const w = config.paperWidth === '58mm' ? '58mm' : '80mm';
    const labels: string[] = [];
    if (config.printKitchenCopy) labels.push('*** COZINHA ***');
    if (config.printCounterCopy) labels.push('*** BALCAO ***');
    if (config.printCustomerReceipt) labels.push('*** CLIENTE ***');
    const roles = labels.length > 0 ? labels : [''];

    for (let via = 0; via < config.copies; via++) {
      for (const role of roles) {
        const codeSize = config.highlightOrderNumber ? '22px' : '16px';
        const codeWeight = config.highlightOrderNumber ? '700' : '400';
        const meta = this.buildMetaLine(order);
        const tags = this.buildTagsLine(order, config.printAddress);

        const parts: string[] = [];

        // Same header rule as the ESC/POS paths and the .NET agent: store name when configured,
        // printer name for configurations saved before the store name existed.
        const storeHeader = (config.storeName || config.printerName || '').trim();
        if (config.printLogo && storeHeader) {
          parts.push(this.tag('h2', { align: 'center', double: true }, this.esc(storeHeader)));
          parts.push(this.tag('div', { cls: 'line' }));
        }

        if (role) {
          parts.push(this.tag('p', { align: 'center', small: true }, this.esc(role)));
        }

        parts.push(this.tag('h1', { align: 'center', size: codeSize, weight: codeWeight }, `Pedido #${this.esc(order.code)}`));
        parts.push(this.tag('p', { align: 'center', small: true }, meta));

        parts.push(this.tag('div', { cls: 'line' }));

        const phone = config.printPhoneNumber ? order.customerPhoneNumber : undefined;
        if (order.customerName || phone) {
          parts.push(this.tag('p', {}, this.esc([order.customerName, phone].filter(Boolean).join(' · '))));
        }

        if (config.printDeliveryDriver && order.deliveryDriverName) {
          parts.push(this.tag('p', {}, `Entregador: ${this.esc(order.deliveryDriverName)}`));
        }

        // Order-level note: the same line the .NET agent and the ESC/POS adapters print, so a
        // kitchen reading the browser receipt is not the only one missing "sem talher".
        if (config.printOrderNotes && order.notes) {
          parts.push(this.tag('p', { weight: '700' }, `Obs: ${this.esc(order.notes)}`));
        }

        const rows = this.buildItemRows(order, config);
        if (rows.length > 0) {
          // A table with no printable item would print an empty frame; the summary fallback below
          // covers that case exactly like the .NET agent does.
          parts.push(`<table>${rows.join('')}</table>`);
        } else if (order.itemsSummary) {
          parts.push(this.tag('p', {}, this.esc(order.itemsSummary)));
        }

        if (tags) {
          parts.push(this.tag('p', { small: true }, this.esc(tags)));
        }

        parts.push(this.tag('div', { cls: 'line' }));
        if (order.subtotal != null) parts.push(this.tag('p', { align: 'right' }, `Subtotal ${this.formatBRL(order.subtotal)}`));
        if (order.fulfillmentType === FulfillmentType.Delivery && order.deliveryFee != null) {
          parts.push(this.tag('p', { align: 'right' }, `Entrega ${this.formatBRL(order.deliveryFee)}`));
        }
        parts.push(this.tag('p', { align: 'right', size: '17px', weight: '700' }, `Total ${this.formatBRL(order.total)}`));

        if (config.footerText) {
          parts.push(this.tag('p', { align: 'center', small: true }, this.esc(config.footerText)));
        }
        if (config.copies > 1) {
          parts.push(this.tag('p', { align: 'center', small: true, muted: true }, `Via ${via + 1} de ${config.copies}`));
        }

        parts.push(...this.feedLines(PAPER_FEED_LINES));

        const html = this.wrapHtml(w, parts, this.posStyles(w));
        await this.silentPrint(html);
      }
    }
  }

  private buildItemRows(order: PrintableOrder, config: PrintingConfig): string[] {
    const rows: string[] = [];
    // `two-lines` isolates the amount on its own row, the same intent the ESC/POS layout has;
    // `auto` keeps quantity and total on the item's row, which is still what a 58mm receipt needs.
    const twoLinePrice = config.itemPriceLayout === 'two-lines';

    // `composeItemName` returns '' for a nameless item; printing the empty row would leave an
    // orphan price line the .NET agent and the ESC/POS adapters never emit. Filtered before the
    // cap so a nameless item does not consume one of the `MAX_ITEMS` slots.
    const printable = (order.items ?? [])
      .map((item) => ({ item, name: composeItemName(item) }))
      .filter((entry) => entry.name.length > 0);

    for (const { item, name } of printable.slice(0, MAX_ITEMS)) {
      const lineTotal = item.quantity * item.unitPrice;
      if (twoLinePrice) {
        rows.push(`<tr><td class="name">${this.esc(name)}</td><td class="qty">${item.quantity}x</td><td></td></tr>`);
        rows.push(`<tr><td colspan="3" class="linetotal">${this.formatBRL(lineTotal)}</td></tr>`);
      } else {
        rows.push(`<tr><td class="name">${this.esc(name)}</td><td class="qty">${item.quantity}x</td><td class="linetotal">${this.formatBRL(lineTotal)}</td></tr>`);
      }

      // No width on purpose: the browser renderer wraps in CSS and takes the indent from padding.
      const details = buildItemDetailLines(item, undefined, config.printItemOptions);
      if (details.length > 0) {
        const cells = details
          .map((detail) => detail.emphasis
            ? `<strong>${this.esc(detail.text)}</strong>`
            : this.esc(detail.text))
          .join('<br>');
        rows.push(`<tr class="extras"><td colspan="3">${cells}</td></tr>`);
      }
    }

    // Same cap as the ESC/POS ticket and the .NET agent, with the same notice: a long order must
    // not become metres of paper, but the reader has to know the ticket is incomplete.
    const skipped = printable.length - MAX_ITEMS;
    if (skipped > 0) {
      rows.push(`<tr class="skipped"><td colspan="3">... (+${skipped} itens nao impressos)</td></tr>`);
    }

    return rows;
  }

  private posStyles(paperWidth: string): string {
    return `
      @page { size: ${paperWidth} auto; margin: 0; }
      body { box-sizing: border-box; overflow-wrap: anywhere; font-family: 'Courier New', monospace; margin: 0; padding: 6px 8px; font-size: 12px; color: #000; background: #fff; }
      h1 { margin: 2px 0; letter-spacing: 1px; }
      h2 { margin: 2px 0 4px; }
      .line { border-top: 1px dashed #333; margin: 6px 0; }
      p { margin: 2px 0; line-height: 1.35; }
      table { width: 100%; border-collapse: collapse; margin: 4px 0; }
      td { padding: 2px 0; font-size: 12px; vertical-align: top; }
      td.name { font-weight: 600; }
      td.qty { text-align: center; white-space: nowrap; width: 30px; }
      td.linetotal { text-align: right; white-space: nowrap; font-weight: 600; }
      .extras td { padding: 0 0 2px 10px; font-size: 11px; white-space: pre-wrap; }
      .extras strong { font-weight: 800; }
      .skipped td { padding-top: 4px; font-size: 11px; font-style: italic; }
      .feed { height: 12px; }
    `;
  }

  private wrapHtml(width: string, parts: string[], extraStyles?: string): string {
    return `<!doctype html><html><head><meta charset="utf-8"><style>${extraStyles ?? ''}</style></head><body style="width:${width}">${parts.join('')}</body></html>`;
  }

  /**
   * The browser has no ESC/POS and no cutter: the margin is blank space at the end of the page.
   * It is emitted for both the ticket and the test page, and it is the only part of the tail this
   * transport can honour — `config.autoCut` is described as unavailable on this screen instead of
   * being silently ignored.
   */
  private feedLines(count: number): string[] {
    return Array(count).fill('<div class="feed"></div>');
  }

  private tag(tag: string, opts: {
    align?: string;
    size?: string;
    weight?: string;
    cls?: string;
    small?: boolean;
    muted?: boolean;
    double?: boolean;
  }, content?: string): string {
    const styles: string[] = [];
    if (opts.align) styles.push(`text-align:${opts.align}`);
    if (opts.size) styles.push(`font-size:${opts.size}`);
    if (opts.weight) styles.push(`font-weight:${opts.weight}`);
    if (opts.small && !opts.size) styles.push('font-size:11px');
    if (opts.muted) styles.push('color:#888');
    if (opts.double) styles.push('font-size:20px;font-weight:800;letter-spacing:0.5px');
    const cls = opts.cls ? ` class="${opts.cls}"` : '';
    const style = styles.length > 0 ? ` style="${styles.join(';')}"` : '';
    return `<${tag}${cls}${style}>${content ?? ''}</${tag}>`;
  }

  private esc(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  private silentPrint(html: string): Promise<void> {
    return new Promise((resolve) => {
      const win = window.open('', '_blank', 'width=420,height=640');
      if (!win) {
        resolve();
        return;
      }

      let resolved = false;
      const done = () => {
        if (resolved) return;
        resolved = true;
        setTimeout(() => { try { win.close(); } catch { /* ja fechou */ } }, 300);
        resolve();
      };

      win.document.write(html);
      win.document.close();
      win.onafterprint = () => done();
      win.print();

      setTimeout(() => done(), 300);
      setTimeout(() => done(), 10_000);
    });
  }

  private buildMetaLine(order: PrintableOrder): string {
    const parts: string[] = [];
    if (order.status != null) parts.push(this.statusLabel(order.status));
    if (order.createdAtUtc) parts.push(this.formatTime(order.createdAtUtc));
    return parts.join(' · ');
  }

  private buildTagsLine(order: PrintableOrder, includeAddress: boolean): string {
    const parts: string[] = [];
    if (order.fulfillmentType != null) {
      const fulfillment = this.fulfillmentLabel(order.fulfillmentType);
      if (fulfillment) parts.push(fulfillment);
    }
    if (order.paymentMethod != null && order.paymentMethod !== undefined) {
      parts.push(this.paymentLabel(order.paymentMethod));
    }
    if (includeAddress && order.addressSummary) parts.push(order.addressSummary);
    return parts.join('  |  ');
  }

  private statusLabel(s: OrderStatus): string {
    const map: Record<number, string> = { 0: 'Recebido', 1: 'Preparando', 2: 'Pronto', 3: 'Saiu p/ entrega', 4: 'Entregue', 5: 'Cancelado' };
    return map[s] ?? 'Recebido';
  }

  /** `FulfillmentType` is Delivery = 1, PickUp = 2 — not zero-based. */
  private fulfillmentLabel(f: FulfillmentType): string {
    const map: Record<number, string> = { [FulfillmentType.Delivery]: 'Entrega', [FulfillmentType.PickUp]: 'Retirada' };
    return map[f] ?? '';
  }

  private paymentLabel(m: PaymentMethod): string {
    const map: Record<number, string> = { 1: 'Pix online', 2: 'Cartao online', 3: 'Dinheiro', 4: 'Cartao na entrega', 5: 'Pix na maquininha', 6: 'Debito', 7: 'Credito' };
    return map[m] ?? '-';
  }

  private formatBRL(value: number): string {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  }

  private formatTime(utc: string): string {
    return formatSaoPauloTime(utc);
  }
}
