import { resolveApiBaseUrl, resolveApiOrigin, isNativeApp } from './api-base-url';
import { environment } from '../../../environments/environment';

const isNativePlatform = jest.fn<boolean, []>();

jest.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => isNativePlatform() },
}));

describe('api-base-url', () => {
  const original = environment.nativeApiUrl;

  afterEach(() => {
    environment.nativeApiUrl = original;
    isNativePlatform.mockReset();
  });

  describe('in the browser', () => {
    beforeEach(() => isNativePlatform.mockReturnValue(false));

    it('stays relative so the storefront keeps working on any domain', () => {
      environment.nativeApiUrl = 'https://api.urbeat.com.br';

      expect(resolveApiBaseUrl()).toBe('');
    });

    it('uses the page origin for the hubs', () => {
      expect(resolveApiOrigin()).toBe(window.location.origin);
    });

    it('does not take the native path', () => {
      expect(isNativeApp()).toBe(false);
    });
  });

  describe('in the native app', () => {
    beforeEach(() => isNativePlatform.mockReturnValue(true));

    it('uses the absolute API address, because the WebView has no proxy', () => {
      environment.nativeApiUrl = 'https://api.urbeat.com.br';

      expect(resolveApiBaseUrl()).toBe('https://api.urbeat.com.br');
      expect(resolveApiOrigin()).toBe('https://api.urbeat.com.br');
      expect(isNativeApp()).toBe(true);
    });

    it('drops the trailing slash so paths never become //api', () => {
      environment.nativeApiUrl = 'https://api.urbeat.com.br/';

      expect(resolveApiBaseUrl()).toBe('https://api.urbeat.com.br');
    });

    it('keeps the scheme of a LAN API for debugging', () => {
      environment.nativeApiUrl = 'http://192.168.0.10:5000';

      expect(resolveApiOrigin()).toBe('http://192.168.0.10:5000');
    });

    it('fails loudly instead of sending relative requests into the WebView', () => {
      environment.nativeApiUrl = '  ';

      expect(() => resolveApiBaseUrl()).toThrow(/nativeApiUrl/);
    });
  });
});
