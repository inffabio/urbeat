import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  NativePrintAgentClient,
  NativePrintAgentHistoryEntry,
  NativePrintAgentHistoryPage,
  NativePrintAgentHistoryQuery,
  NativePrintAgentStatus,
  NativePrintAgentSupportState,
} from '../seller-printing/native/native-print-agent.client';
import { AuthService } from '../../core/services/auth.service';
import { PrintAgentPairingPageComponent } from './print-agent-pairing-page.component';

type Listener = (payload: unknown) => void;

const status = (overrides: Partial<NativePrintAgentStatus> = {}): NativePrintAgentStatus => ({
  paired: true,
  deviceName: 'SM-A125M',
  storeId: 'store-1',
  apiBaseUrl: 'https://api.urbeat.com.br',
  connectionType: 'wifi',
  running: true,
  lastErrorCode: '',
  lastErrorMessage: '',
  lastSeenAtUtc: '2026-11-30T18:00:00.000Z',
  lastPrintedCursor: 42,
  lastOutcome: 'completed',
  ...overrides,
});

const historyEntry = (overrides: Partial<NativePrintAgentHistoryEntry> = {}): NativePrintAgentHistoryEntry => ({
  cursor: 42,
  orderCode: 'URB-1042',
  outcome: 'completed',
  message: 'Impresso em 192.168.0.50:9100.',
  timestampUtc: '2026-12-04T17:30:00.000Z',
  ...overrides,
});

describe('PrintAgentPairingPageComponent', () => {
  let client: {
    isSupported: jest.Mock<boolean, []>;
    supportState: jest.Mock<NativePrintAgentSupportState, []>;
    pair: jest.Mock<Promise<NativePrintAgentStatus>, [string, string]>;
    unpair: jest.Mock;
    start: jest.Mock<Promise<NativePrintAgentStatus>, [string]>;
    stop: jest.Mock;
    status: jest.Mock<Promise<NativePrintAgentStatus>, []>;
    ensureNotificationPermission: jest.Mock<Promise<boolean>, []>;
    ensureBluetoothPermission: jest.Mock<Promise<boolean>, []>;
    needsBluetoothPermission: jest.Mock<boolean, [NativePrintAgentStatus]>;
    checkBatteryExemption: jest.Mock;
    requestBatteryExemption: jest.Mock;
    getHistory: jest.Mock<Promise<NativePrintAgentHistoryPage>, [NativePrintAgentHistoryQuery?]>;
    onStatusChanged: jest.Mock;
    onPrinted: jest.Mock;
    onAgentError: jest.Mock;
    onHistoryChanged: jest.Mock;
  };
  let listeners: Map<string, Listener>;
  /** The pairing phone usually has no seller session; each test says which side it wants. */
  let auth: { isLoggedIn: jest.Mock<boolean, []>; identity: jest.Mock<string | null, []> };
  /** Assigned by every `create()`; the `!` is what lets `settle()` render without a null check. */
  let fixture!: ComponentFixture<PrintAgentPairingPageComponent>;

  /**
   * `ngOnInit` awaits the native round trip, so the test has to let those microtasks land; the
   * second render is what puts a signal written after that round trip into the DOM.
   */
  const settle = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve));
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };

  const create = async (): Promise<PrintAgentPairingPageComponent> => {
    await TestBed.configureTestingModule({
      imports: [PrintAgentPairingPageComponent],
      providers: [
        provideRouter([]),
        { provide: NativePrintAgentClient, useValue: client },
        { provide: AuthService, useValue: auth },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PrintAgentPairingPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await settle();
    return fixture.componentInstance;
  };

  beforeEach(() => {
    auth = { isLoggedIn: jest.fn().mockReturnValue(false), identity: jest.fn().mockReturnValue(null) };
    listeners = new Map<string, Listener>();
    // The mock stands in for the client, so the handler is the only argument it gets.
    const register = (name: string) =>
      jest.fn(async (handler: Listener) => {
        listeners.set(name, handler);
        return { remove: jest.fn(async () => listeners.delete(name)) };
      });

    client = {
      isSupported: jest.fn().mockReturnValue(true),
      supportState: jest.fn().mockReturnValue('supported'),
      pair: jest.fn().mockResolvedValue(status({ paired: true, running: true })),
      unpair: jest.fn().mockResolvedValue(status({ paired: false, running: false })),
      start: jest.fn().mockResolvedValue(status({ running: true })),
      stop: jest.fn().mockResolvedValue(status({ running: false })),
      status: jest.fn().mockResolvedValue(status({ paired: false, running: false })),
      ensureNotificationPermission: jest.fn().mockResolvedValue(true),
      ensureBluetoothPermission: jest.fn().mockResolvedValue(true),
      needsBluetoothPermission: jest.fn(
        (agentStatus: NativePrintAgentStatus) => agentStatus.paired && agentStatus.connectionType === 'android-bluetooth',
      ),
      checkBatteryExemption: jest.fn().mockResolvedValue({ exempt: true, sdkInt: 34 }),
      requestBatteryExemption: jest.fn().mockResolvedValue({ exempt: false, sdkInt: 34 }),
      getHistory: jest.fn().mockResolvedValue({ items: [], hasMore: false }),
      onStatusChanged: register('agentStatus'),
      onPrinted: register('printed'),
      onAgentError: register('agentError'),
      onHistoryChanged: register('historyChanged'),
    };
  });

  afterEach(() => TestBed.resetTestingModule());

  it('offers seller login in the Android app when no seller session exists', async () => {
    await create();
    expect(fixture.nativeElement.querySelector('a[href="/login-vendedor"]')).not.toBeNull();
  });

  describe('when this device cannot host the agent', () => {
    const banner = (): string =>
      (fixture.nativeElement.querySelector('.pairing-notice') as HTMLElement | null)?.textContent ?? '';

    const refuse = (state: NativePrintAgentSupportState): void => {
      client.isSupported.mockReturnValue(false);
      client.supportState.mockReturnValue(state);
    };

    it('does not render the pairing card at all', async () => {
      refuse('other-platform');

      const page = await create();

      expect(page.supported).toBe(false);
      expect(fixture.nativeElement.querySelector('#pairing-code')).toBeNull();
    });

    it('sends the Chrome on the store phone to the app instead of denying it is an Android', async () => {
      refuse('android-browser');

      await create();

      expect(banner()).toContain('app Android');
      expect(banner()).not.toContain('nao e um celular Android');
      expect(fixture.nativeElement.querySelector('a[href="/app/instalar"]')).not.toBeNull();
    });

    it('does not offer an Android download to a device that has no app to install', async () => {
      refuse('other-platform');

      await create();

      expect(banner()).toContain('so funciona no celular Android da loja');
      expect(fixture.nativeElement.querySelector('a[href="/app/instalar"]')).toBeNull();
    });

    it('asks for an app update when the installed build has no agent', async () => {
      refuse('plugin-missing');

      await create();

      expect(banner()).toContain('Atualize o app do urbeat');
    });

    it('never calls the native side from a device that cannot host it', async () => {
      refuse('android-browser');

      await create();

      expect(client.status).not.toHaveBeenCalled();
      expect(client.onStatusChanged).not.toHaveBeenCalled();
      expect(client.onPrinted).not.toHaveBeenCalled();
      expect(client.checkBatteryExemption).not.toHaveBeenCalled();
      expect(client.getHistory).not.toHaveBeenCalled();
      expect(client.onHistoryChanged).not.toHaveBeenCalled();
    });
  });

  describe('the dashboard link', () => {
    const dashboardLink = (): HTMLAnchorElement | null =>
      fixture.nativeElement.querySelector('a[href="/app/configuracoes/impressao"]');

    it('stays hidden on the phone that prints, which has no seller session', async () => {
      await create();

      // Tapping it would only reach the seller login, and the phone that prints never logs in.
      expect(auth.isLoggedIn).toHaveBeenCalled();
      expect(dashboardLink()).toBeNull();
    });

    it('offers seller login instead of the dashboard for a customer session', async () => {
      auth.isLoggedIn.mockReturnValue(true);
      auth.identity.mockReturnValue('Customer');
      await create();
      expect(dashboardLink()).toBeNull();
      expect(fixture.nativeElement.querySelector('a[href="/login-vendedor"]')).not.toBeNull();
    });

    it('offers the dashboard to an administrator, whose store context is checked by the guard', async () => {
      auth.isLoggedIn.mockReturnValue(true);
      auth.identity.mockReturnValue('Admin');
      await create();
      expect(dashboardLink()).not.toBeNull();
    });

    it('appears for the seller who opened this screen from the dashboard', async () => {
      auth.isLoggedIn.mockReturnValue(true);
      auth.identity.mockReturnValue('Seller');

      await create();

      expect(dashboardLink()).not.toBeNull();
    });
  });

  it('keeps only the six-letter alphabet the server issues', async () => {
    const page = await create();
    const input = document.createElement('input');
    input.value = ' a-b 2c!d ';

    page.onCodeInput({ target: input } as unknown as Event);

    expect(page.code()).toBe('AB2CD');
    expect(input.value).toBe('AB2CD');
  });

  it('pairs with the resolved API address, asks for notifications and leaves the phone printing', async () => {
    const page = await create();
    page.code.set('K7M2QP');

    await page.pair();

    expect(client.pair).toHaveBeenCalledWith('K7M2QP', '');
    expect(client.ensureNotificationPermission).toHaveBeenCalledTimes(1);
    expect(client.start).toHaveBeenCalledWith('');
    expect(page.code()).toBe('');
    expect(page.status()?.running).toBe(true);
    expect(page.error()).toBeNull();
  });

  it('shows the sentence the native side wrote for an expired code', async () => {
    client.pair.mockRejectedValue(new Error('Codigo invalido ou expirado. Gere um novo codigo no painel.'));

    const page = await create();
    page.code.set('AB2CDE');
    await page.pair();

    expect(page.error()).toMatch(/expirado/);
    expect(client.start).not.toHaveBeenCalled();
    expect(page.code()).toBe('AB2CDE');
  });

  it('warns when Android refused the notification permission without blocking the pairing', async () => {
    client.ensureNotificationPermission.mockResolvedValue(false);

    const page = await create();
    page.code.set('AB2CDE');
    await page.pair();

    expect(page.notificationsDenied()).toBe(true);
    expect(client.start).toHaveBeenCalled();
  });

  it('asks for the Bluetooth grant right after pairing a store that prints over Bluetooth', async () => {
    client.pair.mockResolvedValue(status({ paired: true, connectionType: 'android-bluetooth' }));

    const page = await create();
    page.code.set('K7M2QP');
    await page.pair();

    expect(client.ensureBluetoothPermission).toHaveBeenCalledTimes(1);
    expect(client.start).toHaveBeenCalled();
    expect(page.bluetoothDenied()).toBe(false);
  });

  it('does not ask for Bluetooth when the store prints over Wi-Fi', async () => {
    client.pair.mockResolvedValue(status({ paired: true, connectionType: 'wifi' }));

    const page = await create();
    page.code.set('K7M2QP');
    await page.pair();

    expect(client.ensureBluetoothPermission).not.toHaveBeenCalled();
  });

  it('warns, without blocking printing, when Android refuses the Bluetooth permission', async () => {
    client.pair.mockResolvedValue(status({ paired: true, connectionType: 'android-bluetooth' }));
    client.ensureBluetoothPermission.mockResolvedValue(false);

    const page = await create();
    page.code.set('K7M2QP');
    await page.pair();

    expect(page.bluetoothDenied()).toBe(true);
    expect(client.start).toHaveBeenCalled();
  });

  it('asks for Bluetooth again when the seller restarts the agent', async () => {
    client.status.mockResolvedValue(status({ paired: true, running: false, connectionType: 'android-bluetooth' }));

    const page = await create();
    await page.startAgent();

    expect(client.ensureBluetoothPermission).toHaveBeenCalledTimes(1);
    expect(client.start).toHaveBeenCalledWith('');
  });

  it('never sends a code that is not six characters', async () => {
    const page = await create();
    page.code.set('AB2');

    await page.pair();

    expect(client.pair).not.toHaveBeenCalled();
  });

  it('asks for the battery exemption after pairing, once the phone is already printing', async () => {
    const page = await create();
    page.code.set('K7M2QP');
    await page.pair();

    expect(client.requestBatteryExemption).toHaveBeenCalledTimes(1);
    // The battery screen takes the app out of the foreground, so nothing may be left to do after.
    expect(client.start.mock.invocationCallOrder[0]).toBeLessThan(
      client.requestBatteryExemption.mock.invocationCallOrder[0],
    );
  });

  it('keeps the pairing when Android refuses to open the battery screen', async () => {
    client.requestBatteryExemption.mockRejectedValue(new Error('O Android nao abriu a tela de bateria.'));

    const page = await create();
    page.code.set('K7M2QP');
    await page.pair();

    expect(page.status()?.running).toBe(true);
    expect(page.error()).toMatch(/tela de bateria/);
    // Still optimised, so the card keeps offering the screen the seller can open by hand.
    expect(page.batteryOptimized()).toBe(true);
  });

  it('shows the battery warning only for a paired phone Android may still pause', async () => {
    client.status.mockResolvedValue(status({ paired: true, running: true }));
    client.checkBatteryExemption.mockResolvedValue({ exempt: false, sdkInt: 34 });

    await create();

    const warning = fixture.nativeElement.querySelector('.pairing-warning button') as HTMLButtonElement | null;
    expect(warning?.textContent).toContain('Liberar bateria');
  });

  it('hides the battery warning when Android already leaves the app alone', async () => {
    client.status.mockResolvedValue(status({ paired: true, running: true }));
    client.checkBatteryExemption.mockResolvedValue({ exempt: true, sdkInt: 34 });

    await create();

    expect(fixture.nativeElement.querySelector('.pairing-warning button')).toBeNull();
  });

  it('opens the battery screen from the warning card', async () => {
    client.status.mockResolvedValue(status({ paired: true, running: true }));
    client.checkBatteryExemption.mockResolvedValue({ exempt: false, sdkInt: 34 });

    await create();
    const button = fixture.nativeElement.querySelector('.pairing-warning button') as HTMLButtonElement;
    button.click();
    await settle();

    expect(client.requestBatteryExemption).toHaveBeenCalledTimes(1);
  });

  it('re-reads the battery grant when the seller comes back from the system screen', async () => {
    client.status.mockResolvedValue(status({ paired: true, running: true }));
    const page = await create();
    const before = client.checkBatteryExemption.mock.calls.length;

    client.checkBatteryExemption.mockResolvedValue({ exempt: false, sdkInt: 34 });
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();

    expect(client.checkBatteryExemption.mock.calls.length).toBeGreaterThan(before);
    expect(page.batteryOptimized()).toBe(true);
  });

  it('reads the agent state on open and relays what it prints', async () => {
    client.status.mockResolvedValue(status({ paired: true, running: true }));

    const page = await create();
    listeners.get('printed')?.({
      cursor: 42,
      orderCode: 'URB-1042',
      outcome: 'completed',
      message: 'Impresso em 192.168.0.50:9100.',
    });

    expect(page.status()?.deviceName).toBe('SM-A125M');
    expect(page.lastTicketLabel()).toMatch(/URB-1042 impresso as/);
  });

  it('merges a status event into the identity it already knows', async () => {
    client.status.mockResolvedValue(status({ paired: true, running: true }));

    const page = await create();
    listeners.get('agentStatus')?.({ running: false, lastErrorCode: 'PRINT_INTERRUPTED' });

    expect(page.status()).toMatchObject({ paired: true, deviceName: 'SM-A125M', running: false });
    expect(page.lastErrorLabel()).toMatch(/interrompida/);
  });

  it('stops and disconnects the phone from the screen', async () => {
    client.status.mockResolvedValue(status({ paired: true, running: true }));

    const page = await create();
    await page.stopAgent();
    expect(client.stop).toHaveBeenCalledTimes(1);

    await page.unpair();
    expect(client.unpair).toHaveBeenCalledTimes(1);
    expect(page.status()?.paired).toBe(false);
    expect(page.lastTicket()).toBeNull();
  });

  it('starts the agent again from a paired but stopped phone', async () => {
    client.status.mockResolvedValue(status({ paired: true, running: false }));

    const page = await create();
    await page.startAgent();

    expect(client.start).toHaveBeenCalledWith('');
  });

  it('removes every native listener when the page goes away', async () => {
    const removed: string[] = [];
    const unsubscribable = (name: string) =>
      jest.fn(async (handler: Listener) => {
        listeners.set(name, handler);
        return { remove: jest.fn(async () => void removed.push(name)) };
      });
    client.onStatusChanged = unsubscribable('agentStatus');
    client.onPrinted = unsubscribable('printed');
    client.onAgentError = unsubscribable('agentError');
    client.onHistoryChanged = unsubscribable('historyChanged');

    const page = await create();
    page.ngOnDestroy();

    expect(removed.sort()).toEqual(['agentError', 'agentStatus', 'historyChanged', 'printed']);
  });

  it('formats the last contact with the business time zone', async () => {
    client.status.mockResolvedValue(status({ lastSeenAtUtc: '2026-11-30T18:00:00.000Z' }));

    const page = await create();

    expect(page.lastSeenLabel()).toMatch(/15:00/);
  });

  it('tells the seller the agent comes back after a reboot, and what to do when the phone blocks it', async () => {
    client.status.mockResolvedValue(status({ paired: true, running: true }));

    await create();

    const bullets = Array.from(
      fixture.nativeElement.querySelectorAll('.pairing-copy-card li') as NodeListOf<HTMLElement>,
    ).map((item) => item.textContent ?? '');
    const reboot = bullets.find((text) => text.includes('reiniciar')) ?? '';
    const icon = bullets.find((text) => text.includes('perto da bateria')) ?? '';

    expect(reboot).toContain('a impressao volta sozinha');
    expect(reboot).toContain('sem precisar abrir o app');
    expect(reboot).toContain('Voltar a imprimir');
    expect(icon).toContain('permissao de notificacoes');
  });

  describe('the list of tickets this phone printed', () => {
    it('opens on what came out of the printer, newest first, with its outcome', async () => {
      client.getHistory.mockResolvedValue({
        items: [
          historyEntry(),
          historyEntry({ cursor: 41, orderCode: 'URB-1041', outcome: 'failed', message: 'Papel acabou.' }),
        ],
        hasMore: false,
      });

      const page = await create();

      expect(page.history().map((entry) => entry.orderCode)).toEqual(['URB-1042', 'URB-1041']);
      const rows = Array.from(
        fixture.nativeElement.querySelectorAll('.history-list li') as NodeListOf<HTMLElement>,
      );
      expect(rows).toHaveLength(2);
      expect(rows[0].textContent).toContain('URB-1042');
      expect(rows[0].textContent).toContain('Impresso');
      expect(rows[1].textContent).toContain('Falhou');
      expect(rows[1].textContent).toContain('Papel acabou.');
    });

    it('explains the empty list instead of leaving a blank screen', async () => {
      client.getHistory.mockResolvedValue({ items: [], hasMore: false });

      await create();

      expect(fixture.nativeElement.textContent).toContain('Nenhuma impressao registrada neste celular');
    });

    it('re-reads the list when the agent records a ticket, keeping each cursor once', async () => {
      client.getHistory.mockResolvedValueOnce({ items: [historyEntry()], hasMore: false });
      const page = await create();

      client.getHistory.mockResolvedValue({
        items: [historyEntry({ cursor: 43, orderCode: 'URB-1043' }), historyEntry()],
        hasMore: false,
      });
      listeners.get('historyChanged')?.({});
      await settle();

      expect(page.history().map((entry) => entry.cursor)).toEqual([43, 42]);
    });

    it('loads older tickets from the oldest cursor it already holds', async () => {
      client.getHistory.mockResolvedValueOnce({
        items: [historyEntry(), historyEntry({ cursor: 41 })],
        hasMore: true,
      });
      const page = await create();

      client.getHistory.mockResolvedValueOnce({
        items: [historyEntry({ cursor: 40, orderCode: 'URB-1040' })],
        hasMore: false,
      });
      const button = fixture.nativeElement.querySelector('.history-more') as HTMLButtonElement;
      button.click();
      await settle();

      expect(client.getHistory).toHaveBeenLastCalledWith({ beforeCursor: 41 });
      expect(page.history().map((entry) => entry.cursor)).toEqual([42, 41, 40]);
      expect(page.historyHasMore()).toBe(false);
    });

    it('hides the older-tickets button when the phone has nothing else', async () => {
      client.getHistory.mockResolvedValue({ items: [historyEntry()], hasMore: false });

      await create();

      expect(fixture.nativeElement.querySelector('.history-more')).toBeNull();
    });

    it('offers a retry when the phone cannot read its own list', async () => {
      client.getHistory.mockRejectedValueOnce(new Error('Nao foi possivel ler o historico deste celular.'));

      const page = await create();
      expect(page.historyError()).toMatch(/historico/);

      client.getHistory.mockResolvedValueOnce({ items: [historyEntry()], hasMore: false });
      const retry = fixture.nativeElement.querySelector('.pairing-warning button') as HTMLButtonElement;
      expect(retry.textContent).toContain('Tentar de novo');
      retry.click();
      await settle();

      expect(page.history()).toHaveLength(1);
      expect(page.historyError()).toBeNull();
    });
  });
});
