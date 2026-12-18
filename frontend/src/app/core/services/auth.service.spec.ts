import { TestBed } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient, HttpBackend } from '@angular/common/http';
import { AdminRefreshIdentityError, AuthService, CustomerRefreshIdentityError, SellerRefreshIdentityError } from './auth.service';
import { ApiService } from './api.service';

function encodeTokenPayload(payload: unknown): string {
  return `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(payload))}.signature`;
}

describe('AuthService', () => {
  let service: AuthService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();

    TestBed.configureTestingModule({
      providers: [
        AuthService,
        ApiService,
        provideHttpClient(),
        provideHttpClientTesting()
      ]
    });

    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('Initial State', () => {
    it('should initialize with null token if localStorage is empty', () => {
      expect(service.getToken()).toBeNull();
      expect(service.isAuthenticated()).toBe(false);
    });
  });

  describe('loginSeller', () => {
    it('should call login API and save the seller token in the tab session', () => {
      const loginReq = { email: 'test@test.com', password: 'password123' };
      const accessToken = encodeTokenPayload({ role: 'Seller' });
      const mockResponse = { accessToken, expiresAtUtc: '2026-08-04T22:30:00.000Z' };

      service.loginSeller(loginReq).subscribe(res => {
        expect(res.accessToken).toBe(accessToken);
        expect(service.getToken()).toBe(accessToken);
        expect(sessionStorage.getItem('urbeat_seller_token')).toBe(accessToken);
        expect(localStorage.getItem('urbeat_token')).toBeNull();
        expect(localStorage.getItem('urbeat_refresh')).toBeNull();
      });

      const req = httpMock.expectOne('/api/auth/login/seller');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual(loginReq);
      req.flush(mockResponse);
    });
  });

  describe('driver authentication removal', () => {
    it('does not expose a driver login nor persist a driver token', () => {
      expect((service as unknown as Record<string, unknown>)['loginDriver']).toBeUndefined();
      expect((service as unknown as Record<string, unknown>)['saveDriverToken']).toBeUndefined();
      expect(sessionStorage.getItem('urbeat_driver_token')).toBeNull();
    });
  });

  describe('seller session isolation', () => {
    const sellerToken = encodeTokenPayload({ role: 'Seller' });

    const configureFreshService = (): { freshService: AuthService } => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          AuthService,
          ApiService,
          provideHttpClient(),
          provideHttpClientTesting()
        ]
      });
      const freshService = TestBed.inject(AuthService);
      httpMock = TestBed.inject(HttpTestingController);
      return { freshService };
    };

    it('clears a conflicting generic/local token when a seller logs in', () => {
      localStorage.setItem('urbeat_token', 'legacy-customer-token');

      service.loginSeller({ email: 'a@a.com', password: 'x' }).subscribe();

      const req = httpMock.expectOne('/api/auth/login/seller');
      req.flush({ accessToken: sellerToken, expiresAtUtc: '' });

      expect(sessionStorage.getItem('urbeat_seller_token')).toBe(sellerToken);
      expect(localStorage.getItem('urbeat_token')).toBeNull();
      expect(service.getToken()).toBe(sellerToken);
    });

    it('restores the seller token from the tab session on reload', () => {
      sessionStorage.setItem('urbeat_seller_token', sellerToken);

      const { freshService } = configureFreshService();

      expect(freshService.getToken()).toBe(sellerToken);
      expect(freshService.isLoggedIn()).toBe(true);
    });

    it('prefers the tab seller session over a legacy customer token in localStorage', () => {
      sessionStorage.setItem('urbeat_seller_token', sellerToken);
      localStorage.setItem('urbeat_token', encodeTokenPayload({ role: 'Customer' }));

      const { freshService } = configureFreshService();

      expect(freshService.getToken()).toBe(sellerToken);
    });

    it('clears only the tab seller session on logout and skips the shared-cookie endpoint', () => {
      sessionStorage.setItem('urbeat_seller_token', sellerToken);
      localStorage.setItem('urbeat_token', 'other-tab-customer-token');

      const { freshService } = configureFreshService();

      freshService.logout();

      expect(freshService.getToken()).toBeNull();
      expect(sessionStorage.getItem('urbeat_seller_token')).toBeNull();
      expect(localStorage.getItem('urbeat_token')).toBe('other-tab-customer-token');
      httpMock.expectNone('/api/auth/logout');
    });

    it('keeps customer sessions in localStorage and clears the tab seller token', () => {
      sessionStorage.setItem('urbeat_seller_token', sellerToken);
      const customerToken = encodeTokenPayload({ role: 'Customer' });

      service.login({ email: 'c@c.com', password: 'x' }).subscribe();

      const req = httpMock.expectOne('/api/auth/login/customer');
      req.flush({ accessToken: customerToken, expiresAtUtc: '' });

      expect(localStorage.getItem('urbeat_token')).toBe(customerToken);
      expect(sessionStorage.getItem('urbeat_seller_token')).toBeNull();
      expect(service.getToken()).toBe(customerToken);
    });
  });

  describe('seller session expiry', () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const expiredSeller = encodeTokenPayload({ role: 'Seller', sub: 'seller-1', exp: nowSeconds - 10 });
    const validSeller = encodeTokenPayload({ role: 'Seller', sub: 'seller-1', exp: nowSeconds + 900 });

    const freshFromTab = (token: string): AuthService => {
      sessionStorage.setItem('urbeat_seller_token', token);
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [AuthService, ApiService, provideHttpClient(), provideHttpClientTesting()],
      });
      httpMock = TestBed.inject(HttpTestingController);
      return TestBed.inject(AuthService);
    };

    it('flags an expired seller token and reports it as unusable', () => {
      const freshService = freshFromTab(expiredSeller);

      expect(freshService.isSellerTokenExpired()).toBe(true);
      expect(freshService.hasUsableSellerToken()).toBe(false);
    });

    it('treats a seller token without exp as usable so fixture tokens keep working', () => {
      const freshService = freshFromTab(encodeTokenPayload({ role: 'Seller' }));

      expect(freshService.isSellerTokenExpired()).toBe(false);
      expect(freshService.hasUsableSellerToken()).toBe(true);
    });

    it('treats a valid seller token as usable', () => {
      const freshService = freshFromTab(validSeller);

      expect(freshService.isSellerTokenExpired()).toBe(false);
      expect(freshService.hasUsableSellerToken()).toBe(true);
    });

    it('does not report a customer session as a seller token', () => {
      service.saveToken({ accessToken: encodeTokenPayload({ role: 'Customer', exp: nowSeconds - 10 }), expiresAtUtc: '' });

      expect(service.isSellerTokenExpired()).toBe(false);
      expect(service.hasUsableSellerToken()).toBe(false);
    });
  });

  describe('refreshSellerToken', () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const subject = 'seller-1';
    const expiredSeller = encodeTokenPayload({ role: 'Seller', sub: subject, exp: nowSeconds - 10 });
    const renewedSeller = encodeTokenPayload({ role: 'Seller', sub: subject, exp: nowSeconds + 900 });

    const freshFromTab = (token: string): AuthService => {
      sessionStorage.setItem('urbeat_seller_token', token);
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [AuthService, ApiService, provideHttpClient(), provideHttpClientTesting()],
      });
      httpMock = TestBed.inject(HttpTestingController);
      return TestBed.inject(AuthService);
    };

    it('adopts the renewed seller token in the tab session without removing the shared customer token', () => {
      const freshService = freshFromTab(expiredSeller);
      localStorage.setItem('urbeat_token', 'other-tab-customer-token');
      let renewed: string | undefined;

      freshService.refreshSellerToken().subscribe((res) => (renewed = res.accessToken));

      const req = httpMock.expectOne('/api/auth/refresh');
      expect(req.request.method).toBe('POST');
      expect(req.request.withCredentials).toBe(true);
      req.flush({ accessToken: renewedSeller, expiresAtUtc: '' });

      expect(renewed).toBe(renewedSeller);
      expect(sessionStorage.getItem('urbeat_seller_token')).toBe(renewedSeller);
      expect(localStorage.getItem('urbeat_token')).toBe('other-tab-customer-token');
      expect(freshService.getToken()).toBe(renewedSeller);
    });

    it('rejects a renewed token issued for another subject', () => {
      const freshService = freshFromTab(expiredSeller);
      let error: unknown;

      freshService.refreshSellerToken().subscribe({ error: (e) => (error = e) });
      httpMock.expectOne('/api/auth/refresh').flush({
        accessToken: encodeTokenPayload({ role: 'Seller', sub: 'seller-2', exp: nowSeconds + 900 }),
        expiresAtUtc: '',
      });

      expect(error).toBeInstanceOf(SellerRefreshIdentityError);
      expect(sessionStorage.getItem('urbeat_seller_token')).toBe(expiredSeller);
      expect(freshService.getToken()).toBe(expiredSeller);
    });

    it('rejects a renewed token that is not a seller token', () => {
      const freshService = freshFromTab(expiredSeller);
      let error: unknown;

      freshService.refreshSellerToken().subscribe({ error: (e) => (error = e) });
      httpMock.expectOne('/api/auth/refresh').flush({
        accessToken: encodeTokenPayload({ role: 'Admin', sub: subject, exp: nowSeconds + 900 }),
        expiresAtUtc: '',
      });

      expect(error).toBeInstanceOf(SellerRefreshIdentityError);
      expect(sessionStorage.getItem('urbeat_seller_token')).toBe(expiredSeller);
      expect(freshService.getToken()).toBe(expiredSeller);
      expect(localStorage.getItem('urbeat_token')).toBeNull();
    });

    it('refuses to refresh when the tab holds no seller token', () => {
      let error: unknown;

      service.refreshSellerToken().subscribe({ error: (e) => (error = e) });

      expect(error).toBeInstanceOf(SellerRefreshIdentityError);
      httpMock.expectNone('/api/auth/refresh');
    });

    it('refuses to refresh when the current seller token carries no subject', () => {
      const tokenWithoutSubject = encodeTokenPayload({ role: 'Seller', exp: nowSeconds - 10 });
      const freshService = freshFromTab(tokenWithoutSubject);
      let error: unknown;

      freshService.refreshSellerToken().subscribe({ error: (e) => (error = e) });

      expect(error).toBeInstanceOf(SellerRefreshIdentityError);
      httpMock.expectNone('/api/auth/refresh');
      expect(sessionStorage.getItem('urbeat_seller_token')).toBe(tokenWithoutSubject);
    });

    it('rejects a renewed seller token that carries no subject', () => {
      const freshService = freshFromTab(expiredSeller);
      let error: unknown;

      freshService.refreshSellerToken().subscribe({ error: (e) => (error = e) });
      httpMock.expectOne('/api/auth/refresh').flush({
        accessToken: encodeTokenPayload({ role: 'Seller', exp: nowSeconds + 900 }),
        expiresAtUtc: '',
      });

      expect(error).toBeInstanceOf(SellerRefreshIdentityError);
      expect(sessionStorage.getItem('urbeat_seller_token')).toBe(expiredSeller);
    });
  });

  describe('loginAdmin', () => {
    it('should call admin login API and save token on success', () => {
      const loginReq = { email: 'admin@test.com', password: 'admin123' };
      const mockResponse = { accessToken: 'admin-token', expiresAtUtc: '2026-08-04T22:30:00.000Z' };

      service.loginAdmin(loginReq).subscribe(res => {
        expect(res.accessToken).toBe('admin-token');
        expect(service.getToken()).toBe('admin-token');
      });

      const req = httpMock.expectOne('/api/auth/login/admin');
      expect(req.request.method).toBe('POST');
      req.flush(mockResponse);
    });

    it('drops a cached customer profile when an administrative token replaces the customer session', () => {
      service.customerProfile.set({ fullName: 'Maria Oliveira', email: 'maria@email.com' });

      service.loginAdmin({ email: 'admin@test.com', password: 'admin123' }).subscribe();

      httpMock.expectOne('/api/auth/login/admin').flush({
        accessToken: encodeTokenPayload({ role: 'Admin' }),
        expiresAtUtc: '',
      });

      expect(service.customerProfile()).toBeNull();
    });
  });

  describe('logout', () => {
    it('should clear token from localStorage and state', () => {
      service.saveToken({ accessToken: 'old-token', expiresAtUtc: '' });

      service.logout();

      expect(service.getToken()).toBeNull();
      expect(localStorage.getItem('urbeat_token')).toBeNull();
      expect(localStorage.getItem('urbeat_refresh')).toBeNull();

      const req = httpMock.expectOne('/api/auth/logout');
      expect(req.request.method).toBe('POST');
      expect(req.request.withCredentials).toBe(true);
      req.flush(null, { status: 204, statusText: 'No Content' });
    });

    it('clears local state even when the logout endpoint fails', () => {
      service.saveToken({ accessToken: 'old-token', expiresAtUtc: '' });

      service.logout();

      expect(service.getToken()).toBeNull();
      expect(localStorage.getItem('urbeat_token')).toBeNull();

      const req = httpMock.expectOne('/api/auth/logout');
      req.flush('Server error', { status: 500, statusText: 'Internal Server Error' });
    });

    it('does not send the access token as part of the logout request body', () => {
      service.saveToken({ accessToken: 'secret-token', expiresAtUtc: '' });

      service.logout();

      const req = httpMock.expectOne('/api/auth/logout');
      expect(req.request.body).toEqual({});
      expect(JSON.stringify(req.request.body)).not.toContain('secret-token');
      req.flush(null, { status: 204, statusText: 'No Content' });
    });
  });

  describe('refreshToken', () => {
    it('should call refresh API with credentials and save new tokens', () => {
      const mockResponse = { accessToken: 'refreshed-token', expiresAtUtc: '2026-08-04T22:30:00.000Z' };

      service.refreshToken().subscribe(res => {
        expect(res.accessToken).toBe('refreshed-token');
        expect(service.getToken()).toBe('refreshed-token');
        expect(localStorage.getItem('urbeat_token')).toBe('refreshed-token');
        expect(localStorage.getItem('urbeat_refresh')).toBeNull();
      });

      const req = httpMock.expectOne('/api/auth/refresh');
      expect(req.request.method).toBe('POST');
      expect(req.request.withCredentials).toBe(true);
      req.flush(mockResponse);
    });

    it('should propagate error when refresh fails', () => {
      service.refreshToken().subscribe({
        error: (err) => {
          expect(err.status).toBe(401);
          expect(service.getToken()).toBeNull();
        }
      });

      const req = httpMock.expectOne('/api/auth/refresh');
      req.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });
    });
  });

  describe('refreshCustomerToken', () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const renewedCustomer = encodeTokenPayload({ role: 'Customer', sub: 'customer-1', exp: nowSeconds + 900 });

    it('adopts the renewed customer token in the shared storage', () => {
      service.saveToken({
        accessToken: encodeTokenPayload({ role: 'Customer', sub: 'customer-1', exp: nowSeconds - 10 }),
        expiresAtUtc: '',
      });

      let renewed: string | undefined;
      service.refreshCustomerToken().subscribe((res) => (renewed = res.accessToken));

      const req = httpMock.expectOne('/api/auth/refresh');
      expect(req.request.method).toBe('POST');
      expect(req.request.withCredentials).toBe(true);
      req.flush({ accessToken: renewedCustomer, expiresAtUtc: '' });

      expect(renewed).toBe(renewedCustomer);
      expect(service.getToken()).toBe(renewedCustomer);
      expect(localStorage.getItem('urbeat_token')).toBe(renewedCustomer);
    });

    it('rejects a renewed token that is not a customer token without overwriting the session', () => {
      const current = encodeTokenPayload({ role: 'Customer', sub: 'customer-1', exp: nowSeconds - 10 });
      service.saveToken({ accessToken: current, expiresAtUtc: '' });
      let error: unknown;

      service.refreshCustomerToken().subscribe({ error: (e) => (error = e) });
      httpMock.expectOne('/api/auth/refresh').flush({
        accessToken: encodeTokenPayload({ role: 'Seller', sub: 'seller-1', exp: nowSeconds + 900 }),
        expiresAtUtc: '',
      });

      expect(error).toBeInstanceOf(CustomerRefreshIdentityError);
      expect(service.getToken()).toBe(current);
      expect(localStorage.getItem('urbeat_token')).toBe(current);
      expect(sessionStorage.getItem('urbeat_seller_token')).toBeNull();
    });

    it('rejects a renewed customer token that belongs to another customer identity', () => {
      const current = encodeTokenPayload({ role: 'Customer', sub: 'customer-1', exp: nowSeconds - 10 });
      service.saveToken({ accessToken: current, expiresAtUtc: '' });
      let error: unknown;

      service.refreshCustomerToken().subscribe({ error: (e) => (error = e) });
      httpMock.expectOne('/api/auth/refresh').flush({
        accessToken: encodeTokenPayload({ role: 'Customer', sub: 'customer-2', exp: nowSeconds + 900 }),
        expiresAtUtc: '',
      });

      expect(error).toBeInstanceOf(CustomerRefreshIdentityError);
      expect(service.getToken()).toBe(current);
      expect(localStorage.getItem('urbeat_token')).toBe(current);
    });

    it('rejects a renewed customer token without a subject', () => {
      const current = encodeTokenPayload({ role: 'Customer', sub: 'customer-1', exp: nowSeconds - 10 });
      service.saveToken({ accessToken: current, expiresAtUtc: '' });
      let error: unknown;

      service.refreshCustomerToken().subscribe({ error: (e) => (error = e) });
      httpMock.expectOne('/api/auth/refresh').flush({
        accessToken: encodeTokenPayload({ role: 'Customer', exp: nowSeconds + 900 }),
        expiresAtUtc: '',
      });

      expect(error).toBeInstanceOf(CustomerRefreshIdentityError);
      expect(service.getToken()).toBe(current);
    });

    it('refuses to refresh when the current customer token has no subject to compare', () => {
      const current = encodeTokenPayload({ role: 'Customer', exp: nowSeconds - 10 });
      service.saveToken({ accessToken: current, expiresAtUtc: '' });
      let error: unknown;

      service.refreshCustomerToken().subscribe({ error: (e) => (error = e) });

      expect(error).toBeInstanceOf(CustomerRefreshIdentityError);
      httpMock.expectNone('/api/auth/refresh');
      expect(service.getToken()).toBe(current);
    });
  });

  describe('refreshAdminToken', () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const renewedAdmin = encodeTokenPayload({ role: 'Admin', sub: 'admin-1', exp: nowSeconds + 900 });

    it('adopts the renewed admin token in the shared storage', () => {
      service.saveToken({
        accessToken: encodeTokenPayload({ role: 'Admin', sub: 'admin-1', exp: nowSeconds - 10 }),
        expiresAtUtc: '',
      });

      let renewed: string | undefined;
      service.refreshAdminToken().subscribe((res) => (renewed = res.accessToken));

      const req = httpMock.expectOne('/api/auth/refresh');
      expect(req.request.method).toBe('POST');
      expect(req.request.withCredentials).toBe(true);
      req.flush({ accessToken: renewedAdmin, expiresAtUtc: '' });

      expect(renewed).toBe(renewedAdmin);
      expect(service.getToken()).toBe(renewedAdmin);
      expect(localStorage.getItem('urbeat_token')).toBe(renewedAdmin);
    });

    it('rejects a renewed token that is not an admin token without overwriting the session', () => {
      const current = encodeTokenPayload({ role: 'Admin', sub: 'admin-1', exp: nowSeconds - 10 });
      service.saveToken({ accessToken: current, expiresAtUtc: '' });
      let error: unknown;

      service.refreshAdminToken().subscribe({ error: (e) => (error = e) });
      httpMock.expectOne('/api/auth/refresh').flush({
        accessToken: encodeTokenPayload({ role: 'Customer', sub: 'customer-1', exp: nowSeconds + 900 }),
        expiresAtUtc: '',
      });

      expect(error).toBeInstanceOf(AdminRefreshIdentityError);
      expect(service.getToken()).toBe(current);
      expect(localStorage.getItem('urbeat_token')).toBe(current);
    });

    it('refuses to refresh when the current token is not an admin token', () => {
      service.saveToken({
        accessToken: encodeTokenPayload({ role: 'Customer', sub: 'customer-1', exp: nowSeconds - 10 }),
        expiresAtUtc: '',
      });
      let error: unknown;

      service.refreshAdminToken().subscribe({ error: (e) => (error = e) });

      expect(error).toBeInstanceOf(AdminRefreshIdentityError);
      httpMock.expectNone('/api/auth/refresh');
    });

    it('rejects a renewed admin token that belongs to another administrator identity', () => {
      const current = encodeTokenPayload({ role: 'Admin', sub: 'admin-1', exp: nowSeconds - 10 });
      service.saveToken({ accessToken: current, expiresAtUtc: '' });
      let error: unknown;

      service.refreshAdminToken().subscribe({ error: (e) => (error = e) });
      httpMock.expectOne('/api/auth/refresh').flush({
        accessToken: encodeTokenPayload({ role: 'Admin', sub: 'admin-2', exp: nowSeconds + 900 }),
        expiresAtUtc: '',
      });

      expect(error).toBeInstanceOf(AdminRefreshIdentityError);
      expect(service.getToken()).toBe(current);
      expect(localStorage.getItem('urbeat_token')).toBe(current);
    });

    it('rejects a renewed admin token without a subject', () => {
      const current = encodeTokenPayload({ role: 'Admin', sub: 'admin-1', exp: nowSeconds - 10 });
      service.saveToken({ accessToken: current, expiresAtUtc: '' });
      let error: unknown;

      service.refreshAdminToken().subscribe({ error: (e) => (error = e) });
      httpMock.expectOne('/api/auth/refresh').flush({
        accessToken: encodeTokenPayload({ role: 'Admin', exp: nowSeconds + 900 }),
        expiresAtUtc: '',
      });

      expect(error).toBeInstanceOf(AdminRefreshIdentityError);
      expect(service.getToken()).toBe(current);
    });

    it('refuses to refresh when the current admin token has no subject to compare', () => {
      const current = encodeTokenPayload({ role: 'Admin', exp: nowSeconds - 10 });
      service.saveToken({ accessToken: current, expiresAtUtc: '' });
      let error: unknown;

      service.refreshAdminToken().subscribe({ error: (e) => (error = e) });

      expect(error).toBeInstanceOf(AdminRefreshIdentityError);
      httpMock.expectNone('/api/auth/refresh');
      expect(service.getToken()).toBe(current);
    });
  });

  describe('restoreCustomerSession', () => {
    const customerToken = encodeTokenPayload({ role: 'Customer' });
    const adminToken = encodeTokenPayload({ role: 'Admin' });
    const sellerToken = encodeTokenPayload({ role: 'Seller' });

    it('should refresh from the secure cookie and load the current customer profile', () => {
      const mockToken = { accessToken: customerToken, expiresAtUtc: '2026-08-04T22:30:00.000Z' };

      service.restoreCustomerSession().subscribe((profile) => {
        expect(profile?.fullName).toBe('Maria Oliveira');
        expect(profile?.primaryAddressId).toBe('addr1');
        expect(service.getToken()).toBe(customerToken);
        expect(service.customerProfile()).toEqual({
          fullName: 'Maria Oliveira',
          email: 'maria@email.com',
          phoneNumber: '22999999999',
          primaryAddressId: 'addr1',
        });
      });

      const refreshReq = httpMock.expectOne('/api/auth/refresh');
      expect(refreshReq.request.method).toBe('POST');
      expect(refreshReq.request.withCredentials).toBe(true);
      refreshReq.flush(mockToken);

      const profileReq = httpMock.expectOne('/api/customer/me');
      expect(profileReq.request.method).toBe('GET');
      profileReq.flush({
        fullName: 'Maria Oliveira',
        email: 'maria@email.com',
        phoneNumber: '22999999999',
        primaryAddressId: 'addr1',
      });
    });

    it('loads the profile from an existing customer token without refreshing', () => {
      service.saveToken({ accessToken: customerToken, expiresAtUtc: '' });

      service.restoreCustomerSession().subscribe((profile) => {
        expect(profile?.fullName).toBe('Maria Oliveira');
      });

      httpMock.expectNone('/api/auth/refresh');
      const profileReq = httpMock.expectOne('/api/customer/me');
      profileReq.flush({ fullName: 'Maria Oliveira', email: 'maria@email.com' });
    });

    it('never exchanges an administrative token for a customer profile', () => {
      service.saveToken({ accessToken: adminToken, expiresAtUtc: '' });
      const next = jest.fn();

      service.restoreCustomerSession().subscribe(next);

      expect(next).toHaveBeenCalledWith(null);
      expect(service.customerProfile()).toBeNull();
      expect(service.getToken()).toBe(adminToken);
      expect(localStorage.getItem('urbeat_token')).toBe(adminToken);
      httpMock.expectNone('/api/customer/me');
      httpMock.expectNone('/api/auth/refresh');
    });

    it('never exchanges a seller token for a customer profile', () => {
      service.loginSeller({ email: 's@t.com', password: 'x' }).subscribe();
      httpMock.expectOne('/api/auth/login/seller').flush({ accessToken: sellerToken, expiresAtUtc: '' });
      const next = jest.fn();

      service.restoreCustomerSession().subscribe(next);

      expect(next).toHaveBeenCalledWith(null);
      httpMock.expectNone('/api/customer/me');
      httpMock.expectNone('/api/auth/refresh');
    });

    it('does not adopt or persist a refresh cookie that belongs to an administrative session', () => {
      const next = jest.fn();

      service.restoreCustomerSession().subscribe(next);

      httpMock.expectOne('/api/auth/refresh').flush({ accessToken: adminToken, expiresAtUtc: '' });

      expect(next).toHaveBeenCalledWith(null);
      expect(service.getToken()).toBeNull();
      expect(localStorage.getItem('urbeat_token')).toBeNull();
      httpMock.expectNone('/api/customer/me');
    });

    it('does not adopt or persist a refresh cookie that belongs to a seller session', () => {
      service.restoreCustomerSession().subscribe();

      httpMock.expectOne('/api/auth/refresh').flush({ accessToken: sellerToken, expiresAtUtc: '' });

      expect(service.getToken()).toBeNull();
      expect(localStorage.getItem('urbeat_token')).toBeNull();
      httpMock.expectNone('/api/customer/me');
    });
  });

  it('updates the customer profile and refreshes the profile signal', () => {
    const request = {
      fullName: 'Maria Atualizada',
      email: 'maria.nova@email.com',
      phoneNumber: '22988887777',
    };

    service.updateCustomerProfile(request).subscribe((profile) => {
      expect(profile.fullName).toBe('Maria Atualizada');
      expect(service.customerProfile()).toEqual(profile);
    });

    const req = httpMock.expectOne('/api/customer/me');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual(request);
    req.flush({ ...request, primaryAddressId: 'address-1' });
  });

  describe('updateSellerProfile', () => {
    it('should PUT the contractor name to the seller profile endpoint', () => {
      const request = { fullName: 'Contratante Atualizado' };

      service.updateSellerProfile(request).subscribe((profile) => {
        expect(profile.fullName).toBe('Contratante Atualizado');
      });

      const req = httpMock.expectOne('/api/seller/profile');
      expect(req.request.method).toBe('PUT');
      expect(req.request.body).toEqual(request);
      req.flush({
        fullName: 'Contratante Atualizado',
        document: null,
        phoneNumber: '11999999999',
        email: 'vendedor@email.com',
      });
    });
  });

  describe('password recovery context', () => {
    it('sends the chosen role when requesting a password reset', () => {
      service.forgotPassword({ email: 'loja@test.com', role: 'Seller' }).subscribe();

      const req = httpMock.expectOne('/api/auth/forgot-password');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ email: 'loja@test.com', role: 'Seller' });
      req.flush({ message: 'ok' });
    });

    it('validates the reset token inside the requested context', () => {
      service.validateResetToken('tok en', 'Seller').subscribe();

      const req = httpMock.expectOne('/api/auth/validate-reset-token?token=tok%20en&role=Seller');
      expect(req.request.method).toBe('GET');
      req.flush({ valid: true, role: 'Seller' });
    });

    it('sends the role with the new password so only that credential changes', () => {
      service.resetPassword({
        token: 'token-1',
        newPassword: 'NovaSenha@123',
        confirmPassword: 'NovaSenha@123',
        role: 'Customer',
      }).subscribe();

      const req = httpMock.expectOne('/api/auth/reset-password');
      expect(req.request.body).toEqual({
        token: 'token-1',
        newPassword: 'NovaSenha@123',
        confirmPassword: 'NovaSenha@123',
        role: 'Customer',
      });
      req.flush({ message: 'ok' });
    });

    it('changes the password with an explicit role context', () => {
      service.changePassword({
        role: 'Seller',
        currentPassword: 'SenhaAtual@123',
        newPassword: 'SenhaNova@123',
        confirmPassword: 'SenhaNova@123',
      }).subscribe();

      const req = httpMock.expectOne('/api/auth/change-password');
      expect(req.request.body).toEqual({
        role: 'Seller',
        currentPassword: 'SenhaAtual@123',
        newPassword: 'SenhaNova@123',
        confirmPassword: 'SenhaNova@123',
      });
      req.flush({ message: 'ok' });
    });
  });

  describe('registerSeller', () => {
    it('should call seller registration API', () => {
      const registerReq = { 
        name: 'Test Store', 
        email: 'store@test.com', 
        password: 'password123',
        phoneNumber: '11999999999'
      };

      service.registerSeller(registerReq).subscribe(res => {
        expect(res).toBeTruthy();
      });

      const req = httpMock.expectOne('/api/auth/register/seller');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual(registerReq);
      req.flush({ message: 'Registered successfully' });
    });
  });
});
