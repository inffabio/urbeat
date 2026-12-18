import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpContext, HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { errorInterceptor, isAuthRejection } from './error.interceptor';
import { authInterceptor } from './auth.interceptor';
import { ToastService } from '../services/toast.service';
import {
  AdminRefreshIdentityError,
  AuthService,
  CustomerRefreshIdentityError,
  SellerRefreshIdentityError,
} from '../services/auth.service';
import { CheckoutService } from '../services/checkout.service';
import { CustomerOrderTrackingService } from '../services/customer-order-tracking.service';
import { SKIP_GLOBAL_ERROR_TOAST } from './server-access.context';
import { Router } from '@angular/router';
import { Observable, of, throwError } from 'rxjs';

function encodeTokenPayload(payload: unknown): string {
  return `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(payload))}.signature`;
}

describe('errorInterceptor', () => {
  let httpMock: HttpTestingController;
  let httpClient: HttpClient;
  let toastServiceMock: jest.Mocked<ToastService>;
  let authServiceMock: jest.Mocked<Partial<AuthService>>;
  let routerMock: jest.Mocked<Partial<Router>> & { url: string };
  let checkoutServiceMock: { resetCheckout: jest.Mock };
  let trackingServiceMock: { reset: jest.Mock };
  let refreshTokenSpy: jest.Mock;
  let sellerRefreshTokenSpy: jest.Mock;
  let customerRefreshTokenSpy: jest.Mock;
  let adminRefreshTokenSpy: jest.Mock;
  let consoleErrorSpy: jest.SpyInstance;

  beforeEach(() => {
    refreshTokenSpy = jest.fn();
    sellerRefreshTokenSpy = jest.fn();
    customerRefreshTokenSpy = jest.fn();
    adminRefreshTokenSpy = jest.fn();
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    toastServiceMock = {
      showError: jest.fn(),
      showSuccess: jest.fn(),
      showWarning: jest.fn(),
      showInfo: jest.fn(),
    } as any;

    authServiceMock = {
      getToken: jest.fn().mockReturnValue('expired-token'),
      refreshToken: refreshTokenSpy,
      refreshSellerToken: sellerRefreshTokenSpy,
      refreshCustomerToken: customerRefreshTokenSpy,
      refreshAdminToken: adminRefreshTokenSpy,
      logout: jest.fn(),
      saveToken: jest.fn(),
    };

    routerMock = {
      url: '/app/dashboard',
      navigate: jest.fn().mockResolvedValue(true),
    };

    checkoutServiceMock = { resetCheckout: jest.fn() };
    trackingServiceMock = { reset: jest.fn() };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        { provide: ToastService, useValue: toastServiceMock },
        { provide: AuthService, useValue: authServiceMock },
        { provide: CheckoutService, useValue: checkoutServiceMock },
        { provide: CustomerOrderTrackingService, useValue: trackingServiceMock },
        { provide: Router, useValue: routerMock },
      ]
    });

    httpMock = TestBed.inject(HttpTestingController);
    httpClient = TestBed.inject(HttpClient);
  });

  afterEach(() => {
    httpMock.verify();
    consoleErrorSpy.mockRestore();
    jest.clearAllMocks();
  });

  const triggerError = (url: string, errorBody: any, status: number) => {
    httpClient.get(url).subscribe({
      error: () => {}
    });
    const req = httpMock.expectOne(url);
    req.flush(errorBody, { status, statusText: 'Error' });
  };

  describe('400 Bad Request', () => {
    it('should show toast with string error message', () => {
      triggerError('/api/test', 'Invalid data', 400);
      expect(toastServiceMock.showError).toHaveBeenCalledWith('Invalid data');
    });

    it('should show toast with errors array (FluentValidation style)', () => {
      triggerError('/api/test', { errors: { email: ['Email is invalid'], password: ['Password is too short'] } }, 400);
      expect(toastServiceMock.showError).toHaveBeenCalledWith('Email is invalid\nPassword is too short');
    });

    it('should show toast with detail property (Problem Details)', () => {
      triggerError('/api/test', { detail: 'The store name is required.' }, 400);
      expect(toastServiceMock.showError).toHaveBeenCalledWith('The store name is required.');
    });

    it('should not show toast for checkout preview below-minimum responses with summary', () => {
      triggerError('/api/checkout/preview', {
        error: 'Order is below minimum value.',
        summary: { subtotal: 10, minimumOrderValue: 20 }
      }, 400);

      expect(toastServiceMock.showError).not.toHaveBeenCalled();
    });

    it('should let checkout delivery-area errors be handled by the checkout modal', () => {
      triggerError('/api/checkout/confirm', {
        error: 'Ainda nao entregamos no seu bairro.'
      }, 400);

      expect(toastServiceMock.showError).not.toHaveBeenCalled();
    });

    it('should leave all checkout errors for the checkout screen', () => {
      triggerError('/api/checkout/confirm', {
        error: 'Não foi possível validar o pedido.'
      }, 400);

      expect(toastServiceMock.showError).not.toHaveBeenCalled();
    });

    it('should leave subscription contract errors for the mensalidade screen', () => {
      triggerError('/api/subscriptions/contract', {
        error: 'Store already has a contracted subscription.'
      }, 409);

      expect(toastServiceMock.showError).not.toHaveBeenCalled();
    });
  });

  describe('401 Unauthorized', () => {
    it('should pass through 401 for login endpoint without refresh', () => {
      triggerError('/api/auth/login/seller', 'Unauthorized', 401);
      expect(toastServiceMock.showError).not.toHaveBeenCalled();
      expect(refreshTokenSpy).not.toHaveBeenCalled();
    });

    it('should pass through 401 for refresh endpoint without retrying', () => {
      triggerError('/api/auth/refresh', 'Unauthorized', 401);
      expect(toastServiceMock.showError).not.toHaveBeenCalled();
      expect(refreshTokenSpy).not.toHaveBeenCalled();
    });

    it('renews a seller session on a 401 and retries with the new seller token', () => {
      const currentSellerToken = encodeTokenPayload({ role: 'Seller', sub: 'seller-1' });
      const renewedSellerToken = encodeTokenPayload({ role: 'Seller', sub: 'seller-1' });
      authServiceMock.getToken.mockReturnValue(currentSellerToken);
      sellerRefreshTokenSpy.mockReturnValue(of({ accessToken: renewedSellerToken, refreshToken: 'x' }));

      let success = false;
      httpClient.get('/api/stores/my-store').subscribe({
        next: () => { success = true; },
      });

      httpMock.expectOne('/api/stores/my-store').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      const retryReq = httpMock.expectOne('/api/stores/my-store');
      expect(sellerRefreshTokenSpy).toHaveBeenCalledTimes(1);
      expect(refreshTokenSpy).not.toHaveBeenCalled();
      expect(retryReq.request.headers.get('Authorization')).toBe(`Bearer ${renewedSellerToken}`);
      retryReq.flush({ ok: true });

      expect(success).toBe(true);
      expect(authServiceMock.logout).not.toHaveBeenCalled();
      expect(toastServiceMock.showError).not.toHaveBeenCalled();
      expect(routerMock.navigate).not.toHaveBeenCalled();
    });

    it('should attempt refresh and retry on 401 for API endpoints', () => {
      refreshTokenSpy.mockReturnValue(of({ accessToken: 'new-token', refreshToken: 'new-refresh' }));

      let success = false;
      httpClient.get('/api/stores/my-store').subscribe({
        next: () => { success = true; }
      });

      const req = httpMock.expectOne('/api/stores/my-store');
      req.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      httpMock.expectOne('/api/stores/my-store');
    });

    it('should logout and navigate when the refresh is rejected by the server', () => {
      refreshTokenSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' })));

      let caughtError: any;
      httpClient.get('/api/stores/my-store').subscribe({
        error: (err) => { caughtError = err; }
      });

      const req = httpMock.expectOne('/api/stores/my-store');
      req.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).toHaveBeenCalled();
      expect(toastServiceMock.showError).toHaveBeenCalledWith('Sua sessao expirou. Por favor, faca login novamente.');
      expect(routerMock.navigate).toHaveBeenCalledWith(['/login-vendedor']);
      expect(caughtError).toBeTruthy();
    });

    it('logs out when the refresh is rejected with a 403', () => {
      refreshTokenSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 403, statusText: 'Forbidden' })));

      httpClient.get('/api/stores/my-store').subscribe({ error: () => {} });

      httpMock.expectOne('/api/stores/my-store').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).toHaveBeenCalled();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/login-vendedor']);
    });

    it.each([
      ['a network failure', () => new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' })],
      ['a server failure', () => new HttpErrorResponse({ status: 503, statusText: 'Service Unavailable' })],
      ['a non-HTTP error', () => new Error('boom')],
    ])('keeps the session when the refresh fails with %s', (_label, makeError) => {
      refreshTokenSpy.mockReturnValue(throwError(makeError));

      let caughtError: any;
      httpClient.get('/api/stores/my-store').subscribe({
        error: (err) => { caughtError = err; }
      });

      httpMock.expectOne('/api/stores/my-store').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).not.toHaveBeenCalled();
      expect(toastServiceMock.showError).not.toHaveBeenCalled();
      expect(routerMock.navigate).not.toHaveBeenCalled();
      expect(caughtError).toBeTruthy();
    });

    it('surfaces the network failure status to the caller without logging out', () => {
      refreshTokenSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' })));

      let caughtError: HttpErrorResponse | undefined;
      httpClient.get('/api/stores/my-store').subscribe({
        error: (err) => { caughtError = err; },
      });

      httpMock.expectOne('/api/stores/my-store').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(caughtError?.status).toBe(0);
      expect(authServiceMock.logout).not.toHaveBeenCalled();
    });

    it('allows a new refresh attempt on a later 401 after a network failure', () => {
      refreshTokenSpy.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' })),
      );
      refreshTokenSpy.mockReturnValueOnce(of({ accessToken: 'recovered-token', refreshToken: 'x' }));

      httpClient.get('/api/first').subscribe({ error: () => {} });
      httpMock.expectOne('/api/first').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).not.toHaveBeenCalled();

      httpClient.get('/api/second').subscribe({ error: () => {} });
      httpMock.expectOne('/api/second').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(refreshTokenSpy).toHaveBeenCalledTimes(2);
      httpMock.expectOne('/api/second');
    });

    it('keeps the seller session when the seller renewal fails with a network error', () => {
      const sellerToken = encodeTokenPayload({ role: 'Seller', sub: 'seller-1' });
      authServiceMock.getToken.mockReturnValue(sellerToken);
      sellerRefreshTokenSpy.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' })),
      );

      let caughtError: any;
      httpClient.get('/api/stores/my-store').subscribe({ error: (err) => { caughtError = err; } });
      httpMock.expectOne('/api/stores/my-store').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(sellerRefreshTokenSpy).toHaveBeenCalledTimes(1);
      expect(authServiceMock.logout).not.toHaveBeenCalled();
      expect(toastServiceMock.showError).not.toHaveBeenCalled();
      expect(routerMock.navigate).not.toHaveBeenCalled();
      expect(caughtError?.status).toBe(0);
    });

    it('logs out the seller when the renewed token belongs to another identity', () => {
      const sellerToken = encodeTokenPayload({ role: 'Seller', sub: 'seller-1' });
      authServiceMock.getToken.mockReturnValue(sellerToken);
      sellerRefreshTokenSpy.mockReturnValue(throwError(() => new SellerRefreshIdentityError()));

      httpClient.get('/api/stores/my-store').subscribe({ error: () => {} });
      httpMock.expectOne('/api/stores/my-store').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).toHaveBeenCalled();
      expect(toastServiceMock.showError).toHaveBeenCalledWith('Sua sessao expirou. Por favor, faca login novamente.');
      expect(routerMock.navigate).toHaveBeenCalledWith(['/login-vendedor']);
    });

    it('routes customer 401s through the role-validated customer refresh and retries', () => {
      authServiceMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Customer' }));
      customerRefreshTokenSpy.mockReturnValue(of({ accessToken: 'renewed-customer-token', refreshToken: 'x' }));

      httpClient.get('/api/customer/me').subscribe({ error: () => {} });
      httpMock.expectOne('/api/customer/me').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(customerRefreshTokenSpy).toHaveBeenCalledTimes(1);
      expect(refreshTokenSpy).not.toHaveBeenCalled();
      const retry = httpMock.expectOne('/api/customer/me');
      expect(retry.request.headers.get('Authorization')).toBe('Bearer renewed-customer-token');
    });

    it('expires the customer session when the renewed customer token belongs to another role', () => {
      authServiceMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Customer' }));
      customerRefreshTokenSpy.mockReturnValue(throwError(() => new CustomerRefreshIdentityError()));
      routerMock.url = '/loja/checkout/pagamento';

      httpClient.get('/api/customer/me').subscribe({ error: () => {} });
      httpMock.expectOne('/api/customer/me').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).toHaveBeenCalled();
      expect(checkoutServiceMock.resetCheckout).toHaveBeenCalled();
      expect(trackingServiceMock.reset).toHaveBeenCalled();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja']);
    });

    it('routes admin 401s through the role-validated admin refresh and retries', () => {
      authServiceMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Admin' }));
      adminRefreshTokenSpy.mockReturnValue(of({ accessToken: 'renewed-admin-token', refreshToken: 'x' }));

      httpClient.get('/api/admin/data').subscribe({ error: () => {} });
      httpMock.expectOne('/api/admin/data').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(adminRefreshTokenSpy).toHaveBeenCalledTimes(1);
      expect(refreshTokenSpy).not.toHaveBeenCalled();
      const retry = httpMock.expectOne('/api/admin/data');
      expect(retry.request.headers.get('Authorization')).toBe('Bearer renewed-admin-token');
    });

    it('expires the admin session when the renewed admin token belongs to another role', () => {
      authServiceMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Admin' }));
      adminRefreshTokenSpy.mockReturnValue(throwError(() => new AdminRefreshIdentityError()));

      httpClient.get('/api/admin/data').subscribe({ error: () => {} });
      httpMock.expectOne('/api/admin/data').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).toHaveBeenCalled();
      expect(toastServiceMock.showError).toHaveBeenCalledWith('Sua sessao expirou. Por favor, faca login novamente.');
      expect(routerMock.navigate).toHaveBeenCalledWith(['/painel/login']);
    });

    it('redirects customer sessions to the public store menu and clears customer state on refresh failure', () => {
      authServiceMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Customer' }));
      customerRefreshTokenSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' })));
      routerMock.url = '/loja/checkout/pagamento';

      httpClient.get('/api/customer/me').subscribe({ error: () => {} });

      const req = httpMock.expectOne('/api/customer/me');
      req.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).toHaveBeenCalled();
      expect(checkoutServiceMock.resetCheckout).toHaveBeenCalled();
      expect(trackingServiceMock.reset).toHaveBeenCalled();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja']);
      expect(routerMock.navigate).not.toHaveBeenCalledWith(['/login-vendedor']);
    });

    it('resets the seller shell on seller session expiry', () => {
      authServiceMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Seller' }));
      sellerRefreshTokenSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' })));

      httpClient.get('/api/stores/my-store').subscribe({ error: () => {} });

      const req = httpMock.expectOne('/api/stores/my-store');
      req.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).toHaveBeenCalled();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/login-vendedor']);
      expect(checkoutServiceMock.resetCheckout).not.toHaveBeenCalled();
      expect(trackingServiceMock.reset).not.toHaveBeenCalled();
    });

    it('routes a multi-role Seller+Customer token through the seller branch on session expiry', () => {
      authServiceMock.getToken.mockReturnValue(encodeTokenPayload({ role: ['Seller', 'Customer'] }));
      sellerRefreshTokenSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' })));
      routerMock.url = '/loja/checkout/pagamento';

      httpClient.get('/api/stores/my-store').subscribe({ error: () => {} });

      const req = httpMock.expectOne('/api/stores/my-store');
      req.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).toHaveBeenCalled();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/login-vendedor']);
      expect(checkoutServiceMock.resetCheckout).not.toHaveBeenCalled();
      expect(trackingServiceMock.reset).not.toHaveBeenCalled();
    });

    it('sends a seller on the wizard to login on session expiry so the next login routes by publication state', () => {
      authServiceMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Seller' }));
      sellerRefreshTokenSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' })));
      routerMock.url = '/configurar-loja/produtos';

      httpClient.get('/api/stores/my-store').subscribe({ error: () => {} });

      const req = httpMock.expectOne('/api/stores/my-store');
      req.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(routerMock.navigate).toHaveBeenCalledWith(['/login-vendedor']);
    });

    it('resolves pending requests with an error when the refresh fails', () => {
      let failRefresh: (err: unknown) => void = () => {};
      refreshTokenSpy.mockReturnValue(new Observable((subscriber) => {
        failRefresh = (err) => subscriber.error(err);
      }));

      let firstErrored = false;
      let secondErrored = false;

      httpClient.get('/api/first').subscribe({ error: () => { firstErrored = true; } });
      httpMock.expectOne('/api/first').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      httpClient.get('/api/second').subscribe({ error: () => { secondErrored = true; } });
      httpMock.expectOne('/api/second').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      failRefresh(new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' }));

      expect(firstErrored).toBe(true);
      expect(secondErrored).toBe(true);
      expect(authServiceMock.logout).toHaveBeenCalled();
    });

    it('errors queued requests without logging out when the refresh fails due to network', () => {
      let failRefresh: (err: unknown) => void = () => {};
      refreshTokenSpy.mockReturnValue(new Observable((subscriber) => {
        failRefresh = (err) => subscriber.error(err);
      }));

      let firstErrored = false;
      let secondError: unknown;

      httpClient.get('/api/first').subscribe({ error: () => { firstErrored = true; } });
      httpMock.expectOne('/api/first').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      httpClient.get('/api/second').subscribe({ error: (err) => { secondError = err; } });
      httpMock.expectOne('/api/second').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      const networkError = new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' });
      failRefresh(networkError);

      expect(firstErrored).toBe(true);
      expect(secondError).toBe(networkError);
      expect(authServiceMock.logout).not.toHaveBeenCalled();
      expect(toastServiceMock.showError).not.toHaveBeenCalled();
    });

    it('retries only once and stops the loop when the refreshed token is rejected again', () => {
      refreshTokenSpy.mockReturnValue(of({ accessToken: 'fresh-token', refreshToken: 'fresh-refresh' }));

      httpClient.get('/api/loop').subscribe({ error: () => {} });

      const req = httpMock.expectOne('/api/loop');
      req.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      const retryReq = httpMock.expectOne('/api/loop');
      retryReq.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(refreshTokenSpy).toHaveBeenCalledTimes(1);
      expect(authServiceMock.logout).toHaveBeenCalled();
    });
  });

  describe('403 Forbidden', () => {
    it('should show access denied message', () => {
      triggerError('/api/admin/data', 'Forbidden', 403);
      expect(toastServiceMock.showError).toHaveBeenCalledWith('Acesso não autorizado.');
    });
  });

  describe('404 Not Found', () => {
    it('should show "Recurso não encontrado" for general 404 errors', () => {
      triggerError('/api/stores/invalid-id', 'Not Found', 404);
      expect(toastServiceMock.showError).toHaveBeenCalledWith('Recurso não encontrado.');
    });

    it('should NOT show toast for 404 on /stores/my-store (expected for new users)', () => {
      triggerError('/api/stores/my-store', 'Not Found', 404);
      expect(toastServiceMock.showError).not.toHaveBeenCalled();
    });

    it('leaves public storefront 404s to the page-level not-found state', () => {
      let receivedStatus = 0;
      httpClient.get('/api/public/stores/by-path/mixdesabores').subscribe({
        error: (error: HttpErrorResponse) => { receivedStatus = error.status; },
      });
      const req = httpMock.expectOne('/api/public/stores/by-path/mixdesabores');
      req.flush({ title: 'Not Found', status: 404 }, { status: 404, statusText: 'Not Found' });

      expect(toastServiceMock.showError).not.toHaveBeenCalled();
      expect(receivedStatus).toBe(404);
    });

    it('leaves public storefront by-slug 404s to the page-level not-found state', () => {
      httpClient.get('/api/public/stores/by-slug/mixdesabores').subscribe({ error: () => {} });
      const req = httpMock.expectOne('/api/public/stores/by-slug/mixdesabores');
      req.flush({ title: 'Not Found', status: 404 }, { status: 404, statusText: 'Not Found' });

      expect(toastServiceMock.showError).not.toHaveBeenCalled();
    });

    it('matches public store resolution on an absolute URL while ignoring the query string', () => {
      const url = 'https://urbeat.com.br/api/public/stores/by-path/mixdesabores?utm=1';
      httpClient.get(url).subscribe({ error: () => {} });
      const req = httpMock.expectOne(url);
      req.flush({ title: 'Not Found', status: 404 }, { status: 404, statusText: 'Not Found' });

      expect(toastServiceMock.showError).not.toHaveBeenCalled();
    });

    it.each([
      '/api/public/stores/by-pathology/loja',
      '/api/public/stores/by-path/loja/extra',
      '/v2/api/public/stores/by-path/loja',
    ])('does not suppress an unrelated 404 for %s', (url) => {
      triggerError(url, 'Not Found', 404);
      expect(toastServiceMock.showError).toHaveBeenCalledWith('Recurso não encontrado.');
    });
  });

  describe('500+ Server Errors', () => {
    it('should show generic server error message', () => {
      triggerError('/api/crash', 'Internal Server Error', 500);
      expect(toastServiceMock.showError).toHaveBeenCalledWith('Erro interno no servidor. Tente novamente mais tarde.');
    });
  });

  describe('background confirmation polling', () => {
    const backgroundContext = (): HttpContext =>
      new HttpContext().set(SKIP_GLOBAL_ERROR_TOAST, true);

    const pollOrder = (status: number, statusText = 'Error'): HttpErrorResponse | undefined => {
      let received: HttpErrorResponse | undefined;
      httpClient.get('/api/orders/order1', { context: backgroundContext() }).subscribe({
        error: (error: HttpErrorResponse) => { received = error; },
      });
      httpMock
        .expectOne('/api/orders/order1')
        .flush({ title: statusText }, { status, statusText });
      return received;
    };

    it.each([500, 502, 503, 504])(
      'does not show the fatal server toast for a transient %s while waiting for confirmation',
      (status) => {
        const received = pollOrder(status);

        expect(toastServiceMock.showError).not.toHaveBeenCalled();
        expect(received?.status).toBe(status);
      },
    );

    it('treats a timeout/network failure during polling as retryable without a toast', () => {
      let received: HttpErrorResponse | undefined;
      httpClient.get('/api/orders/order1', { context: backgroundContext() }).subscribe({
        error: (error: HttpErrorResponse) => { received = error; },
      });
      httpMock
        .expectOne('/api/orders/order1')
        .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });

      expect(toastServiceMock.showError).not.toHaveBeenCalled();
      expect(received?.status).toBe(0);
    });

    it('keeps a background not-found order silent so the page owns the unavailable state', () => {
      const received = pollOrder(404, 'Not Found');

      expect(toastServiceMock.showError).not.toHaveBeenCalled();
      expect(received?.status).toBe(404);
    });

    it('still shows the fatal server toast for a real foreground order request', () => {
      triggerError('/api/orders/order1', 'Internal Server Error', 500);

      expect(toastServiceMock.showError).toHaveBeenCalledWith(
        'Erro interno no servidor. Tente novamente mais tarde.',
      );
    });

    it('still shows not-found for a foreground order lookup', () => {
      triggerError('/api/orders/order1', 'Not Found', 404);

      expect(toastServiceMock.showError).toHaveBeenCalledWith('Recurso não encontrado.');
    });

    it('still expires the session when a background poll returns 401', () => {
      authServiceMock.getToken.mockReturnValue(encodeTokenPayload({ role: 'Customer' }));
      customerRefreshTokenSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' })));
      routerMock.url = '/loja/pedido/order1';

      httpClient.get('/api/orders/order1', { context: backgroundContext() }).subscribe({
        error: () => {},
      });
      httpMock
        .expectOne('/api/orders/order1')
        .flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

      expect(authServiceMock.logout).toHaveBeenCalled();
      expect(trackingServiceMock.reset).toHaveBeenCalled();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja']);
      expect(toastServiceMock.showError).toHaveBeenCalledWith(
        'Sua sessao expirou. Por favor, faca login novamente.',
      );
    });
  });

  describe('413 Payload Too Large', () => {
    const uploadInfrastructureMessage =
      'Não foi possível enviar o arquivo: ele excede o limite de upload do servidor. Reduza o tamanho da imagem e tente novamente.';

    it('shows a clear upload infrastructure/size message for 413 on a logo upload', () => {
      const formData = new FormData();
      httpClient.post('/api/stores/upload-image?type=logo', formData).subscribe({ error: () => {} });
      const req = httpMock.expectOne('/api/stores/upload-image?type=logo');
      req.flush('Payload Too Large', { status: 413, statusText: 'Payload Too Large' });

      expect(toastServiceMock.showError).toHaveBeenCalledWith(uploadInfrastructureMessage);
    });

    it('does not falsely claim a 2 MB logo limit when the proxy rejects a logo upload', () => {
      const formData = new FormData();
      httpClient.post('/api/stores/upload-image?type=logo', formData).subscribe({ error: () => {} });
      const req = httpMock.expectOne('/api/stores/upload-image?type=logo');
      req.flush('Payload Too Large', { status: 413, statusText: 'Payload Too Large' });

      expect(toastServiceMock.showError).not.toHaveBeenCalledWith('A logo deve ter no máximo 2 MB.');
      expect(toastServiceMock.showError).not.toHaveBeenCalledWith(expect.stringContaining('2 MB'));
    });

    it('does not claim a specific banner size limit for a 413 from the proxy', () => {
      const formData = new FormData();
      httpClient.post('/api/stores/upload-image?type=banner', formData).subscribe({ error: () => {} });
      const req = httpMock.expectOne('/api/stores/upload-image?type=banner');
      req.flush('Payload Too Large', { status: 413, statusText: 'Payload Too Large' });

      expect(toastServiceMock.showError).toHaveBeenCalledWith(uploadInfrastructureMessage);
      expect(toastServiceMock.showError).not.toHaveBeenCalledWith(expect.stringContaining('5 MB'));
    });

    it('keeps generic handling for 413 responses that are not image uploads', () => {
      triggerError('/api/orders/bulk', 'Payload Too Large', 413);

      expect(toastServiceMock.showError).not.toHaveBeenCalledWith(expect.stringContaining('2 MB'));
      expect(toastServiceMock.showError).not.toHaveBeenCalledWith(expect.stringContaining('5 MB'));
      expect(toastServiceMock.showError).not.toHaveBeenCalledWith(uploadInfrastructureMessage);
    });

    it('leaves legacy product image 413 responses to the component size message', () => {
      const url = '/api/stores/store-1/products/product-1/images';
      httpClient.post(url, new FormData()).subscribe({ error: () => {} });
      const req = httpMock.expectOne(url);
      req.flush('Payload Too Large', { status: 413, statusText: 'Payload Too Large' });

      expect(toastServiceMock.showError).not.toHaveBeenCalled();
    });
  });

  it('does not show a global error toast when the optional local printer agent is offline', () => {
    httpClient.get('http://127.0.0.1:43111/printers').subscribe({ error: () => {} });
    const req = httpMock.expectOne('http://127.0.0.1:43111/printers');
    req.error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });

    expect(toastServiceMock.showError).not.toHaveBeenCalled();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('isAuthRejection', () => {
  it.each([401, 403])('treats HTTP %s as an auth rejection', (status) => {
    expect(isAuthRejection(new HttpErrorResponse({ status }))).toBe(true);
  });

  it.each([0, 400, 500, 503])('does not treat HTTP %s as an auth rejection', (status) => {
    expect(isAuthRejection(new HttpErrorResponse({ status }))).toBe(false);
  });

  it('does not treat a non-HTTP error as an auth rejection', () => {
    expect(isAuthRejection(new Error('boom'))).toBe(false);
    expect(isAuthRejection(null)).toBe(false);
  });
});
