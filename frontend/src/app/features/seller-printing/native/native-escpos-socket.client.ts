import { Injectable } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

/** The printer address as the seller configured it. */
export interface NativeEscPosTarget {
  host: string;
  port: number;
}

interface EscPosSocketNative {
  ping(options: NativeEscPosTarget & { connectTimeoutMs?: number }): Promise<{ reachable: boolean }>;
  send(options: NativeEscPosTarget & {
    base64Data: string;
    connectTimeoutMs?: number;
    writeTimeoutMs?: number;
  }): Promise<{ bytes: number }>;
}

/** Must match `@CapacitorPlugin(name = ...)` on Android and `jsName` on iOS. */
export const NATIVE_ESC_POS_PLUGIN = 'EscPosSocket';

/**
 * A receipt printer on the store's LAN answers in milliseconds or not at all. Ten seconds is long
 * enough for a slow thermal buffer and short enough that a seller notices a dead printer before the
 * next order arrives.
 */
export const NATIVE_ESC_POS_TIMEOUTS = { connectMs: 4000, writeMs: 10000 } as const;

/**
 * Sends ESC/POS bytes straight from the phone to a Wi-Fi printer.
 *
 * The browser cannot open a TCP socket, so `WifiEscPosAdapter` falls back to the WebApi — which
 * only reaches a printer on the API's network, never the store's LAN. The native app has no such
 * limit: this client talks to the local `EscPosSocket` plugin in
 * `frontend/plugins/urbeat-native-print`, on Android and iOS alike.
 */
@Injectable({ providedIn: 'root' })
export class NativeEscPosSocketClient {
  /** Android and iOS builds that contain the plugin; the browser and older builds fall back. */
  isSupported(): boolean {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(NATIVE_ESC_POS_PLUGIN);
  }

  /** Which native platform owns the socket, or `null` when the fallback is in charge. */
  platform(): 'android' | 'ios' | null {
    const platform = Capacitor.getPlatform();
    return platform === 'android' || platform === 'ios' ? platform : null;
  }

  /** Confirms the printer answers on that port, without sending a byte. */
  async ping(target: NativeEscPosTarget): Promise<boolean> {
    try {
      const { reachable } = await this.plugin().ping({
        ...target,
        connectTimeoutMs: NATIVE_ESC_POS_TIMEOUTS.connectMs,
      });
      return reachable === true;
    } catch (error) {
      throw new Error(this.describe(error, target));
    }
  }

  async send(target: NativeEscPosTarget, bytes: Uint8Array): Promise<void> {
    if (bytes.length === 0) throw new Error('Nada para imprimir: o pedido chegou vazio.');

    try {
      await this.plugin().send({
        ...target,
        base64Data: toBase64(bytes),
        connectTimeoutMs: NATIVE_ESC_POS_TIMEOUTS.connectMs,
        writeTimeoutMs: NATIVE_ESC_POS_TIMEOUTS.writeMs,
      });
    } catch (error) {
      throw new Error(this.describe(error, target));
    }
  }

  private plugin(): EscPosSocketNative {
    return registerPlugin<EscPosSocketNative>(NATIVE_ESC_POS_PLUGIN);
  }

  /**
   * The native side rejects with a code; without a translation the seller would read
   * "Timed out connecting to 192.168.0.10:9100", which names the bug but not the fix.
   */
  private describe(error: unknown, target: NativeEscPosTarget): string {
    const code = (error as { code?: unknown } | null)?.code;
    const address = `${target.host}:${target.port}`;

    switch (code) {
      case 'INVALID_HOST':
        return 'O endereco da impressora Wi-Fi e invalido. Confira o IP em Configuracoes > Impressao.';
      case 'INVALID_PORT':
        return 'A porta da impressora Wi-Fi e invalida. Use 9100, que e a porta padrao das termicas.';
      case 'INVALID_DATA':
        return 'O texto do pedido nao pode ser enviado para a impressora. Tente imprimir de novo.';
      case 'CONNECT_TIMEOUT':
        return `A impressora Wi-Fi nao respondeu em ${address}. Confira se ela esta ligada e na mesma rede do aparelho.`
          + this.localNetworkHint();
      case 'CONNECT_FAILED':
        return `Nao foi possivel abrir a conexao com a impressora em ${address}. Confira o IP e se ela aceita impressao em rede.`
          + this.localNetworkHint();
      case 'WRITE_TIMEOUT':
        return `A impressora ${address} parou de receber os dados no meio da impressao. Confira o papel e tente de novo.`;
      case 'WRITE_FAILED':
        return `A impressora ${address} recusou os dados. Confira o papel e tente de novo.`;
      default: {
        const message = (error as { message?: unknown } | null)?.message;
        return typeof message === 'string' && message.length > 0
          ? message
          : `Falha ao imprimir na impressora Wi-Fi ${address}.`;
      }
    }
  }

  /**
   * iOS only shows the LAN dialog once and remembers a denial, after which every socket to the
   * store's network fails without a prompt — the seller needs to know where the switch is. iOS 18
   * moved it under the app itself; the older path is still named because stores keep old iPads.
   */
  private localNetworkHint(): string {
    return this.platform() === 'ios'
      ? ' Se o iPhone/iPad pediu acesso a Rede Local, autorize em Ajustes > Apps > urbeat > Rede Local'
        + ' (iOS 17 ou antes: Ajustes > Privacidade e Seguranca > Rede Local).'
      : '';
  }
}

/** `btoa` takes a binary string; converting in chunks keeps large tickets off the argument limit. */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}
