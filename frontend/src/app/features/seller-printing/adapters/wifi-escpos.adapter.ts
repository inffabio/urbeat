import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../../core/services/api.service';
import { formatSaoPauloDateTime } from '../../../core/utils/sao-paulo-date.helper';
import { buildOrderTicketLines, doubleSizeBudget, type TicketLine } from '../order-ticket.builder';
import { encodeLatin1, sanitizeText, truncateToWidth } from '../printable-item.mapper';
import { httpErrorMessage } from '../printer-http-error';
import { PrintableOrder, PrintingConfig } from '../seller-printing.models';
import { AdapterPlatform, PrinterAdapter } from './printer-adapter.abstract';

@Injectable({ providedIn: 'root' })
export class WifiEscPosAdapter extends PrinterAdapter {
  override readonly id = 'wifi-escpos';
  override readonly name = 'ESC/POS Wi-Fi';
  override readonly manufacturer = 'Generica';
  override readonly description = 'Impressora termica ESC/POS via Wi-Fi. Envia comandos pela rede local. Funciona em qualquer dispositivo.';

  private readonly api = inject(ApiService);

  override isAvailable(): boolean {
    return true;
  }

  override platform(): AdapterPlatform {
    return 'web';
  }

  override async printTestPage(config: PrintingConfig): Promise<void> {
    const target = this.resolveTarget(config);
    for (let via = 0; via < config.copies; via++) {
      const lines = this.buildTestLines(config, via);
      const data = this.concatLines(lines);
      await this.sendViaBackend(target, data);
    }
  }

  override async printOrder(order: PrintableOrder, config: PrintingConfig): Promise<void> {
    const target = this.resolveTarget(config);
    const labels: string[] = [];
    if (config.printKitchenCopy) labels.push('*** COZINHA ***');
    if (config.printCounterCopy) labels.push('*** BALCAO ***');
    if (config.printCustomerReceipt) labels.push('*** CLIENTE ***');
    const roles = labels.length > 0 ? labels : [''];

    for (let via = 0; via < config.copies; via++) {
      for (const role of roles) {
        const lines = this.buildOrderLines(order, config, role, via);
        const data = this.concatLines(lines);
        await this.sendViaBackend(target, data);
      }
    }
  }

  /**
   * The printer address is store configuration, so it can no longer fall back to a hardcoded LAN
   * IP that would silently print on someone else's printer. An empty address is a setup error the
   * seller has to fix, and saying so beats a failed socket write to 192.168.0.100.
   */
  private resolveTarget(config: PrintingConfig): { ip: string; port: number } {
    const ip = config.wifiIpAddress.trim();
    if (ip.length === 0) {
      throw new Error('Informe o IP da impressora Wi-Fi na configuracao de impressoras.');
    }

    const port = Number.isInteger(config.wifiPort) && config.wifiPort >= 1 && config.wifiPort <= 65535
      ? config.wifiPort
      : 9100;

    return { ip, port };
  }

  private async sendViaBackend(target: { ip: string; port: number }, data: Uint8Array): Promise<void> {
    const base64 = this.toBase64(data);

    let resp: { ok: boolean; message: string };
    try {
      resp = await firstValueFrom(this.api.post<{ ok: boolean; message: string }>(
        '/api/printer-config/wifi-print',
        { ipAddress: target.ip, port: target.port, base64Data: base64 },
      ));
    } catch (error) {
      // A rejected request (public IP, bad base64, printer offline) arrives as an `HttpErrorResponse`
      // whose `message` is "Http failure response for ...: 400 OK" — useless on the seller's screen.
      throw new Error(httpErrorMessage(error) ?? 'Falha ao enviar a impressao para a impressora Wi-Fi.');
    }

    if (!resp.ok) throw new Error(resp.message);
  }

  private buildTestLines(config: PrintingConfig, via: number): Uint8Array[] {
    const lines: Uint8Array[] = [];
    lines.push(this.init());
    lines.push(...this.logoHeader(config));
    lines.push(this.align('center'));
    lines.push(this.bold(true));
    lines.push(this.text('urbeat - TESTE'));
    lines.push(this.bold(false));
    lines.push(this.align('left'));
    lines.push(this.br());
    lines.push(this.text('Impressora configurada!'));
    lines.push(this.br());
    lines.push(this.text(`Wi-Fi: ${config.wifiIpAddress || '-'}:${config.wifiPort}`));
    lines.push(this.br());
    lines.push(this.text(formatSaoPauloDateTime(new Date())));
    if (config.copies > 1) {
      lines.push(this.br());
      lines.push(this.text(`Via ${via + 1} de ${config.copies}`));
    }
    lines.push(this.br());
    lines.push(this.br());
    lines.push(this.text(config.footerText));
    lines.push(...this.endOfPrint(config.autoCut));
    return lines;
  }

  /** Renders the shared ticket layout from `order-ticket.builder` as ESC/POS bytes. */
  private buildOrderLines(
    order: PrintableOrder,
    config: PrintingConfig,
    role: string,
    copy: number,
  ): Uint8Array[] {
    const lines: Uint8Array[] = [this.init()];
    let align: TicketLine['align'] | undefined;

    for (const line of buildOrderTicketLines(order, config, role, copy)) {
      // Alignment, bold and double size are printer state, not text: emit the command only when
      // it changes, so the byte stream stays close to the previous hand-written layout.
      if (align !== line.align) {
        lines.push(this.align(line.align));
        align = line.align;
      }
      if (line.bold) lines.push(this.bold(true));
      if (line.doubleSize) lines.push(this.doubleSize(true));

      lines.push(this.text(line.text));
      lines.push(this.br());

      if (line.doubleSize) lines.push(this.doubleSize(false));
      if (line.bold) lines.push(this.bold(false));
    }

    lines.push(...this.endOfPrint(config.autoCut));
    return lines;
  }

  private text(value: string): Uint8Array {
    return this.encodeSafe(value);
  }

  private br(): Uint8Array {
    return new Uint8Array([0x0a]);
  }

  private divider(width: number): string {
    return '-'.repeat(width);
  }

  private init(): Uint8Array {
    return new Uint8Array([0x1b, 0x40]);
  }

  private align(dir: 'left' | 'center' | 'right'): Uint8Array {
    const v = dir === 'center' ? 1 : dir === 'right' ? 2 : 0;
    return new Uint8Array([0x1b, 0x61, v]);
  }

  private bold(on: boolean): Uint8Array {
    return new Uint8Array([0x1b, 0x45, on ? 1 : 0]);
  }

  private doubleSize(on: boolean): Uint8Array {
    return new Uint8Array([0x1d, 0x21, on ? 0x11 : 0x00]);
  }

  /** Encerra a impressao com feeds de linha. Sem ESC @ no final — reinicializar apos imprimir causa alimentacao continua na TC-163. */
  private endOfPrint(autoCut: boolean): Uint8Array[] {
    const commands: Uint8Array[] = [];
    commands.push(this.br());
    commands.push(this.br());
    commands.push(this.br());
    commands.push(this.br());
    if (autoCut) {
      commands.push(new Uint8Array([0x1b, 0x64, 0x03]));
    }
    commands.push(this.br());
    commands.push(this.br());
    return commands;
  }

  /**
   * Cabecalho com nome da loja em tamanho ampliado quando printLogo esta ativo. Texto mode doubles
   * the glyph width, so the budget is half the paper width.
   */
  private logoHeader(config: PrintingConfig): Uint8Array[] {
    const width = config.paperWidth === '80mm' ? 48 : 32;
    // `sanitizeText` drops control bytes (a store name could carry an ESC) and collapses spaces.
    // The cap is the paper width so the "..." comes from `truncateToWidth` below, at the real budget.
    const header = sanitizeText(config.storeName, width) || sanitizeText(config.printerName, width);
    const name = truncateToWidth(header, doubleSizeBudget(width));
    if (!config.printLogo || name.length === 0) return [];

    const lines: Uint8Array[] = [];
    lines.push(this.align('center'));
    lines.push(this.doubleSize(true));
    lines.push(this.text(name));
    lines.push(this.doubleSize(false));
    lines.push(this.align('left'));
    lines.push(this.br());
    lines.push(this.text(this.divider(width)));
    lines.push(this.br());
    return lines;
  }

  /** Latin-1 with control bytes neutralized: see `encodeLatin1` in the item mapper. */
  private encodeSafe(value: string): Uint8Array {
    return encodeLatin1(value);
  }

  private concatLines(lines: Uint8Array[]): Uint8Array {
    const total = lines.reduce((s, a) => s + a.length, 0);
    const buf = new Uint8Array(total);
    let off = 0;
    for (const a of lines) {
      buf.set(a, off);
      off += a.length;
    }
    return buf;
  }

  private toBase64(data: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < data.length; i++) {
      binary += String.fromCharCode(data[i]);
    }
    return btoa(binary);
  }
}
