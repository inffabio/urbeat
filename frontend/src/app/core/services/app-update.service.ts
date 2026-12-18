import { DOCUMENT } from '@angular/common';
import { ApplicationRef, Injectable, InjectionToken, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { NavigationError, Router } from '@angular/router';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { Capacitor } from '@capacitor/core';
import { Observable, Subscription, filter, map, take } from 'rxjs';

export const INITIAL_UPDATE_CHECK_FALLBACK_MS = 10_000;
export const PERIODIC_UPDATE_CHECK_MS = 60 * 60 * 1000;
export const SERVICE_WORKER_READY_TIMEOUT_MS = 5_000;

const CHUNK_LOAD_FAILURE_PATTERNS: readonly RegExp[] = [
  /Loading chunk [\w-]+ failed/i,
  /Loading CSS chunk/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Expected a JavaScript module script but the server responded with a MIME type of "?text\/html/i,
  /is not a valid JavaScript MIME type/i,
];
const SERVICE_WORKER_CACHE_FAILURE_PATTERNS: readonly RegExp[] = [
  /ERR_CACHE_MISS/i,
  /^Failed to fetch$/i,
  /^Load failed$/i,
  /^NetworkError when attempting to fetch resource\.?$/i,
];

function errorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string') {
    return String((error as { message: string }).message);
  }
  return '';
}

export function isChunkLoadFailure(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'ChunkLoadError') return true;
  return CHUNK_LOAD_FAILURE_PATTERNS.some((pattern) => pattern.test(errorMessage(error)));
}

export function isServiceWorkerCacheFailure(error: unknown): boolean {
  const message = errorMessage(error).trim();
  return message.length > 0 && SERVICE_WORKER_CACHE_FAILURE_PATTERNS.some((pattern) => pattern.test(message));
}

export function isNavigationRecoveryFailure(error: unknown): boolean {
  return isChunkLoadFailure(error) || isServiceWorkerCacheFailure(error);
}

export const APP_STABILITY = new InjectionToken<Observable<boolean>>('APP_STABILITY', {
  providedIn: 'root',
  factory: () => inject(ApplicationRef).isStable,
});
export const APP_NAVIGATION_FAILURES = new InjectionToken<Observable<unknown>>('APP_NAVIGATION_FAILURES', {
  providedIn: 'root',
  factory: () => inject(Router).events.pipe(
    filter((event): event is NavigationError => event instanceof NavigationError),
    map((event) => event.error),
  ),
});

export type AppUpdateNotice = 'version' | 'recovery' | 'check-error' | null;

@Injectable({ providedIn: 'root' })
export class AppUpdateService implements OnDestroy {
  private readonly swUpdate = inject(SwUpdate);
  private readonly stability = inject(APP_STABILITY);
  private readonly navigationFailures = inject(APP_NAVIGATION_FAILURES);
  private readonly ngZone = inject(NgZone);
  private readonly document = inject(DOCUMENT);
  private readonly subscriptions = new Subscription();

  readonly notice = signal<AppUpdateNotice>(null);
  readonly busy = signal(false);
  readonly actionError = signal(false);
  private started = false;
  private destroyed = false;
  private initialCheckStarted = false;
  private checkInFlight = false;
  private initialCheckFallbackHandle: ReturnType<typeof setTimeout> | null = null;
  private periodicHandle: ReturnType<typeof setInterval> | null = null;
  private readonly onVisibilityChange = (): void => {
    if (this.destroyed || this.document.visibilityState !== 'visible') return;
    if (!this.isOnline()) {
      // Offline is not a failed check; drop the stale retry notice until the network returns.
      if (this.notice() === 'check-error') this.notice.set(null);
      return;
    }
    this.checkForUpdate();
  };
  private readonly onOnline = (): void => {
    if (this.destroyed || !this.isOnline()) return;
    if (this.notice() === 'check-error') this.notice.set(null);
    if (!this.initialCheckStarted) {
      void this.runInitialCheck();
      return;
    }
    this.checkForUpdate();
  };

  private isOnline(): boolean {
    return this.document.defaultView?.navigator?.onLine !== false;
  }

  private isVisible(): boolean {
    return this.document.visibilityState !== 'hidden';
  }

  init(): void {
    if (this.started || this.destroyed || !this.swUpdate.isEnabled || Capacitor.isNativePlatform()) return;
    this.started = true;
    this.ngZone.runOutsideAngular(() => {
      this.subscriptions.add(this.swUpdate.versionUpdates.pipe(
        filter((event): event is VersionReadyEvent => event.type === 'VERSION_READY'),
      ).subscribe(() => {
        if (this.notice() !== 'recovery') this.notice.set('version');
      }));
      this.subscriptions.add(this.swUpdate.unrecoverable.subscribe(() => this.notice.set('recovery')));
      this.subscriptions.add(this.navigationFailures.subscribe((error) => {
        if (isNavigationRecoveryFailure(error)) this.notice.set('recovery');
      }));
      this.initialCheckFallbackHandle = setTimeout(() => void this.runInitialCheck(), INITIAL_UPDATE_CHECK_FALLBACK_MS);
      this.subscriptions.add(this.stability.pipe(filter(Boolean), take(1)).subscribe(() => void this.runInitialCheck()));
      this.periodicHandle = setInterval(() => this.checkForUpdate(), PERIODIC_UPDATE_CHECK_MS);
      this.document.addEventListener('visibilitychange', this.onVisibilityChange);
      this.document.defaultView?.addEventListener?.('online', this.onOnline);
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.document.defaultView?.removeEventListener?.('online', this.onOnline);
    this.subscriptions.unsubscribe();
    if (this.initialCheckFallbackHandle !== null) clearTimeout(this.initialCheckFallbackHandle);
    if (this.periodicHandle !== null) clearInterval(this.periodicHandle);
  }

  async applyNotice(): Promise<void> {
    if (!this.started || this.destroyed || this.busy() || !this.notice()) return;
    if (this.notice() === 'check-error') {
      this.notice.set(null);
      this.checkForUpdate();
      return;
    }
    this.busy.set(true);
    this.actionError.set(false);
    // A reload is intentionally user-initiated. It may discard unsaved work.
    // The browser loads the latest version on navigation without activateUpdate().
    try {
      this.document.defaultView?.location.reload();
    } catch {
      if (!this.destroyed) {
        this.actionError.set(true);
        this.busy.set(false);
      }
    }
  }

  private async runInitialCheck(): Promise<void> {
    if (this.initialCheckStarted || this.destroyed || !this.isOnline()) return;
    this.initialCheckStarted = true;
    if (this.initialCheckFallbackHandle !== null) clearTimeout(this.initialCheckFallbackHandle);
    const ready = this.document.defaultView?.navigator?.serviceWorker?.ready;
    if (ready && typeof ready.then === 'function') {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, SERVICE_WORKER_READY_TIMEOUT_MS);
        ready.then(() => { clearTimeout(timeout); resolve(); }, () => { clearTimeout(timeout); resolve(); });
      });
    }
    if (this.isOnline()) this.checkForUpdate();
  }

  private checkForUpdate(): void {
    if (this.destroyed || this.checkInFlight || !this.isVisible() || !this.isOnline()) return;
    // SwUpdate returns the same promise while a check is pending. A timeout
    // cannot cancel it; retain the lock until the original promise settles.
    this.checkInFlight = true;
    let check: Promise<boolean>;
    try {
      check = this.swUpdate.checkForUpdate();
    } catch {
      this.checkInFlight = false;
      if (this.isOnline() && !this.notice()) this.notice.set('check-error');
      return;
    }
    check.then(() => {
      this.checkInFlight = false;
      if (!this.destroyed && this.notice() === 'check-error') this.notice.set(null);
    }, () => {
      this.checkInFlight = false;
      if (!this.destroyed && this.isOnline() && !this.notice()) this.notice.set('check-error');
    });
  }
}
