import { Injectable, Injector, inject } from '@angular/core';
import { Router } from '@angular/router';
import { ToastService } from './toast.service';
import { AuthService } from './auth.service';
import { CheckoutService } from './checkout.service';
import { AdminStoreSessionService } from './admin-store-session.service';
import { resolveTokenRole } from '../utils/jwt.helper';

export const SESSION_EXPIRED_MESSAGE = 'Sua sessao expirou. Por favor, faca login novamente.';

/**
 * Single place that ends an expired session: signs the current identity out, tells the user and
 * clears the surface that belonged to it (customer checkout, admin store context, or the seller
 * login redirect). Callers that own extra state (e.g. order tracking) reset it themselves.
 */
@Injectable({ providedIn: 'root' })
export class SessionExpiryService {
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  // Resolved on demand: a surface that only ends its own session never builds the other
  // role's API clients (checkout, admin store context).
  private readonly injector = inject(Injector);

  /** Ends the session and navigates to the login/storefront entrance for the expired role. */
  expireSession(): void {
    const token = this.auth.getToken();
    // Resolve the single most privileged role (Admin > Seller > Customer), matching the rest of
    // the app. A multi-role legacy token must not be treated as customer when it carries Seller.
    const role = token ? resolveTokenRole(token) : null;

    this.auth.logout();
    this.toast.showError(SESSION_EXPIRED_MESSAGE);

    if (role === 'Admin') {
      // The administrative session owns no refresh cookie anymore; return to the admin login and
      // discard any delegated store context instead of sending the administrator to the seller
      // login page.
      this.injector.get(AdminStoreSessionService).markInvalid('ADMIN_STORE_CONTEXT_INVALID');
      this.router.navigate(['/painel/login']);
    } else if (role === 'Customer') {
      this.injector.get(CheckoutService).resetCheckout();
      const storePath = this.router.url.match(/^\/([^/]+)\//)?.[1];
      this.router.navigate(storePath ? ['/', storePath] : ['/']);
    } else {
      this.router.navigate(['/login-vendedor']);
    }
  }
}
