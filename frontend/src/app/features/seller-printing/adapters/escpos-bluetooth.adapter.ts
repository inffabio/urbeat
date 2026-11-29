import { Injectable, inject } from '@angular/core';
import { BluetoothPrinterAdapter } from '../bluetooth-printer.adapter';
import { EscPosAdapterBase } from '../escpos/escpos-adapter.base';
import { PrintingConfig } from '../seller-printing.models';
import { AdapterPlatform } from './printer-adapter.abstract';

@Injectable({ providedIn: 'root' })
export class EscPosBluetoothAdapter extends EscPosAdapterBase {
  override readonly id = 'escpos-bluetooth';
  override readonly name = 'ESC/POS Bluetooth';
  override readonly manufacturer = 'Generica';
  override readonly description = 'Impressoras termicas compativeis com ESC/POS via Bluetooth classico (SPP). Funciona no app Android/Capacitor.';

  private readonly bt = inject(BluetoothPrinterAdapter);

  override isAvailable(): boolean {
    return this.bt.isAvailable();
  }

  override platform(): AdapterPlatform {
    return this.bt.platform as AdapterPlatform;
  }

  override async scanDevices() {
    await this.bt.ensureEnabled();
    const paired = await this.bt.listDevices();
    this.bt.state.set({ ...this.bt.state(), devices: paired });
    const unpaired = await this.bt.scanUnpaired();
    return [...paired, ...unpaired];
  }

  override async connect(macAddress: string): Promise<void> {
    await this.bt.connect(macAddress);
  }

  override async disconnect(): Promise<void> {
    await this.bt.disconnect();
  }

  override getConnectedDevice() {
    return this.bt.state().connectedDevice;
  }

  override getDevices() {
    return this.bt.state().devices;
  }

  protected override async send(bytes: Uint8Array): Promise<void> {
    await this.bt.sendEscPos(bytes);
  }

  /** The test page names the MAC the ticket went to — the connected one wins over the saved one. */
  protected override targetLabel(config: PrintingConfig): string {
    const address = this.bt.state().connectedDevice?.address || config.savedMacAddress;
    return address ? `Bluetooth: ${address}` : '';
  }
}
