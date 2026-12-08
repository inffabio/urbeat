import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { Capacitor } from '@capacitor/core';

/**
 * The standalone Android app is the print agent: the seller installs it on the phone that sits
 * next to the printer, and opening it has to land on what that phone printed — not on the
 * marketing page the browser shares with it.
 *
 * Every other surface keeps the landing page. This guard only decides where the app starts: the
 * phone print screen is declared outside `/app` because the device that prints is paired with a
 * code from the seller's dashboard on another device, so it never holds a seller session.
 */
export const androidAppEntryGuard: CanActivateFn = (): boolean | UrlTree => {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return true;
  return inject(Router).createUrlTree(['/app/impressao/celular']);
};
