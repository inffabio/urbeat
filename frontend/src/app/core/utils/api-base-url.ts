import { Capacitor } from '@capacitor/core';
import { environment } from '../../../environments/environment';

/**
 * Whether the code is running inside the Capacitor shell rather than a browser tab.
 *
 * Used to pick the transport for the one call that depends on a cross-site cookie: in a browser
 * the cookie comes back on its own, in the app it has to go through the native HTTP bridge.
 */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * Where the WebApi lives for the code currently running.
 *
 * A browser (`https://www.urbeat.com.br`, `http://localhost:4200`) is served by the same nginx that
 * proxies `/api` and `/hubs`, so the empty `apiUrl` keeps every call relative and the session cookie
 * first-party. The native app is not: its WebView loads `https://localhost` (Android) or
 * `capacitor://localhost` (iOS), which is an opaque origin no proxy resolves, so a relative `/api`
 * would go nowhere. The app therefore has to name the API explicitly in `nativeApiUrl`.
 *
 * The public storefront must NOT end up here — it always runs in a browser and keeps the relative
 * URL, which is what lets any store domain (`/:storePath`) work without a per-domain build.
 */
export function resolveApiBaseUrl(): string {
  if (!Capacitor.isNativePlatform()) return environment.apiUrl;

  const nativeBase = (environment.nativeApiUrl ?? '').trim();
  if (nativeBase.length === 0) {
    // Failing loudly beats an opaque "network error" on the first screen: the build is missing its
    // API host, and no request from the native shell can succeed until the artifact is rebuilt.
    throw new Error(
      'nativeApiUrl nao configurado: o app nativo precisa da URL absoluta da WebApi (environment.nativeApiUrl).',
    );
  }

  return nativeBase.replace(/\/+$/, '');
}

/**
 * `SignalRService` needs the origin (scheme + host) instead of a base path, so a hub URL built from
 * an absolute API address keeps the right scheme — `wss://` for the deploy, `http://` for a LAN box.
 */
export function resolveApiOrigin(): string {
  const base = resolveApiBaseUrl();
  if (base.startsWith('http')) {
    const origin = new URL(base).origin;
    return origin.replace(/\/+$/, '');
  }

  return window.location.origin.replace(/\/+$/, '');
}
