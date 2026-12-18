import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient, HttpBackend } from '@angular/common/http';
import { Observable, Subject, from, map, of, switchMap, tap, throwError } from 'rxjs';
import { ApiService } from './api.service';
import { resolveApiBaseUrl } from '../utils/api-base-url';
import { canUseNativeHttp, nativeRequest } from '../utils/native-http';
import { getTokenSubject, isTokenExpired, resolveTokenRole, TokenRole } from '../utils/jwt.helper';
import {
  RegisterCustomerRequest,
  RegisterResponse,
  RegisterSellerRequest,
  LoginRequest,
  AuthTokenResponse,
  ConfirmEmailRequest,
  ConfirmEmailResponse,
  ConfirmRolePromotionRequest,
  ConfirmRolePromotionResponse,
  ResendConfirmationRequest,
  ResendConfirmationResponse,
  ForgotPasswordRequest,
  ForgotPasswordResponse,
  ValidateResetTokenResponse,
  ResetPasswordRequest,
  ResetPasswordResponse,
  UpdateEmailRequest,
  CustomerProfileResponse,
  UpdateCustomerProfileRequest,
  SellerProfileResponse,
  UpdateSellerProfileRequest,
  ChangePasswordRequest,
  AccountRole,
} from '../../shared/models/auth.model';

const TOKEN_KEY = 'urbeat_token';
const SELLER_TOKEN_KEY = 'urbeat_seller_token';

/** Refresh a token this close to its expiry even when it has not expired yet. */
export const TOKEN_EXPIRY_SKEW_MS = 30_000;

/**
 * Raised when the shared refresh cookie answers with a credential that is not the same seller
 * identity as the tab session (another role or another subject). The caller must treat the tab
 * session as expired instead of adopting the foreign token.
 */
export class SellerRefreshIdentityError extends Error {
  constructor() {
    super('Refresh credential does not match the active seller session.');
    this.name = 'SellerRefreshIdentityError';
  }
}

/**
 * Raised when a silent renewal asked by a customer surface returns a credential that is not a
 * customer token (or the tab holds no customer session to renew). The caller must expire the
 * customer session instead of adopting the foreign token.
 */
export class CustomerRefreshIdentityError extends Error {
  constructor() {
    super('Refresh credential does not match the active customer session.');
    this.name = 'CustomerRefreshIdentityError';
  }
}

/**
 * Raised when a silent renewal asked by an administrative surface returns a credential that is
 * not an admin token (or the tab holds no admin session to renew). The caller must expire the
 * admin session instead of adopting the foreign token answered by the shared refresh cookie.
 */
export class AdminRefreshIdentityError extends Error {
  constructor() {
    super('Refresh credential does not match the active admin session.');
    this.name = 'AdminRefreshIdentityError';
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(ApiService);
  private readonly httpBackend = inject(HttpBackend);
  private readonly rawHttp = new HttpClient(this.httpBackend);
  private readonly baseUrl = resolveApiBaseUrl();

  readonly token = signal<string | null>(
    sessionStorage.getItem(SELLER_TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY),
  );
  readonly customerProfile = signal<CustomerProfileResponse | null>(null);
  readonly isAuthenticated = computed(() => !!this.token());
  /**
   * Identity the tab may act as. Resolved from the most privileged role in the token so an
   * administrative/seller credential is never mistaken for a customer session.
   */
  readonly identity = computed<TokenRole | null>(() => {
    const token = this.token();
    return token ? resolveTokenRole(token) : null;
  });
  readonly isCustomerSession = computed(() => this.identity() === 'Customer');
  private readonly tokenSubject = new Subject<string | null>();
  readonly token$ = this.tokenSubject.asObservable();

  register(req: RegisterCustomerRequest): Observable<RegisterResponse> {
    return this.api.post<RegisterResponse>('/api/auth/register/customer', req);
  }

  registerSeller(req: RegisterSellerRequest): Observable<RegisterResponse> {
    return this.api.post<RegisterResponse>('/api/auth/register/seller', req);
  }

  getSellerProfile(): Observable<SellerProfileResponse> {
    return this.api.get<SellerProfileResponse>('/api/seller/profile');
  }

  updateSellerProfile(request: UpdateSellerProfileRequest): Observable<SellerProfileResponse> {
    return this.api.put<SellerProfileResponse>('/api/seller/profile', request);
  }

  login(req: LoginRequest): Observable<AuthTokenResponse> {
    return this.api
      .post<AuthTokenResponse>('/api/auth/login/customer', req)
      .pipe(tap((res) => this.saveToken(res)));
  }

  loginSeller(req: LoginRequest): Observable<AuthTokenResponse> {
    return this.api
      .post<AuthTokenResponse>('/api/auth/login/seller', req)
      .pipe(tap((res) => this.saveSellerToken(res.accessToken)));
  }

  loginAdmin(req: LoginRequest): Observable<AuthTokenResponse> {
    return this.api
      .post<AuthTokenResponse>('/api/auth/login/admin', req)
      .pipe(tap((res) => this.saveToken(res)));
  }

  confirmEmail(req: ConfirmEmailRequest): Observable<ConfirmEmailResponse> {
    return this.api.post<ConfirmEmailResponse>('/api/auth/email/confirm', req);
  }

  confirmEmailByCode(code: string): Observable<ConfirmEmailResponse> {
    return this.api.post<ConfirmEmailResponse>(`/api/auth/email/confirm/${code}`, {});
  }

  resendConfirmation(req: ResendConfirmationRequest): Observable<ResendConfirmationResponse> {
    return this.api.post<ResendConfirmationResponse>('/api/auth/email/resend-confirmation', req);
  }

  /**
   * Confirms a pending second-role promotion. This endpoint is distinct from registration e-mail
   * confirmation and e-mail change; a promotion token is never accepted by those flows.
   */
  confirmRolePromotion(token: string): Observable<ConfirmRolePromotionResponse> {
    const request: ConfirmRolePromotionRequest = { token };
    return this.api.post<ConfirmRolePromotionResponse>('/api/auth/role-promotion/confirm', request);
  }

  saveToken(res: AuthTokenResponse): void {
    this.saveLocalToken(res.accessToken);
  }

  // Seller sessions are scoped to the tab so two stores can be signed in on the
  // same machine without overwriting each other. The conflicting generic token
  // is removed so the tab cannot fall back to another role's identity.
  private saveSellerToken(accessToken: string): void {
    sessionStorage.setItem(SELLER_TOKEN_KEY, accessToken);
    localStorage.removeItem(TOKEN_KEY);
    this.applyToken(accessToken);
  }

  // Customer and admin keep the legacy shared localStorage behavior, clearing
  // the tab-scoped seller token so roles are never mixed within the same tab.
  private saveLocalToken(accessToken: string): void {
    localStorage.setItem(TOKEN_KEY, accessToken);
    sessionStorage.removeItem(SELLER_TOKEN_KEY);
    this.applyToken(accessToken);
  }

  private applyToken(accessToken: string): void {
    this.token.set(accessToken);
    // A seller/administrative credential must never keep a customer profile cached from a
    // previous session in the same tab: the storefront reads this signal to greet the customer.
    if (this.customerProfile() && resolveTokenRole(accessToken) !== 'Customer') {
      this.customerProfile.set(null);
    }
    this.tokenSubject.next(accessToken);
  }

  /** True when this tab holds a seller token whose `exp` is already inside the expiry skew. */
  isSellerTokenExpired(skewMs: number = TOKEN_EXPIRY_SKEW_MS): boolean {
    const token = this.token();
    return !!token && resolveTokenRole(token) === 'Seller' && isTokenExpired(token, skewMs);
  }

  /** True when this tab holds a seller token that is absent from the expiry window. */
  hasUsableSellerToken(skewMs: number = TOKEN_EXPIRY_SKEW_MS): boolean {
    const token = this.token();
    return !!token && resolveTokenRole(token) === 'Seller' && !isTokenExpired(token, skewMs);
  }

  getToken(): string | null {
    return this.token();
  }

  isLoggedIn(): boolean {
    return this.isAuthenticated();
  }

  refreshToken(): Observable<AuthTokenResponse> {
    return this.requestRefreshToken().pipe(tap((res) => this.saveToken(res)));
  }

  /**
   * Renews the tab's seller access token through the shared httpOnly refresh cookie.
   *
   * The cookie is browser-wide, so the response is only adopted when it belongs to the very same
   * seller identity that owns this tab (`Seller` role and identical `sub`). The renewed token is
   * written to the tab session only; a customer/admin token in localStorage from another tab is
   * left untouched. A foreign credential raises {@link SellerRefreshIdentityError} so the caller
   * can expire the tab session without adopting it.
   */
  refreshSellerToken(): Observable<AuthTokenResponse> {
    const current = this.token();
    if (!current || resolveTokenRole(current) !== 'Seller') {
      return throwError(() => new SellerRefreshIdentityError());
    }
    const expectedSub = getTokenSubject(current);
    // Without a subject there is no identity to compare the renewed credential against; fail
    // closed instead of adopting a token that cannot be proven to belong to this tab session.
    if (!expectedSub) {
      return throwError(() => new SellerRefreshIdentityError());
    }

    return this.requestRefreshToken().pipe(
      map((response) => {
        if (
          resolveTokenRole(response.accessToken) !== 'Seller' ||
          getTokenSubject(response.accessToken) !== expectedSub
        ) {
          throw new SellerRefreshIdentityError();
        }
        this.adoptSellerToken(response.accessToken);
        return response;
      }),
    );
  }

  /**
   * Renews the customer access token through the shared httpOnly refresh cookie.
   *
   * The cookie is browser-wide, so the renewed credential is adopted only when it belongs to the
   * same customer identity (`Customer` role and identical `sub`). A credential for another role or
   * another customer raises {@link CustomerRefreshIdentityError} without touching storage so the
   * caller can expire the customer session instead of adopting another identity.
   */
  refreshCustomerToken(): Observable<AuthTokenResponse> {
    const current = this.token();
    if (!current || resolveTokenRole(current) !== 'Customer') {
      return throwError(() => new CustomerRefreshIdentityError());
    }
    const expectedSub = getTokenSubject(current);
    // Without a subject there is no identity to compare the renewed credential against; fail
    // closed instead of adopting a token that cannot be proven to belong to this session.
    if (!expectedSub) {
      return throwError(() => new CustomerRefreshIdentityError());
    }

    return this.requestRefreshToken().pipe(
      map((response) => {
        if (
          resolveTokenRole(response.accessToken) !== 'Customer' ||
          getTokenSubject(response.accessToken) !== expectedSub
        ) {
          throw new CustomerRefreshIdentityError();
        }
        this.saveToken(response);
        return response;
      }),
    );
  }

  /**
   * Renews the admin access token through the shared httpOnly refresh cookie.
   *
   * The cookie is browser-wide, so the renewed credential is adopted only when it belongs to the
   * same administrator identity (`Admin` role and identical `sub`). A credential for another role
   * or another administrator raises {@link AdminRefreshIdentityError} without touching storage so
   * the caller can expire the admin session instead of adopting another identity.
   */
  refreshAdminToken(): Observable<AuthTokenResponse> {
    const current = this.token();
    if (!current || resolveTokenRole(current) !== 'Admin') {
      return throwError(() => new AdminRefreshIdentityError());
    }
    const expectedSub = getTokenSubject(current);
    // Without a subject there is no identity to compare the renewed credential against; fail
    // closed instead of adopting a token that cannot be proven to belong to this session.
    if (!expectedSub) {
      return throwError(() => new AdminRefreshIdentityError());
    }

    return this.requestRefreshToken().pipe(
      map((response) => {
        if (
          resolveTokenRole(response.accessToken) !== 'Admin' ||
          getTokenSubject(response.accessToken) !== expectedSub
        ) {
          throw new AdminRefreshIdentityError();
        }
        this.saveToken(response);
        return response;
      }),
    );
  }

  // Renewal keeps the tab session and must not remove a shared customer/admin token stored by
  // another tab, unlike a fresh seller login which deliberately clears it.
  private adoptSellerToken(accessToken: string): void {
    sessionStorage.setItem(SELLER_TOKEN_KEY, accessToken);
    this.applyToken(accessToken);
  }

  /**
   * Restores a customer session only when the credential held by this tab belongs to a customer.
   *
   * An administrator or seller token is intentionally ignored: it is neither refreshed nor
   * exchanged for a `/api/customer/me` profile, so opening the public storefront with another
   * surface's session keeps the storefront anonymous (no 403, no toast, no redirect). The
   * administrative and seller tabs keep their own tokens untouched.
   */
  restoreCustomerSession(): Observable<CustomerProfileResponse | null> {
    if (this.token()) {
      return this.identity() === 'Customer' ? this.loadCustomerProfile() : of(null);
    }

    return this.refreshCustomerAccessToken().pipe(
      switchMap((restored) => (restored ? this.loadCustomerProfile() : of(null))),
    );
  }

  private loadCustomerProfile(): Observable<CustomerProfileResponse> {
    return this.api.get<CustomerProfileResponse>('/api/customer/me').pipe(
      tap((profile) => this.customerProfile.set(profile)),
    );
  }

  /**
   * Rotates the shared httpOnly refresh cookie and adopts the new access token only when the
   * cookie belongs to a customer. A seller/administrator cookie is rotated by the server but must
   * never be persisted by a public page, otherwise navigating the storefront would reactivate a
   * privileged session in this tab.
   */
  private refreshCustomerAccessToken(): Observable<boolean> {
    return this.requestRefreshToken().pipe(
      map((response) => {
        if (resolveTokenRole(response.accessToken) !== 'Customer') return false;

        this.saveToken(response);
        return true;
      }),
    );
  }

  private requestRefreshToken(): Observable<AuthTokenResponse> {
    // The native shell lives on its own origin (`https://localhost` / `capacitor://localhost`), so
    // the `SameSite=Strict` refresh cookie is never sent back by the WebView. The native bridge has
    // its own cookie jar and ignores SameSite; in a browser the cookie is first-party and the
    // normal HttpClient path stays exactly as it was.
    if (canUseNativeHttp()) {
      return from(
        nativeRequest<AuthTokenResponse>('POST', `${this.baseUrl}/api/auth/refresh`),
      );
    }

    return this.rawHttp.post<AuthTokenResponse>(
      `${this.baseUrl}/api/auth/refresh`,
      {},
      { withCredentials: true }
    );
  }

  updateCustomerProfile(request: UpdateCustomerProfileRequest): Observable<CustomerProfileResponse> {
    return this.api.put<CustomerProfileResponse>('/api/customer/me', request).pipe(
      tap((profile) => this.customerProfile.set(profile)),
    );
  }

  logout(): void {
    // Tab-scoped seller sessions own only their tab token; calling the
    // shared-cookie logout endpoint would revoke the refresh cookie used by
    // other tabs.
    const sellerSession = sessionStorage.getItem(SELLER_TOKEN_KEY) !== null;

    this.token.set(null);
    this.customerProfile.set(null);
    this.tokenSubject.next(null);

    if (sellerSession) {
      sessionStorage.removeItem(SELLER_TOKEN_KEY);
      return;
    }

    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(SELLER_TOKEN_KEY);

    // Same cookie caveat as the refresh: in the app the WebView never sends the cookie, so the
    // revoke has to go through the native bridge or the refresh token would stay valid server-side.
    if (canUseNativeHttp()) {
      void nativeRequest('POST', `${this.baseUrl}/api/auth/logout`).catch(() => undefined);
      return;
    }

    this.rawHttp
      .post(`${this.baseUrl}/api/auth/logout`, {}, { withCredentials: true })
      .subscribe({ error: () => undefined });
  }

  forgotPassword(req: ForgotPasswordRequest): Observable<ForgotPasswordResponse> {
    return this.api.post<ForgotPasswordResponse>('/api/auth/forgot-password', req);
  }

  validateResetToken(token: string, role?: AccountRole): Observable<ValidateResetTokenResponse> {
    const roleQuery = role ? `&role=${encodeURIComponent(role)}` : '';
    return this.api.get<ValidateResetTokenResponse>(
      `/api/auth/validate-reset-token?token=${encodeURIComponent(token)}${roleQuery}`,
    );
  }

  resetPassword(req: ResetPasswordRequest): Observable<ResetPasswordResponse> {
    return this.api.post<ResetPasswordResponse>('/api/auth/reset-password', req);
  }

  changePassword(req: ChangePasswordRequest): Observable<{ message: string }> {
    return this.api.post<{ message: string }>('/api/auth/change-password', req);
  }

  updateEmail(req: UpdateEmailRequest): Observable<{ message: string }> {
    return this.api.post<{ message: string }>('/api/auth/update-email', req);
  }
}
