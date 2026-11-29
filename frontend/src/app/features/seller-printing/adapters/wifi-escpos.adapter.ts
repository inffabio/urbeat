import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../../core/services/api.service';
import { EscPosAdapterBase } from '../escpos/escpos-adapter.base';
import { NativeEscPosSocketClient } from '../native/native-escpos-socket.client';
import { httpErrorMessage } from '../printer-http-error';
import { PrintingConfig } from '../seller-printing.models';
import { AdapterPlatform } from './printer-adapter.abstract';

@Injectable({ providedIn: 'root' })
export class WifiEscPosAdapter extends EscPosAdapterBase {
  override readonly id = 'wifi-escpos';
  override readonly name = 'ESC/POS Wi-Fi';
  override readonly manufacturer = 'Generica';
  override readonly description = 'Impressora termica ESC/POS via Wi-Fi. Envia comandos pela rede local. Funciona em qualquer dispositivo.';

  private readonly api = inject(ApiService);
  private readonly socket = inject(NativeEscPosSocketClient);

  override isAvailable(): boolean {
    return true;
  }

  override platform(): AdapterPlatform {
    return this.socket.platform() ?? 'web';
  }

  protected override validate(config: PrintingConfig): void {
    this.resolveTarget(config);
  }

  protected override targetLabel(config: PrintingConfig): string {
    return `Wi-Fi: ${config.wifiIpAddress || '-'}:${config.wifiPort}`;
  }

  protected override async send(bytes: Uint8Array, config: PrintingConfig): Promise<void> {
    const target = this.resolveTarget(config);

    // The phone is on the store's Wi-Fi, so it can reach the printer even when the WebApi cannot.
    if (this.socket.isSupported()) {
      await this.socket.send({ host: target.ip, port: target.port }, bytes);
      return;
    }

    await this.sendViaBackend(target, bytes);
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

  /**
   * Browser and desktop fallback: the bytes leave from the WebApi, so this path only reaches a
   * printer on the same network as the API. A phone browser cannot open a raw TCP socket, and the
   * backend cannot route into the store's LAN — that is why the native app owns the socket
   * (`NativeEscPosSocketClient`) and this stays the fallback.
   */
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

  private toBase64(data: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < data.length; i++) {
      binary += String.fromCharCode(data[i]);
    }
    return btoa(binary);
  }
}
