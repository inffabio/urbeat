import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { HttpErrorResponse } from '@angular/common/http';

/**
 * One request through the native HTTP bridge instead of the WebView's `fetch`.
 *
 * The WebView does not send or store an httpOnly cookie set for another site: the app runs on
 * `https://localhost` (Android) or `capacitor://localhost` (iOS) while the API is `api.urbeat.com.br`,
 * so the `SameSite=Strict` refresh cookie the server issues never comes back. The native bridge has
 * its own cookie store and ignores SameSite, which is what makes session restore work inside the app.
 *
 * Only the refresh call uses this: every other request needs no cookie, and keeping them on the
 * normal Angular pipeline preserves the interceptors, the retry logic and the tests.
 */
export async function nativeRequest<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  body?: unknown,
): Promise<T> {
  const response = await CapacitorHttp.request({
    url,
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    data: body ?? undefined,
  });

  if (response.status < 200 || response.status >= 300) {
    throw new HttpErrorResponse({
      status: response.status,
      statusText: String(response.status),
      url,
      error: response.data,
    });
  }

  return response.data as T;
}

export function canUseNativeHttp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('CapacitorHttp');
}
