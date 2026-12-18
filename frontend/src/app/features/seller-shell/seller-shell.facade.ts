import { DOCUMENT } from '@angular/common';
import { HttpContext } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { EMPTY, Subject, Subscription, catchError, defer, finalize, firstValueFrom, map, of, switchMap, takeUntil, timeout } from 'rxjs';
import { SKIP_GLOBAL_ERROR_TOAST, SKIP_SERVER_ACCESS_OVERLAY } from '../../core/interceptors/server-access.context';
import { AuthService } from '../../core/services/auth.service';
import { SellerNotificationService } from '../../core/services/seller-notification.service';
import { SignalRService } from '../../core/services/signalr.service';
import { StoreService } from '../../core/services/store.service';
import { AdminStoreSessionService } from '../../core/services/admin-store-session.service';
import { NotificationType, SellerInboxItemEvent, SellerInboxItemKind, SellerNotification, SellerNotificationSource } from '../../shared/models/seller-notification.model';
import { StoreResponse } from '../../shared/models/store.model';
import { SellerPrintingService } from '../seller-printing/seller-printing.service';
import { OrderSoundAlertService } from './order-sound-alert.service';

export interface OrderActivityPulse {
  id: string;
  orderId?: string;
  source: 'new-order' | 'manual-status-change';
}

/**
 * The shell must never keep its loading state forever because a bootstrap read never
 * settles. The real-time channel is started independently, so a timed-out read can still
 * be retried by reloading the panel.
 */
const PANEL_BOOTSTRAP_TIMEOUT_MS = 15_000;

/**
 * How often the shell asks whether the paired Android agent is still polling. Two minutes of silence
 * already means "offline" server-side, so a shorter interval only re-reads the same answer; this is
 * frequent enough that a seller notices the phone died while orders keep arriving.
 */
const AGENT_STATUS_POLL_MS = 90_000;

@Injectable({ providedIn: 'root' })
export class SellerShellFacade {
  private readonly storeService = inject(StoreService);
  private readonly signalR = inject(SignalRService);
  private readonly notificationsApi = inject(SellerNotificationService);
  private readonly sound = inject(OrderSoundAlertService);
  private readonly printing = inject(SellerPrintingService);
  private readonly adminStoreSession = inject(AdminStoreSessionService);
  private readonly auth = inject(AuthService);
  private readonly document = inject(DOCUMENT);

  /**
   * Delegated administrator mode. Notifications, the seller hub and printing belong to the seller
   * identity and must never be started for the administrator (the server rejects them). Orders are
   * refreshed by navigation/reload while the context is active.
   */
  readonly isAdminDelegated = computed(() => this.adminStoreSession.isAdminMode());

  readonly store = signal<StoreResponse | null>(null);
  private readonly changingStoreOperation = signal(false);
  private readonly sessionEnded = new Subject<void>();
  readonly storeOperationPending = this.changingStoreOperation.asReadonly();
  readonly notifications = signal<SellerNotification[]>([]);
  readonly unreadCount = signal(0);
  readonly ordersCount = signal(0);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly newOrderPulse = signal<SellerNotification | null>(null);
  readonly orderActivityPulse = signal<OrderActivityPulse | null>(null);
  readonly soundEnabled = this.sound.enabled;
  readonly soundNeedsActivation = this.sound.needsActivation;
  readonly realtimeConnected = this.signalR.isSellerConnected;
  readonly storeName = computed(() => this.store()?.name ?? 'Minha loja');

  /**
   * Automatic printing is on but nothing is reaching the paper. Two transports can fail silently:
   * the Bluetooth printer this browser talks to directly, and the paired Android phone that claims
   * the server queue — if that phone dies, orders keep being accepted and never leave the screen.
   * This is the one place the rule lives, so every seller screen warns the same way.
   */
  readonly printerWarning = computed(() => {
    const cfg = this.printing.config();
    if (!cfg.autoPrint) return null;

    const agentOwnsQueue = cfg.deliveryMode === 'server-agent';

    // The Bluetooth state below is this browser's own bond with the printer. With the store on the
    // server-agent channel that bond is irrelevant — the phone does the printing, over Bluetooth or
    // Wi-Fi — and reading it would report "printer disconnected" while the phone prints normally.
    if (!agentOwnsQueue
      && cfg.connectionType === 'android-bluetooth'
      && this.printing.bluetoothState().status !== 'connected') {
      return 'Impressão automática ligada, mas a impressora não está conectada.';
    }

    const agent = this.printing.agentStatus();
    if (agentOwnsQueue && agent?.paired && !agent.isOnline) {
      return 'Impressão automática ligada, mas o celular da impressão está fora. Os pedidos não estão saindo no papel.';
    }

    return null;
  });

  private initialized = false;
  private initVersion = 0;
  private storeRevision = 0;
  private bootstrapping = false;
  private connectivityWatchStarted = false;
  private statusRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private realtimeRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private agentStatusTimer: ReturnType<typeof setTimeout> | null = null;
  private sellerNotificationListener?: (notification: SellerNotification) => void;
  private sellerInboxListener?: (item: SellerInboxItemEvent) => void;
  private sellerStateUnsubscribe?: () => void;
  private tokenSubscription?: Subscription;

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    // Connectivity listeners are attached before bootstrap so a tab opened hidden or offline can
    // still detect the moment it becomes visible and online again.
    this.startConnectivityWatch();
    await this.bootstrap();
  }

  private async bootstrap(): Promise<void> {
    if (!this.isTabVisible() || !this.isOnline() || this.bootstrapping) return;
    this.bootstrapping = true;
    const currentVersion = ++this.initVersion;
    const storeRevision = this.storeRevision;
    const context = new HttpContext().set(SKIP_GLOBAL_ERROR_TOAST, true);
    this.loading.set(true);
    this.error.set(null);

    try {
      // Delegated administrator: `my-store` already resolved the context store. Seller
      // notifications, SignalR and printing are never started, so the seller path below is not
      // entered at all (calling them would produce 403 and break the loading).
      if (this.isAdminDelegated()) {
        const delegatedStore = await firstValueFrom(
          this.storeService.getMyStore(context).pipe(timeout(PANEL_BOOTSTRAP_TIMEOUT_MS)),
        );
        if (currentVersion === this.initVersion && storeRevision === this.storeRevision) {
          this.mergeStore(delegatedStore);
        }
        return;
      }

      // The notification list is an optimization; a failure there must never disable the
      // real-time channel that actually delivers new orders.
      const [storeResult, notificationsResult] = await Promise.allSettled([
        firstValueFrom(this.storeService.getMyStore(context).pipe(timeout(PANEL_BOOTSTRAP_TIMEOUT_MS))),
        firstValueFrom(this.notificationsApi.list(context).pipe(timeout(PANEL_BOOTSTRAP_TIMEOUT_MS))),
      ]);
      if (currentVersion !== this.initVersion) return;

      if (storeRevision === this.storeRevision) {
        if (storeResult.status === 'fulfilled') {
          this.mergeStore(storeResult.value);
        } else {
          this.error.set('Nao foi possivel carregar o painel do lojista.');
        }
      }

      if (notificationsResult.status === 'fulfilled') {
        this.notifications.set(notificationsResult.value.items);
        this.unreadCount.set(notificationsResult.value.unreadCount);
      }

      // Register the listener before starting the connection so events delivered during the
      // handshake are never lost, and start the hub without blocking the shell loading state.
      this.registerSellerNotificationListener();
      this.subscribeToSellerState(currentVersion);
      void this.startRealtime(currentVersion);
      this.startAgentStatusWatch(currentVersion);
    } catch {
      if (currentVersion === this.initVersion) {
        this.error.set('Nao foi possivel carregar o painel do lojista.');
      }
    } finally {
      if (currentVersion === this.initVersion) {
        this.bootstrapping = false;
        this.loading.set(false);
      }
    }
  }

  private registerSellerNotificationListener(): void {
    if (this.sellerNotificationListener) return;
    this.sellerNotificationListener = (notification: SellerNotification) => {
      this.handleSellerNotification(notification);
    };
    this.signalR.onSellerEvent('ReceiveSellerNotification', this.sellerNotificationListener);

    // Billing notices and platform announcements travel on their own event. The live payload names
    // its origin through `kind`, so the facade derives the `source` the bell labels items with.
    this.sellerInboxListener = (item: SellerInboxItemEvent) => {
      this.handleSellerInboxItem(item);
    };
    this.signalR.onSellerEvent('ReceiveSellerInboxItem', this.sellerInboxListener);
  }

  private subscribeToSellerState(version: number): void {
    if (this.sellerStateUnsubscribe) return;
    this.sellerStateUnsubscribe = this.signalR.onSellerStateChange((connected) => {
      if (!this.initialized || version !== this.initVersion || this.isAdminDelegated()) return;
      if (connected) {
        this.clearRealtimeRetry();
        return;
      }
      this.scheduleRealtimeRetry(version);
    });
  }

  private async startRealtime(version: number): Promise<void> {
    if (!this.initialized || version !== this.initVersion || this.isAdminDelegated()) return;
    if (!this.canRunBackground()) return;
    this.clearRealtimeRetry();
    try {
      await this.signalR.startSellerHub();
    } catch {
      if (!this.initialized || version !== this.initVersion || this.isAdminDelegated()) return;
      this.scheduleRealtimeRetry(version);
    }
  }

  private scheduleRealtimeRetry(version: number): void {
    if (this.realtimeRetryTimer) return;
    if (!this.canRunBackground()) return;
    this.realtimeRetryTimer = setTimeout(() => {
      this.realtimeRetryTimer = null;
      if (!this.initialized || version !== this.initVersion || this.isAdminDelegated()) return;
      if (this.signalR.isSellerConnected()) return;
      void this.startRealtime(version);
    }, 10_000);
  }

  private clearRealtimeRetry(): void {
    if (this.realtimeRetryTimer) {
      clearTimeout(this.realtimeRetryTimer);
      this.realtimeRetryTimer = null;
    }
  }

  /**
   * Keeps `printerWarning` honest for the server-agent transport: the answering side is the phone,
   * so the only way to know it is alive is to ask the backend on an interval. A hidden tab stops
   * asking — the seller is not looking at the warning anyway — and comes back with a fresh read the
   * moment the board is on screen again.
   */
  private startAgentStatusWatch(version: number): void {
    this.startConnectivityWatch();
    if (!this.tokenSubscription) {
      // A renewed seller token is a usable credential again; if the hub dropped while the
      // previous token was no longer accepted, this is the first moment it can be restarted.
      this.tokenSubscription = this.auth.token$?.subscribe(() => {
        if (!this.initialized || this.isAdminDelegated()) return;
        if (!this.canRunBackground() || this.signalR.isSellerConnected()) return;
        void this.startRealtime(this.initVersion);
      });
    }
    if (this.canRunBackground()) {
      void this.refreshAgentStatus();
    }
    this.scheduleAgentStatusRefresh(version);
  }

  private isOnline(): boolean {
    return this.document.defaultView?.navigator?.onLine !== false;
  }

  private isTabVisible(): boolean {
    return this.document.visibilityState !== 'hidden';
  }

  private canRunBackground(): boolean {
    return this.isTabVisible() && this.isOnline() && this.auth.hasUsableSellerToken();
  }

  private readonly onOnline = (): void => {
    if (!this.initialized) return;
    if (this.isAdminDelegated()) {
      if (this.store() === null) void this.bootstrap();
      return;
    }
    this.resumeAfterConnectivity();
  };

  private readonly onOffline = (): void => {
    if (!this.initialized || this.isAdminDelegated()) return;
    this.suspendBackgroundWork();
  };

  private readonly onVisibilityChange = (): void => {
    if (!this.initialized || !this.isTabVisible()) return;
    if (this.isAdminDelegated()) {
      if (this.store() === null) void this.bootstrap();
      return;
    }
    this.resumeAfterConnectivity();
  };

  private startConnectivityWatch(): void {
    if (this.connectivityWatchStarted) return;
    this.connectivityWatchStarted = true;
    this.document.addEventListener('visibilitychange', this.onVisibilityChange);
    const view = this.document.defaultView;
    view?.addEventListener?.('online', this.onOnline);
    view?.addEventListener?.('offline', this.onOffline);
  }

  /**
   * A tab that slept or lost the network wakes up with timers that fired against a dead socket and,
   * possibly, a token the server no longer accepts. Nothing is retried blindly: an expired token is
   * probed through one store read, which renews it silently on 401 (or ends the session cleanly),
   * and the remaining work only restarts once the connection and a usable token are both back.
   */
  private resumeAfterConnectivity(): void {
    if (!this.initialized || this.isAdminDelegated() || !this.isTabVisible() || !this.isOnline()) return;
    if (this.store() === null) {
      void this.bootstrap();
      return;
    }
    if (this.auth.isSellerTokenExpired()) {
      this.refreshStoreStatus(true);
      return;
    }
    this.resumeBackgroundWork();
  }

  private resumeBackgroundWork(skipStoreRefresh = false): void {
    if (!this.initialized || this.isAdminDelegated() || !this.canRunBackground()) return;
    if (!skipStoreRefresh) this.refreshStoreStatus();
    void this.refreshAgentStatus();
    this.scheduleAgentStatusRefresh(this.initVersion);
    if (!this.signalR.isSellerConnected()) {
      void this.startRealtime(this.initVersion);
    } else {
      this.clearRealtimeRetry();
    }
  }

  private suspendBackgroundWork(): void {
    this.clearStatusRefreshTimer();
    this.clearRealtimeRetry();
    this.clearAgentStatusTimer();
  }

  private async refreshAgentStatus(): Promise<void> {
    if (!this.initialized || this.isAdminDelegated()) return;
    if (!this.canRunBackground()) return;
    if (this.document.visibilityState === 'hidden') return;
    // Nothing on this screen can warn about the phone when the store prints from the dashboard, so
    // asking every 90 s would only keep a request nobody reads on the wire.
    if (this.printing.config().deliveryMode !== 'server-agent') return;
    await this.printing.loadAgentStatus();
  }

  private scheduleAgentStatusRefresh(version: number): void {
    this.clearAgentStatusTimer();
    if (!this.canRunBackground()) return;
    this.agentStatusTimer = setTimeout(() => {
      this.agentStatusTimer = null;
      if (!this.initialized || version !== this.initVersion || this.isAdminDelegated()) return;
      void this.refreshAgentStatus().finally(() => {
        if (!this.initialized || version !== this.initVersion || this.isAdminDelegated()) return;
        this.scheduleAgentStatusRefresh(version);
      });
    }, AGENT_STATUS_POLL_MS);
  }

  private clearAgentStatusTimer(): void {
    if (!this.agentStatusTimer) return;
    clearTimeout(this.agentStatusTimer);
    this.agentStatusTimer = null;
  }

  private stopAgentStatusWatch(): void {
    this.document.removeEventListener('visibilitychange', this.onVisibilityChange);
    const view = this.document.defaultView;
    view?.removeEventListener?.('online', this.onOnline);
    view?.removeEventListener?.('offline', this.onOffline);
    this.connectivityWatchStarted = false;
    this.clearAgentStatusTimer();
  }

  loadStoreForSettings() {
    return defer(() => {
      const revision = this.storeRevision;
      return this.storeService.getMyStore().pipe(
        takeUntil(this.sessionEnded),
        switchMap((loaded) => {
          if (revision === this.storeRevision) {
            this.mergeStore(loaded);
            return of(loaded);
          }
          // A newer snapshot arrived while the settings page was loading.
          const current = this.store();
          return current?.id === loaded.id ? of(current) : EMPTY;
        }),
      );
    });
  }

  mergeStore(store: StoreResponse): void {
    this.storeRevision++;
    this.store.set(store);
    this.scheduleStoreStatusRefresh(store);
    this.printing.setStoreName(store.name);
    if (store.logoUrl && !this.isAdminDelegated()) this.printing.setLogoUrl(store.logoUrl);
  }

  changeStoreOperation(storeId: string, open: boolean) {
    // Keep the lock across child-route changes, but discard replies when the shell session ends.
    return defer(() => {
      const current = this.store();
      if (current?.id !== storeId || this.isAdminDelegated() || this.storeOperationPending()) return EMPTY;
      this.changingStoreOperation.set(true);
      const context = new HttpContext().set(SKIP_GLOBAL_ERROR_TOAST, true);
      const isCurrentStore = () => this.store()?.id === storeId && !this.isAdminDelegated();

      return this.storeService.updateStoreStatus(storeId, open).pipe(
        switchMap(({ isOpen }) => isCurrentStore() ? this.storeService.getMyStore(context).pipe(
          timeout(PANEL_BOOTSTRAP_TIMEOUT_MS),
          map((latest) => ({ latest: latest.id === storeId ? latest : null, isOpen })),
          catchError(() => of({ latest: null, isOpen })),
        ) : EMPTY),
        switchMap(({ latest, isOpen }) => {
          const store = this.store();
          if (store?.id !== storeId || this.isAdminDelegated()) return EMPTY;
          const confirmed = latest ?? { ...store, isOpen, isOpenNow: undefined, nextStatusChangeAt: undefined };
          this.mergeStore(confirmed);
          return of({ confirmed, isOpen, availabilityConfirmed: latest !== null });
        }),
        takeUntil(this.sessionEnded),
        finalize(() => this.changingStoreOperation.set(false)),
      );
    });
  }

  async enableSound(): Promise<void> {
    await this.sound.enable();
  }

  disableSound(): void {
    this.sound.disable();
  }

  notifyOrderChanged(orderId: string): void {
    this.orderActivityPulse.set({
      id: `manual-${orderId}-${Date.now()}`,
      orderId,
      source: 'manual-status-change',
    });
  }

  reset(): void {
    this.sessionEnded.next();
    // Unsubscribe before stopping the hub so the teardown notification cannot schedule a
    // retry against the session that is being discarded.
    if (this.sellerStateUnsubscribe) {
      this.sellerStateUnsubscribe();
      this.sellerStateUnsubscribe = undefined;
    }
    if (this.tokenSubscription) {
      this.tokenSubscription.unsubscribe();
      this.tokenSubscription = undefined;
    }
    this.clearRealtimeRetry();
    this.stopAgentStatusWatch();
    if (this.sellerNotificationListener) {
      this.signalR.removeSellerListener('ReceiveSellerNotification', this.sellerNotificationListener);
      this.sellerNotificationListener = undefined;
    }
    if (this.sellerInboxListener) {
      this.signalR.removeSellerListener('ReceiveSellerInboxItem', this.sellerInboxListener);
      this.sellerInboxListener = undefined;
    }
    this.signalR.stopSellerHub();
    this.clearStatusRefreshTimer();
    this.initVersion++;
    this.bootstrapping = false;
    this.initialized = false;
    this.store.set(null);
    this.notifications.set([]);
    this.unreadCount.set(0);
    this.ordersCount.set(0);
    this.loading.set(false);
    this.error.set(null);
    this.newOrderPulse.set(null);
    this.orderActivityPulse.set(null);
  }

  private scheduleStoreStatusRefresh(store: StoreResponse): void {
    this.clearStatusRefreshTimer();
    if (!this.isTabVisible() || !this.isOnline()) return;
    if (!store.nextStatusChangeAt) return;

    const changeAt = new Date(store.nextStatusChangeAt).getTime();
    if (Number.isNaN(changeAt)) return;

    const delay = Math.min(Math.max(changeAt - Date.now() + 1000, 1000), 30_000);
    this.statusRefreshTimer = setTimeout(() => this.refreshStoreStatus(), delay);
  }

  private refreshStoreStatus(resumeAfterSuccess = false): void {
    this.clearStatusRefreshTimer();
    if (!this.isTabVisible() || !this.isOnline()) return;
    const revision = this.storeRevision;
    const context = new HttpContext()
      .set(SKIP_SERVER_ACCESS_OVERLAY, true)
      .set(SKIP_GLOBAL_ERROR_TOAST, true);
    this.storeService.getMyStore(context).pipe(takeUntil(this.sessionEnded)).subscribe({
      next: (store) => {
        if (revision === this.storeRevision) {
          this.mergeStore(store);
          // The probe read already merged a fresh store snapshot (and scheduled its next status
          // change); resuming with another read would duplicate the request.
          if (resumeAfterSuccess) this.resumeBackgroundWork(true);
        }
      },
      error: () => {
        if (revision === this.storeRevision && this.isTabVisible() && this.isOnline()) {
          this.clearStatusRefreshTimer();
          this.statusRefreshTimer = setTimeout(() => this.refreshStoreStatus(resumeAfterSuccess), 30_000);
        }
      },
    });
  }

  private clearStatusRefreshTimer(): void {
    if (this.statusRefreshTimer) {
      clearTimeout(this.statusRefreshTimer);
      this.statusRefreshTimer = null;
    }
  }

  /**
   * Marks one item as read. The badge drops immediately — a read receipt is not worth waiting a
   * round trip for — and a failed request puts the item back so the count never lies.
   */
  markAsRead(notificationId: string): void {
    const current = this.notifications().find((item) => item.id === notificationId);
    if (!current || current.isRead) return;

    this.applyReadState(notificationId);
    this.notificationsApi.markAsRead(notificationId).subscribe({
      error: () => this.restoreUnreadState(notificationId),
    });
  }

  /**
   * Clears the whole bell in one request. The badge is the authority on whether anything is unread
   * — it can count notices older than the loaded page — so the request fires whenever it is above
   * zero. The list is reloaded afterwards: only the server knows which items the page did not show.
   */
  markAllAsRead(): void {
    if (this.unreadCount() <= 0) return;

    this.notificationsApi.markAllAsRead().subscribe({
      next: () => {
        this.unreadCount.set(0);
        this.refreshNotifications();
      },
      error: () => this.refreshNotifications(),
    });
  }

  /** Re-reads the bell from the server; a failure keeps whatever state the screen already shows. */
  private refreshNotifications(): void {
    this.notificationsApi.list().subscribe({
      next: (page) => {
        this.notifications.set(page.items);
        this.unreadCount.set(page.unreadCount);
      },
      error: () => undefined,
    });
  }

  private applyReadState(notificationId: string): void {
    this.notifications.update((items) => items.map((item) => (
      item.id === notificationId ? { ...item, isRead: true } : item
    )));
    this.unreadCount.update((count) => Math.max(count - 1, 0));
  }

  private restoreUnreadState(notificationId: string): void {
    const item = this.notifications().find((entry) => entry.id === notificationId);
    if (!item || !item.isRead) return;

    this.notifications.update((items) => items.map((entry) => (
      entry.id === notificationId ? { ...entry, isRead: false } : entry
    )));
    this.unreadCount.update((count) => count + 1);
  }

  private handleSellerNotification(notification: SellerNotification): void {
    const existing = this.notifications().find((item) => item.id === notification.id);
    this.notifications.update((items) => [notification, ...items.filter((item) => item.id !== notification.id)]);
    if (!notification.isRead && !existing) this.unreadCount.update((count) => count + 1);

    if (notification.type === NotificationType.NewOrder) {
      this.newOrderPulse.set(notification);
      this.orderActivityPulse.set({
        id: `new-${notification.id}`,
        orderId: notification.orderId ?? undefined,
        source: 'new-order',
      });
      void this.sound.playNewOrder();
    }
  }

  private handleSellerInboxItem(item: SellerInboxItemEvent): void {
    this.handleSellerNotification({
      id: item.id,
      orderId: null,
      source: item.kind === SellerInboxItemKind.Billing
        ? SellerNotificationSource.Billing
        : SellerNotificationSource.Announcement,
      type: null,
      title: item.title,
      message: item.message,
      linkUrl: item.linkUrl ?? null,
      isRead: item.isRead,
      createdAtUtc: item.createdAtUtc,
    });
  }
}
