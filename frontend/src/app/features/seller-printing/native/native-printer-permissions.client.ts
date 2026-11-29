import { Injectable } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

/** What the Android plugin answers; `missing` carries public permission names, not aliases. */
export interface BluetoothPermissionReport {
  granted: boolean;
  missing: string[];
  sdkInt: number;
}

interface PrinterPermissionsNative {
  getAndroidSdkInt(): Promise<{ sdkInt: number }>;
  checkBluetoothPermissions(): Promise<BluetoothPermissionReport>;
  ensureBluetoothPermissions(): Promise<BluetoothPermissionReport>;
}

/** Must match `@CapacitorPlugin(name = ...)` in `PrinterPermissionsPlugin.java`. */
export const PRINTER_PERMISSIONS_PLUGIN = 'PrinterPermissions';

/** Android 12 — where Bluetooth scanning and connecting became runtime permissions. */
export const ANDROID_BLUETOOTH_RUNTIME_SDK = 31;

/** Public permission names the seller can recognise, instead of the aliases the plugin works with. */
const PERMISSION_LABELS: Record<string, string> = {
  BLUETOOTH_CONNECT: 'conectar a impressoras Bluetooth',
  BLUETOOTH_SCAN: 'procurar impressoras Bluetooth',
  ACCESS_FINE_LOCATION: 'localizacao (exigida pelo Android para procurar impressoras)',
};

/**
 * Clears the Android runtime permissions the Cordova Bluetooth plugin never asks for.
 *
 * `cordova-plugin-bluetooth-serial` only requests `ACCESS_COARSE_LOCATION`, which stopped covering
 * Bluetooth on Android 12. Without the grant, `list`, `connect` and `write` throw
 * `SecurityException` inside the plugin — the app has to ask by itself, through the local
 * `PrinterPermissions` plugin in `frontend/plugins/urbeat-native-print`.
 */
@Injectable({ providedIn: 'root' })
export class NativePrinterPermissionsClient {
  /** Android-only: iOS and the browser have no Bluetooth runtime permission to clear. */
  isSupported(): boolean {
    return Capacitor.getPlatform() === 'android'
      && Capacitor.isPluginAvailable(PRINTER_PERMISSIONS_PLUGIN);
  }

  /** `null` when the plugin is missing from this build, so callers keep their previous behaviour. */
  async androidSdkInt(): Promise<number | null> {
    if (!this.isSupported()) return null;

    try {
      const { sdkInt } = await this.plugin().getAndroidSdkInt();
      return Number.isFinite(sdkInt) ? sdkInt : null;
    } catch {
      return null;
    }
  }

  /**
   * Shows the Android dialog on the first call and resolves at once afterwards. A denied grant
   * throws with what to allow: the Cordova plugin cannot be reached without it, so there is no
   * point letting the caller try.
   */
  async ensureBluetooth(): Promise<void> {
    // A build that predates the plugin keeps the old behaviour instead of blocking printing.
    if (!this.isSupported()) return;

    const report = await this.plugin().ensureBluetoothPermissions();
    if (report.granted) return;

    throw new Error(denialMessage(report.missing ?? []));
  }

  private plugin(): PrinterPermissionsNative {
    return registerPlugin<PrinterPermissionsNative>(PRINTER_PERMISSIONS_PLUGIN);
  }
}

function denialMessage(missing: readonly string[]): string {
  if (missing.length === 0) {
    return 'O Android nao liberou o Bluetooth para o app. Autorize em Configuracoes > Apps > urbeat > Permissoes e tente de novo.';
  }

  const labels = missing.map((name) => PERMISSION_LABELS[name] ?? name);
  return `O Android nao liberou o Bluetooth para o app. Autorize a permissao de ${labels.join(' e ')} em Configuracoes > Apps > urbeat > Permissoes e tente de novo.`;
}
