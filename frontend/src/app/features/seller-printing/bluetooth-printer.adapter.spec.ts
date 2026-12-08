import { TestBed } from '@angular/core/testing';
import { BluetoothPrinterAdapter } from './bluetooth-printer.adapter';
import { NativePrinterPermissionsClient } from './native/native-printer-permissions.client';

interface CordovaBluetoothSerialStub {
  isEnabled: jest.Mock;
  enable: jest.Mock;
  list: jest.Mock;
  connectInsecure: jest.Mock;
  disconnect: jest.Mock;
  write: jest.Mock;
  isConnected: jest.Mock;
  discoverUnpaired: jest.Mock;
  setDeviceDiscoveredListener: jest.Mock;
  clearDeviceDiscoveredListener: jest.Mock;
  showBluetoothSettings: jest.Mock;
}

describe('BluetoothPrinterAdapter', () => {
  let adapter: BluetoothPrinterAdapter;
  let serial: CordovaBluetoothSerialStub;
  let ensureBluetooth: jest.Mock;
  let androidSdkInt: jest.Mock;

  const cordovaSerial = (): CordovaBluetoothSerialStub => ({
    isEnabled: jest.fn((ok: () => void) => ok()),
    enable: jest.fn((ok: () => void) => ok()),
    list: jest.fn((ok: (devices: { name: string; address: string }[]) => void) => ok([])),
    connectInsecure: jest.fn((_mac: string, ok: () => void) => ok()),
    disconnect: jest.fn((ok: () => void) => ok()),
    write: jest.fn((_data: Uint8Array, ok: () => void) => ok()),
    isConnected: jest.fn(),
    discoverUnpaired: jest.fn((ok: () => void) => ok()),
    setDeviceDiscoveredListener: jest.fn(),
    clearDeviceDiscoveredListener: jest.fn(),
    showBluetoothSettings: jest.fn((ok: () => void) => ok()),
  });

  beforeEach(() => {
    serial = cordovaSerial();
    (window as unknown as Record<string, unknown>)['bluetoothSerial'] = serial;
    ensureBluetooth = jest.fn().mockResolvedValue(undefined);
    androidSdkInt = jest.fn().mockResolvedValue(30);

    TestBed.configureTestingModule({
      providers: [{
        provide: NativePrinterPermissionsClient,
        useValue: { ensureBluetooth, androidSdkInt, isSupported: () => true },
      }],
    });
    adapter = TestBed.inject(BluetoothPrinterAdapter);
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>)['bluetoothSerial'];
  });

  describe('the Android permission gate', () => {
    it('asks before enabling Bluetooth, so the Cordova plugin never runs without the grant', async () => {
      await adapter.ensureEnabled();

      expect(ensureBluetooth).toHaveBeenCalledTimes(1);
      expect(serial.isEnabled).toHaveBeenCalledTimes(1);
    });

    it('stops the device list before the plugin when the seller denied the permission', async () => {
      ensureBluetooth.mockRejectedValue(new Error('O Android nao liberou o Bluetooth para o app.'));

      await expect(adapter.ensureEnabled()).rejects.toThrow(/nao liberou o Bluetooth/);
      expect(serial.isEnabled).not.toHaveBeenCalled();
    });

    it('asks before connecting, because the device list calls it directly', async () => {
      await adapter.connect('AA:BB:CC:DD:EE:FF');

      expect(ensureBluetooth).toHaveBeenCalledTimes(1);
      expect(serial.connectInsecure).toHaveBeenCalledWith('AA:BB:CC:DD:EE:FF', expect.any(Function), expect.any(Function));
    });

    it('asks before writing, because ordering a receipt skips the enable step', async () => {
      await adapter.sendEscPos(new Uint8Array([0x1b, 0x40]));

      expect(ensureBluetooth).toHaveBeenCalledTimes(1);
      expect(serial.write).toHaveBeenCalledTimes(1);
    });

    it('never writes a single byte when the permission is denied', async () => {
      ensureBluetooth.mockRejectedValue(new Error('Autorize a permissao de conectar a impressoras Bluetooth.'));

      await expect(adapter.sendEscPos(new Uint8Array([0x1b, 0x40]))).rejects.toThrow(/conectar a impressoras Bluetooth/);
      expect(serial.write).not.toHaveBeenCalled();
    });
  });

  it('reports a failed Bluetooth disconnection instead of claiming the socket is closed', async () => {
    await adapter.connect('AA:BB:CC:DD:EE:FF');
    serial.disconnect.mockImplementation((_ok: () => void, fail: (error: string) => void) => fail('socket ocupado'));
    await expect(adapter.disconnect()).rejects.toThrow(/socket ocupado/);
    expect(adapter.state().status).toBe('error');
  });

  describe('unpaired discovery', () => {
    it('keeps paired printers visible while discovering and after completion', async () => {
      const paired = { name: 'Cozinha', address: 'AA:BB', paired: true };
      adapter.state.update((state) => ({ ...state, devices: [paired] }));
      let discovered!: (device: { name: string; address: string }) => void;
      let finish!: () => void;
      serial.setDeviceDiscoveredListener.mockImplementation((callback) => { discovered = callback; });
      serial.discoverUnpaired.mockImplementation((ok) => { finish = ok; });

      const scan = adapter.scanUnpaired();
      await Promise.resolve();
      expect(adapter.state().devices).toEqual([paired]);
      discovered({ name: 'Outra', address: 'CC:DD' });
      expect(adapter.state().devices).toEqual([paired, { name: 'Outra', address: 'CC:DD', paired: false }]);
      finish();
      await scan;
      expect(adapter.state().devices).toEqual([paired, { name: 'Outra', address: 'CC:DD', paired: false }]);
    });

    it('keeps paired printers visible when discovery fails', async () => {
      const paired = { name: 'Cozinha', address: 'AA:BB', paired: true };
      adapter.state.update((state) => ({ ...state, devices: [paired] }));
      serial.discoverUnpaired.mockImplementation((_ok, fail) => fail('erro'));

      await expect(adapter.scanUnpaired()).rejects.toThrow(/erro/);
      expect(adapter.state().devices).toEqual([paired]);
    });

    it('does not duplicate a paired printer reported during discovery', async () => {
      adapter.state.update((state) => ({ ...state, devices: [{ name: 'Cozinha', address: 'AA:BB', paired: true }] }));
      serial.setDeviceDiscoveredListener.mockImplementation((callback) => callback({ name: 'Cozinha', address: 'aa:bb' }));

      await adapter.scanUnpaired();
      expect(adapter.state().devices).toEqual([{ name: 'Cozinha', address: 'AA:BB', paired: true }]);
    });

    it('keeps paired printers without an error on Android 12 and newer', async () => {
      androidSdkInt.mockResolvedValue(34);
      adapter.state.update((state) => ({ ...state, status: 'error', lastError: 'anterior', devices: [{ name: 'Cozinha', address: 'AA:BB', paired: true }] }));

      await expect(adapter.scanUnpaired()).resolves.toEqual([]);
      expect(adapter.state()).toEqual(expect.objectContaining({
        status: 'disconnected', lastError: null,
        devices: [{ name: 'Cozinha', address: 'AA:BB', paired: true }],
      }));
      expect(serial.discoverUnpaired).not.toHaveBeenCalled();
    });

    it('still discovers on Android 11 and below, where location still covers Bluetooth', async () => {
      androidSdkInt.mockResolvedValue(30);

      await expect(adapter.scanUnpaired()).resolves.toEqual([]);
      expect(serial.discoverUnpaired).toHaveBeenCalledTimes(1);
    });

    it('keeps discovering when the API level is unknown, as before the native plugin existed', async () => {
      androidSdkInt.mockResolvedValue(null);

      await expect(adapter.scanUnpaired()).resolves.toEqual([]);
      expect(serial.discoverUnpaired).toHaveBeenCalledTimes(1);
    });
  });
});
