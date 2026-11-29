import { NativeEscPosSocketClient, NATIVE_ESC_POS_TIMEOUTS } from './native-escpos-socket.client';

const getPlatform = jest.fn<string, []>();
const isNativePlatform = jest.fn<boolean, []>();
const isPluginAvailable = jest.fn<boolean, [string]>();
const registerPlugin = jest.fn();

const plugin = {
  ping: jest.fn<Promise<{ reachable: boolean }>, [Record<string, unknown>]>(),
  send: jest.fn<Promise<{ bytes: number }>, [Record<string, unknown>]>(),
};

jest.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => getPlatform(),
    isNativePlatform: () => isNativePlatform(),
    isPluginAvailable: (name: string) => isPluginAvailable(name),
  },
  registerPlugin: (name: string) => registerPlugin(name),
}));

/** What Capacitor hands to the promise rejection: the native error object with its code. */
const nativeError = (code: string, message = 'native failure'): Error & { code: string } =>
  Object.assign(new Error(message), { code });

describe('NativeEscPosSocketClient', () => {
  let client: NativeEscPosSocketClient;

  const target = { host: '192.168.0.100', port: 9100 };

  beforeEach(() => {
    jest.clearAllMocks();
    getPlatform.mockReturnValue('android');
    isNativePlatform.mockReturnValue(true);
    isPluginAvailable.mockReturnValue(true);
    registerPlugin.mockReturnValue(plugin);
    client = new NativeEscPosSocketClient();
  });

  describe('when the plugin is in the build', () => {
    it('is supported on the native app only, and only with the plugin registered', () => {
      expect(client.isSupported()).toBe(true);

      isNativePlatform.mockReturnValue(false);
      expect(client.isSupported()).toBe(false);

      isNativePlatform.mockReturnValue(true);
      isPluginAvailable.mockReturnValue(false);
      expect(client.isSupported()).toBe(false);
    });

    it('registers the plugin under the name both native classes declare', async () => {
      plugin.ping.mockResolvedValue({ reachable: true });

      await client.ping(target);

      expect(registerPlugin).toHaveBeenCalledWith('EscPosSocket');
    });

    it('names the phone that owns the socket, or nothing on the web', () => {
      expect(client.platform()).toBe('android');

      getPlatform.mockReturnValue('ios');
      expect(client.platform()).toBe('ios');

      getPlatform.mockReturnValue('web');
      expect(client.platform()).toBeNull();
    });

    it('sends the ticket as base64 with the configured address and the wall-clock timeouts', async () => {
      plugin.send.mockResolvedValue({ bytes: 3 });

      await client.send(target, new Uint8Array([0x1b, 0x40, 0x0a]));

      expect(plugin.send).toHaveBeenCalledWith({
        host: '192.168.0.100',
        port: 9100,
        base64Data: Buffer.from([0x1b, 0x40, 0x0a]).toString('base64'),
        connectTimeoutMs: NATIVE_ESC_POS_TIMEOUTS.connectMs,
        writeTimeoutMs: NATIVE_ESC_POS_TIMEOUTS.writeMs,
      });
    });

    it('never opens a socket for an empty payload', async () => {
      await expect(client.send(target, new Uint8Array())).rejects.toThrow(/vazio/);
      expect(plugin.send).not.toHaveBeenCalled();
    });

    it('answers whether the printer is reachable', async () => {
      plugin.ping.mockResolvedValue({ reachable: true });

      await expect(client.ping(target)).resolves.toBe(true);
      expect(plugin.ping).toHaveBeenCalledWith({
        host: '192.168.0.100',
        port: 9100,
        connectTimeoutMs: NATIVE_ESC_POS_TIMEOUTS.connectMs,
      });
    });
  });

  describe('translating the native failure', () => {
    const sendFailure = async (code: string): Promise<string> => {
      plugin.send.mockRejectedValue(nativeError(code));
      return client.send(target, new Uint8Array([0x1b])).then(
        () => 'resolved',
        (error: Error) => error.message,
      );
    };

    it('tells the seller where to check the address', async () => {
      await expect(sendFailure('INVALID_HOST')).resolves.toMatch(/Confira o IP em Configuracoes > Impressao/);
      await expect(sendFailure('INVALID_PORT')).resolves.toMatch(/Use 9100/);
    });

    it('sends the seller back to the printer when it is off or out of the network', async () => {
      const timeout = await sendFailure('CONNECT_TIMEOUT');
      expect(timeout).toContain('192.168.0.100:9100');
      expect(timeout).toContain('mesma rede');

      await expect(sendFailure('CONNECT_FAILED')).resolves.toContain('192.168.0.100:9100');
    });

    it('points at the paper when the printer stops mid-ticket', async () => {
      await expect(sendFailure('WRITE_TIMEOUT')).resolves.toMatch(/parou de receber os dados/);
      await expect(sendFailure('WRITE_FAILED')).resolves.toMatch(/Confira o papel/);
    });

    it('explains the iOS Local Network switch, which iOS only asks once', async () => {
      getPlatform.mockReturnValue('ios');

      const message = await sendFailure('CONNECT_TIMEOUT');
      expect(message).toMatch(/Ajustes > Apps > urbeat > Rede Local/);
      // Older iPads keep the iOS 17 path, so the hint names both.
      expect(message).toMatch(/Ajustes > Privacidade e Seguranca > Rede Local/);
    });

    it('does not mention a Local Network setting on Android', async () => {
      await expect(sendFailure('CONNECT_TIMEOUT')).resolves.not.toMatch(/Rede Local/);
    });

    it('keeps the native message when the code is one it does not know', async () => {
      plugin.send.mockRejectedValue(nativeError('SOMETHING_NEW', 'Printer said no'));

      await expect(client.send(target, new Uint8Array([0x1b]))).rejects.toThrow('Printer said no');
    });

    it('still answers with something readable when the error carries no message', async () => {
      plugin.send.mockRejectedValue(Object.assign(new Error(''), { code: 'SOMETHING_NEW' }));

      await expect(client.send(target, new Uint8Array([0x1b]))).rejects.toThrow(/^Falha ao imprimir na impressora Wi-Fi 192\.168\.0\.100:9100\.$/);
    });

    it('applies the same translation to the reachability probe', async () => {
      plugin.ping.mockRejectedValue(nativeError('CONNECT_TIMEOUT'));

      await expect(client.ping(target)).rejects.toMatchObject({
        message: expect.stringContaining('192.168.0.100:9100'),
      });
    });
  });
});
