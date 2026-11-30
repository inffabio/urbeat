import {
  describeAgentError,
  NativePrintAgentClient,
  NativePrintAgentJobResult,
  NativePrintAgentStatus,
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

const jobResult = (overrides: Partial<NativePrintAgentJobResult> = {}): NativePrintAgentJobResult => ({
  cursor: 42,
  orderCode: 'URB-1042',
  outcome: 'completed',
  message: 'Impresso em 192.168.0.50:9100.',
  ...overrides,
});

describe('NativePrintAgentClient', () => {
  let client: NativePrintAgentClient;

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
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
