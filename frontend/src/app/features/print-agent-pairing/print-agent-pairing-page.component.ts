import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline,
  checkmarkCircleOutline,
  phonePortraitOutline,
  printOutline,
} from 'ionicons/icons';
import { resolveApiBaseUrl } from '../../core/utils/api-base-url';
import { formatSaoPauloDateTime } from '../../core/utils/sao-paulo-date.helper';
import {
  describeAgentError,
  NativePrintAgentClient,
  NativePrintAgentJobResult,
  NativePrintAgentOutcome,
  NativePrintAgentStatus,
  NativePrintAgentStatusEvent,
} from '../seller-printing/native/native-print-agent.client';

interface PrintedTicket {
  orderCode: string;
  outcome: NativePrintAgentOutcome;
  message: string;
  at: Date;
}

addIcons({
  'alert-circle-outline': alertCircleOutline,
  'checkmark-circle-outline': checkmarkCircleOutline,
  'phone-portrait-outline': phonePortraitOutline,
  'print-outline': printOutline,
});

/**
 * The phone side of the Android print agent: the seller types here the code the dashboard shows,
 * and this screen turns the phone into the device that prints accepted orders with the panel closed.
 *
 * Only the Android app can host the agent; in a browser or on an iPhone the page explains why
 * instead of offering a flow that could never work.
 */
@Component({
  selector: 'app-print-agent-pairing-page',
  standalone: true,
  imports: [IonIcon, RouterLink],
  templateUrl: './print-agent-pairing-page.component.html',
  styleUrl: './print-agent-pairing-page.component.scss',
})
export class PrintAgentPairingPageComponent implements OnInit, OnDestroy {
  private readonly agent = inject(NativePrintAgentClient);

  /** Whether this build can host the agent at all; fixed for the lifetime of the page. */
  readonly supported = this.agent.isSupported();
  readonly code = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly status = signal<NativePrintAgentStatus | null>(null);
  readonly notificationsDenied = signal(false);
  readonly bluetoothDenied = signal(false);
  readonly lastTicket = signal<PrintedTicket | null>(null);

  readonly lastSeenLabel = computed(() => {
    const lastSeen = this.status()?.lastSeenAtUtc;
    return lastSeen ? formatSaoPauloDateTime(lastSeen) : '';
  });

  /** The store prints over Bluetooth, so this phone needs the "nearby devices" grant. */
  readonly printsOverBluetooth = computed(() => {
    const status = this.status();
    return status ? this.agent.needsBluetoothPermission(status) : false;
  });

  readonly healthLabel = computed(() => {
    const status = this.status();
    if (!status) return 'Lendo o estado deste celular...';
    if (!status.paired) return 'Nenhum dispositivo conectado';
    return status.running ? 'Imprimindo em segundo plano' : 'Pareado, mas parado';
  });

  /** The instruction the seller should read for the agent's last complaint, if it had one. */
  readonly lastErrorLabel = computed(() => {
    const status = this.status();
    if (!status?.lastErrorCode) return '';
    return describeAgentError(status.lastErrorCode, status.lastErrorMessage || 'Ultimo aviso do agente.');
  });

  readonly lastTicketLabel = computed(() => {
    const ticket = this.lastTicket();
    if (!ticket) return '';
    const time = ticket.at.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'America/Sao_Paulo',
    });
    return ticket.outcome === 'completed'
      ? `Pedido ${ticket.orderCode} impresso as ${time}.`
      : `Pedido ${ticket.orderCode}: ${ticket.message}`;
  });

  private readonly listeners: Array<{ remove: () => Promise<void> }> = [];

  async ngOnInit(): Promise<void> {
    if (!this.supported) return;

    await this.refresh();
    await this.subscribe();
  }

  ngOnDestroy(): void {
    for (const listener of this.listeners.splice(0)) {
      void listener.remove();
    }
  }

  /** Keeps only the six-character alphabet the server issues: uppercase, no spaces. */
  onCodeInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const normalized = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    input.value = normalized;
    this.code.set(normalized);
  }

  async refresh(): Promise<void> {
    try {
      this.status.set(await this.agent.status());
      this.error.set(null);
    } catch (failure) {
      this.error.set(this.messageOf(failure));
    }
  }

  /** Exchanges the code for a device token, then leaves the phone already printing. */
  async pair(): Promise<void> {
    if (this.busy() || this.code().length !== 6) return;

    this.busy.set(true);
    this.error.set(null);
    this.notificationsDenied.set(false);
    this.bluetoothDenied.set(false);

    try {
      const apiBaseUrl = resolveApiBaseUrl();
      const paired = await this.agent.pair(this.code(), apiBaseUrl);
      this.status.set(paired);
      this.code.set('');
      this.notificationsDenied.set(!(await this.agent.ensureNotificationPermission()));
      await this.ensureBluetooth(paired);
      this.status.set(await this.agent.start(apiBaseUrl));
    } catch (failure) {
      this.error.set(this.messageOf(failure));
    } finally {
      this.busy.set(false);
    }
  }

  async startAgent(): Promise<void> {
    if (this.busy()) return;

    this.busy.set(true);
    this.error.set(null);
    this.bluetoothDenied.set(false);

    try {
      // Asked before the service starts: once it is polling, the permission dialog would open over
      // a screen the seller is not watching, and printing over Bluetooth would fail silently.
      const paired = this.status();
      if (paired) await this.ensureBluetooth(paired);
      this.status.set(await this.agent.start(resolveApiBaseUrl()));
    } catch (failure) {
      this.error.set(this.messageOf(failure));
    } finally {
      this.busy.set(false);
    }
  }

  async stopAgent(): Promise<void> {
    if (this.busy()) return;

    this.busy.set(true);
    this.error.set(null);

    try {
      this.status.set(await this.agent.stop());
    } catch (failure) {
      this.error.set(this.messageOf(failure));
    } finally {
      this.busy.set(false);
    }
  }

  async unpair(): Promise<void> {
    if (this.busy()) return;

    this.busy.set(true);
    this.error.set(null);

    try {
      this.status.set(await this.agent.unpair());
      this.lastTicket.set(null);
      this.bluetoothDenied.set(false);
    } catch (failure) {
      this.error.set(this.messageOf(failure));
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Bluetooth printing needs an Android 12+ runtime grant, and the agent prints with the panel
   * closed — so the one moment a dialog can be answered is here, right after pairing.
   */
  private async ensureBluetooth(status: NativePrintAgentStatus): Promise<void> {
    if (!this.agent.needsBluetoothPermission(status)) return;
    this.bluetoothDenied.set(!(await this.agent.ensureBluetoothPermission()));
  }

  private async subscribe(): Promise<void> {
    this.listeners.push(
      await this.agent.onStatusChanged((event: NativePrintAgentStatusEvent) => this.mergeStatus(event)),
      await this.agent.onPrinted((ticket) => this.recordTicket(ticket)),
      await this.agent.onAgentError((ticket) => this.recordTicket(ticket)),
    );
  }

  private mergeStatus(event: NativePrintAgentStatusEvent): void {
    const current = this.status();
    if (!current) {
      void this.refresh();
      return;
    }

    this.status.set({ ...current, ...event });
  }

  private recordTicket(ticket: NativePrintAgentJobResult): void {
    this.lastTicket.set({ ...ticket, at: new Date() });
  }

  private messageOf(failure: unknown): string {
    const message = (failure as { message?: unknown } | null)?.message;
    return typeof message === 'string' && message.length > 0
      ? message
      : 'Nao foi possivel configurar a impressao neste aparelho.';
  }
}
