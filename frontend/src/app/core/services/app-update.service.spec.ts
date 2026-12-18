import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { SwUpdate } from '@angular/service-worker';
import { Capacitor } from '@capacitor/core';
import { Subject } from 'rxjs';
import { APP_NAVIGATION_FAILURES, APP_STABILITY, AppUpdateService, INITIAL_UPDATE_CHECK_FALLBACK_MS, PERIODIC_UPDATE_CHECK_MS, SERVICE_WORKER_READY_TIMEOUT_MS, isNavigationRecoveryFailure } from './app-update.service';

const VERSION_READY = { type: 'VERSION_READY', currentVersion: { hash: 'old' }, latestVersion: { hash: 'new' } };
const flush = async (): Promise<void> => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

describe('AppUpdateService', () => {
  let events: Subject<unknown>;
  let unrecoverable: Subject<unknown>;
  let navigation: Subject<unknown>;
  let stable: Subject<boolean>;
  let check: jest.Mock;
  let activate: jest.Mock;
  let reload: jest.Mock;
  let documentMock: { visibilityState: string; defaultView: unknown; addEventListener: jest.Mock; removeEventListener: jest.Mock };
  let visibility: () => void;
  let online: () => void;
  let service: AppUpdateService;

  function setup(enabled = true, ready: Promise<unknown> = Promise.resolve(), isOnline = true): void {
    events = new Subject(); unrecoverable = new Subject(); navigation = new Subject(); stable = new Subject();
    check = jest.fn().mockResolvedValue(false); activate = jest.fn().mockResolvedValue(true); reload = jest.fn();
    documentMock = {
      visibilityState: 'visible',
      defaultView: {
        location: { reload },
        navigator: { serviceWorker: { ready }, onLine: isOnline },
        addEventListener: jest.fn((name: string, listener: () => void) => { if (name === 'online') online = listener; }),
        removeEventListener: jest.fn(),
      },
      addEventListener: jest.fn((name: string, listener: () => void) => { if (name === 'visibilitychange') visibility = listener; }),
      removeEventListener: jest.fn(),
    };
    TestBed.configureTestingModule({ providers: [AppUpdateService,
      { provide: SwUpdate, useValue: { isEnabled: enabled, versionUpdates: events, unrecoverable, checkForUpdate: check, activateUpdate: activate } },
      { provide: APP_STABILITY, useValue: stable }, { provide: APP_NAVIGATION_FAILURES, useValue: navigation },
      { provide: DOCUMENT, useValue: documentMock },
    ] });
    service = TestBed.inject(AppUpdateService); service.init();
  }

  function setOnline(isOnline: boolean): void {
    (documentMock.defaultView as { navigator: { onLine: boolean } }).navigator.onLine = isOnline;
  }
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => { TestBed.resetTestingModule(); jest.clearAllTimers(); jest.useRealTimers(); jest.restoreAllMocks(); });

  it('does not activate or reload automatically when a version is ready', async () => {
    setup(); events.next(VERSION_READY); await flush();
    expect(service.notice()).toBe('version'); expect(activate).not.toHaveBeenCalled(); expect(reload).not.toHaveBeenCalled();
    await service.applyNotice(); expect(reload).toHaveBeenCalledTimes(1);
    await service.applyNotice(); expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload or call the same pending check after timeout, visibility or periodic polling', async () => {
    setup(); check.mockReturnValue(new Promise<boolean>(() => undefined)); stable.next(true); await flush();
    jest.advanceTimersByTime(30_000); documentMock.visibilityState = 'visible'; visibility();
    jest.advanceTimersByTime(PERIODIC_UPDATE_CHECK_MS * 2); await flush();
    expect(check).toHaveBeenCalledTimes(1); expect(reload).not.toHaveBeenCalled(); expect(service.notice()).toBeNull();
  });

  it('does not create a 30-second reload cycle across fresh document instances', async () => {
    for (let documentNumber = 0; documentNumber < 2; documentNumber++) {
      setup();
      check.mockReturnValue(new Promise<boolean>(() => undefined));
      stable.next(true); await flush();
      jest.advanceTimersByTime(30_000 + INITIAL_UPDATE_CHECK_FALLBACK_MS);
      await flush();
      expect(check).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();
      service.ngOnDestroy();
      TestBed.resetTestingModule();
    }
  });

  it('permits another visibility check only after a timed-out promise actually settles', async () => {
    setup(); let resolve!: (value: boolean) => void;
    check.mockReturnValueOnce(new Promise<boolean>((done) => { resolve = done; })); stable.next(true); await flush();
    jest.advanceTimersByTime(30_000); resolve(false); await flush();
    documentMock.visibilityState = 'visible'; visibility(); await flush(); expect(check).toHaveBeenCalledTimes(2);
  });

  it('offers a retry after a real rejection, including a late rejection', async () => {
    setup(); let reject!: (error: Error) => void;
    check.mockReturnValueOnce(new Promise<boolean>((_, fail) => { reject = fail; })); stable.next(true); await flush();
    jest.advanceTimersByTime(30_000); reject(new Error('offline')); await flush();
    expect(service.notice()).toBe('check-error'); expect(reload).not.toHaveBeenCalled();
    await service.applyNotice(); await flush(); expect(check).toHaveBeenCalledTimes(2); expect(service.notice()).toBeNull();
  });

  it.each(['net::ERR_CACHE_MISS', 'Load failed', 'Loading chunk 42 failed.'])('offers recovery without reloading for %s', async (message) => {
    const error = new Error(message);
    setup(); navigation.next(error); navigation.next(error); jest.advanceTimersByTime(PERIODIC_UPDATE_CHECK_MS * 2); await flush();
    expect(service.notice()).toBe('recovery'); expect(activate).not.toHaveBeenCalled(); expect(reload).not.toHaveBeenCalled();
    await service.applyNotice(); expect(reload).toHaveBeenCalledTimes(1);
  });

  it('offers explicit recovery for unrecoverable worker errors without a timer loop', async () => {
    setup(); unrecoverable.next({ type: 'UNRECOVERABLE_STATE', reason: 'missing' }); events.next(VERSION_READY);
    jest.advanceTimersByTime(PERIODIC_UPDATE_CHECK_MS * 2); await flush();
    expect(service.notice()).toBe('recovery'); expect(reload).not.toHaveBeenCalled();
    await service.applyNotice(); expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    'Failed to fetch dynamically imported module: /chunk.js',
    'error loading dynamically imported module',
    'Importing a module script failed.',
    'Loading CSS chunk 42 failed.',
    'Expected a JavaScript module script but the server responded with a MIME type of "text/html".',
    "'text/html' is not a valid JavaScript MIME type.",
    'Failed to fetch',
    'NetworkError when attempting to fetch resource.',
  ])('recognizes navigation recovery failure %s', (message) => {
    expect(isNavigationRecoveryFailure(new Error(message))).toBe(true);
  });

  it('does not mistake API failures for a broken route', () => {
    setup(); navigation.next(new Error('Http failure response for /api/orders: 500'));
    expect(service.notice()).toBeNull(); expect(isNavigationRecoveryFailure(null)).toBe(false);
  });

  it('allows retry when the browser reload throws', async () => {
    setup(); reload.mockImplementationOnce(() => { throw new Error('blocked'); }); events.next(VERSION_READY);
    await service.applyNotice(); expect(service.actionError()).toBe(true); expect(service.busy()).toBe(false);
    await service.applyNotice(); expect(reload).toHaveBeenCalledTimes(2);
  });

  it('waits for worker readiness with a fallback', async () => {
    setup(true, new Promise(() => undefined)); stable.next(true); await flush(); expect(check).not.toHaveBeenCalled();
    jest.advanceTimersByTime(SERVICE_WORKER_READY_TIMEOUT_MS); await flush(); expect(check).toHaveBeenCalledTimes(1);
  });

  it('starts after the stability fallback and checks on visibility', async () => {
    setup(); jest.advanceTimersByTime(INITIAL_UPDATE_CHECK_FALLBACK_MS); await flush();
    documentMock.visibilityState = 'visible'; visibility(); await flush(); expect(check).toHaveBeenCalledTimes(2);
  });

  it('does not start when disabled or in Capacitor', () => {
    jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true); setup(); events.next(VERSION_READY); stable.next(true);
    expect(service.notice()).toBeNull(); expect(check).not.toHaveBeenCalled(); expect(documentMock.addEventListener).not.toHaveBeenCalled();
  });

  it('does not start when the service worker is disabled', () => {
    setup(false); events.next(VERSION_READY); stable.next(true); expect(service.notice()).toBeNull(); expect(check).not.toHaveBeenCalled();
  });

  it('ignores late ready and check outcomes after destruction', async () => {
    let resolve!: () => void; setup(true, new Promise<void>((done) => { resolve = done; })); stable.next(true); await flush();
    service.ngOnDestroy(); resolve(); await flush(); events.next(VERSION_READY);
    expect(check).not.toHaveBeenCalled(); expect(service.notice()).toBeNull(); expect(documentMock.removeEventListener).toHaveBeenCalled();
    const defaultView = documentMock.defaultView as { removeEventListener: jest.Mock };
    expect(defaultView.removeEventListener).toHaveBeenCalledWith('online', expect.any(Function));
  });

  it('defers the initial check until the browser is back online', async () => {
    setup(true, Promise.resolve(), false);
    stable.next(true); await flush();
    jest.advanceTimersByTime(INITIAL_UPDATE_CHECK_FALLBACK_MS); await flush();
    expect(check).not.toHaveBeenCalled();

    setOnline(true);
    online();
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('does not check on visibility or periodic ticks while offline', async () => {
    setup();
    setOnline(false);
    documentMock.visibilityState = 'visible';
    visibility(); await flush();
    jest.advanceTimersByTime(PERIODIC_UPDATE_CHECK_MS * 2); await flush();
    expect(check).not.toHaveBeenCalled();
  });

  it('does not raise the check-error notice for a failure that happened while offline', async () => {
    let reject!: (error: Error) => void;
    setup(); check.mockReturnValueOnce(new Promise<boolean>((_, fail) => { reject = fail; }));
    stable.next(true); await flush();
    jest.advanceTimersByTime(SERVICE_WORKER_READY_TIMEOUT_MS); await flush();
    expect(check).toHaveBeenCalledTimes(1);

    setOnline(false);
    reject(new Error('offline')); await flush();
    expect(service.notice()).toBeNull();
  });

  it('does not check for updates while the tab is hidden', async () => {
    setup();
    documentMock.visibilityState = 'hidden';
    stable.next(true); await flush();
    jest.advanceTimersByTime(INITIAL_UPDATE_CHECK_FALLBACK_MS); await flush();
    jest.advanceTimersByTime(PERIODIC_UPDATE_CHECK_MS * 2); await flush();
    expect(check).not.toHaveBeenCalled();

    documentMock.visibilityState = 'visible';
    visibility(); await flush();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('clears a stale check-error notice and retries when the browser reconnects', async () => {
    setup();
    check.mockRejectedValueOnce(new Error('offline'));
    stable.next(true); await flush();
    expect(service.notice()).toBe('check-error');
    check.mockResolvedValue(false);

    setOnline(false);
    documentMock.visibilityState = 'visible';
    visibility(); await flush();
    jest.advanceTimersByTime(PERIODIC_UPDATE_CHECK_MS); await flush();
    expect(check).toHaveBeenCalledTimes(1);

    setOnline(true);
    online(); await flush();
    expect(check).toHaveBeenCalledTimes(2);
    expect(service.notice()).toBeNull();
  });
});
