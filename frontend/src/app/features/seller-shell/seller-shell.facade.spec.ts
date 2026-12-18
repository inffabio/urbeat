import { TestBed } from '@angular/core/testing';
import { SKIP_GLOBAL_ERROR_TOAST, SKIP_SERVER_ACCESS_OVERLAY } from '../../core/interceptors/server-access.context';
import { signal } from '@angular/core';
import { EMPTY, of, Subject, throwError } from 'rxjs';
import { SellerNotificationService } from '../../core/services/seller-notification.service';
import { AuthService } from '../../core/services/auth.service';
import { SignalRService } from '../../core/services/signalr.service';
import { StoreService } from '../../core/services/store.service';
import { AdminStoreSessionService } from '../../core/services/admin-store-session.service';
import {
  NotificationType,
  SellerInboxItemEvent,
  SellerInboxItemKind,
  SellerNotification,
  SellerNotificationSource,
} from '../../shared/models/seller-notification.model';
import { SellerPrintingService } from '../seller-printing/seller-printing.service';
import { OrderSoundAlertService } from './order-sound-alert.service';
import { SellerShellFacade } from './seller-shell.facade';

describe('SellerShellFacade', () => {
  let facade: SellerShellFacade;
  let storeServiceMock: { getMyStore: jest.Mock };
  let notificationServiceMock: { list: jest.Mock; markAsRead: jest.Mock; markAllAsRead: jest.Mock };
  let signalRServiceMock: {
    startSellerHub: jest.Mock;
    stopSellerHub: jest.Mock;
    onSellerEvent: jest.Mock;
    removeSellerListener: jest.Mock;
    onSellerStateChange: jest.Mock;
    isSellerConnected: jest.Mock;
  };
  let soundServiceMock: { enabled: any; needsActivation: any; playNewOrder: jest.Mock; enable: jest.Mock; disable: jest.Mock };
  let printingServiceMock: {
    autoPrintOrder: jest.Mock;
    config: jest.Mock;
    bluetoothState: jest.Mock;
    agentStatus: any;
    loadAgentStatus: jest.Mock;
  };
  let adminSessionMock: { session: jest.Mock; isAdminMode: jest.Mock };
  let sellerTokenUpdates: Subject<string | null>;
  let authServiceMock: {
    getToken: jest.Mock;
    token: any;
    token$: any;
    hasUsableSellerToken: jest.Mock;
    isSellerTokenExpired: jest.Mock;
    refreshSellerToken: jest.Mock;
    refreshToken: jest.Mock;
    logout: jest.Mock;
  };

  beforeEach(() => {
    storeServiceMock = { getMyStore: jest.fn() };
    notificationServiceMock = { list: jest.fn(), markAsRead: jest.fn(), markAllAsRead: jest.fn() };
    signalRServiceMock = {
      startSellerHub: jest.fn().mockResolvedValue(undefined),
      stopSellerHub: jest.fn(),
      onSellerEvent: jest.fn(),
      removeSellerListener: jest.fn(),
      onSellerStateChange: jest.fn(() => jest.fn()),
      isSellerConnected: jest.fn(() => false),
    };
    soundServiceMock = {
      enabled: jest.fn(() => true),
      needsActivation: jest.fn(() => false),
      playNewOrder: jest.fn().mockResolvedValue(true),
      enable: jest.fn().mockResolvedValue(true),
      disable: jest.fn(),
    };
    printingServiceMock = {
      autoPrintOrder: jest.fn().mockResolvedValue(undefined),
      config: jest.fn(() => ({ autoPrint: true })),
      bluetoothState: jest.fn(() => ({ status: 'disconnected' })),
      agentStatus: signal(null),
      loadAgentStatus: jest.fn().mockResolvedValue(undefined),
      setLogoUrl: jest.fn(),
      setStoreName: jest.fn(),
    };
    adminSessionMock = { session: jest.fn(() => null), isAdminMode: jest.fn(() => false) };
    const sellerToken = signal('seller-token');
    sellerTokenUpdates = new Subject<string | null>();
    authServiceMock = {
      getToken: jest.fn(() => sellerToken()),
      token: sellerToken,
      token$: sellerTokenUpdates.asObservable(),
      hasUsableSellerToken: jest.fn(() => true),
      isSellerTokenExpired: jest.fn(() => false),
      refreshSellerToken: jest.fn(),
      refreshToken: jest.fn(),
      logout: jest.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        SellerShellFacade,
        { provide: StoreService, useValue: storeServiceMock },
        { provide: SellerNotificationService, useValue: notificationServiceMock },
        { provide: SignalRService, useValue: signalRServiceMock },
        { provide: OrderSoundAlertService, useValue: soundServiceMock },
        { provide: SellerPrintingService, useValue: printingServiceMock },
        { provide: AdminStoreSessionService, useValue: adminSessionMock },
        { provide: AuthService, useValue: authServiceMock },
      ],
    });

    facade = TestBed.inject(SellerShellFacade);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should start seller hub and play sound when a NewOrder notification arrives', async () => {    let sellerCallback: ((notification: SellerNotification) => void) | undefined;
    signalRServiceMock.onSellerEvent.mockImplementation(
      (eventName: string, cb: (notification: SellerNotification) => void) => {
        if (eventName === 'ReceiveSellerNotification') sellerCallback = cb;
      },
    );
    storeServiceMock.getMyStore.mockReturnValue(
      of({
        id: 'store1',
        ownerUserId: 'owner1',
        name: 'Loja Teste',
        slug: 'loja-teste',
        phoneNumber: '11999999999',
        cuisineType: 'Pizzaria',
        isOpen: true,
        isSubscriptionBlocked: false,
        supportsDelivery: true,
        supportsPickup: false,
        minimumOrderValue: 20,
        deliveryAreas: [],
        averageRating: 0,
        totalReviews: 0,
      }),
    );
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

    await facade.init();
    sellerCallback?.({
      id: 'n1',
      orderId: 'o1',
      type: NotificationType.NewOrder,
      title: 'Novo pedido recebido',
      message: 'Pedido #123',
      isRead: false,
      createdAtUtc: '2026-07-29T10:00:00Z',
    });

    expect(signalRServiceMock.startSellerHub).toHaveBeenCalled();
    expect(soundServiceMock.playNewOrder).toHaveBeenCalled();
    expect(printingServiceMock.autoPrintOrder).not.toHaveBeenCalled();
    expect(facade.unreadCount()).toBe(1);
    expect(facade.newOrderPulse()?.orderId).toBe('o1');
  });

  it('should not increment unread count twice for the same unread notification', async () => {
    let sellerCallback: ((notification: SellerNotification) => void) | undefined;
    signalRServiceMock.onSellerEvent.mockImplementation(
      (eventName: string, cb: (notification: SellerNotification) => void) => {
        if (eventName === 'ReceiveSellerNotification') sellerCallback = cb;
      },
    );
    storeServiceMock.getMyStore.mockReturnValue(
      of({
        id: 'store1',
        ownerUserId: 'owner1',
        name: 'Loja Teste',
        slug: 'loja-teste',
        phoneNumber: '11999999999',
        cuisineType: 'Pizzaria',
        isOpen: true,
        isSubscriptionBlocked: false,
        supportsDelivery: true,
        supportsPickup: false,
        minimumOrderValue: 20,
        deliveryAreas: [],
        averageRating: 0,
        totalReviews: 0,
      }),
    );
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));
    const notification: SellerNotification = {
      id: 'n1',
      orderId: 'o1',
      type: NotificationType.NewOrder,
      title: 'Novo pedido recebido',
      message: 'Pedido #123',
      isRead: false,
      createdAtUtc: '2026-07-29T10:00:00Z',
    };

    await facade.init();
    sellerCallback?.(notification);
    sellerCallback?.(notification);

    expect(facade.unreadCount()).toBe(1);
    expect(facade.notifications()).toHaveLength(1);
  });

  it('should expose an order activity pulse for manual order status changes', () => {
    facade.notifyOrderChanged('order1');

    expect(facade.orderActivityPulse()?.orderId).toBe('order1');
    expect(facade.orderActivityPulse()?.source).toBe('manual-status-change');
  });

  it('should clear seller state and stop hub on reset', async () => {
    storeServiceMock.getMyStore.mockReturnValue(
      of({
        id: 'store1',
        ownerUserId: 'owner1',
        name: 'Loja Teste',
        slug: 'loja-teste',
        phoneNumber: '11999999999',
        cuisineType: 'Pizzaria',
        isOpen: true,
        isSubscriptionBlocked: false,
        supportsDelivery: true,
        supportsPickup: false,
        minimumOrderValue: 20,
        deliveryAreas: [],
        averageRating: 0,
        totalReviews: 0,
      }),
    );
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 1, items: [] }));

    await facade.init();
    facade.reset();

    expect(signalRServiceMock.stopSellerHub).toHaveBeenCalled();
    expect(facade.store()).toBeNull();
    expect(facade.notifications()).toEqual([]);
    expect(facade.unreadCount()).toBe(0);
    expect(facade.orderActivityPulse()).toBeNull();
  });

  it('removes the registered seller notification listener on reset', async () => {
    let sellerCallback: ((notification: SellerNotification) => void) | undefined;
    signalRServiceMock.onSellerEvent.mockImplementation(
      (eventName: string, cb: (notification: SellerNotification) => void) => {
        if (eventName === 'ReceiveSellerNotification') sellerCallback = cb;
      },
    );
    storeServiceMock.getMyStore.mockReturnValue(
      of({
        id: 'store1',
        ownerUserId: 'owner1',
        name: 'Loja Teste',
        slug: 'loja-teste',
        phoneNumber: '11999999999',
        cuisineType: 'Pizzaria',
        isOpen: true,
        isSubscriptionBlocked: false,
        supportsDelivery: true,
        supportsPickup: false,
        minimumOrderValue: 20,
        deliveryAreas: [],
        averageRating: 0,
        totalReviews: 0,
      }),
    );
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

    await facade.init();
    expect(sellerCallback).toBeDefined();

    facade.reset();

    expect(signalRServiceMock.removeSellerListener).toHaveBeenCalledWith(
      'ReceiveSellerNotification',
      sellerCallback,
    );
  });

  it('does not register a duplicate notification listener after reinit', async () => {
    storeServiceMock.getMyStore.mockReturnValue(
      of({
        id: 'store1',
        ownerUserId: 'owner1',
        name: 'Loja Teste',
        slug: 'loja-teste',
        phoneNumber: '11999999999',
        cuisineType: 'Pizzaria',
        isOpen: true,
        isSubscriptionBlocked: false,
        supportsDelivery: true,
        supportsPickup: false,
        minimumOrderValue: 20,
        deliveryAreas: [],
        averageRating: 0,
        totalReviews: 0,
      }),
    );
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

    await facade.init();
    facade.reset();
    await facade.init();
    facade.reset();

    // One listener per real-time event (orders and the inbox), registered once per session.
    const registeredEvents = signalRServiceMock.onSellerEvent.mock.calls.map(([name]: [string]) => name);
    expect(registeredEvents).toEqual([
      'ReceiveSellerNotification',
      'ReceiveSellerInboxItem',
      'ReceiveSellerNotification',
      'ReceiveSellerInboxItem',
    ]);
    expect(signalRServiceMock.removeSellerListener).toHaveBeenCalledTimes(4);
  });

  it('does not block the application during an automatic store status refresh', () => {
    jest.useFakeTimers();
    storeServiceMock.getMyStore.mockReturnValue(EMPTY);
    facade.mergeStore({
      id: 'store1', isOpen: true, nextStatusChangeAt: new Date().toISOString(),
    } as Parameters<SellerShellFacade['mergeStore']>[0]);

    jest.advanceTimersByTime(1_000);

    const context = storeServiceMock.getMyStore.mock.calls[0][0];
    expect(context?.get(SKIP_SERVER_ACCESS_OVERLAY)).toBe(true);
  });

  it('keeps a newer status when an earlier scheduled read completes', () => {
    jest.useFakeTimers();
    const staleRead = new Subject<Parameters<SellerShellFacade['mergeStore']>[0]>();
    const active = {
      id: 'store1', isOpen: true, nextStatusChangeAt: new Date().toISOString(),
    } as Parameters<SellerShellFacade['mergeStore']>[0];
    const paused = { ...active, isOpen: false, nextStatusChangeAt: undefined };
    storeServiceMock.getMyStore.mockReturnValue(staleRead);
    facade.mergeStore(active);
    jest.advanceTimersByTime(1_000);
    expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);

    facade.mergeStore(paused);
    staleRead.next(active);
    staleRead.complete();
    expect(facade.store()).toEqual(paused);
    facade.reset();
  });

  it('does not apply an in-flight scheduled read after reset', () => {
    jest.useFakeTimers();
    const read = new Subject<Parameters<SellerShellFacade['mergeStore']>[0]>();
    const active = {
      id: 'store1', isOpen: true, nextStatusChangeAt: new Date().toISOString(),
    } as Parameters<SellerShellFacade['mergeStore']>[0];
    storeServiceMock.getMyStore.mockReturnValue(read);
    facade.mergeStore(active);
    jest.advanceTimersByTime(1_000);
    expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);

    facade.reset();
    read.next(active);
    read.complete();
    expect(facade.store()).toBeNull();
  });

  it('preserves a newer store snapshot while bootstrap is waiting for notifications', async () => {
    const active = { id: 'store1', name: 'Loja', isOpen: true } as Parameters<SellerShellFacade['mergeStore']>[0];
    const paused = { ...active, isOpen: false };
    const notifications = new Subject<{ items: SellerNotification[]; unreadCount: number }>();
    storeServiceMock.getMyStore.mockReturnValue(of(active));
    notificationServiceMock.list.mockReturnValue(notifications);
    const init = facade.init();

    facade.mergeStore(paused);
    notifications.next({ items: [], unreadCount: 0 });
    notifications.complete();
    await init;

    expect(facade.store()).toBe(paused);
    facade.reset();
  });

  it('should ignore pending init results after reset', async () => {
    const storeSubject = new Subject<any>();
    const notificationsSubject = new Subject<any>();
    storeServiceMock.getMyStore.mockReturnValue(storeSubject.asObservable());
    notificationServiceMock.list.mockReturnValue(notificationsSubject.asObservable());

    const initPromise = facade.init();
    facade.reset();
    storeSubject.next({
      id: 'store1',
      ownerUserId: 'owner1',
      name: 'Loja Teste',
      slug: 'loja-teste',
      phoneNumber: '11999999999',
      cuisineType: 'Pizzaria',
      isOpen: true,
      isSubscriptionBlocked: false,
      supportsDelivery: true,
      supportsPickup: false,
      minimumOrderValue: 20,
      deliveryAreas: [],
      averageRating: 0,
      totalReviews: 0,
    });
    storeSubject.complete();
    notificationsSubject.next({ unreadCount: 1, items: [] });
    notificationsSubject.complete();
    await initPromise;

    expect(facade.store()).toBeNull();
    expect(facade.unreadCount()).toBe(0);
    expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
  });

  it('should stop seller hub if reset happens while hub start is pending', async () => {
    let resolveHubStart: (() => void) | undefined;
    signalRServiceMock.startSellerHub.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveHubStart = resolve;
      }),
    );
    storeServiceMock.getMyStore.mockReturnValue(
      of({
        id: 'store1',
        ownerUserId: 'owner1',
        name: 'Loja Teste',
        slug: 'loja-teste',
        phoneNumber: '11999999999',
        cuisineType: 'Pizzaria',
        isOpen: true,
        isSubscriptionBlocked: false,
        supportsDelivery: true,
        supportsPickup: false,
        minimumOrderValue: 20,
        deliveryAreas: [],
        averageRating: 0,
        totalReviews: 0,
      }),
    );
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

    const initPromise = facade.init();
    await Promise.resolve();
    const registeredListener = signalRServiceMock.onSellerEvent.mock.calls
      .find(([name]: [string]) => name === 'ReceiveSellerNotification')?.[1];
    expect(registeredListener).toBeDefined();

    facade.reset();
    resolveHubStart?.();
    await initPromise;

    expect(signalRServiceMock.stopSellerHub).toHaveBeenCalledTimes(1);
    expect(signalRServiceMock.removeSellerListener).toHaveBeenCalledWith(
      'ReceiveSellerNotification',
      registeredListener,
    );
  });

  it('clears loading and registers real-time notifications even if the hub start never settles', async () => {
    signalRServiceMock.startSellerHub.mockReturnValue(new Promise<void>(() => undefined));
    storeServiceMock.getMyStore.mockReturnValue(of({
      id: 'store1',
      ownerUserId: 'owner1',
      name: 'Loja Teste',
      slug: 'loja-teste',
      phoneNumber: '11999999999',
      cuisineType: 'Pizzaria',
      isOpen: true,
      isSubscriptionBlocked: false,
      supportsDelivery: true,
      supportsPickup: false,
      minimumOrderValue: 20,
      deliveryAreas: [],
      averageRating: 0,
      totalReviews: 0,
    }));
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

    // If init waited for the hub, this would hang until the Jest test timeout.
    await facade.init();

    expect(facade.loading()).toBe(false);
    expect(signalRServiceMock.startSellerHub).toHaveBeenCalled();
    expect(signalRServiceMock.onSellerEvent).toHaveBeenCalledWith(
      'ReceiveSellerNotification',
      expect.any(Function),
    );
  });

  it('retries the seller hub after a realtime disconnect and releases the state subscription on reset', async () => {
    jest.useFakeTimers();
    let sellerStateCallback: ((connected: boolean) => void) | undefined;
    const unsubscribeSellerState = jest.fn();
    signalRServiceMock.onSellerStateChange.mockImplementation((callback: (connected: boolean) => void) => {
      sellerStateCallback = callback;
      return unsubscribeSellerState;
    });
    storeServiceMock.getMyStore.mockReturnValue(of({
      id: 'store1',
      ownerUserId: 'owner1',
      name: 'Loja Teste',
      slug: 'loja-teste',
      phoneNumber: '11999999999',
      cuisineType: 'Pizzaria',
      isOpen: true,
      isSubscriptionBlocked: false,
      supportsDelivery: true,
      supportsPickup: false,
      minimumOrderValue: 20,
      deliveryAreas: [],
      averageRating: 0,
      totalReviews: 0,
    }));
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

    await facade.init();
    expect(signalRServiceMock.startSellerHub).toHaveBeenCalledTimes(1);
    expect(sellerStateCallback).toBeDefined();

    sellerStateCallback!(false);
    jest.advanceTimersByTime(10_000);
    await Promise.resolve();

    expect(signalRServiceMock.startSellerHub).toHaveBeenCalledTimes(2);

    facade.reset();

    expect(unsubscribeSellerState).toHaveBeenCalledTimes(1);
  });

  it('finishes initialization when the store and notification requests complete empty', async () => {
    storeServiceMock.getMyStore.mockReturnValue(EMPTY);
    notificationServiceMock.list.mockReturnValue(EMPTY);

    await facade.init();

    expect(facade.loading()).toBe(false);
    expect(facade.error()).not.toBeNull();
    expect(signalRServiceMock.startSellerHub).toHaveBeenCalled();
    expect(signalRServiceMock.onSellerEvent).toHaveBeenCalledWith(
      'ReceiveSellerNotification',
      expect.any(Function),
    );
  });

  it('ends loading when a bootstrap read never emits', async () => {
    jest.useFakeTimers();
    storeServiceMock.getMyStore.mockReturnValue(new Subject().asObservable());
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

    const initPromise = facade.init();
    await Promise.resolve();
    jest.advanceTimersByTime(15_000);
    await initPromise;

    expect(facade.loading()).toBe(false);
    expect(facade.error()).not.toBeNull();
    expect(signalRServiceMock.startSellerHub).toHaveBeenCalled();
  });

  it('starts real-time notifications even when the notification list request fails', async () => {
    storeServiceMock.getMyStore.mockReturnValue(of({
      id: 'store1',
      ownerUserId: 'owner1',
      name: 'Loja Teste',
      slug: 'loja-teste',
      phoneNumber: '11999999999',
      cuisineType: 'Pizzaria',
      isOpen: true,
      isSubscriptionBlocked: false,
      supportsDelivery: true,
      supportsPickup: false,
      minimumOrderValue: 20,
      deliveryAreas: [],
      averageRating: 0,
      totalReviews: 0,
    }));
    notificationServiceMock.list.mockReturnValue(throwError(() => new Error('notifications down')));

    await facade.init();

    expect(signalRServiceMock.startSellerHub).toHaveBeenCalled();
    expect(signalRServiceMock.onSellerEvent).toHaveBeenCalledWith(
      'ReceiveSellerNotification',
      expect.any(Function),
    );
    expect(facade.loading()).toBe(false);
  });

  it('should not stop a newer seller hub when an old init finishes after reinit', async () => {
    let resolveOldHubStart: (() => void) | undefined;
    signalRServiceMock.startSellerHub
      .mockReturnValueOnce(
        new Promise<void>((resolve) => {
          resolveOldHubStart = resolve;
        }),
      )
      .mockResolvedValueOnce(undefined);
    storeServiceMock.getMyStore.mockReturnValue(
      of({
        id: 'store1',
        ownerUserId: 'owner1',
        name: 'Loja Teste',
        slug: 'loja-teste',
        phoneNumber: '11999999999',
        cuisineType: 'Pizzaria',
        isOpen: true,
        isSubscriptionBlocked: false,
        supportsDelivery: true,
        supportsPickup: false,
        minimumOrderValue: 20,
        deliveryAreas: [],
        averageRating: 0,
        totalReviews: 0,
      }),
    );
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

    const oldInitPromise = facade.init();
    await Promise.resolve();
    facade.reset();
    await facade.init();
    resolveOldHubStart?.();
    await oldInitPromise;

    expect(signalRServiceMock.stopSellerHub).toHaveBeenCalledTimes(1);
  });

  it('exposes the store response name beside the logo and falls back to Minha loja without a store', async () => {
    storeServiceMock.getMyStore.mockReturnValue(
      of({
        id: 'store1',
        ownerUserId: 'owner1',
        name: 'Loja do Contratante',
        slug: 'loja-do-contratante',
        phoneNumber: '11999999999',
        cuisineType: 'Pizzaria',
        isOpen: true,
        isSubscriptionBlocked: false,
        supportsDelivery: true,
        supportsPickup: false,
        minimumOrderValue: 20,
        deliveryAreas: [],
        averageRating: 0,
        totalReviews: 0,
      }),
    );
    notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

    await facade.init();

    expect(facade.storeName()).toBe('Loja do Contratante');

    facade.reset();

    expect(facade.storeName()).toBe('Minha loja');
  });

  it('merges a saved store response so storeName reflects the new name without a reinit', () => {
    facade.mergeStore({
      id: 'store1',
      ownerUserId: 'owner1',
      name: 'Loja Renomeada',
      slug: 'loja-renomeada',
      phoneNumber: '11999999999',
      cuisineType: 'Pizzaria',
      isOpen: true,
      isPublished: false,
      isSubscriptionBlocked: false,
      supportsDelivery: true,
      supportsPickup: false,
      minimumOrderValue: 20,
      deliveryAreas: [],
      averageRating: 0,
      totalReviews: 0,
    });

    expect(facade.store()?.id).toBe('store1');
    expect(facade.storeName()).toBe('Loja Renomeada');
    // The receipt header reads the store name, so every store write has to reach the printer config.
    expect(printingServiceMock.setStoreName).toHaveBeenCalledWith('Loja Renomeada');
    expect(storeServiceMock.getMyStore).not.toHaveBeenCalled();
  });

  it('loads the context store without starting seller notifications, hub or printing in admin mode', async () => {
    adminSessionMock.session.mockReturnValue({
      token: 'opaque-token',
      contextId: 'context-1',
      storeId: 'store1',
      storeName: 'Loja Teste',
      storeSlug: 'loja-teste',
      adminUserId: 'admin-1',
      expiresAtUtc: '2026-11-16T12:30:00Z',
      returnUrl: '/admin/lojas',
    });
    adminSessionMock.isAdminMode.mockReturnValue(true);
    storeServiceMock.getMyStore.mockReturnValue(
      of({
        id: 'store1',
        ownerUserId: 'owner1',
        name: 'Loja Teste',
        slug: 'loja-teste',
        phoneNumber: '11999999999',
        cuisineType: 'Pizzaria',
        isOpen: true,
        isSubscriptionBlocked: false,
        supportsDelivery: true,
        supportsPickup: false,
        minimumOrderValue: 20,
        deliveryAreas: [],
        averageRating: 0,
        totalReviews: 0,
        logoUrl: 'https://cdn.example/logo.png',
      }),
    );

    await facade.init();

    expect(facade.isAdminDelegated()).toBe(true);
    expect(storeServiceMock.getMyStore).toHaveBeenCalled();
    expect(facade.store()?.name).toBe('Loja Teste');
    expect(notificationServiceMock.list).not.toHaveBeenCalled();
    expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
    expect(printingServiceMock.setLogoUrl).not.toHaveBeenCalled();
  });

  describe('notification center', () => {
    const storeFixture = {
      id: 'store1',
      ownerUserId: 'owner1',
      name: 'Loja Teste',
      slug: 'loja-teste',
      phoneNumber: '11999999999',
      cuisineType: 'Pizzaria',
      isOpen: true,
      isSubscriptionBlocked: false,
      supportsDelivery: true,
      supportsPickup: false,
      minimumOrderValue: 20,
      deliveryAreas: [],
      averageRating: 0,
      totalReviews: 0,
    };

    const unreadNotification: SellerNotification = {
      id: 'n1',
      orderId: 'o1',
      source: SellerNotificationSource.Order,
      type: NotificationType.NewOrder,
      title: 'Novo pedido recebido',
      message: 'Pedido #123',
      isRead: false,
      createdAtUtc: '2026-07-29T10:00:00Z',
    };

    beforeEach(() => {
      storeServiceMock.getMyStore.mockReturnValue(of(storeFixture));
    });

    afterEach(() => {
      facade.reset();
    });

    it('adds an unread billing notice from the real-time inbox event', async () => {
      let inboxCallback: ((item: SellerInboxItemEvent) => void) | undefined;
      signalRServiceMock.onSellerEvent.mockImplementation(
        (eventName: string, cb: (item: SellerInboxItemEvent) => void) => {
          if (eventName === 'ReceiveSellerInboxItem') inboxCallback = cb;
        },
      );
      notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

      await facade.init();
      expect(signalRServiceMock.onSellerEvent).toHaveBeenCalledWith(
        'ReceiveSellerInboxItem',
        expect.any(Function),
      );

      inboxCallback?.({
        id: 'inbox-1',
        kind: SellerInboxItemKind.Billing,
        channel: 1,
        title: 'Sua fatura vence amanhã',
        message: 'Pague até amanhã para manter a loja no ar.',
        linkUrl: '/app/mensalidade',
        isRead: false,
        createdAtUtc: '2026-07-29T11:00:00Z',
      });

      expect(facade.notifications()[0]).toMatchObject({
        id: 'inbox-1',
        source: SellerNotificationSource.Billing,
        title: 'Sua fatura vence amanhã',
        message: 'Pague até amanhã para manter a loja no ar.',
        linkUrl: '/app/mensalidade',
        isRead: false,
      });
      expect(facade.unreadCount()).toBe(1);
    });

    it('maps an announcement to its own source so the bell can label it', async () => {
      let inboxCallback: ((item: SellerInboxItemEvent) => void) | undefined;
      signalRServiceMock.onSellerEvent.mockImplementation(
        (eventName: string, cb: (item: SellerInboxItemEvent) => void) => {
          if (eventName === 'ReceiveSellerInboxItem') inboxCallback = cb;
        },
      );
      notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));

      await facade.init();
      inboxCallback?.({
        id: 'inbox-2',
        kind: SellerInboxItemKind.Announcement,
        channel: 1,
        title: 'Novidade na plataforma',
        message: 'Agora o painel mostra o dia de vencimento.',
        isRead: false,
        createdAtUtc: '2026-07-29T12:00:00Z',
      });

      expect(facade.notifications()[0].source).toBe(SellerNotificationSource.Announcement);
      expect(facade.notifications()[0].linkUrl).toBeNull();
    });

    it('marks a notification as read and decrements the badge in the same turn', async () => {
      notificationServiceMock.list.mockReturnValue(of({ unreadCount: 1, items: [unreadNotification] }));
      notificationServiceMock.markAsRead.mockReturnValue(of(undefined));

      await facade.init();
      facade.markAsRead('n1');

      expect(notificationServiceMock.markAsRead).toHaveBeenCalledWith('n1');
      expect(facade.notifications()[0].isRead).toBe(true);
      expect(facade.unreadCount()).toBe(0);
    });

    it('does not call the server again for an already read notification', async () => {
      notificationServiceMock.list.mockReturnValue(of({
        unreadCount: 1,
        items: [{ ...unreadNotification, isRead: true }],
      }));

      await facade.init();
      facade.markAsRead('n1');

      expect(notificationServiceMock.markAsRead).not.toHaveBeenCalled();
      expect(facade.unreadCount()).toBe(1);
    });

    it('restores the unread state when marking as read fails', async () => {
      notificationServiceMock.list.mockReturnValue(of({ unreadCount: 1, items: [unreadNotification] }));
      notificationServiceMock.markAsRead.mockReturnValue(throwError(() => new Error('offline')));

      await facade.init();
      facade.markAsRead('n1');

      expect(facade.notifications()[0].isRead).toBe(false);
      expect(facade.unreadCount()).toBe(1);
    });

    it('marks every notification as read and clears the badge', async () => {
      notificationServiceMock.list
        .mockReturnValueOnce(of({
          unreadCount: 2,
          items: [
            unreadNotification,
            {
              id: 'inbox-1',
              source: SellerNotificationSource.Billing,
              title: 'Sua fatura vence amanhã',
              message: 'Pague até amanhã.',
              isRead: false,
              createdAtUtc: '2026-07-29T11:00:00Z',
            },
          ],
        }))
        .mockReturnValueOnce(of({
          unreadCount: 0,
          items: [
            { ...unreadNotification, isRead: true },
            {
              id: 'inbox-1',
              source: SellerNotificationSource.Billing,
              title: 'Sua fatura vence amanhã',
              message: 'Pague até amanhã.',
              isRead: true,
              createdAtUtc: '2026-07-29T11:00:00Z',
            },
          ],
        }));
      notificationServiceMock.markAllAsRead.mockReturnValue(of(undefined));

      await facade.init();
      facade.markAllAsRead();

      expect(notificationServiceMock.markAllAsRead).toHaveBeenCalledTimes(1);
      expect(notificationServiceMock.list).toHaveBeenCalledTimes(2);
      expect(facade.notifications().every((item) => item.isRead)).toBe(true);
      expect(facade.unreadCount()).toBe(0);
    });

    it('calls the server when the badge counts unread notices outside the loaded page', async () => {
      notificationServiceMock.list
        .mockReturnValueOnce(of({
          unreadCount: 3,
          items: [{ ...unreadNotification, isRead: true }],
        }))
        .mockReturnValueOnce(of({
          unreadCount: 0,
          items: [{ ...unreadNotification, isRead: true }],
        }));
      notificationServiceMock.markAllAsRead.mockReturnValue(of(undefined));

      await facade.init();
      facade.markAllAsRead();

      expect(notificationServiceMock.markAllAsRead).toHaveBeenCalledTimes(1);
      expect(facade.unreadCount()).toBe(0);
    });

    it('reloads the list when marking all as read fails', async () => {
      notificationServiceMock.list
        .mockReturnValueOnce(of({ unreadCount: 1, items: [unreadNotification] }))
        .mockReturnValueOnce(of({ unreadCount: 1, items: [unreadNotification] }));
      notificationServiceMock.markAllAsRead.mockReturnValue(throwError(() => new Error('offline')));

      await facade.init();
      facade.markAllAsRead();

      expect(notificationServiceMock.list).toHaveBeenCalledTimes(2);
      expect(facade.notifications()[0].isRead).toBe(false);
      expect(facade.unreadCount()).toBe(1);
    });

    it('keeps the last known state when the reload after a failure also fails', async () => {
      notificationServiceMock.list
        .mockReturnValueOnce(of({ unreadCount: 1, items: [unreadNotification] }))
        .mockReturnValueOnce(throwError(() => new Error('offline')));
      notificationServiceMock.markAllAsRead.mockReturnValue(throwError(() => new Error('offline')));

      await facade.init();
      facade.markAllAsRead();

      expect(facade.notifications()[0].isRead).toBe(false);
      expect(facade.unreadCount()).toBe(1);
    });
  });

  describe('printer warning', () => {
    const storeFixture = {
      id: 'store1',
      ownerUserId: 'owner1',
      name: 'Loja Teste',
      slug: 'loja-teste',
      phoneNumber: '11999999999',
      cuisineType: 'Pizzaria',
      isOpen: true,
      isSubscriptionBlocked: false,
      supportsDelivery: true,
      supportsPickup: false,
      minimumOrderValue: 20,
      deliveryAreas: [],
      averageRating: 0,
      totalReviews: 0,
    };

    function withPrintingConfig(config: Record<string, unknown>): void {
      printingServiceMock.config.mockReturnValue({ autoPrint: true, ...config });
    }

    beforeEach(() => {
      storeServiceMock.getMyStore.mockReturnValue(of(storeFixture));
      notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));
    });

    afterEach(() => {
      facade.reset();
    });

    it('warns when automatic printing is on but the configured Bluetooth printer is not connected', () => {
      withPrintingConfig({ connectionType: 'android-bluetooth', deliveryMode: 'browser' });
      printingServiceMock.bluetoothState.mockReturnValue({ status: 'disconnected' });

      expect(facade.printerWarning()).toContain('impressora não está conectada');
    });

    it('stays quiet while the Bluetooth printer is connected', () => {
      withPrintingConfig({ connectionType: 'android-bluetooth', deliveryMode: 'browser' });
      printingServiceMock.bluetoothState.mockReturnValue({ status: 'connected' });

      expect(facade.printerWarning()).toBeNull();
    });

    it('stays quiet with automatic printing off, whatever the transport is doing', () => {
      printingServiceMock.config.mockReturnValue({
        autoPrint: false,
        connectionType: 'android-bluetooth',
        deliveryMode: 'server-agent',
      });
      printingServiceMock.bluetoothState.mockReturnValue({ status: 'disconnected' });
      printingServiceMock.agentStatus.set({ paired: true, isOnline: false });

      expect(facade.printerWarning()).toBeNull();
    });

    it('warns when the paired phone that owns the server queue is offline', () => {
      withPrintingConfig({ connectionType: 'wifi-escpos', deliveryMode: 'server-agent' });
      printingServiceMock.agentStatus.set({ paired: true, isOnline: false });

      expect(facade.printerWarning()).toBe(
        'Impressão automática ligada, mas o celular da impressão está fora. Os pedidos não estão saindo no papel.',
      );
    });

    it('stays quiet on server-agent while the paired phone keeps polling', () => {
      withPrintingConfig({ connectionType: 'wifi-escpos', deliveryMode: 'server-agent' });
      printingServiceMock.agentStatus.set({ paired: true, isOnline: true });

      expect(facade.printerWarning()).toBeNull();
    });

    it('ignores this browser\'s Bluetooth bond when the phone owns the queue', () => {
      // `android-bluetooth` is how the store configures the printer the phone talks to; the state
      // read here is the browser's own adapter, which is never connected on that setup.
      withPrintingConfig({ connectionType: 'android-bluetooth', deliveryMode: 'server-agent' });
      printingServiceMock.bluetoothState.mockReturnValue({ status: 'disconnected' });
      printingServiceMock.agentStatus.set({ paired: true, isOnline: true });

      expect(facade.printerWarning()).toBeNull();
    });

    it('reports the offline phone, not a Bluetooth bond, when both look wrong', () => {
      withPrintingConfig({ connectionType: 'android-bluetooth', deliveryMode: 'server-agent' });
      printingServiceMock.bluetoothState.mockReturnValue({ status: 'disconnected' });
      printingServiceMock.agentStatus.set({ paired: true, isOnline: false });

      expect(facade.printerWarning()).toContain('celular da impressão está fora');
    });

    it('stays quiet about an unknown agent: no pairing read yet or the request failed', () => {
      withPrintingConfig({ connectionType: 'wifi-escpos', deliveryMode: 'server-agent' });
      printingServiceMock.agentStatus.set(null);

      expect(facade.printerWarning()).toBeNull();

      printingServiceMock.agentStatus.set({ paired: false, isOnline: false });

      expect(facade.printerWarning()).toBeNull();
    });

    it('ignores the offline phone when the store prints through the browser queue', () => {
      withPrintingConfig({ connectionType: 'browser-print', deliveryMode: 'browser' });
      printingServiceMock.agentStatus.set({ paired: true, isOnline: false });

      expect(facade.printerWarning()).toBeNull();
    });

    it('reads the agent status on init and keeps polling it while the panel is visible', async () => {
      jest.useFakeTimers();
      withPrintingConfig({ connectionType: 'wifi-escpos', deliveryMode: 'server-agent' });

      await facade.init();
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(90_000);
      await Promise.resolve();
      await Promise.resolve();
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(2);

      jest.advanceTimersByTime(90_000);
      await Promise.resolve();
      await Promise.resolve();
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(3);
    });

    it('stops polling while the tab is hidden and reads once when it comes back', async () => {
      jest.useFakeTimers();
      withPrintingConfig({ connectionType: 'wifi-escpos', deliveryMode: 'server-agent' });
      const visibility = jest.spyOn(document, 'visibilityState', 'get');

      await facade.init();
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);

      visibility.mockReturnValue('hidden');
      jest.advanceTimersByTime(90_000);
      await Promise.resolve();
      await Promise.resolve();
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();

      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);

      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();

      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(2);

      visibility.mockRestore();
    });

    it('never reads the paired phone in delegated administrator mode', async () => {
      jest.useFakeTimers();
      adminSessionMock.session.mockReturnValue({
        token: 'opaque-token',
        contextId: 'context-1',
        storeId: 'store1',
        storeName: 'Loja Teste',
        storeSlug: 'loja-teste',
        adminUserId: 'admin-1',
        expiresAtUtc: '2026-11-16T12:30:00Z',
        returnUrl: '/admin/lojas',
      });
      adminSessionMock.isAdminMode.mockReturnValue(true);
      withPrintingConfig({ connectionType: 'wifi-escpos', deliveryMode: 'server-agent' });

      await facade.init();
      jest.advanceTimersByTime(180_000);
      await Promise.resolve();

      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();
    });

    it('stops polling and listening for visibility after reset', async () => {
      jest.useFakeTimers();
      withPrintingConfig({ connectionType: 'wifi-escpos', deliveryMode: 'server-agent' });
      const removeListener = jest.spyOn(document, 'removeEventListener');

      await facade.init();
      facade.reset();

      expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));

      jest.advanceTimersByTime(180_000);
      await Promise.resolve();
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);

      removeListener.mockRestore();
    });
  });

  describe('background work after sleep or lost network', () => {
    const storeFixture = {
      id: 'store1',
      ownerUserId: 'owner1',
      name: 'Loja Teste',
      slug: 'loja-teste',
      phoneNumber: '11999999999',
      cuisineType: 'Pizzaria',
      isOpen: true,
      isSubscriptionBlocked: false,
      supportsDelivery: true,
      supportsPickup: false,
      minimumOrderValue: 20,
      deliveryAreas: [],
      averageRating: 0,
      totalReviews: 0,
    };

    function withAgentPrinting(): void {
      printingServiceMock.config.mockReturnValue({
        autoPrint: true,
        connectionType: 'wifi-escpos',
        deliveryMode: 'server-agent',
      });
    }

    async function flushAsync(): Promise<void> {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    beforeEach(() => {
      storeServiceMock.getMyStore.mockReturnValue(of(storeFixture));
      notificationServiceMock.list.mockReturnValue(of({ unreadCount: 0, items: [] }));
    });

    afterEach(() => {
      facade.reset();
    });

    it('does not start the hub or poll the phone while offline and resumes when the connection returns', async () => {
      jest.useFakeTimers();
      withAgentPrinting();
      const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

      await facade.init();
      expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();

      jest.advanceTimersByTime(90_000);
      await Promise.resolve();
      await Promise.resolve();
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();

      online.mockReturnValue(true);
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
      await Promise.resolve();

      expect(signalRServiceMock.startSellerHub).toHaveBeenCalledTimes(1);
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);

      online.mockRestore();
    });

    it('waits for a usable seller token and resumes background work when the tab returns', async () => {
      jest.useFakeTimers();
      withAgentPrinting();
      authServiceMock.hasUsableSellerToken.mockReturnValue(false);

      await facade.init();
      expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();

      jest.advanceTimersByTime(90_000);
      await Promise.resolve();
      await Promise.resolve();
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();

      authServiceMock.hasUsableSellerToken.mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      await Promise.resolve();

      expect(signalRServiceMock.startSellerHub).toHaveBeenCalledTimes(1);
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);
    });

    it('reloads the panel when the tab returns after a failed bootstrap', async () => {
      storeServiceMock.getMyStore.mockReturnValueOnce(throwError(() => new Error('offline')));

      await facade.init();
      expect(facade.store()).toBeNull();
      expect(facade.error()).not.toBeNull();

      storeServiceMock.getMyStore.mockReturnValue(of({ ...storeFixture, name: 'Loja Renovada' }));
      document.dispatchEvent(new Event('visibilitychange'));
      await flushAsync();

      expect(facade.store()?.name).toBe('Loja Renovada');
      expect(facade.error()).toBeNull();
    });

    it('renews an expired seller session by re-reading the store when the tab returns', async () => {
      await facade.init();
      expect(facade.store()?.name).toBe('Loja Teste');
      storeServiceMock.getMyStore.mockClear();
      printingServiceMock.loadAgentStatus.mockClear();
      signalRServiceMock.startSellerHub.mockClear();
      storeServiceMock.getMyStore.mockReturnValue(of({ ...storeFixture, name: 'Loja Renovada' }));
      authServiceMock.hasUsableSellerToken.mockReturnValue(false);
      authServiceMock.isSellerTokenExpired.mockReturnValue(true);

      document.dispatchEvent(new Event('visibilitychange'));
      await flushAsync();

      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);
      const context = storeServiceMock.getMyStore.mock.calls[0][0];
      expect(context?.get(SKIP_GLOBAL_ERROR_TOAST)).toBe(true);
      expect(facade.store()?.name).toBe('Loja Renovada');
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();
      expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
    });

    it('reuses the renewed probe read instead of reading the store twice when the tab returns', async () => {
      withAgentPrinting();
      signalRServiceMock.isSellerConnected.mockReturnValue(false);
      await facade.init();
      storeServiceMock.getMyStore.mockClear();
      printingServiceMock.loadAgentStatus.mockClear();
      signalRServiceMock.startSellerHub.mockClear();
      storeServiceMock.getMyStore.mockReturnValue(of({ ...storeFixture, name: 'Loja Renovada' }));
      // The probe returns 401, the interceptor renews the token and retries the same GET, so the
      // observation completes with a usable credential by the time `next` runs.
      authServiceMock.isSellerTokenExpired.mockReturnValue(true);

      document.dispatchEvent(new Event('visibilitychange'));
      await flushAsync();

      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);
      expect(facade.store()?.name).toBe('Loja Renovada');
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);
      expect(signalRServiceMock.startSellerHub).toHaveBeenCalledTimes(1);
    });

    it('resumes the background work when a failed probe succeeds on the 30s retry', async () => {
      jest.useFakeTimers();
      withAgentPrinting();
      signalRServiceMock.isSellerConnected.mockReturnValue(false);
      await facade.init();
      storeServiceMock.getMyStore.mockClear();
      printingServiceMock.loadAgentStatus.mockClear();
      signalRServiceMock.startSellerHub.mockClear();
      authServiceMock.isSellerTokenExpired.mockReturnValue(true);
      storeServiceMock.getMyStore.mockReturnValueOnce(throwError(() => new Error('offline')));

      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();

      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);
      expect(facade.store()?.name).toBe('Loja Teste');
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();
      expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();

      storeServiceMock.getMyStore.mockReturnValue(of({ ...storeFixture, name: 'Loja Renovada' }));
      jest.advanceTimersByTime(30_000);
      await Promise.resolve();
      await Promise.resolve();

      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(2);
      expect(facade.store()?.name).toBe('Loja Renovada');
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);
      expect(signalRServiceMock.startSellerHub).toHaveBeenCalledTimes(1);
    });

    it('refreshes the store and the printer agent once and restarts a dropped hub when the tab returns', async () => {
      withAgentPrinting();
      signalRServiceMock.isSellerConnected.mockReturnValue(false);
      await facade.init();
      storeServiceMock.getMyStore.mockClear();
      printingServiceMock.loadAgentStatus.mockClear();
      signalRServiceMock.startSellerHub.mockClear();

      document.dispatchEvent(new Event('visibilitychange'));
      await flushAsync();

      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);
      const context = storeServiceMock.getMyStore.mock.calls[0][0];
      expect(context?.get(SKIP_GLOBAL_ERROR_TOAST)).toBe(true);
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);
      expect(signalRServiceMock.startSellerHub).toHaveBeenCalledTimes(1);
    });

    it('clears the polling timers while offline and resumes them on the online event', async () => {
      jest.useFakeTimers();
      withAgentPrinting();
      await facade.init();
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event('offline'));
      jest.advanceTimersByTime(180_000);
      await Promise.resolve();
      await Promise.resolve();
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
      await Promise.resolve();
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(2);
    });

    it('does not schedule the store status refresh while offline', () => {
      jest.useFakeTimers();
      const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
      storeServiceMock.getMyStore.mockReturnValue(EMPTY);

      facade.mergeStore({
        id: 'store1', isOpen: true, nextStatusChangeAt: new Date().toISOString(),
      } as Parameters<SellerShellFacade['mergeStore']>[0]);
      jest.advanceTimersByTime(1_000);

      expect(storeServiceMock.getMyStore).not.toHaveBeenCalled();
      online.mockRestore();
    });

    it('keeps background work stopped when the network returns while the tab is hidden', async () => {
      jest.useFakeTimers();
      withAgentPrinting();
      const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

      await facade.init();
      expect(storeServiceMock.getMyStore).not.toHaveBeenCalled();
      expect(notificationServiceMock.list).not.toHaveBeenCalled();
      expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();

      online.mockReturnValue(true);
      visibility.mockReturnValue('hidden');
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
      await Promise.resolve();

      expect(storeServiceMock.getMyStore).not.toHaveBeenCalled();
      expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();

      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      await Promise.resolve();

      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);
      expect(signalRServiceMock.startSellerHub).toHaveBeenCalledTimes(1);
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);
      online.mockRestore();
      visibility.mockRestore();
    });

    it('does not start the hub or poll the phone when the panel initializes on a hidden tab', async () => {
      jest.useFakeTimers();
      withAgentPrinting();
      const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');

      await facade.init();
      jest.advanceTimersByTime(90_000);
      await Promise.resolve();
      await Promise.resolve();

      expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();

      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      await Promise.resolve();

      expect(signalRServiceMock.startSellerHub).toHaveBeenCalledTimes(1);
      expect(printingServiceMock.loadAgentStatus).toHaveBeenCalledTimes(1);
      visibility.mockRestore();
    });

    it('does not refresh the store status when its timer fires while the tab is hidden', () => {
      jest.useFakeTimers();
      const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      storeServiceMock.getMyStore.mockReturnValue(EMPTY);

      facade.mergeStore({
        id: 'store1', isOpen: true, nextStatusChangeAt: new Date().toISOString(),
      } as Parameters<SellerShellFacade['mergeStore']>[0]);
      visibility.mockReturnValue('hidden');
      jest.advanceTimersByTime(1_000);

      expect(storeServiceMock.getMyStore).not.toHaveBeenCalled();

      visibility.mockReturnValue('visible');
      jest.advanceTimersByTime(30_000);

      expect(storeServiceMock.getMyStore).not.toHaveBeenCalled();
      visibility.mockRestore();
    });

    it('clears a pending store status timer before reading the store on return', async () => {
      jest.useFakeTimers();
      await facade.init();
      storeServiceMock.getMyStore.mockClear();
      storeServiceMock.getMyStore.mockReturnValue(EMPTY);
      authServiceMock.hasUsableSellerToken.mockReturnValue(false);
      authServiceMock.isSellerTokenExpired.mockReturnValue(true);

      facade.mergeStore({
        id: 'store1', isOpen: true, nextStatusChangeAt: new Date().toISOString(),
      } as Parameters<SellerShellFacade['mergeStore']>[0]);
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(1_000);
      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);
    });

    it('restarts the hub when a renewed seller token arrives while the hub is disconnected', async () => {
      withAgentPrinting();
      signalRServiceMock.isSellerConnected.mockReturnValue(false);
      await facade.init();
      signalRServiceMock.startSellerHub.mockClear();

      sellerTokenUpdates.next('renewed-seller-token');
      await flushAsync();

      expect(signalRServiceMock.startSellerHub).toHaveBeenCalledTimes(1);
    });

    it('stops reacting to seller token renewals after reset', async () => {
      await facade.init();
      facade.reset();
      signalRServiceMock.startSellerHub.mockClear();

      sellerTokenUpdates.next('renewed-seller-token');
      await flushAsync();

      expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
    });

    it('stops listening for connectivity changes after reset', async () => {
      jest.useFakeTimers();
      const removeWindowListener = jest.spyOn(window, 'removeEventListener');

      await facade.init();
      facade.reset();

      expect(removeWindowListener).toHaveBeenCalledWith('online', expect.any(Function));
      expect(removeWindowListener).toHaveBeenCalledWith('offline', expect.any(Function));

      removeWindowListener.mockRestore();
    });

    it('defers the bootstrap while the tab is hidden and loads it when the tab becomes visible', async () => {
      const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');

      await facade.init();

      expect(storeServiceMock.getMyStore).not.toHaveBeenCalled();
      expect(notificationServiceMock.list).not.toHaveBeenCalled();
      expect(facade.store()).toBeNull();

      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await flushAsync();

      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);
      expect(notificationServiceMock.list).toHaveBeenCalledTimes(1);
      expect(facade.store()?.name).toBe('Loja Teste');
      visibility.mockRestore();
    });

    it('defers the bootstrap while offline and loads it when the connection returns', async () => {
      const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

      await facade.init();

      expect(storeServiceMock.getMyStore).not.toHaveBeenCalled();
      expect(notificationServiceMock.list).not.toHaveBeenCalled();
      expect(facade.store()).toBeNull();

      online.mockReturnValue(true);
      window.dispatchEvent(new Event('online'));
      await flushAsync();

      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);
      expect(notificationServiceMock.list).toHaveBeenCalledTimes(1);
      expect(facade.store()?.name).toBe('Loja Teste');
      online.mockRestore();
    });

    it('bootstraps a delegated administrator again when the tab returns with no store loaded', async () => {
      adminSessionMock.session.mockReturnValue({
        token: 'opaque-token',
        contextId: 'context-1',
        storeId: 'store1',
        storeName: 'Loja Teste',
        storeSlug: 'loja-teste',
        adminUserId: 'admin-1',
        expiresAtUtc: '2026-11-16T12:30:00Z',
        returnUrl: '/admin/lojas',
      });
      adminSessionMock.isAdminMode.mockReturnValue(true);
      withAgentPrinting();
      storeServiceMock.getMyStore.mockReturnValueOnce(throwError(() => new Error('offline')));

      await facade.init();
      expect(facade.store()).toBeNull();
      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);

      storeServiceMock.getMyStore.mockReturnValue(of({ ...storeFixture, name: 'Loja Renovada' }));
      document.dispatchEvent(new Event('visibilitychange'));
      await flushAsync();

      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(2);
      expect(facade.store()?.name).toBe('Loja Renovada');
      expect(notificationServiceMock.list).not.toHaveBeenCalled();
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();
      expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
    });

    it('bootstraps a delegated administrator when the connection returns with no store loaded', async () => {
      adminSessionMock.session.mockReturnValue({
        token: 'opaque-token',
        contextId: 'context-1',
        storeId: 'store1',
        storeName: 'Loja Teste',
        storeSlug: 'loja-teste',
        adminUserId: 'admin-1',
        expiresAtUtc: '2026-11-16T12:30:00Z',
        returnUrl: '/admin/lojas',
      });
      adminSessionMock.isAdminMode.mockReturnValue(true);
      const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

      await facade.init();
      expect(facade.store()).toBeNull();
      expect(storeServiceMock.getMyStore).not.toHaveBeenCalled();

      storeServiceMock.getMyStore.mockReturnValue(of({ ...storeFixture, name: 'Loja Renovada' }));
      online.mockReturnValue(true);
      window.dispatchEvent(new Event('online'));
      await flushAsync();

      expect(storeServiceMock.getMyStore).toHaveBeenCalledTimes(1);
      expect(facade.store()?.name).toBe('Loja Renovada');
      expect(notificationServiceMock.list).not.toHaveBeenCalled();
      expect(printingServiceMock.loadAgentStatus).not.toHaveBeenCalled();
      expect(signalRServiceMock.startSellerHub).not.toHaveBeenCalled();
      online.mockRestore();
    });

    it('reads the bootstrap data without triggering the global error toast', async () => {
      await facade.init();

      const storeContext = storeServiceMock.getMyStore.mock.calls[0][0];
      expect(storeContext?.get(SKIP_GLOBAL_ERROR_TOAST)).toBe(true);
      const notificationContext = notificationServiceMock.list.mock.calls[0][0];
      expect(notificationContext?.get(SKIP_GLOBAL_ERROR_TOAST)).toBe(true);
    });
  });
});
