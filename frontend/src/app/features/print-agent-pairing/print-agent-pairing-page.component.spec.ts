import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NativePrintAgentClient, NativePrintAgentStatus } from '../seller-printing/native/native-print-agent.client';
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

describe('PrintAgentPairingPageComponent', () => {
  let client: {
    isSupported: jest.Mock<boolean, []>;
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
    onStatusChanged: jest.Mock;
    onPrinted: jest.Mock;
    onAgentError: jest.Mock;
  };
  let listeners: Map<string, Listener>;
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
      providers: [provideRouter([]), { provide: NativePrintAgentClient, useValue: client }],
    }).compileComponents();

    fixture = TestBed.createComponent(PrintAgentPairingPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await settle();
    return fixture.componentInstance;
  };

  beforeEach(() => {
    listeners = new Map<string, Listener>();
    // The mock stands in for the client, so the handler is the only argument it gets.
    const register = (name: string) =>
      jest.fn(async (handler: Listener) => {
        listeners.set(name, handler);
        return { remove: jest.fn(async () => listeners.delete(name)) };
      });

    client = {
      isSupported: jest.fn().mockReturnValue(true),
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
      onStatusChanged: register('agentStatus'),
      onPrinted: register('printed'),
      onAgentError: register('agentError'),
    };
  });

  afterEach(() => TestBed.resetTestingModule());

  it('explains why a browser or an iPhone cannot host the agent', async () => {
    client.isSupported.mockReturnValue(false);

    const page = await create();

    expect(page.supported).toBe(false);
    expect(client.status).not.toHaveBeenCalled();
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

    const page = await create();
    page.ngOnDestroy();

    expect(removed.sort()).toEqual(['agentError', 'agentStatus', 'printed']);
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
});
