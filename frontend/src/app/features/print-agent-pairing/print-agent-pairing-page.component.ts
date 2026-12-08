import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline,
  batteryHalfOutline,
  checkmarkCircleOutline,
  phonePortraitOutline,
  printOutline,
} from 'ionicons/icons';
import { resolveApiBaseUrl } from '../../core/utils/api-base-url';
import { AuthService } from '../../core/services/auth.service';
import { formatSaoPauloDateTime, formatSaoPauloTime } from '../../core/utils/sao-paulo-date.helper';
import {
  describeAgentError,
  NativePrintAgentClient,
  NativePrintAgentHistoryEntry,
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

/** What the list calls each outcome, in the same words the agent uses elsewhere. */
function historyOutcomeLabel(outcome: string): string {
  switch (outcome) {
    case 'completed':
      return 'Impresso';
    case 'failed':
      return 'Falhou';
    default:
      return 'Incerto';
  }
}

addIcons({
  'alert-circle-outline': alertCircleOutline,
  'battery-half-outline': batteryHalfOutline,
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
  private readonly auth = inject(AuthService);

  /** The guard validates an administrator's store context before allowing dashboard access. */
  readonly hasSellerSession = this.auth.isLoggedIn()
    && (this.auth.identity() === 'Seller' || this.auth.identity() === 'Admin');

  /**
   * Why this device can or cannot host the agent; fixed for the lifetime of the page. A store phone
   * opening the dashboard in Chrome lands on `android-browser`, not on "this isn't an Android".
   */
  readonly supportState = this.agent.supportState();
  readonly supported = this.supportState === 'supported';
  readonly code = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly status = signal<NativePrintAgentStatus | null>(null);
  readonly notificationsDenied = signal(false);
  readonly bluetoothDenied = signal(false);
  /**
   * Android may still restrict this app to save power, which silences a phone behind the counter.
   * A missing grant is a warning, not an error: printing works until the system decides otherwise.
   */
  readonly batteryOptimized = signal(false);
  readonly lastTicket = signal<PrintedTicket | null>(null);
  /**
   * The tickets this phone printed, from its own store: the standalone app opens on this list
   * instead of an empty pairing screen. Newest first; the phone already pages them by cursor.
   */
  readonly history = signal<NativePrintAgentHistoryEntry[]>([]);
  readonly historyBusy = signal(false);
  readonly historyError = signal<string | null>(null);
  readonly historyHasMore = signal(false);

  /** Whether an older page was already pulled in — after that, a refresh no longer resets `hasMore`. */
  private historyOlderPagesLoaded = false;
  /** One native round trip at a time, so a burst of `historyChanged` cannot interleave pages. */
  private historyReading = false;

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
    const time = formatSaoPauloTime(ticket.at);
    return ticket.outcome === 'completed'
      ? `Pedido ${ticket.orderCode} impresso as ${time}.`
      : `Pedido ${ticket.orderCode}: ${ticket.message}`;
  });

  private readonly listeners: Array<{ remove: () => Promise<void> }> = [];

  /**
   * The battery answer only exists after the seller chooses, and choosing takes the app off screen,
   * so the grant is re-read when the page becomes visible again. Without `@capacitor/app` these two
   * events are what "came back from the system dialog" looks like inside the WebView.
   */
  private readonly onPageVisible = (): void => {
    if (document.visibilityState === 'visible') void this.refreshBatteryOptimization();
  };

  async ngOnInit(): Promise<void> {
    if (!this.supported) return;

    await this.refresh();
    await this.refreshBatteryOptimization();
    await this.refreshHistory();
    await this.subscribe();
    document.addEventListener('visibilitychange', this.onPageVisible);
    window.addEventListener('focus', this.onPageVisible);
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onPageVisible);
    window.removeEventListener('focus', this.onPageVisible);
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
      // Last, and after the agent is already running: the battery screen takes the app out of the
      // foreground, so nothing that matters may be left to do once the seller leaves this page.
      await this.requestBatteryExemption();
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
      // Re-read, not re-ask: a dialog that jumps out of the app on "Voltar a imprimir" would hide
      // the one thing the seller asked for. The warning card below carries the button instead.
      await this.refreshBatteryOptimization();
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
      // The phone clears its own store on unpair; the list on screen must not survive that.
      this.history.set([]);
      this.historyHasMore.set(false);
      this.historyOlderPagesLoaded = false;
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

  /** Reads the battery grant without opening anything; the answer is what the warning card shows. */
  private async refreshBatteryOptimization(): Promise<void> {
    this.batteryOptimized.set(!(await this.agent.checkBatteryExemption()).exempt);
  }

  /**
   * Asks Android to stop optimising this app's battery, from the warning card's own button.
   *
   * Never rethrows: the grant is a reinforcement of the agent, and failing to ask for it must not
   * undo a pairing or a start that already worked.
   */
  async requestBatteryExemption(): Promise<void> {
    try {
      this.batteryOptimized.set(!(await this.agent.requestBatteryExemption()).exempt);
    } catch (failure) {
      this.error.set(this.messageOf(failure));
      this.batteryOptimized.set(true);
    }
  }

  /**
   * Reads the newest page and folds it over what the screen already holds.
   *
   * The merge (not a replace) is what keeps older pages the seller pulled in: a ticket printed
   * while they were reading must appear on top without dropping the rest of the list.
   */
  async refreshHistory(): Promise<void> {
    if (this.historyReading) return;

    this.historyReading = true;
    this.historyBusy.set(true);

    try {
      const page = await this.agent.getHistory();
      this.history.update((held) => this.dedupeByCursor([...page.items, ...held]));
      this.historyError.set(null);
      if (!this.historyOlderPagesLoaded) this.historyHasMore.set(page.hasMore);
    } catch (failure) {
      this.historyError.set(this.messageOf(failure));
    } finally {
      this.historyReading = false;
      this.historyBusy.set(false);
    }
  }

  /** Pulls the page behind the oldest ticket the screen holds, for the "Carregar mais" button. */
  async loadOlderHistory(): Promise<void> {
    if (this.historyReading) return;

    const held = this.history();
    const oldest = held.length ? held[held.length - 1].cursor : 0;
    if (!oldest) return;

    this.historyReading = true;
    this.historyBusy.set(true);

    try {
      const page = await this.agent.getHistory({ beforeCursor: oldest });
      this.history.update((current) => this.dedupeByCursor([...current, ...page.items]));
      this.historyHasMore.set(page.hasMore);
      this.historyOlderPagesLoaded = true;
      this.historyError.set(null);
    } catch (failure) {
      this.historyError.set(this.messageOf(failure));
    } finally {
      this.historyReading = false;
      this.historyBusy.set(false);
    }
  }

  historyOutcome(outcome: string): string {
    return historyOutcomeLabel(outcome);
  }

  /** The ticket's own instant, shown in the business time zone like the rest of the dashboard. */
  historyTime(timestampUtc: string): string {
    return formatSaoPauloDateTime(timestampUtc);
  }

  private dedupeByCursor(entries: NativePrintAgentHistoryEntry[]): NativePrintAgentHistoryEntry[] {
    const seen = new Set<number>();
    const unique: NativePrintAgentHistoryEntry[] = [];
    for (const entry of entries) {
      if (seen.has(entry.cursor)) continue;
      seen.add(entry.cursor);
      unique.push(entry);
    }
    return unique;
  }

  private async subscribe(): Promise<void> {
    this.listeners.push(
      await this.agent.onStatusChanged((event: NativePrintAgentStatusEvent) => this.mergeStatus(event)),
      await this.agent.onPrinted((ticket) => this.recordTicket(ticket)),
      await this.agent.onAgentError((ticket) => this.recordTicket(ticket)),
      await this.agent.onHistoryChanged(() => void this.refreshHistory()),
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
