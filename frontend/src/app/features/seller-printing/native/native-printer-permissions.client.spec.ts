import { BluetoothPermissionReport, NativePrinterPermissionsClient } from './native-printer-permissions.client';

const getPlatform = jest.fn<string, []>();
const isPluginAvailable = jest.fn<boolean, [string]>();
const registerPlugin = jest.fn();

const plugin = {
  getAndroidSdkInt: jest.fn<Promise<{ sdkInt: number }>, []>(),
  checkBluetoothPermissions: jest.fn<Promise<BluetoothPermissionReport>, []>(),
  ensureBluetoothPermissions: jest.fn<Promise<BluetoothPermissionReport>, []>(),
};

jest.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => getPlatform(),
    isPluginAvailable: (name: string) => isPluginAvailable(name),
  },
  registerPlugin: (name: string) => registerPlugin(name),
}));

describe('NativePrinterPermissionsClient', () => {
  let client: NativePrinterPermissionsClient;

  const report = (overrides: Partial<BluetoothPermissionReport> = {}): BluetoothPermissionReport => ({
    granted: true,
    missing: [],
    sdkInt: 34,
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    getPlatform.mockReturnValue('android');
    isPluginAvailable.mockReturnValue(true);
    registerPlugin.mockReturnValue(plugin);
    client = new NativePrinterPermissionsClient();
  });

  describe('when the plugin is in the build', () => {
    it('is supported on Android only, and only with the plugin registered', () => {
      expect(client.isSupported()).toBe(true);

      isPluginAvailable.mockReturnValue(false);
      expect(client.isSupported()).toBe(false);

      isPluginAvailable.mockReturnValue(true);
      getPlatform.mockReturnValue('ios');
      expect(client.isSupported()).toBe(false);
    });

    it('registers the plugin under the name the Java annotation declares', async () => {
      plugin.ensureBluetoothPermissions.mockResolvedValue(report());

      await client.ensureBluetooth();

      expect(registerPlugin).toHaveBeenCalledWith('PrinterPermissions');
    });

    it('reads the device API level so the caller can branch on Android 12', async () => {
      plugin.getAndroidSdkInt.mockResolvedValue({ sdkInt: 34 });

      await expect(client.androidSdkInt()).resolves.toBe(34);
    });

    it('answers null instead of throwing when the level cannot be read', async () => {
      plugin.getAndroidSdkInt.mockRejectedValue(new Error('bridge down'));

      await expect(client.androidSdkInt()).resolves.toBeNull();
    });

    it('resolves when the seller granted the Bluetooth permissions', async () => {
      plugin.ensureBluetoothPermissions.mockResolvedValue(report());

      await expect(client.ensureBluetooth()).resolves.toBeUndefined();
    });

    it('names the missing permissions so the seller knows what to allow', async () => {
      plugin.ensureBluetoothPermissions.mockResolvedValue(report({
        granted: false,
        missing: ['BLUETOOTH_CONNECT', 'BLUETOOTH_SCAN'],
      }));

      await expect(client.ensureBluetooth()).rejects.toThrow(
        /conectar a impressoras Bluetooth e procurar impressoras Bluetooth/,
      );
    });

    it('still explains what to do when the plugin reports nothing missing', async () => {
      plugin.ensureBluetoothPermissions.mockResolvedValue(report({ granted: false, missing: [] }));

      await expect(client.ensureBluetooth()).rejects.toThrow(/Configuracoes > Apps > urbeat > Permissoes/);
    });
  });

  describe('without the plugin', () => {
    beforeEach(() => isPluginAvailable.mockReturnValue(false));

    it('never asks for anything, so an older build keeps printing as before', async () => {
      await expect(client.ensureBluetooth()).resolves.toBeUndefined();
      await expect(client.androidSdkInt()).resolves.toBeNull();

      expect(registerPlugin).not.toHaveBeenCalled();
    });
  });
});
