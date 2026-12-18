import { HttpInterceptorFn, HttpErrorResponse, HttpEvent, HttpRequest, HttpHandlerFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError, Observable } from 'rxjs';
import { ToastService } from '../services/toast.service';
import {
  AdminRefreshIdentityError,
  AuthService,
  CustomerRefreshIdentityError,
  SellerRefreshIdentityError,
} from '../services/auth.service';
import { CustomerOrderTrackingService } from '../services/customer-order-tracking.service';
import { SessionExpiryService } from '../services/session-expiry.service';
import { ADMIN_STORE_CONTEXT_ERROR_CODES } from '../services/admin-store-session.service';
import { SKIP_GLOBAL_ERROR_TOAST } from './server-access.context';
import { resolveTokenRole } from '../utils/jwt.helper';
import { isAuthRejection } from '../utils/http-error.helper';

export { isAuthRejection } from '../utils/http-error.helper';

interface RefreshSubscriber {
  next: (token: string) => void;
  error: (err: unknown) => void;
}

let isRefreshing = false;
let refreshSubscribers: RefreshSubscriber[] = [];
const retriedRequests = new WeakSet<HttpRequest<unknown>>();
const LOCAL_AGENT_ORIGIN = 'http://127.0.0.1:43111/';

function isDeliveryAreaError(req: HttpRequest<unknown>, error: HttpErrorResponse): boolean {
  if (!req.url.includes('/checkout/preview') && !req.url.includes('/checkout/confirm')) {
    return false;
  }

  const message = typeof error.error === 'string' ? error.error : error.error?.error;
  return typeof message === 'string' && /entregamos.*bairro/i.test(message);
}

function isCheckoutRequest(req: HttpRequest<unknown>): boolean {
  return req.url.includes('/checkout/preview') || req.url.includes('/checkout/confirm');
}

function isImageUploadRequest(url: string): boolean {
  return url.includes('/upload-image');
}

function isLegacyProductImageUpload(url: string): boolean {
  return /\/products\/[^/?#]+\/images(?:[?#]|$)/.test(url);
}

// Public storefront resolution owns its not-found state in StoreShell/StorePage.
// A 404 here means the slug is absent or the store is not publicly available, so
// the generic "Recurso não encontrado" toast would duplicate (and contradict) the
// page-level message. The error is still rethrown so callers can react to it.
// Match the exact endpoint path (one slug segment) on relative or absolute URLs,
// ignoring query strings and fragments.
const PUBLIC_STORE_RESOLUTION_PATH = /^\/api\/public\/stores\/(?:by-path|by-slug)\/[^/]+$/;

function isPublicStoreResolution(url: string): boolean {
  let pathname = url;
  try {
    pathname = new URL(url, 'http://urbeat.local').pathname;
  } catch {
    pathname = url.split(/[?#]/, 1)[0];
  }
  return PUBLIC_STORE_RESOLUTION_PATH.test(pathname);
}

// The API enforces its authoritative per-upload limit (1 MiB for logo, banner,
// product and store media) with HTTP 400, so an HTTP 413 can only be produced by
// the proxy or host in front of it. A 413 cannot be attributed to a specific file
// limit and must not claim the file exceeds 1 MiB when NGINX rejected the request.
const UPLOAD_TOO_LARGE_MESSAGE =
  'Não foi possível enviar o arquivo: ele excede o limite de upload do servidor. Reduza o tamanho da imagem e tente novamente.';

function imageUploadTooLargeMessage(url: string): string | null {
  return isImageUploadRequest(url) ? UPLOAD_TOO_LARGE_MESSAGE : null;
}

function onRefreshed(token: string): void {
  const subscribers = refreshSubscribers;
  refreshSubscribers = [];
  for (const subscriber of subscribers) {
    subscriber.next(token);
  }
}

function onRefreshFailed(err: unknown): void {
  const subscribers = refreshSubscribers;
  refreshSubscribers = [];
  for (const subscriber of subscribers) {
    subscriber.error(err);
  }
}

function retryWithToken(
  req: HttpRequest<unknown>,
  token: string,
  next: HttpHandlerFn,
): Observable<HttpEvent<unknown>> {
  const retryReq = req.clone({
    setHeaders: { Authorization: `Bearer ${token}` },
  });
  retriedRequests.add(retryReq);
  return next(retryReq);
}

export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const toastService = inject(ToastService);
  const authService = inject(AuthService);
  const trackingService = inject(CustomerOrderTrackingService);
  const sessionExpiry = inject(SessionExpiryService);

  const handleSessionExpired = (error: unknown): Observable<never> => {
    const token = authService.getToken();
    if (!!token && resolveTokenRole(token) === 'Customer') {
      trackingService.reset();
    }
    sessionExpiry.expireSession();

    return throwError(() => error);
  };

  return next(req).pipe(
    catchError((err: HttpErrorResponse) => {
      if (req.url.startsWith(LOCAL_AGENT_ORIGIN)) {
        return throwError(() => err);
      }

      if (err.status === 401) {
        if (req.url.includes('/auth/login') || req.url.includes('/auth/refresh')) {
          return throwError(() => err);
        }

        const currentToken = authService.getToken();
        const currentRole = currentToken ? resolveTokenRole(currentToken) : null;

        if (retriedRequests.has(req)) {
          return handleSessionExpired(err);
        }

        if (!isRefreshing) {
          isRefreshing = true;
          // Each known role renews through its own identity-checked path: the refresh cookie is
          // shared by the browser, so a credential answered for another role must expire this
          // session instead of being adopted. Tokens without a resolvable role (legacy/opaque)
          // keep the legacy refresh path.
          const refresh$ =
            currentRole === 'Seller'
              ? authService.refreshSellerToken()
              : currentRole === 'Customer'
                ? authService.refreshCustomerToken()
                : currentRole === 'Admin'
                  ? authService.refreshAdminToken()
                  : authService.refreshToken();

          return refresh$.pipe(
            switchMap((res) => {
              isRefreshing = false;
              onRefreshed(res.accessToken);
              return retryWithToken(req, res.accessToken, next);
            }),
            catchError((refreshErr) => {
              isRefreshing = false;
              onRefreshFailed(refreshErr);
              if (
                refreshErr instanceof SellerRefreshIdentityError ||
                refreshErr instanceof CustomerRefreshIdentityError ||
                refreshErr instanceof AdminRefreshIdentityError ||
                isAuthRejection(refreshErr)
              ) {
                return handleSessionExpired(refreshErr);
              }
              return throwError(() => refreshErr);
            })
          );
        }

        return new Observable<HttpEvent<unknown>>((subscriber) => {
          refreshSubscribers.push({
            next: (token) => {
              retryWithToken(req, token, next).subscribe(subscriber);
            },
            error: (refreshErr) => subscriber.error(refreshErr),
          });
        });
      }

      // Automatic polling already owns its retry/backoff and temporary state
      // (order tracking recovery polling, Pix confirmation). A transient
      // 5xx/timeout there must not become a fatal generic toast; the error is
      // still rethrown so the caller can retry. 401/session handling stays
      // above this guard so an expired session is never silently ignored.
      if (req.context.get(SKIP_GLOBAL_ERROR_TOAST)) {
        return throwError(() => err);
      }

      // The public route link owns its invalid/expired/revoked copy.
      if (req.url.includes('/api/public/delivery-routes/')) {
        return throwError(() => err);
      }

      // The seller route screens own their optimistic/concurrency messages.
      if (req.url.includes('/api/delivery-routes/')) {
        return throwError(() => err);
      }

      // The seller subscription screen owns the plan/contract error copy
      // (ownership, inactive plan and already-contracted states).
      if (req.url.includes('/api/subscriptions/')) {
        return throwError(() => err);
      }

      if (isCheckoutRequest(req) || isDeliveryAreaError(req, err)) {
        return throwError(() => err);
      }

      // Seller delivery driver management owns its error copy (inactive driver,
      // order still pending), so the global toast must not duplicate it.
      if (req.url.includes('/api/delivery-drivers/')) {
        return throwError(() => err);
      }

      // The printing screen owns its messages: a failed save shows the sync banner and a failed
      // print shows the result on the page, so a global toast would say the same thing twice.
      if (req.url.includes('/api/printer-config/')) {
        return throwError(() => err);
      }

      if (err.status === 413) {
        const uploadMessage = imageUploadTooLargeMessage(req.url);
        if (uploadMessage) {
          console.error('[HTTP error]', req.url, err);
          toastService.showError(uploadMessage);
          return throwError(() => err);
        }

        // The legacy product image endpoint owns its own size message, so the
        // interceptor must not also surface a generic toast for it.
        if (isLegacyProductImageUpload(req.url)) {
          return throwError(() => err);
        }
      }

      console.error('[HTTP error]', req.url, err);

      let errorMessage = 'Ocorreu um erro ao processar sua requisição.';

      if (err.status === 400 && err.error) {
        // Admin settings renders authoritative validation inline per parameter.
        if (req.url.includes('/api/admin/system-parameters')) {
          return throwError(() => err);
        }

        if (req.url.includes('/checkout/preview') && err.error.summary) {
          return throwError(() => err);
        }

        // Let product/category/upload endpoint errors be handled by their components
        if (req.url.includes('/products') || req.url.includes('/categories') || isImageUploadRequest(req.url)) {
          return throwError(() => err);
        }

        if (typeof err.error === 'string') {
          errorMessage = err.error;
        } else if (err.error.message) {
          errorMessage = err.error.message;
        } else if (err.error.error) {
          errorMessage = err.error.error;
        } else if (err.error.errors && typeof err.error.errors === 'object') {
          const errors = Object.values(err.error.errors).flat();
          errorMessage = errors.join('\n');
        } else if (err.error.detail) {
          errorMessage = err.error.detail;
        } else {
          errorMessage = JSON.stringify(err.error);
        }
      } else if (err.status === 403) {
        const contextCode =
          typeof err.error?.code === 'string' ? err.error.code : null;
        // The delegated-context interceptor already reported this specific failure and cleared the
        // session; the generic 403 copy must not duplicate it.
        if (contextCode && ADMIN_STORE_CONTEXT_ERROR_CODES.has(contextCode)) {
          return throwError(() => err);
        }
        errorMessage = 'Acesso não autorizado.';
      } else if (err.status === 409) {
        if (err.error?.detail) {
          errorMessage = err.error.detail;
        } else {
          errorMessage = 'Este recurso já existe.';
        }
      } else if (err.status === 404) {
        if (req.url.includes('/address-lookup/cep/')) {
          return throwError(() => err);
        }
        if (req.url.includes('/stores/my-store')) {
          return throwError(() => err);
        }
        if (isPublicStoreResolution(req.url)) {
          return throwError(() => err);
        }
        errorMessage = 'Recurso não encontrado.';
      } else if (err.status >= 500) {
        errorMessage = 'Erro interno no servidor. Tente novamente mais tarde.';
      } else if (err.message) {
        errorMessage = err.message;
      }

      toastService.showError(errorMessage);
      return throwError(() => err);
    })
  );
};
