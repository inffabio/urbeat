import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { SessionExpiryService, SESSION_EXPIRED_MESSAGE } from './session-expiry.service';
import { AuthService } from './auth.service';
import { ToastService } from './toast.service';
import { CheckoutService } from './checkout.service';
import { AdminStoreSessionService } from './admin-store-session.service';

function encodeTokenPayload(payload: unknown): string {
  return `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(payload))}.signature`;
}

describe('SessionExpiryService', () => {
  let service: SessionExpiryService;
  let authMock: { getToken: jest.Mock; logout: jest.Mock };
  let toastMock: { showError: jest.Mock };
  let routerMock: { url: string; navigate: jest.Mock };
  let checkoutMock: { resetCheckout: jest.Mock };
  let adminStoreSessionMock: { markInvalid: jest.Mock };

  beforeEach(() => {
    authMock = {
      getToken: jest.fn().mockReturnValue(null),
      logout: jest.fn(),
    };
    toastMock = { showError: jest.fn() };
    routerMock = { url: '/app/dashboard', navigate: jest.fn().mockResolvedValue(true) };
    checkoutMock = { resetCheckout: jest.fn() };
    adminStoreSessionMock = { markInvalid: jest.fn() };

    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: authMock },
        { provide: ToastService, useValue: toastMock },
        { provide: Router, useValue: routerMock },
        { provide: CheckoutService, useValue: checkoutMock },
        { provide: AdminStoreSessionService, useValue: adminStoreSessionMock },
      ],
    });

    service = TestBed.inject(SessionExpiryService);
  });

  it('signs out and shows the session expired message for a customer session', () => {
    authMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Customer' }));
    routerMock.url = '/loja/checkout/pagamento';

    service.expireSession();

    expect(authMock.logout).toHaveBeenCalledTimes(1);
    expect(toastMock.showError).toHaveBeenCalledWith(SESSION_EXPIRED_MESSAGE);
    expect(checkoutMock.resetCheckout).toHaveBeenCalledTimes(1);
    expect(adminStoreSessionMock.markInvalid).not.toHaveBeenCalled();
    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja']);
  });

  it('sends a customer outside a store path back to the root', () => {
    authMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Customer' }));
    routerMock.url = '/';

    service.expireSession();

    expect(checkoutMock.resetCheckout).toHaveBeenCalledTimes(1);
    expect(routerMock.navigate).toHaveBeenCalledWith(['/']);
  });

  it('only extracts a single path segment as the store slug', () => {
    authMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Customer' }));
    routerMock.url = '/minha-loja/pedidos?tab=1';

    service.expireSession();

    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'minha-loja']);
  });

  it('invalidates the admin store context and returns to the admin login for an admin session', () => {
    authMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Admin' }));

    service.expireSession();

    expect(authMock.logout).toHaveBeenCalledTimes(1);
    expect(toastMock.showError).toHaveBeenCalledWith(SESSION_EXPIRED_MESSAGE);
    expect(adminStoreSessionMock.markInvalid).toHaveBeenCalledWith('ADMIN_STORE_CONTEXT_INVALID');
    expect(checkoutMock.resetCheckout).not.toHaveBeenCalled();
    expect(routerMock.navigate).toHaveBeenCalledWith(['/painel/login']);
  });

  it('prefers the admin branch for a token that carries both Admin and Customer roles', () => {
    authMock.getToken.mockReturnValue(encodeTokenPayload({ role: ['Customer', 'Admin'] }));

    service.expireSession();

    expect(adminStoreSessionMock.markInvalid).toHaveBeenCalledWith('ADMIN_STORE_CONTEXT_INVALID');
    expect(checkoutMock.resetCheckout).not.toHaveBeenCalled();
    expect(routerMock.navigate).toHaveBeenCalledWith(['/painel/login']);
  });

  it('prefers the seller branch for a token that carries both Seller and Customer roles', () => {
    authMock.getToken.mockReturnValue(encodeTokenPayload({ role: ['Seller', 'Customer'] }));
    routerMock.url = '/loja/checkout/pagamento';

    service.expireSession();

    expect(adminStoreSessionMock.markInvalid).not.toHaveBeenCalled();
    expect(checkoutMock.resetCheckout).not.toHaveBeenCalled();
    expect(routerMock.navigate).toHaveBeenCalledWith(['/login-vendedor']);
  });

  it('prefers the admin branch for a token that carries Admin and Seller roles', () => {
    authMock.getToken.mockReturnValue(encodeTokenPayload({ role: ['Seller', 'Admin'] }));

    service.expireSession();

    expect(adminStoreSessionMock.markInvalid).toHaveBeenCalledWith('ADMIN_STORE_CONTEXT_INVALID');
    expect(checkoutMock.resetCheckout).not.toHaveBeenCalled();
    expect(routerMock.navigate).toHaveBeenCalledWith(['/painel/login']);
  });

  it('returns a seller session to the seller login without touching customer or admin state', () => {
    authMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Seller' }));

    service.expireSession();

    expect(authMock.logout).toHaveBeenCalledTimes(1);
    expect(toastMock.showError).toHaveBeenCalledWith(SESSION_EXPIRED_MESSAGE);
    expect(checkoutMock.resetCheckout).not.toHaveBeenCalled();
    expect(adminStoreSessionMock.markInvalid).not.toHaveBeenCalled();
    expect(routerMock.navigate).toHaveBeenCalledWith(['/login-vendedor']);
  });

  it('falls back to the seller login when there is no token to classify', () => {
    authMock.getToken.mockReturnValue(null);

    service.expireSession();

    expect(authMock.logout).toHaveBeenCalledTimes(1);
    expect(checkoutMock.resetCheckout).not.toHaveBeenCalled();
    expect(adminStoreSessionMock.markInvalid).not.toHaveBeenCalled();
    expect(routerMock.navigate).toHaveBeenCalledWith(['/login-vendedor']);
  });

  it('does not build the checkout service when an admin session expires', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: authMock },
        { provide: ToastService, useValue: toastMock },
        { provide: Router, useValue: routerMock },
        { provide: AdminStoreSessionService, useValue: adminStoreSessionMock },
      ],
    });
    authMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Admin' }));

    expect(() => TestBed.inject(SessionExpiryService).expireSession()).not.toThrow();
    expect(adminStoreSessionMock.markInvalid).toHaveBeenCalledWith('ADMIN_STORE_CONTEXT_INVALID');
  });

  it('does not build the admin store session when a customer session expires', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: authMock },
        { provide: ToastService, useValue: toastMock },
        { provide: Router, useValue: routerMock },
        { provide: CheckoutService, useValue: checkoutMock },
      ],
    });
    authMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Customer' }));
    routerMock.url = '/loja/pedidos';

    expect(() => TestBed.inject(SessionExpiryService).expireSession()).not.toThrow();
    expect(checkoutMock.resetCheckout).toHaveBeenCalledTimes(1);
  });
});
