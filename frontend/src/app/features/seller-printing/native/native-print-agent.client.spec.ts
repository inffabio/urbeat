import {
  describeAgentError,
  NativePrintAgentClient,
  NativePrintAgentHistoryEntry,
  NativePrintAgentJobResult,
  NativePrintAgentStatus,
  NATIVE_PRINT_AGENT_HISTORY_MAX_PAGE_SIZE,
  NATIVE_PRINT_AGENT_HISTORY_PAGE_SIZE,
} from './native-print-agent.client';

const getPlatform = jest.fn<string, []>();
const isNativePlatform = jest.fn<boolean, []>();
const isPluginAvailable = jest.fn<boolean, [string]>();
const registerPlugin = jest.fn();

type Listener = (payload: unknown) => void;

const listeners = new Map<string, Listener>();

const plugin = {
  pair: jest.fn<Promise<NativePrintAgentStatus>, [Record<string, unknown>]>(),
  unpair: jest.fn<Promise<NativePrintAgentStatus>, []>(),
  startAgent: jest.fn<Promise<NativePrintAgentStatus>, [Record<string, unknown>]>(),
  stopAgent: jest.fn<Promise<NativePrintAgentStatus>, []>(),
  getStatus: jest.fn<Promise<NativePrintAgentStatus>, []>(),
  checkNotificationPermission: jest.fn<Promise<{ granted: boolean; sdkInt: number; missing: string[] }>, []>(),
  requestNotificationPermission: jest.fn<Promise<{ granted: boolean; sdkInt: number; missing: string[] }>, []>(),
  checkBluetoothPermission: jest.fn<Promise<{ granted: boolean; sdkInt: number; missing: string[] }>, []>(),
  requestBluetoothPermission: jest.fn<Promise<{ granted: boolean; sdkInt: number; missing: string[] }>, []>(),
  checkBatteryExemption: jest.fn<Promise<{ exempt: boolean; sdkInt: number }>, []>(),
  requestBatteryExemption: jest.fn<Promise<{ exempt: boolean; sdkInt: number }>, []>(),
  getHistory: jest.fn<Promise<{ items: NativePrintAgentHistoryEntry[] }>, [Record<string, unknown>]>(),
  addListener: jest.fn(async (eventName: string, listener: Listener) => {
    listeners.set(eventName, listener);
    return { remove: jest.fn(async () => listeners.delete(eventName)) };
  }),
};

jest.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => getPlatform(),
    isNativePlatform: () => isNativePlatform(),
    isPluginAvailable: (name: string) => isPluginAvailable(name),
  },
  registerPlugin: (name: string) => registerPlugin(name),
}));

const nativeError = (code: string, message?: string): Error & { code: string } =>
  Object.assign(message === undefined ? new Error('') : new Error(message), { code });

const status = (overrides: Partial<NativePrintAgentStatus> = {}): NativePrintAgentStatus => ({
  paired: true,
  deviceName: 'SM-A125M',
  storeId: 'store-1',
  apiBaseUrl: 'https://api.urbeat.com.br',
  connectionType: 'wifi',
  running: true,
  lastErrorCode: '',
  lastErrorMessage: '',
  lastSeenAtUtc: '',
  lastPrintedCursor: 0,
  lastOutcome: '',
  ...overrides,
});

/** jsdom lets a test replace the browser identity; the agent reads it to tell an Android browser apart. */
const useUserAgent = (userAgent: string): void => {
  Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
  Object.defineProperty(window.navigator, 'platform', { value: '', configurable: true });
};

const originalUserAgent = window.navigator.userAgent;

const jobResult = (overrides: Partial<NativePrintAgentJobResult> = {}): NativePrintAgentJobResult => ({
  cursor: 42,
  orderCode: 'URB-1042',
  outcome: 'completed',
  message: 'Impresso em 192.168.0.50:9100.',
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

describe('NativePrintAgentClient', () => {
  let client: NativePrintAgentClient;

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
    useUserAgent(originalUserAgent);
    getPlatform.mockReturnValue('android');
    isNativePlatform.mockReturnValue(true);
    isPluginAvailable.mockReturnValue(true);
    registerPlugin.mockReturnValue(plugin);
    client = new NativePrintAgentClient();
  });

  describe('availability', () => {
    it('exists only in the Android app build that contains the plugin', () => {
      expect(client.isSupported()).toBe(true);

      isNativePlatform.mockReturnValue(false);
      expect(client.isSupported()).toBe(false);

      isNativePlatform.mockReturnValue(true);
      getPlatform.mockReturnValue('ios');
      expect(client.isSupported()).toBe(false);

      getPlatform.mockReturnValue('android');
      isPluginAvailable.mockReturnValue(false);
      expect(client.isSupported()).toBe(false);
    });

    it('names the exact reason the agent cannot run here', () => {
      expect(client.supportState()).toBe('supported');

      isNativePlatform.mockReturnValue(false);
      useUserAgent('Mozilla/5.0 (Linux; Android 14; SM-A125M) AppleWebKit/537.36');
      expect(client.supportState()).toBe('android-browser');

      useUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15');
      expect(client.supportState()).toBe('other-platform');

      isNativePlatform.mockReturnValue(true);
      getPlatform.mockReturnValue('ios');
      expect(client.supportState()).toBe('other-platform');

      getPlatform.mockReturnValue('android');
      isPluginAvailable.mockReturnValue(false);
      expect(client.supportState()).toBe('plugin-missing');
    });

    it('refuses to pretend on a platform without the agent', async () => {
      getPlatform.mockReturnValue('ios');

      await expect(client.start('https://api.urbeat.com.br')).rejects.toThrow(/so existe no app Android/);
      expect(plugin.startAgent).not.toHaveBeenCalled();
    });

    it('registers the plugin under the name the native class declares', async () => {
      plugin.getStatus.mockResolvedValue(status());

      await client.status();

      expect(registerPlugin).toHaveBeenCalledWith('PrintAgent');
    });
  });

  describe('pairing', () => {
    it('uppercases the code the seller typed and sends it with the API address', async () => {
      plugin.pair.mockResolvedValue(status());

      await client.pair('  ab2cde ', 'https://api.urbeat.com.br');

      expect(plugin.pair).toHaveBeenCalledWith({ code: 'AB2CDE', apiBaseUrl: 'https://api.urbeat.com.br' });
    });

    it('never sends a code that is not six characters', async () => {
      await expect(client.pair('ABC', 'https://api.urbeat.com.br')).rejects.toThrow(/6 caracteres/);
      expect(plugin.pair).not.toHaveBeenCalled();
    });

    it('shows the sentence the server wrote for a rejected code', async () => {
      plugin.pair.mockRejectedValue(
        nativeError('INVALID_CODE', 'Codigo invalido ou expirado. Gere um novo codigo no painel.'),
      );

      await expect(client.pair('AB2CDE', 'https://api.urbeat.com.br')).rejects.toThrow(/expirou|expirado/);
    });

    it('uses the native code when the rejection carries no text', async () => {
      plugin.pair.mockRejectedValue(nativeError('TOKEN_UNREADABLE'));

      await expect(client.pair('AB2CDE', 'https://api.urbeat.com.br')).rejects.toThrow(
        /nao deixou guardar a credencial/,
      );
    });
  });

  describe('lifecycle', () => {
    it('starts the agent with the resolved API base URL', async () => {
      plugin.startAgent.mockResolvedValue(status({ running: true }));

      await expect(client.start('https://api.urbeat.com.br')).resolves.toMatchObject({ running: true });
      expect(plugin.startAgent).toHaveBeenCalledWith({ apiBaseUrl: 'https://api.urbeat.com.br' });
    });

    it('forwards the pairing state the service reports', async () => {
      plugin.getStatus.mockResolvedValue(status({ paired: false, running: false }));

      await expect(client.status()).resolves.toMatchObject({ paired: false });
      expect(plugin.getStatus).toHaveBeenCalledTimes(1);
    });

    it('explains that Android only allows the service to start with the app open', async () => {
      plugin.startAgent.mockRejectedValue(
        nativeError('BACKGROUND_START_BLOCKED', 'O Android so deixa iniciar a impressao com o app aberto.'),
      );

      await expect(client.start('https://api.urbeat.com.br')).rejects.toThrow(/com o app aberto/);
    });
  });

  describe('notification permission', () => {
    it('skips the prompt when the seller already allowed notifications', async () => {
      plugin.checkNotificationPermission.mockResolvedValue({ granted: true, sdkInt: 34, missing: [] });

      await expect(client.ensureNotificationPermission()).resolves.toBe(true);
      expect(plugin.requestNotificationPermission).not.toHaveBeenCalled();
    });

    it('asks once when the permission is missing and reports the answer', async () => {
      plugin.checkNotificationPermission.mockResolvedValue({
        granted: false, sdkInt: 34, missing: ['POST_NOTIFICATIONS'],
      });
      plugin.requestNotificationPermission.mockResolvedValue({ granted: false, sdkInt: 34, missing: ['POST_NOTIFICATIONS'] });

      await expect(client.ensureNotificationPermission()).resolves.toBe(false);
      expect(plugin.requestNotificationPermission).toHaveBeenCalledTimes(1);
    });

    it('never blocks printing when the permission check itself fails', async () => {
      plugin.checkNotificationPermission.mockRejectedValue(new Error('boom'));

      await expect(client.ensureNotificationPermission()).resolves.toBe(false);
    });
  });

  describe('bluetooth permission', () => {
    it('asks only when the store prints over Bluetooth', () => {
      expect(client.needsBluetoothPermission(status({ connectionType: 'android-bluetooth' }))).toBe(true);
      expect(client.needsBluetoothPermission(status({ connectionType: 'wifi' }))).toBe(false);
      expect(client.needsBluetoothPermission(status({ connectionType: '' }))).toBe(false);
      expect(client.needsBluetoothPermission(status({ paired: false, connectionType: 'android-bluetooth' })))
        .toBe(false);
    });

    it('skips the prompt when the seller already allowed Bluetooth', async () => {
      plugin.checkBluetoothPermission.mockResolvedValue({ granted: true, sdkInt: 34, missing: [] });

      await expect(client.ensureBluetoothPermission()).resolves.toBe(true);
      expect(plugin.requestBluetoothPermission).not.toHaveBeenCalled();
    });

    it('asks once when the grant is missing and reports the answer', async () => {
      plugin.checkBluetoothPermission.mockResolvedValue({ granted: false, sdkInt: 34, missing: ['BLUETOOTH_CONNECT'] });
      plugin.requestBluetoothPermission.mockResolvedValue({ granted: true, sdkInt: 34, missing: [] });

      await expect(client.ensureBluetoothPermission()).resolves.toBe(true);
      expect(plugin.requestBluetoothPermission).toHaveBeenCalledTimes(1);
    });

    it('reports a denial the screen can explain instead of throwing', async () => {
      plugin.checkBluetoothPermission.mockRejectedValue(new Error('boom'));

      await expect(client.ensureBluetoothPermission()).resolves.toBe(false);
    });
  });

  describe('battery exemption', () => {
    it('reads the grant without opening any system screen', async () => {
      plugin.checkBatteryExemption.mockResolvedValue({ exempt: false, sdkInt: 34 });

      await expect(client.checkBatteryExemption()).resolves.toEqual({ exempt: false, sdkInt: 34 });
      expect(plugin.requestBatteryExemption).not.toHaveBeenCalled();
    });

    it('treats an unreadable grant as exempt so the warning card does not appear on a guess', async () => {
      plugin.checkBatteryExemption.mockRejectedValue(new Error('boom'));

      await expect(client.checkBatteryExemption()).resolves.toEqual({ exempt: true, sdkInt: 0 });
    });

    it('relays the native sentence when Android refuses to open the battery screen', async () => {
      plugin.requestBatteryExemption.mockRejectedValue(
        nativeError(
          'BATTERY_SETTINGS_UNAVAILABLE',
          'O Android nao abriu a tela de bateria. Libere em Configuracoes > Apps > urbeat > Bateria.',
        ),
      );

      await expect(client.requestBatteryExemption()).rejects.toThrow(/Configuracoes/);
    });

    it('translates the native code when the rejection carries no text', async () => {
      plugin.requestBatteryExemption.mockRejectedValue(nativeError('BATTERY_SETTINGS_UNAVAILABLE'));

      await expect(client.requestBatteryExemption()).rejects.toThrow(/tela de bateria/);
    });
  });

  describe('service reports', () => {
    it('relays a finished ticket to the printed handler', async () => {
      const printed = jest.fn();
      await client.onPrinted(printed);

      listeners.get('printed')?.(jobResult());

      expect(printed).toHaveBeenCalledWith(expect.objectContaining({ cursor: 42, orderCode: 'URB-1042' }));
    });

    it('relays a failure to the agentError handler with its outcome', async () => {
      const failed = jest.fn();
      await client.onAgentError(failed);

      listeners.get('agentError')?.(jobResult({ outcome: 'ambiguous', message: 'Confira a impressora.' }));

      expect(failed).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'ambiguous' }));
    });

    it('relays running and error state to the status handler', async () => {
      const changed = jest.fn();
      await client.onStatusChanged(changed);

      listeners.get('agentStatus')?.(status({ lastErrorCode: 'LEASE_LOST' }));

      expect(changed).toHaveBeenCalledWith(expect.objectContaining({ lastErrorCode: 'LEASE_LOST' }));
    });
  });

  describe('history', () => {
    it('asks for the first page when the screen has nothing yet', async () => {
      plugin.getHistory.mockResolvedValue({ items: [historyEntry()] });

      await expect(client.getHistory()).resolves.toMatchObject({
        items: [expect.objectContaining({ cursor: 42, orderCode: 'URB-1042' })],
      });
      expect(plugin.getHistory).toHaveBeenCalledWith({});
    });

    it('asks for older tickets from the cursor the screen already holds', async () => {
      plugin.getHistory.mockResolvedValue({ items: [] });

      await client.getHistory({ limit: 10, beforeCursor: 41 });

      expect(plugin.getHistory).toHaveBeenCalledWith({ limit: 10, beforeCursor: 41 });
    });

    it('says there may be older tickets only when the page came back full', async () => {
      plugin.getHistory.mockResolvedValue({ items: [historyEntry()] });
      await expect(client.getHistory({ limit: 2 })).resolves.toMatchObject({ hasMore: false });

      plugin.getHistory.mockResolvedValue({ items: [historyEntry(), historyEntry({ cursor: 41 })] });
      await expect(client.getHistory({ limit: 2 })).resolves.toMatchObject({ hasMore: true });
    });

    it('drops a limit or cursor the phone cannot use instead of forwarding garbage', async () => {
      plugin.getHistory.mockResolvedValue({ items: [] });

      await client.getHistory({ limit: -5, beforeCursor: 0 });

      expect(plugin.getHistory).toHaveBeenCalledWith({});
    });

    it('reads an unreadable payload as an empty page instead of crashing the screen', async () => {
      plugin.getHistory.mockResolvedValue({ items: undefined as unknown as NativePrintAgentHistoryEntry[] });

      await expect(client.getHistory()).resolves.toEqual({ items: [], hasMore: false });
    });

    it('clamps a page size larger than the phone can produce', async () => {
      plugin.getHistory.mockResolvedValue({ items: [] });

      await client.getHistory({ limit: 10_000 });

      expect(plugin.getHistory).toHaveBeenCalledWith({ limit: NATIVE_PRINT_AGENT_HISTORY_MAX_PAGE_SIZE });
    });

    it('tells the screen to re-read the list when the agent records a ticket', async () => {
      const changed = jest.fn();
      await client.onHistoryChanged(changed);

      listeners.get('historyChanged')?.({});

      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('never pretends there is a history outside the Android app', async () => {
      getPlatform.mockReturnValue('ios');

      await expect(client.getHistory()).rejects.toThrow(/so existe no app Android/);
    });

    it('exposes the same page size the phone uses by default', () => {
      expect(NATIVE_PRINT_AGENT_HISTORY_PAGE_SIZE).toBe(20);
    });
  });

  describe('describeAgentError', () => {
    it('turns the codes the service reports into instructions the seller can act on', () => {
      expect(describeAgentError('UNAUTHORIZED', 'fallback')).toMatch(/Gere um novo codigo/);
      expect(describeAgentError('NOT_PAIRED', 'fallback')).toMatch(/nao esta pareado/);
      expect(describeAgentError('LEASE_LOST', 'fallback')).toMatch(/nao sera reimpresso/);
      expect(describeAgentError('PRINT_INTERRUPTED', 'fallback')).toMatch(/Confira a impressora/);
      expect(describeAgentError('WATCHDOG_UNAVAILABLE', 'fallback')).toMatch(/verificacao periodica/);
    });

    it('keeps the service message for a code it does not know', () => {
      expect(describeAgentError('NETWORK', 'Sem conexao com o servidor.')).toBe('Sem conexao com o servidor.');
    });
  });
});
