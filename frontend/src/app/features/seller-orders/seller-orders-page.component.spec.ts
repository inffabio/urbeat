import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import * as fs from 'fs';
import * as path from 'path';
import { EMPTY, of, Subject, throwError } from 'rxjs';
import { OrderService } from '../../core/services/order.service';
import { DeliveryDriverService } from '../../core/services/delivery-driver.service';
import { SignalRService } from '../../core/services/signalr.service';
import { SellerOrdersWindowService } from '../../core/services/seller-orders-window.service';
import { AutomaticPrintQueueService } from '../seller-printing/automatic-print-queue.service';
import { SellerPrintingService } from '../seller-printing/seller-printing.service';
import { ToastService } from '../../core/services/toast.service';
import { SellerShellFacade } from '../seller-shell/seller-shell.facade';
import { OrderStatus } from '../../shared/enums/order-status.enum';
import { FulfillmentType } from '../../shared/enums/fulfillment-type.enum';
import { PaymentMethod } from '../../shared/enums/payment-method.enum';
import { SellerOrdersPageComponent } from './seller-orders-page.component';

jest.mock('../../core/utils/platform.helper', () => ({
  ...jest.requireActual('../../core/utils/platform.helper'),
  isWindowsPlatform: jest.fn(),
}));

import { isWindowsPlatform } from '../../core/utils/platform.helper';

const isWindowsPlatformMock = isWindowsPlatform as jest.Mock;

/**
 * One request per status loaded by the day board: Received, Preparing, Ready, OnDelivery,
 * Delivered and Cancelled (the latter shares the Concluído column).
 */
const BOARD_STATUS_REQUESTS = 6;

describe('SellerOrdersPageComponent', () => {
  let orderServiceMock: {
    getStoreOrders: jest.Mock;
    getStoreOrder: jest.Mock;
    updateStoreOrderStatus: jest.Mock;
    completeOrder: jest.Mock;
    cancelOrder: jest.Mock;
  };
  let deliveryDriverServiceMock: {
    listStoreDrivers: jest.Mock;
    assignOrder: jest.Mock;
    removeAssignment: jest.Mock;
  };
  let automaticPrintMock: {
    enqueueAcceptedOrder: jest.Mock;
    reconcilePendingJobs: jest.Mock;
    statusMessage: ReturnType<typeof signal<string | null>>;
    statusTone: ReturnType<typeof signal<'info' | 'success' | 'warning' | 'error' | null>>;
  };
  let toastServiceMock: { showSuccess: jest.Mock; showError: jest.Mock };
  let printingServiceMock: {
    config: ReturnType<typeof signal<{ printerName: string; connectionType: string }>>;
    printOrderFromDetails: jest.Mock;
  };
  let shellMock: { newOrderPulse: any; notifyOrderChanged: jest.Mock };
  let signalRServiceMock: {
    onSellerEvent: jest.Mock;
    removeSellerListener: jest.Mock;
    isSellerConnected: ReturnType<typeof signal<boolean>>;
  };
  let ordersWindowMock: {
    isDetached: ReturnType<typeof signal<boolean>>;
    isDetachedRoute: ReturnType<typeof signal<boolean>>;
    isDetachedHost: ReturnType<typeof computed<boolean>>;
    secondaryWindowOpen: ReturnType<typeof signal<boolean>>;
    openDetachedWindow: jest.Mock;
    closeDetachedWindow: jest.Mock;
    markDetachedRoute: jest.Mock;
    releaseDetachedRoute: jest.Mock;
    dispose: jest.Mock;
  };
  let activatedRouteMock: {
    snapshot: {
      queryParamMap: ReturnType<typeof convertToParamMap>;
      data: Record<string, unknown>;
    };
  };

  const buildOrder = (overrides: Partial<any> = {}) => ({
    id: 'order-1',
    code: 'ABC',
    storeId: 'store-1',
    status: OrderStatus.Received,
    total: 50,
    createdAtUtc: '2026-08-04T10:00:00Z',
    ...overrides,
  });

  const buildDriver = (overrides: Partial<any> = {}) => ({
    id: 'link-ana',
    deliveryDriverId: 'driver-ana',
    name: 'Ana Motoboy',
    phoneNumber: '11999999999',
    whatsAppPhoneNumber: '11988887777',
    isActive: true,
    status: 2,
    ...overrides,
  });

  const buildDeliveryOrder = (overrides: Partial<any> = {}) => buildOrder({
    status: OrderStatus.OnDelivery,
    fulfillmentType: FulfillmentType.Delivery,
    deliveryDriverId: 'driver-ana',
    deliveryDriverName: 'Ana Motoboy',
    ...overrides,
  });

  const findOrderCard = (
    fixture: ComponentFixture<SellerOrdersPageComponent>,
    orderId: string,
  ): HTMLElement => {
    const card = fixture.nativeElement.querySelector(
      `.order-card[data-order-id="${orderId}"]`,
    ) as HTMLElement | null;
    expect(card).not.toBeNull();
    return card!;
  };

  const findOrderToggle = (card: HTMLElement): HTMLButtonElement => {
    const toggle = card.querySelector<HTMLButtonElement>('.order-card-toggle');
    expect(toggle).not.toBeNull();
    return toggle!;
  };

  const expandOrderCard = (
    fixture: ComponentFixture<SellerOrdersPageComponent>,
    orderId: string,
  ): HTMLElement => {
    const card = findOrderCard(fixture, orderId);
    findOrderToggle(card).click();
    fixture.detectChanges();
    return card;
  };

  const orderBody = (card: HTMLElement): HTMLElement => {
    const body = card.querySelector<HTMLElement>('.order-card-body');
    expect(body).not.toBeNull();
    return body!;
  };

  beforeEach(async () => {
    isWindowsPlatformMock.mockReturnValue(false);
    orderServiceMock = {
      getStoreOrders: jest.fn().mockReturnValue(of({ items: [], totalItems: 0 })),
      getStoreOrder: jest.fn().mockReturnValue(of({ id: '', code: '', items: [], total: 0, createdAtUtc: '' })),
      updateStoreOrderStatus: jest.fn().mockReturnValue(of({})),
      completeOrder: jest.fn().mockReturnValue(of({})),
      cancelOrder: jest.fn().mockReturnValue(of({})),
    };
    automaticPrintMock = {
      enqueueAcceptedOrder: jest.fn().mockResolvedValue(undefined),
      reconcilePendingJobs: jest.fn().mockResolvedValue(undefined),
      statusMessage: signal<string | null>(null),
      statusTone: signal<'info' | 'success' | 'warning' | 'error' | null>(null),
    };
    toastServiceMock = { showSuccess: jest.fn().mockResolvedValue(undefined), showError: jest.fn().mockResolvedValue(undefined) };
    printingServiceMock = {
      config: signal({ printerName: 'POS-58 Balcão', connectionType: 'local-agent' }),
      printOrderFromDetails: jest.fn().mockResolvedValue({
        ok: true,
        mode: 'local-agent',
        message: 'enviado',
        printedAtUtc: '2026-08-20T00:00:00.000Z',
      }),
    };
    deliveryDriverServiceMock = {
      listStoreDrivers: jest.fn().mockReturnValue(of([])),
      assignOrder: jest.fn().mockReturnValue(of({ id: 'order-1', code: 'ABC' })),
      removeAssignment: jest.fn().mockReturnValue(of({ id: 'order-1', code: 'ABC' })),
    };
    shellMock = { newOrderPulse: jest.fn(() => null), notifyOrderChanged: jest.fn() };
    signalRServiceMock = { onSellerEvent: jest.fn(), removeSellerListener: jest.fn(), isSellerConnected: signal(false) };
    const detached = signal(false);
    const detachedRoute = signal(false);
    ordersWindowMock = {
      isDetached: detached,
      isDetachedRoute: detachedRoute,
      isDetachedHost: computed(() => detached() && !detachedRoute()),
      secondaryWindowOpen: signal(false),
      openDetachedWindow: jest.fn(() => true),
      closeDetachedWindow: jest.fn(() => detached.set(false)),
      markDetachedRoute: jest.fn(() => detachedRoute.set(true)),
      releaseDetachedRoute: jest.fn(() => {
        detached.set(false);
        detachedRoute.set(false);
      }),
      dispose: jest.fn(),
    };
    activatedRouteMock = { snapshot: { queryParamMap: convertToParamMap({}), data: {} } };

    await TestBed.configureTestingModule({
      imports: [SellerOrdersPageComponent],
      providers: [
        { provide: OrderService, useValue: orderServiceMock },
        { provide: DeliveryDriverService, useValue: deliveryDriverServiceMock },
        { provide: SignalRService, useValue: signalRServiceMock },
        { provide: AutomaticPrintQueueService, useValue: automaticPrintMock },
        { provide: SellerPrintingService, useValue: printingServiceMock },
        { provide: ToastService, useValue: toastServiceMock },
        { provide: SellerShellFacade, useValue: shellMock },
        { provide: SellerOrdersWindowService, useValue: ordersWindowMock },
        { provide: ActivatedRoute, useValue: activatedRouteMock },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    isWindowsPlatformMock.mockReturnValue(false);
  });

  it('shows empty new orders panel when no orders exist', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Novos pedidos');
    expect(fixture.nativeElement.textContent).toContain('Nenhum pedido novo');
  });

  it('wraps the incoming orders board in a keyboard-reachable horizontal scroll region', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({
          items: [
            buildOrder({ id: 'incoming-1', code: 'INC1', status: OrderStatus.Received }),
            buildOrder({ id: 'incoming-2', code: 'INC2', status: OrderStatus.Received }),
          ],
          totalItems: 2,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const panel = fixture.nativeElement.querySelector('.new-orders-panel') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.firstElementChild?.classList.contains('panel-title')).toBe(true);

    const viewport = panel.querySelector('.incoming-orders-scroll') as HTMLElement;
    expect(viewport).not.toBeNull();
    expect(viewport.getAttribute('role')).toBe('group');
    expect(viewport.getAttribute('tabindex')).toBe('0');
    expect(viewport.getAttribute('aria-label')).toContain('Pedidos que chegam');
    expect(viewport.querySelector('.panel-title')).toBeNull();

    const list = viewport.querySelector('.new-orders-list') as HTMLElement;
    expect(list).not.toBeNull();
    expect(list.querySelectorAll('.order-card').length).toBe(2);
    expect(fixture.nativeElement.querySelector('.status-grid')?.closest('.incoming-orders-scroll')).toBeNull();
  });

  it('keeps each status column title outside its vertical scroll area', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const columns = Array.from(fixture.nativeElement.querySelectorAll<HTMLElement>('.status-col'));
    expect(columns).toHaveLength(4);

    for (const column of columns) {
      const title = column.querySelector('.col-title');
      const stack = column.querySelector('.status-stack');
      expect(title).not.toBeNull();
      expect(stack).not.toBeNull();
      expect(column.firstElementChild).toBe(title);
      expect(stack!.parentElement).toBe(column);
    }
  });

  it('leaves the loading state when the board requests complete without emitting', () => {
    orderServiceMock.getStoreOrders.mockReturnValue(EMPTY);

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.loading()).toBe(false);
    expect(fixture.componentInstance.error()).toBe(false);
    expect(fixture.nativeElement.querySelector('.orders-board')?.textContent)
      .toContain('Nenhum pedido novo');
  });

  it('keeps Received orders in new orders and accepted orders in their status column', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: 'received', code: 'RECEIVED', status: OrderStatus.Received })], totalItems: 1 });
      }
      if (status === OrderStatus.Preparing) {
        return of({
          items: [
            buildOrder({ id: 'accepted', code: 'ACCEPTED', status: OrderStatus.Preparing, customerName: 'Ana' }),
            buildOrder({
              id: 'completed',
              code: 'COMPLETED',
              status: OrderStatus.Preparing,
              sellerCompletedAtUtc: '2026-08-04T11:00:00Z',
            }),
          ],
          totalItems: 2,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.newOrders().map((order) => order.id)).toEqual(['received']);
    expect(fixture.componentInstance.statusGroups().preparing.map((order) => order.id)).toEqual(['accepted']);

    expect(fixture.nativeElement.querySelector('.new-orders-list .order-card[data-order-id="received"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.new-orders-list .order-card[data-order-id="accepted"]')).toBeNull();

    const preparingColumn = Array.from(
      fixture.nativeElement.querySelectorAll<HTMLElement>('.status-col'),
    ).find((col) => col.querySelector('.col-title')?.textContent?.trim() === 'Preparando');
    expect(preparingColumn).not.toBeUndefined();
    expect(preparingColumn!.querySelector('.order-card[data-order-id="accepted"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.order-card[data-order-id="completed"]')).toBeNull();
  });

  it('preserves persisted order codes, including legacy URB prefixes', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: 'legacy-received', code: 'URB-ABC12345' })], totalItems: 1 });
      }
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'new-code', code: 'A7K92PQL', status: OrderStatus.Preparing })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.displayOrderCode({ code: 'A7K92PQL' })).toBe('A7K92PQL');
    expect(fixture.componentInstance.displayOrderCode({ code: 'URB-ABC12345' })).toBe('URB-ABC12345');

    expect(fixture.nativeElement.querySelector('.new-orders-list .order-code').textContent).toContain('#URB-ABC12345');
    expect(
      fixture.nativeElement.querySelector('.status-col .order-card[data-order-id="new-code"] .order-code').textContent,
    ).toContain('#A7K92PQL');
  });

  it('renders accepted orders in the Preparando, Pronto, Em entrega and Concluído columns', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      const items: any[] = [];
      if (status === OrderStatus.Preparing) {
        items.push(buildOrder({ id: 'prep', code: 'PREP', status: OrderStatus.Preparing, customerName: 'Ana Souza', total: 42 }));
      }
      if (status === OrderStatus.Ready) {
        items.push(buildOrder({ id: 'ready', code: 'READY', status: OrderStatus.Ready }));
      }
      if (status === OrderStatus.OnDelivery) {
        items.push(buildOrder({ id: 'deliv', code: 'DELIV', status: OrderStatus.OnDelivery }));
      }
      if (status === OrderStatus.Delivered) {
        items.push(buildOrder({
          id: 'done',
          code: 'DONE',
          status: OrderStatus.Delivered,
          deliveryConfirmedAtUtc: '2026-08-04T11:00:00Z',
        }));
      }
      return of({ items, totalItems: items.length });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.status-flow')).not.toBeNull();
    const columns = Array.from(
      fixture.nativeElement.querySelectorAll<HTMLElement>('.status-grid .status-col'),
    );

    expect(columns.map((col) => col.querySelector('.col-title')?.textContent?.trim()))
      .toEqual(['Preparando', 'Pronto', 'Em entrega', 'Concluído']);
    expect(columns.map((col) => col.querySelectorAll('.status-stack .order-card').length))
      .toEqual([1, 1, 1, 1]);
    expect(columns[0].querySelector('[data-order-id="prep"]')).not.toBeNull();
    expect(columns[1].querySelector('[data-order-id="ready"]')).not.toBeNull();
    expect(columns[2].querySelector('[data-order-id="deliv"]')).not.toBeNull();
    expect(columns[3].querySelector('[data-order-id="done"]')).not.toBeNull();

    const card = findOrderCard(fixture, 'prep');
    expect(card.querySelector('.order-code')?.textContent).toContain('#PREP');
    expect(card.textContent).toContain('Ana Souza');

    expandOrderCard(fixture, 'prep');
    expect(card.textContent).toContain('Marcar como pronto');
    expect(card.textContent!.replace(/\u00a0/g, ' ')).toContain('R$ 42,00');
    expect(fixture.nativeElement.querySelector('.order-details-dialog')).toBeNull();

    expandOrderCard(fixture, 'done');
    expect(fixture.nativeElement.querySelector('.order-card[data-order-id="done"] .board-action.action-green')).not.toBeNull();
  });

  it('tags each status column with its board tone and keeps a readable title', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.boardColumns().map((column) => column.tone))
      .toEqual(['preparing', 'ready', 'on-delivery', 'delivered']);

    const columns = Array.from(
      fixture.nativeElement.querySelectorAll<HTMLElement>('.status-grid .status-col'),
    );

    expect(columns).toHaveLength(4);
    expect(columns.map((column) => column.getAttribute('data-status-tone')))
      .toEqual(['preparing', 'ready', 'on-delivery', 'delivered']);
    expect(columns.map((column) => column.querySelector('.col-title')?.textContent?.trim()))
      .toEqual(['Preparando', 'Pronto', 'Em entrega', 'Concluído']);

    columns.forEach((column) => {
      const title = column.querySelector<HTMLElement>('.col-title');
      expect(title).not.toBeNull();
      expect(title!.textContent?.trim().length).toBeGreaterThan(0);
    });
  });

  it('starts each board order collapsed with a compact code and customer header', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({
          items: [buildOrder({ id: 'compact', code: 'CPT', status: OrderStatus.Preparing, customerName: 'Ana Souza', total: 42 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.status-grid')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.accepted-orders-list')).toBeNull();
    expect(fixture.componentInstance.isOrderExpanded('compact')).toBe(false);
    expect(fixture.componentInstance.expandedOrderIds().size).toBe(0);

    const card = findOrderCard(fixture, 'compact');
    const toggle = findOrderToggle(card);
    const body = orderBody(card);

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe(body.id);
    expect(toggle.querySelector('.order-code')?.textContent).toContain('#CPT');
    expect(toggle.querySelector('.order-customer')?.textContent).toContain('Ana Souza');
    expect(toggle.querySelector('.order-card-chevron')?.classList.contains('bi-chevron-down')).toBe(true);
    expect(toggle.querySelector('.order-card-chevron')?.classList.contains('bi-chevron-up')).toBe(false);
    expect(body.hasAttribute('hidden')).toBe(true);
    expect(body.querySelector('.card-footer')).not.toBeNull();
  });

  it('auto-expands a received order that arrives on the board after the initial load', () => {
    let received = [
      buildOrder({ id: 'earlier', code: 'EARLY', status: OrderStatus.Received, customerName: 'Ana' }),
    ];
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: received, totalItems: received.length });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockImplementation((id: string) => of({
      id,
      code: id === 'fresh' ? 'FRESH' : 'EARLY',
      customerName: id === 'fresh' ? 'Bia' : 'Ana',
      items: id === 'fresh'
        ? [{ productName: 'X-burguer', quantity: 1, unitPrice: 30, totalPrice: 30 }]
        : [],
      subtotal: 30,
      deliveryFee: 0,
      total: 30,
      createdAtUtc: '2026-08-04T10:05:00Z',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    // The board the seller opens keeps its compact collapsed layout.
    expect(fixture.componentInstance.isOrderExpanded('earlier')).toBe(false);

    // A brand-new order reaches the dashboard: the realtime notification and the
    // at-least-once reconcile both funnel the arrival through a board reload.
    received = [
      ...received,
      buildOrder({ id: 'fresh', code: 'FRESH', status: OrderStatus.Received, customerName: 'Bia', createdAtUtc: '2026-08-04T10:05:00Z' }),
    ];
    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(
      ([name]: [string]) => name === 'OrderStatusUpdated',
    )?.[1];
    expect(listener).toBeDefined();
    listener({ orderId: 'fresh', status: OrderStatus.Received, changedAtUtc: '2026-08-04T10:05:00Z' });
    fixture.detectChanges();

    expect(fixture.componentInstance.isOrderExpanded('fresh')).toBe(true);
    // Orders that were already on the board keep whatever state the seller left them in.
    expect(fixture.componentInstance.isOrderExpanded('earlier')).toBe(false);

    const card = findOrderCard(fixture, 'fresh');
    expect(findOrderToggle(card).getAttribute('aria-expanded')).toBe('true');
    expect(orderBody(card).hasAttribute('hidden')).toBe(false);
    expect(orderBody(card).textContent).toContain('X-burguer');
  });

  it('toggles an order open to reveal items, totals and the status action, then closes it', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({
          items: [buildOrder({ id: 'compact', code: 'CPT', status: OrderStatus.Preparing, customerName: 'Ana Souza', total: 42 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: 'compact',
      code: 'CPT',
      customerName: 'Ana Souza',
      items: [{ productName: 'Suco', quantity: 1, unitPrice: 12, totalPrice: 12 }],
      subtotal: 42,
      deliveryFee: 0,
      total: 42,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = findOrderCard(fixture, 'compact');
    const toggle = findOrderToggle(card);
    const body = orderBody(card);

    toggle.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.isOrderExpanded('compact')).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.querySelector('.order-card-chevron')?.classList.contains('bi-chevron-up')).toBe(true);
    expect(toggle.querySelector('.order-card-chevron')?.classList.contains('bi-chevron-down')).toBe(false);
    expect(body.hasAttribute('hidden')).toBe(false);
    expect(body.textContent).toContain('Suco');
    expect(body.textContent!.replace(/\u00a0/g, ' ')).toContain('R$ 42,00');
    expect(body.querySelector('.board-action')?.textContent).toContain('Marcar como pronto');

    toggle.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.isOrderExpanded('compact')).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(body.hasAttribute('hidden')).toBe(true);
  });

  it('keeps expansion state independent for each order id', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({
          items: [
            buildOrder({ id: 'a', code: 'A-1', status: OrderStatus.Preparing, customerName: 'Ana', total: 10 }),
            buildOrder({ id: 'b', code: 'B-2', status: OrderStatus.Preparing, customerName: 'Bia', total: 20 }),
          ],
          totalItems: 2,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockImplementation((id: string) => of({
      id,
      code: id === 'a' ? 'A-1' : 'B-2',
      items: [],
      subtotal: 0,
      deliveryFee: 0,
      total: id === 'a' ? 10 : 20,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const cardA = expandOrderCard(fixture, 'a');
    expect(fixture.componentInstance.isOrderExpanded('a')).toBe(true);
    expect(fixture.componentInstance.isOrderExpanded('b')).toBe(false);
    expect(orderBody(cardA).hasAttribute('hidden')).toBe(false);

    const cardB = expandOrderCard(fixture, 'b');
    expect(fixture.componentInstance.isOrderExpanded('a')).toBe(true);
    expect(fixture.componentInstance.isOrderExpanded('b')).toBe(true);
    expect(orderBody(cardB).hasAttribute('hidden')).toBe(false);

    findOrderToggle(cardA).click();
    fixture.detectChanges();

    expect(fixture.componentInstance.isOrderExpanded('a')).toBe(false);
    expect(fixture.componentInstance.isOrderExpanded('b')).toBe(true);
    expect(orderBody(cardA).hasAttribute('hidden')).toBe(true);
    expect(orderBody(cardB).hasAttribute('hidden')).toBe(false);
  });

  it('does not open details or advance the order when the accordion header is toggled', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({
          items: [buildOrder({ id: 'compact', code: 'CPT', status: OrderStatus.Preparing, customerName: 'Ana Souza', total: 42 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const toggle = findOrderToggle(findOrderCard(fixture, 'compact'));
    toggle.click();
    fixture.detectChanges();
    toggle.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.order-details-dialog')).toBeNull();
    expect(fixture.componentInstance.pendingAction()).toBeNull();
    expect(orderServiceMock.updateStoreOrderStatus).not.toHaveBeenCalled();
  });

  it('opens details from the expanded card without collapsing the accordion', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({
          items: [buildOrder({ id: 'compact', code: 'CPT', status: OrderStatus.Preparing, customerName: 'Ana Souza', total: 42 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: 'compact',
      code: 'CPT',
      customerName: 'Ana Souza',
      items: [{ productName: 'Suco', quantity: 1, unitPrice: 12, totalPrice: 12 }],
      subtotal: 42,
      deliveryFee: 0,
      total: 42,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, 'compact');
    const detailsButton = card.querySelector<HTMLButtonElement>('.details-trigger');
    expect(detailsButton).not.toBeNull();

    detailsButton!.click();
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('#CPT');
    expect(fixture.componentInstance.isOrderExpanded('compact')).toBe(true);
    expect(fixture.componentInstance.pendingAction()).toBeNull();
  });

  it('shows new order cards in the top panel', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', customerName: 'Joao', customerPhoneNumber: '119999', paymentMethod: 0 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('ABC');
    expect(fixture.nativeElement.textContent).toContain('Joao');

    const card = expandOrderCard(fixture, '1');
    expect(card.textContent).toContain('Aceitar pedido');
  });

  it('shows accepted orders in their status columns with actions', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: '2', code: 'DEF', status: OrderStatus.Preparing, total: 30, customerName: 'Ana' })], totalItems: 1 });
      }
      if (status === OrderStatus.Ready) {
        return of({ items: [buildOrder({ id: '3', code: 'GHI', status: OrderStatus.Ready, total: 40, customerName: 'Bia' })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.status-stack .order-card').length).toBe(2);
    expect(fixture.nativeElement.querySelector('.status-grid')).not.toBeNull();

    expect(expandOrderCard(fixture, '2').textContent).toContain('Marcar como pronto');
    expect(expandOrderCard(fixture, '3').textContent).toContain('Saiu para entrega');
  });

  it('shows confirmation modal when advancing status', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: '2', code: 'DEF', status: OrderStatus.Preparing, total: 30 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '2');
    const btn = card.querySelector<HTMLButtonElement>('.action-orange');
    expect(btn).not.toBeNull();
    btn!.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Confirmar');
    expect(fixture.nativeElement.textContent).toContain('Cancelar');
  });

  it('sorts cards inside each group by createdAtUtc descending', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({
          items: [
            buildOrder({ id: 'older-received', code: 'OLD', createdAtUtc: '2026-08-04T10:00:00Z' }),
            buildOrder({ id: 'newer-received', code: 'NEW', createdAtUtc: '2026-08-04T10:05:00Z' }),
          ],
          totalItems: 2,
        });
      }

      if (status === OrderStatus.Preparing) {
        return of({
          items: [
            buildOrder({ id: 'older-accepted', code: 'P-OLD', status: OrderStatus.Preparing, createdAtUtc: '2026-08-04T10:10:00Z' }),
          ],
          totalItems: 1,
        });
      }

      if (status === OrderStatus.Delivered) {
        return of({
          items: [
            buildOrder({ id: 'newer-accepted', code: 'D-NEW', status: OrderStatus.Delivered, createdAtUtc: '2026-08-04T10:20:00Z', deliveryConfirmedAtUtc: '2026-08-04T10:25:00Z' }),
            buildOrder({ id: 'older-delivered', code: 'D-OLD', status: OrderStatus.Delivered, createdAtUtc: '2026-08-04T10:15:00Z', deliveryConfirmedAtUtc: '2026-08-04T10:18:00Z' }),
          ],
          totalItems: 2,
        });
      }

      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.newOrders().map((order) => order.id)).toEqual(['newer-received', 'older-received']);
    expect(fixture.componentInstance.statusGroups().preparing.map((order) => order.id)).toEqual(['older-accepted']);
    expect(fixture.componentInstance.boardColumns().map((column) => column.title))
      .toEqual(['Preparando', 'Pronto', 'Em entrega', 'Concluído']);
    expect(fixture.componentInstance.boardColumns()[3].orders.map((order) => order.id))
      .toEqual(['newer-accepted', 'older-delivered']);
  });

  it('prints the order when acceptance moves it from received to preparing', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.confirmAdvance(buildOrder({ id: 'accepted-order' }), OrderStatus.Preparing, 'Aceitar pedido');
    fixture.componentInstance.executeAdvance();

    expect(orderServiceMock.updateStoreOrderStatus).toHaveBeenCalledWith(
      'accepted-order',
      OrderStatus.Preparing,
      'Atualizado pelo painel do lojista',
      undefined,
    );
    expect(automaticPrintMock.enqueueAcceptedOrder).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'accepted-order' }),
    );
  });

  it('keeps the acceptance flow running when automatic printing fails', () => {
    automaticPrintMock.enqueueAcceptedOrder.mockRejectedValue(new Error('printer offline'));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.confirmAdvance(buildOrder({ id: 'accepted-order' }), OrderStatus.Preparing, 'Aceitar pedido');
    fixture.componentInstance.executeAdvance();

    expect(orderServiceMock.updateStoreOrderStatus).toHaveBeenCalledWith(
      'accepted-order',
      OrderStatus.Preparing,
      'Atualizado pelo painel do lojista',
      undefined,
    );
    expect(shellMock.notifyOrderChanged).toHaveBeenCalledWith('accepted-order');
    expect(orderServiceMock.getStoreOrders).toHaveBeenCalled();
    expect(toastServiceMock.showError).not.toHaveBeenCalled();
  });

  it('does not print when changing to a status other than preparing', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.confirmAdvance(
      buildOrder({ id: 'ready-order', status: OrderStatus.Preparing }),
      OrderStatus.Ready,
      'Marcar pronto',
    );
    fixture.componentInstance.executeAdvance();

    expect(automaticPrintMock.enqueueAcceptedOrder).not.toHaveBeenCalled();
  });

  it('optimistically moves an order to the next status before the silent reload, even when reload fails', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: 'acc', code: 'ACC', status: OrderStatus.Received })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.statusGroups().received.map((o) => o.id)).toEqual(['acc']);

    orderServiceMock.getStoreOrders.mockReturnValue(throwError(() => new Error('reload failed')));

    fixture.componentInstance.confirmAdvance(
      fixture.componentInstance.statusGroups().received[0],
      OrderStatus.Preparing,
      'Aceitar pedido',
    );
    fixture.componentInstance.executeAdvance();
    fixture.detectChanges();

    expect(fixture.componentInstance.statusGroups().received.length).toBe(0);
    expect(fixture.componentInstance.statusGroups().preparing.map((o) => o.id)).toEqual(['acc']);
  });

  it('consumes the order query param and highlights the target order with focus', () => {
    jest.useFakeTimers();
    activatedRouteMock.snapshot.queryParamMap = convertToParamMap({ order: 'target-order' });

    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: jest.fn(),
    });

    const scrollIntoViewSpy = jest.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(jest.fn());
    const focusSpy = jest.spyOn(HTMLElement.prototype, 'focus').mockImplementation(jest.fn());

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({
          items: [
            buildOrder({ id: 'target-order', code: 'TARGET', createdAtUtc: '2026-08-04T10:05:00Z' }),
            buildOrder({ id: 'other-order', code: 'OTHER', createdAtUtc: '2026-08-04T10:00:00Z' }),
          ],
          totalItems: 2,
        });
      }

      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();
    jest.runAllTimers();
    fixture.detectChanges();

    const targetCard = fixture.nativeElement.querySelector('[data-order-id="target-order"]');

    expect(targetCard).not.toBeNull();
    expect(targetCard.classList.contains('is-target')).toBe(true);
    expect(scrollIntoViewSpy).toHaveBeenCalled();
    expect(focusSpy).toHaveBeenCalled();
  });

  it('highlights and focuses an accepted order targeted by the query param', () => {
    jest.useFakeTimers();
    activatedRouteMock.snapshot.queryParamMap = convertToParamMap({ order: 'target-accepted' });

    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: jest.fn(),
    });

    const scrollIntoViewSpy = jest.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(jest.fn());
    const focusSpy = jest.spyOn(HTMLElement.prototype, 'focus').mockImplementation(jest.fn());

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({
          items: [buildOrder({ id: 'target-accepted', code: 'TARGET', status: OrderStatus.Preparing })],
          totalItems: 1,
        });
      }

      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();
    jest.runAllTimers();
    fixture.detectChanges();

    const targetCard = fixture.nativeElement.querySelector(
      '.status-col .order-card[data-order-id="target-accepted"]',
    );
    expect(targetCard).not.toBeNull();
    expect(targetCard.classList.contains('is-target')).toBe(true);
    expect(scrollIntoViewSpy).toHaveBeenCalled();
    expect(focusSpy).toHaveBeenCalled();
  });

  it('reloads orders when a new order pulse is emitted', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    shellMock.newOrderPulse.mockReturnValue({ id: 'pulse-1' });
    fixture.componentInstance['effectScheduler']?.();
    fixture.detectChanges();

    expect(orderServiceMock.getStoreOrders).toHaveBeenCalled();
  });

  it('shows code and customer contact on the new-order card in the top panel', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-123456', customerName: 'Joao Silva', customerPhoneNumber: '1199999' })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const refCard = expandOrderCard(fixture, '1');
    const toggle = findOrderToggle(refCard);
    expect(toggle.querySelector('.order-code')?.textContent).toContain('#URB-123456');
    expect(toggle.querySelector('.order-customer')?.textContent).toContain('Joao Silva');
    expect(refCard.textContent).toContain('1199999');
  });

  it('hides seller-completed orders from the day board', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Delivered) {
        return of({
          items: [
            buildOrder({ id: 'done', code: 'URB-1', status: OrderStatus.Delivered, sellerCompletedAtUtc: '2026-08-04T11:00:00Z' }),
            buildOrder({ id: 'pending', code: 'URB-2', status: OrderStatus.Delivered, deliveryConfirmedAtUtc: '2026-08-04T11:00:00Z' }),
          ],
          totalItems: 2,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.statusGroups().delivered.map((o) => o.id)).toEqual(['pending']);
    expect(fixture.componentInstance.boardColumns()[3].orders.map((o) => o.id)).toEqual(['pending']);
    expect(fixture.nativeElement.querySelector('.status-col .order-card[data-order-id="done"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('.status-col .order-card[data-order-id="pending"]')).not.toBeNull();
  });

  it('shows the Concluído action for delivered orders confirmed by the customer', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Delivered) {
        return of({ items: [buildOrder({ id: 'done', code: 'URB-1', status: OrderStatus.Delivered, deliveryConfirmedAtUtc: '2026-08-04T11:00:00Z' })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, 'done');
    expect(card.querySelector('.board-action.action-green')?.textContent).toContain('Concluído');
  });

  it('keeps a delivered order on the "Em entrega" column until the customer confirms', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Delivered) {
        return of({ items: [buildOrder({ id: 'wait', code: 'URB-3', status: OrderStatus.Delivered })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    // The order is delivered, but the handover is not confirmed yet: it stays in the operational
    // column so the seller keeps seeing it instead of it silently reaching Concluído.
    expect(fixture.componentInstance.statusGroups().delivered).toEqual([]);
    expect(fixture.componentInstance.statusGroups().onDelivery.map((o) => o.id)).toEqual(['wait']);

    const card = expandOrderCard(fixture, 'wait');
    expect(card.querySelector('.order-status-chip')?.textContent).toContain('Aguardando confirmação do cliente');
    expect(card.textContent).not.toContain('Concluído');
  });

  it('lets the seller finish a delivered order while the customer confirmation is pending', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Delivered) {
        return of({ items: [buildOrder({ id: 'wait', code: 'URB-3', status: OrderStatus.Delivered })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const waiting = fixture.componentInstance.statusGroups().onDelivery[0];
    expect(fixture.componentInstance.canComplete(waiting)).toBe(true);
    expect(fixture.componentInstance.cardAction(waiting)).toEqual({
      kind: 'complete',
      label: 'Finalizar entrega',
      css: 'action-green',
    });

    const card = expandOrderCard(fixture, 'wait');
    expect(card.querySelector('.board-action.action-green')?.textContent).toContain('Finalizar entrega');
  });

  it('allows completing a pickup order delivered at the counter without customer confirmation', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Delivered) {
        return of({ items: [buildOrder({ id: 'pickup-done', code: 'PU-2', status: OrderStatus.Delivered, fulfillmentType: FulfillmentType.PickUp })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const delivered = fixture.componentInstance.statusGroups().delivered[0];
    expect(fixture.componentInstance.canComplete(delivered)).toBe(true);

    const card = expandOrderCard(fixture, 'pickup-done');
    expect(card.textContent).toContain('Concluir retirada');
    expect(card.textContent).not.toContain('Concluído');
    expect(card.querySelector('.board-action.action-green')).not.toBeNull();
  });

  it('completes a pickup order through the Concluir retirada action', () => {
    orderServiceMock.completeOrder.mockReturnValue(of({ sellerCompletedAtUtc: '2026-08-04T12:00:00Z' }));
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Delivered) {
        return of({ items: [buildOrder({ id: 'pickup-done', code: 'PU-2', status: OrderStatus.Delivered, fulfillmentType: FulfillmentType.PickUp })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const action = fixture.componentInstance.cardAction(fixture.componentInstance.statusGroups().delivered[0]);
    expect(action).toEqual({ kind: 'complete', label: 'Concluir retirada', css: 'action-green' });

    const card = expandOrderCard(fixture, 'pickup-done');
    card.querySelector<HTMLButtonElement>('.board-action')!.click();
    fixture.detectChanges();

    expect(orderServiceMock.completeOrder).toHaveBeenCalledWith('pickup-done');
  });

  it('keeps totals and action in the card footer as the last element for differing item counts', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({
          items: [
            buildOrder({ id: 'many', code: 'MANY', status: OrderStatus.Preparing, total: 90 }),
            buildOrder({ id: 'one', code: 'ONE', status: OrderStatus.Preparing, total: 20 }),
          ],
          totalItems: 2,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockImplementation((id: string) => {
      const items = id === 'many'
        ? [
            { productName: 'Item 1', quantity: 1, unitPrice: 10, totalPrice: 10 },
            { productName: 'Item 2', quantity: 2, unitPrice: 20, totalPrice: 40 },
            { productName: 'Item 3', quantity: 1, unitPrice: 40, totalPrice: 40 },
          ]
        : [{ productName: 'Item 1', quantity: 2, unitPrice: 10, totalPrice: 20 }];
      return of({ id, code: id === 'many' ? 'MANY' : 'ONE', items, subtotal: 0, deliveryFee: 0, total: id === 'many' ? 90 : 20, createdAtUtc: '' });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    for (const id of ['many', 'one']) {
      const card = expandOrderCard(fixture, id);
      expect(card.firstElementChild?.classList.contains('order-card-toggle')).toBe(true);
      const body = orderBody(card);
      const last = body.lastElementChild;
      expect(last?.classList.contains('card-footer')).toBe(true);
      expect(last!.querySelector('.total-row')).not.toBeNull();
      expect(last!.querySelector('.board-action')).not.toBeNull();
      expect(last!.lastElementChild?.classList.contains('board-action')).toBe(true);
    }
  });

  it('bounds the item list of a long order without dropping items or hiding the actions', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({
          items: [buildOrder({ id: 'long', code: 'LONG', status: OrderStatus.Preparing, total: 240 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    const items = Array.from({ length: 24 }, (_, index) => ({
      productName: `Item ${index + 1}`,
      quantity: 1,
      unitPrice: 10,
      totalPrice: 10,
    }));
    orderServiceMock.getStoreOrder.mockReturnValue(
      of({ id: 'long', code: 'LONG', items, subtotal: 240, deliveryFee: 0, total: 240, createdAtUtc: '' }),
    );

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, 'long');
    const list = card.querySelector<HTMLElement>('.card-items');
    expect(list).not.toBeNull();

    // The bound only clips visually: every ordered item stays in the DOM and in the list.
    expect(list!.querySelectorAll('.item-block')).toHaveLength(24);

    // The list is the single scroll region and is reachable by keyboard.
    expect(list!.getAttribute('role')).toBe('group');
    expect(list!.getAttribute('tabindex')).toBe('0');
    expect(list!.getAttribute('aria-label')).toContain('LONG');
    expect(list!.getAttribute('aria-label')).toContain('24');
    expect(card.querySelector('.items-count')?.textContent?.trim()).toBe('24');

    // Totals and every action still render, after the item list, inside the same card.
    const footer = card.querySelector<HTMLElement>('.card-footer');
    expect(footer).not.toBeNull();
    expect(orderBody(card).lastElementChild?.classList.contains('card-footer')).toBe(true);
    expect(footer!.querySelector('.total-row')).not.toBeNull();
    expect(footer!.querySelector('.card-print-button')).not.toBeNull();
    expect(footer!.querySelector('.board-action')).not.toBeNull();
  });

  it('renders an already concluded pickup in the Concluído column instead of Pronto', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildOrder({
            id: 'pickup-taken',
            code: 'PU-9',
            status: OrderStatus.Ready,
            fulfillmentType: FulfillmentType.PickUp,
            sellerCompletedAtUtc: '2026-08-04T12:00:00Z',
          })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    // Pickup keeps OrderStatus.Ready after the handover, so `SellerCompletedAtUtc` is what
    // moves it out of Pronto and into the Concluído column (the same review state a delivered
    // order has until the seller clears the board).
    expect(fixture.componentInstance.statusGroups().ready).toEqual([]);
    expect(fixture.componentInstance.statusGroups().delivered.map((order) => order.id))
      .toEqual(['pickup-taken']);
    expect(fixture.componentInstance.boardColumns()[1].orders).toEqual([]);
    expect(fixture.componentInstance.boardColumns()[3].orders.map((order) => order.id))
      .toEqual(['pickup-taken']);

    const card = findOrderCard(fixture, 'pickup-taken');
    expect(card.textContent).not.toContain('Concluir retirada');
    expect(card.querySelector('.board-action')).toBeNull();
  });

  it('labels a concluded pickup as Retirado instead of Pronto para retirada', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildOrder({
            id: 'pickup-taken',
            code: 'PU-9',
            status: OrderStatus.Ready,
            fulfillmentType: FulfillmentType.PickUp,
            sellerCompletedAtUtc: '2026-08-04T12:00:00Z',
          })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      ...buildOrder({
        id: 'pickup-taken',
        code: 'PU-9',
        status: OrderStatus.Ready,
        fulfillmentType: FulfillmentType.PickUp,
        sellerCompletedAtUtc: '2026-08-04T12:00:00Z',
      }),
      items: [],
      history: [],
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = findOrderCard(fixture, 'pickup-taken');
    // The technical status stays Ready; the seller confirmation is the concluded marker.
    expect(fixture.componentInstance.statusGroups().delivered[0].status).toBe(OrderStatus.Ready);
    expect(card.querySelector('.order-status-chip')?.textContent?.trim()).toBe('Retirado');
    expect(card.querySelector('.status-done-label')?.textContent?.trim()).toBe('Retirado');
    expect(card.textContent).not.toContain('Pronto para retirada');
    expect(card.textContent).not.toContain('Concluir retirada');
    expect(card.querySelector('.board-action')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('.status-col[data-status-tone="ready"] [data-order-id="pickup-taken"]'),
    ).toBeNull();

    // The details dialog uses the same concluded label.
    fixture.componentInstance.openOrderDetails('pickup-taken');
    fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector('.order-details-dialog') as HTMLElement | null;
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Retirado');
    expect(dialog!.textContent).not.toContain('Pronto para retirada');
  });

  it('labels a pickup that is ready and not yet collected as Pronto para retirada', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildOrder({
            id: 'pickup-ready',
            code: 'PU-1',
            status: OrderStatus.Ready,
            fulfillmentType: FulfillmentType.PickUp,
          })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = findOrderCard(fixture, 'pickup-ready');
    expect(card.querySelector('.order-status-chip')?.textContent?.trim()).toBe('Pronto para retirada');
    expect(card.textContent).not.toContain('Retirado');
    expect(card.textContent).toContain('Concluir retirada');
  });

  it('moves a picked-up order to the Concluído column through Concluir retirada', () => {
    orderServiceMock.completeOrder.mockReturnValue(of({
      id: 'pickup-taken',
      code: 'PU-9',
      status: OrderStatus.Ready,
      fulfillmentType: FulfillmentType.PickUp,
      sellerCompletedAtUtc: '2026-08-04T12:00:00Z',
      items: [],
      total: 0,
      createdAtUtc: '',
    }));
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildOrder({
            id: 'pickup-taken',
            code: 'PU-9',
            status: OrderStatus.Ready,
            fulfillmentType: FulfillmentType.PickUp,
          })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.statusGroups().ready.map((order) => order.id))
      .toEqual(['pickup-taken']);

    fixture.componentInstance.completeOrder(fixture.componentInstance.statusGroups().ready[0]);
    fixture.detectChanges();

    expect(orderServiceMock.completeOrder).toHaveBeenCalledWith('pickup-taken');
    expect(fixture.componentInstance.statusGroups().ready).toEqual([]);
    expect(fixture.componentInstance.statusGroups().delivered.map((order) => order.id))
      .toEqual(['pickup-taken']);
    // The order stays on the day board as a concluded pickup instead of disappearing.
    expect(fixture.nativeElement.querySelector('.order-card[data-order-id="pickup-taken"]')).not.toBeNull();
    expect(
      fixture.nativeElement.querySelector('.status-col[data-status-tone="delivered"] [data-order-id="pickup-taken"]'),
    ).not.toBeNull();
    // The technical status is preserved and only the copy changes to the concluded state.
    const card = findOrderCard(fixture, 'pickup-taken');
    expect(fixture.componentInstance.statusGroups().delivered[0].status).toBe(OrderStatus.Ready);
    expect(card.querySelector('.order-status-chip')?.textContent?.trim()).toBe('Retirado');
    expect(card.textContent).not.toContain('Pronto para retirada');
    expect(card.textContent).not.toContain('Concluir retirada');
    expect(card.querySelector('.board-action')).toBeNull();
    expect(toastServiceMock.showSuccess).toHaveBeenCalled();
  });

  it('keeps a concluded pickup on the board when an event refreshes its details', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildOrder({
            id: 'pickup-taken',
            code: 'PU-9',
            status: OrderStatus.Ready,
            fulfillmentType: FulfillmentType.PickUp,
          })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: 'pickup-taken',
      code: 'PU-9',
      status: OrderStatus.Ready,
      fulfillmentType: FulfillmentType.PickUp,
      sellerCompletedAtUtc: '2026-08-04T12:00:00Z',
      items: [],
      total: 0,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(
      ([name]: [string]) => name === 'OrderStatusUpdated',
    )?.[1];
    expect(listener).toBeDefined();
    listener({ orderId: 'pickup-taken', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T12:00:00Z' });
    fixture.detectChanges();

    expect(fixture.componentInstance.statusGroups().ready).toEqual([]);
    expect(fixture.componentInstance.statusGroups().delivered.map((order) => order.id))
      .toEqual(['pickup-taken']);
    expect(fixture.nativeElement.querySelector('.order-card[data-order-id="pickup-taken"]')).not.toBeNull();
  });

  it('does not render the WhatsApp or send-deliveries feature in the orders dashboard', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildDeliveryOrder({ id: 'ready-1', code: 'RDY-1', status: OrderStatus.Ready })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    // The WhatsApp sharing/send-deliveries flow was removed from this dashboard; the delivery
    // route endpoints stay in the API and in the routes page.
    expect(fixture.nativeElement.querySelector('.send-deliveries-trigger')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Enviar entregas');
    expect(fixture.nativeElement.querySelector('.bi-whatsapp')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Compartilhar rota');
    expect(fixture.nativeElement.textContent).not.toContain('Compartilhar entrega');

    const template = fs.readFileSync(
      path.join(__dirname, 'seller-orders-page.component.html'),
      'utf8',
    );
    const scss = fs.readFileSync(
      path.join(__dirname, 'seller-orders-page.component.scss'),
      'utf8',
    );
    expect(template).not.toContain('send-deliveries');
    expect(template).not.toContain('sendDeliveries');
    expect(template).not.toContain('whatsAppUrl');
    expect(scss).not.toContain('send-deliveries');
    expect(scss).not.toContain('assigned-driver-whatsapp');
  });

  it('offers the manual reprint on every open order of every column', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [
            buildDeliveryOrder({ id: 'assigned', code: 'ASG-1', status: OrderStatus.Ready }),
            buildDeliveryOrder({
              id: 'unassigned',
              code: 'FREE-1',
              status: OrderStatus.Ready,
              deliveryDriverId: undefined,
              deliveryDriverName: undefined,
            }),
            buildDeliveryOrder({
              id: 'pickup',
              code: 'PKP-1',
              status: OrderStatus.Ready,
              fulfillmentType: FulfillmentType.PickUp,
              deliveryDriverId: undefined,
              deliveryDriverName: undefined,
            }),
          ],
          totalItems: 3,
        });
      }
      if (status === OrderStatus.Delivered) {
        return of({
          items: [
            // A completed delivery leaves the board; a completed pickup is what the terminal column
            // shows next to the cancelled orders.
            buildOrder({
              id: 'concluded-pickup',
              code: 'DONE-1',
              status: OrderStatus.Ready,
              fulfillmentType: FulfillmentType.PickUp,
              sellerCompletedAtUtc: '2026-08-04T12:00:00Z',
            }),
            buildOrder({ id: 'cancelled', code: 'CXL-1', status: OrderStatus.Cancelled }),
          ],
          totalItems: 2,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    for (const orderId of ['assigned', 'unassigned', 'pickup', 'concluded-pickup']) {
      const order = fixture.componentInstance.orders().find((item) => item.id === orderId)!;
      expect(fixture.componentInstance.canPrintOrder(order)).toBe(true);

      const card = expandOrderCard(fixture, orderId);
      expect(card.querySelector('.card-print-button')).not.toBeNull();
    }

    // The cancelled card shares the terminal column but has no ticket worth handing out.
    const cancelled = fixture.componentInstance.orders().find((item) => item.id === 'cancelled')!;
    expect(fixture.componentInstance.canPrintOrder(cancelled)).toBe(false);
    expect(expandOrderCard(fixture, 'cancelled').querySelector('.card-print-button')).toBeNull();

    const card = findOrderCard(fixture, 'assigned');
    const printButton = card.querySelector<HTMLButtonElement>('.card-print-button')!;
    expect(printButton.textContent).toContain('Imprimir pedido');
    expect(printButton.getAttribute('aria-label')).toContain('ASG-1');
  });

  it('hides the manual reprint on a cancelled order and when no printer is configured', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Cancelled) {
        return of({
          items: [buildOrder({ id: 'cancelled', code: 'CXL-1', status: OrderStatus.Cancelled })],
          totalItems: 1,
        });
      }
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildDeliveryOrder({ id: 'ready', code: 'RDY-1', status: OrderStatus.Ready })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const cancelled = fixture.componentInstance.visibleOrders().find((order) => order.id === 'cancelled')!;
    expect(fixture.componentInstance.canPrintOrder(cancelled)).toBe(false);
    expect(expandOrderCard(fixture, 'cancelled').querySelector('.card-print-button')).toBeNull();

    // A transport that needs a named printer, with none chosen, hides the button instead of
    // letting the seller press it only to be told to configure one.
    printingServiceMock.config.set({ printerName: '  ', connectionType: 'local-agent' });
    fixture.detectChanges();
    expect(expandOrderCard(fixture, 'ready').querySelector('.card-print-button')).toBeNull();

    // The browser fallback prints through the system dialog and needs no device name.
    printingServiceMock.config.set({ printerName: '', connectionType: 'browser-print' });
    fixture.detectChanges();
    expect(findOrderCard(fixture, 'ready').querySelector('.card-print-button')).not.toBeNull();
  });

  it('prints the expanded order through the configured printer with the motoboy name', async () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildDeliveryOrder({ id: 'order-print', code: 'PRT-1', status: OrderStatus.Ready })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      ...buildDeliveryOrder({ id: 'order-print', code: 'PRT-1', status: OrderStatus.Ready }),
      items: [{ productName: 'X-burguer', quantity: 1, unitPrice: 20, totalPrice: 20 }],
      history: [],
    }));
    printingServiceMock.printOrderFromDetails.mockResolvedValue({
      ok: true,
      mode: 'local-agent',
      message: 'Pedido #PRT-1 enviado para POS-58 Balcão.',
      printedAtUtc: '2026-08-20T00:00:00.000Z',
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, 'order-print');
    card.querySelector<HTMLButtonElement>('.card-print-button')!.click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(printingServiceMock.printOrderFromDetails).toHaveBeenCalledTimes(1);
    const [details, operationKey, options] = printingServiceMock.printOrderFromDetails.mock.calls[0];
    expect(details.id).toBe('order-print');
    expect(details.items[0].productName).toBe('X-burguer');
    expect(operationKey).toMatch(/^manual:order-print:/);
    expect(options).toEqual({ deliveryDriverName: 'Ana Motoboy' });
    // The toast carries the transport's own message, so the browser fallback never reads
    // "enviado para ." on a printer that has no configured name.
    expect(toastServiceMock.showSuccess).toHaveBeenCalledWith('Pedido #PRT-1 enviado para POS-58 Balcão.');
    expect(fixture.componentInstance.printingOrderId()).toBeNull();
  });

  it('keeps a unique operation key per manual print so a reprint is never deduplicated', async () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildDeliveryOrder({ id: 'order-print', code: 'PRT-1', status: OrderStatus.Ready })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const order = fixture.componentInstance.statusGroups().ready[0];
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValueOnce(1_000).mockReturnValueOnce(2_000);

    await fixture.componentInstance.printOrder(order);
    await fixture.componentInstance.printOrder(order);

    expect(printingServiceMock.printOrderFromDetails).toHaveBeenCalledTimes(2);
    const keys = printingServiceMock.printOrderFromDetails.mock.calls.map((call) => call[1]);
    expect(keys).toEqual(['manual:order-print:1000', 'manual:order-print:2000']);
  });

  it('blocks a second print while the first one is still running', async () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildDeliveryOrder({ id: 'order-print', code: 'PRT-1', status: OrderStatus.Ready })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      ...buildDeliveryOrder({ id: 'order-print', code: 'PRT-1', status: OrderStatus.Ready }),
      items: [],
      history: [],
    }));

    let finishPrint: ((result: unknown) => void) | undefined;
    printingServiceMock.printOrderFromDetails.mockReturnValue(new Promise((resolve) => {
      finishPrint = resolve;
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const order = fixture.componentInstance.statusGroups().ready[0];
    const first = fixture.componentInstance.printOrder(order);
    const second = fixture.componentInstance.printOrder(order);

    expect(printingServiceMock.printOrderFromDetails).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.printingOrderId()).toBe('order-print');

    finishPrint!({ ok: true, mode: 'local-agent', message: 'ok', printedAtUtc: '2026-08-20T00:00:00.000Z' });
    await Promise.all([first, second]);

    expect(fixture.componentInstance.printingOrderId()).toBeNull();
  });

  it('reports a print failure and a missing printer configuration through the toast', async () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildDeliveryOrder({ id: 'order-print', code: 'PRT-1', status: OrderStatus.Ready })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const order = fixture.componentInstance.statusGroups().ready[0];
    printingServiceMock.printOrderFromDetails.mockResolvedValue({
      ok: false,
      mode: 'local-agent',
      message: 'Impressora sem papel',
      printedAtUtc: '2026-08-20T00:00:00.000Z',
    });

    await fixture.componentInstance.printOrder(order);
    expect(toastServiceMock.showError).toHaveBeenCalledWith('Impressora sem papel');
    expect(fixture.componentInstance.printingOrderId()).toBeNull();

    printingServiceMock.config.set({ printerName: '', connectionType: 'local-agent' });
    await fixture.componentInstance.printOrder(order);
    expect(printingServiceMock.printOrderFromDetails).toHaveBeenCalledTimes(1);
    expect(toastServiceMock.showError).toHaveBeenCalledWith(
      'Configure a impressora da loja em Impressão antes de imprimir.',
    );
  });

  it('completes an order and removes it from the board on success', () => {
    orderServiceMock.completeOrder.mockReturnValue(of({ sellerCompletedAtUtc: '2026-08-04T12:00:00Z' }));
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Delivered) {
        return of({ items: [buildOrder({ id: 'done', code: 'URB-1', status: OrderStatus.Delivered, deliveryConfirmedAtUtc: '2026-08-04T11:00:00Z' })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.completeOrder(fixture.componentInstance.statusGroups().delivered[0]);

    expect(orderServiceMock.completeOrder).toHaveBeenCalledWith('done');
    expect(fixture.componentInstance.statusGroups().delivered.length).toBe(0);
    expect(toastServiceMock.showSuccess).toHaveBeenCalled();
  });

  it('shows a loading state and disables the action while completing', () => {
    const subject = new Subject<any>();
    orderServiceMock.completeOrder.mockReturnValue(subject.asObservable());
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Delivered) {
        return of({ items: [buildOrder({ id: 'done', code: 'URB-1', status: OrderStatus.Delivered, deliveryConfirmedAtUtc: '2026-08-04T11:00:00Z' })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expandOrderCard(fixture, 'done');
    fixture.componentInstance.completeOrder(fixture.componentInstance.statusGroups().delivered[0]);
    fixture.detectChanges();

    expect(fixture.componentInstance.completingOrderId()).toBe('done');
    expect(fixture.nativeElement.textContent).toContain('Concluindo');
    expect(fixture.nativeElement.querySelector('.board-action.action-green').disabled).toBe(true);

    subject.next({ sellerCompletedAtUtc: '2026-08-04T12:00:00Z' });
    subject.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.completingOrderId()).toBeNull();
  });

  it('releases the Concluído button when completion fails', () => {
    orderServiceMock.completeOrder.mockReturnValue(throwError(() => new Error('fail')));
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Delivered) {
        return of({ items: [buildOrder({ id: 'done', code: 'URB-1', status: OrderStatus.Delivered, deliveryConfirmedAtUtc: '2026-08-04T11:00:00Z' })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.completeOrder(fixture.componentInstance.statusGroups().delivered[0]);

    expect(fixture.componentInstance.completingOrderId()).toBeNull();
    expect(fixture.componentInstance.statusGroups().delivered.length).toBe(1);
    expect(toastServiceMock.showError).toHaveBeenCalled();
  });

  it('patches the affected order from OrderStatusUpdated without reloading the board', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: '2', code: 'DEF', status: OrderStatus.Preparing })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '2',
      code: 'DEF',
      status: OrderStatus.Ready,
      items: [],
      total: 50,
      createdAtUtc: '2026-08-04T10:00:00Z',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(([name]: [string]) => name === 'OrderStatusUpdated')?.[1];
    expect(listener).toBeDefined();

    const boardCallsBefore = orderServiceMock.getStoreOrders.mock.calls.length;
    const detailCallsBefore = orderServiceMock.getStoreOrder.mock.calls.length;

    listener({ orderId: '2', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T10:05:00Z' });
    fixture.detectChanges();

    // The board is patched in place; only the affected order is read again.
    expect(orderServiceMock.getStoreOrders.mock.calls.length).toBe(boardCallsBefore);
    expect(orderServiceMock.getStoreOrder.mock.calls.length).toBe(detailCallsBefore + 1);
    expect(orderServiceMock.getStoreOrder).toHaveBeenLastCalledWith('2');
    expect(fixture.componentInstance.statusGroups().preparing).toHaveLength(0);
    expect(fixture.componentInstance.statusGroups().ready.map((order) => order.id)).toEqual(['2']);
  });

  it('does not reload or regress the board for duplicated and out-of-order status events', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: '2', code: 'DEF', status: OrderStatus.Preparing })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(([name]: [string]) => name === 'OrderStatusUpdated')?.[1];
    expect(listener).toBeDefined();

    listener({ orderId: '2', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T10:10:00Z' });
    fixture.detectChanges();
    expect(fixture.componentInstance.statusGroups().ready.map((order) => order.id)).toEqual(['2']);

    const boardCalls = orderServiceMock.getStoreOrders.mock.calls.length;
    const detailCalls = orderServiceMock.getStoreOrder.mock.calls.length;

    // Same event again: no new read.
    listener({ orderId: '2', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T10:10:00Z' });
    // Older event: dropped instead of moving the card back.
    listener({ orderId: '2', status: OrderStatus.Preparing, changedAtUtc: '2026-08-04T10:00:00Z' });
    fixture.detectChanges();

    expect(orderServiceMock.getStoreOrders.mock.calls.length).toBe(boardCalls);
    expect(orderServiceMock.getStoreOrder.mock.calls.length).toBe(detailCalls);
    expect(fixture.componentInstance.statusGroups().preparing).toHaveLength(0);
    expect(fixture.componentInstance.statusGroups().ready.map((order) => order.id)).toEqual(['2']);
  });

  it('reloads the board once when a status event arrives for an order it does not have', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(([name]: [string]) => name === 'OrderStatusUpdated')?.[1];
    expect(listener).toBeDefined();

    const before = orderServiceMock.getStoreOrders.mock.calls.length;
    listener({ orderId: 'unknown', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T10:10:00Z' });
    listener({ orderId: 'other-unknown', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T10:10:01Z' });

    // A burst of events for orders outside the board must not become a request storm.
    expect(orderServiceMock.getStoreOrders.mock.calls.length).toBe(before + BOARD_STATUS_REQUESTS);
    // The status payload alone cannot add a row, so no unsafe optimistic patch happens.
    expect(fixture.componentInstance.orders()).toEqual([]);
  });

  it('allows another unknown-order reconcile after the throttle window', () => {
    const nowSpy = jest.spyOn(Date, 'now');
    let now = 1_000_000;
    nowSpy.mockImplementation(() => now);

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(([name]: [string]) => name === 'OrderStatusUpdated')?.[1];
    expect(listener).toBeDefined();

    const before = orderServiceMock.getStoreOrders.mock.calls.length;
    listener({ orderId: 'unknown', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T10:10:00Z' });
    expect(orderServiceMock.getStoreOrders.mock.calls.length).toBe(before + BOARD_STATUS_REQUESTS);

    now += 5_000;
    listener({ orderId: 'unknown-2', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T10:11:00Z' });
    expect(orderServiceMock.getStoreOrders.mock.calls.length).toBe(before + BOARD_STATUS_REQUESTS * 2);
  });

  it('coalesces unknown-order reconciliations while one board reload is in flight', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(([name]: [string]) => name === 'OrderStatusUpdated')?.[1];
    expect(listener).toBeDefined();

    const pending = new Subject<{ items: any[]; totalItems: number }>();
    orderServiceMock.getStoreOrders.mockImplementation(() => pending.asObservable());

    const before = orderServiceMock.getStoreOrders.mock.calls.length;
    listener({ orderId: 'unknown', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T10:10:00Z' });
    listener({ orderId: 'unknown', status: OrderStatus.Delivered, changedAtUtc: '2026-08-04T10:11:00Z' });

    // One pending reload covers both unknown-order events.
    expect(orderServiceMock.getStoreOrders.mock.calls.length).toBe(before + BOARD_STATUS_REQUESTS);
  });

  it('keeps the newest status when the point read for a status event resolves late', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: '2', code: 'DEF', status: OrderStatus.Preparing })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const staleRead = new Subject<any>();
    const freshRead = new Subject<any>();
    let detailCalls = 0;
    orderServiceMock.getStoreOrder.mockImplementation(() => {
      detailCalls += 1;
      if (detailCalls === 1) {
        return of({
          id: '2',
          code: 'DEF',
          status: OrderStatus.Preparing,
          items: [],
          total: 50,
          createdAtUtc: '2026-08-04T10:00:00Z',
        });
      }
      return detailCalls === 2 ? staleRead.asObservable() : freshRead.asObservable();
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(([name]: [string]) => name === 'OrderStatusUpdated')?.[1];
    expect(listener).toBeDefined();

    listener({ orderId: '2', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T10:10:00Z' });
    listener({ orderId: '2', status: OrderStatus.OnDelivery, changedAtUtc: '2026-08-04T10:20:00Z' });
    fixture.detectChanges();

    expect(fixture.componentInstance.statusGroups().onDelivery.map((order) => order.id)).toEqual(['2']);

    // The first read belongs to the older event and must not move the card back.
    staleRead.next({ id: '2', code: 'DEF', status: OrderStatus.Ready, items: [], total: 50, createdAtUtc: '2026-08-04T10:00:00Z' });
    staleRead.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.statusGroups().onDelivery.map((order) => order.id)).toEqual(['2']);

    // The queued read brings the latest authoritative state.
    expect(detailCalls).toBe(3);
    freshRead.next({ id: '2', code: 'DEF', status: OrderStatus.OnDelivery, items: [], total: 50, createdAtUtc: '2026-08-04T10:00:00Z' });
    freshRead.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.statusGroups().onDelivery.map((order) => order.id)).toEqual(['2']);
    expect(detailCalls).toBe(3);
  });

  it('removes an order from the board when the point read reports it as completed', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Delivered) {
        return of({
          items: [buildOrder({ id: 'done', code: 'DONE', status: OrderStatus.Delivered, deliveryConfirmedAtUtc: '2026-08-04T11:00:00Z' })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: 'done',
      code: 'DONE',
      status: OrderStatus.Delivered,
      deliveryConfirmedAtUtc: '2026-08-04T11:00:00Z',
      sellerCompletedAtUtc: '2026-08-04T12:00:00Z',
      items: [],
      total: 50,
      createdAtUtc: '2026-08-04T10:00:00Z',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(([name]: [string]) => name === 'OrderStatusUpdated')?.[1];
    expect(listener).toBeDefined();

    listener({ orderId: 'done', status: OrderStatus.Delivered, changedAtUtc: '2026-08-04T12:00:00Z' });
    fixture.detectChanges();

    expect(fixture.componentInstance.orders()).toEqual([]);
  });

  it('does not apply a status event while the detached window owns the board', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: '2', code: 'DEF', status: OrderStatus.Preparing })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(([name]: [string]) => name === 'OrderStatusUpdated')?.[1];
    expect(listener).toBeDefined();

    ordersWindowMock.isDetached.set(true);
    const boardCalls = orderServiceMock.getStoreOrders.mock.calls.length;
    const detailCalls = orderServiceMock.getStoreOrder.mock.calls.length;

    listener({ orderId: '2', status: OrderStatus.Ready, changedAtUtc: '2026-08-04T10:10:00Z' });
    fixture.detectChanges();

    expect(orderServiceMock.getStoreOrders.mock.calls.length).toBe(boardCalls);
    expect(orderServiceMock.getStoreOrder.mock.calls.length).toBe(detailCalls);
  });

  it('reloads the board once after reconnecting to recover missed events', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const before = orderServiceMock.getStoreOrders.mock.calls.length;

    signalRServiceMock.isSellerConnected.set(true);
    fixture.detectChanges();

    expect(orderServiceMock.getStoreOrders.mock.calls.length).toBe(before + BOARD_STATUS_REQUESTS);

    const afterReconnect = orderServiceMock.getStoreOrders.mock.calls.length;
    signalRServiceMock.isSellerConnected.set(true);
    fixture.detectChanges();

    expect(orderServiceMock.getStoreOrders.mock.calls.length).toBe(afterReconnect);
  });

  it('enqueues automatic printing when the seller acceptance event arrives', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(
      ([name]: [string]) => name === 'OrderAcceptedForPrinting',
    )?.[1];
    expect(listener).toBeDefined();

    listener({ orderId: 'accepted-order', storeId: 'store-1', sequence: 2, acceptedAtUtc: '2026-10-19T12:00:00Z' });

    expect(automaticPrintMock.enqueueAcceptedOrder).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'accepted-order', sequence: 2 }),
    );
  });

  it('reconciles accepted orders after loading the board and after reconnecting', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(automaticPrintMock.reconcilePendingJobs).toHaveBeenCalled();

    automaticPrintMock.reconcilePendingJobs.mockClear();
    signalRServiceMock.isSellerConnected.set(true);
    fixture.detectChanges();

    expect(automaticPrintMock.reconcilePendingJobs).toHaveBeenCalled();
  });

  it('removes the OrderStatusUpdated listener on destroy', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const listener = signalRServiceMock.onSellerEvent.mock.calls.find(([name]: [string]) => name === 'OrderStatusUpdated')?.[1];
    expect(listener).toBeDefined();

    fixture.destroy();

    expect(signalRServiceMock.removeSellerListener).toHaveBeenCalledWith('OrderStatusUpdated', listener);
  });

  it('does not show the fullscreen toggle outside Windows', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.kiosk-toggle')).toBeNull();
  });

  describe('fullscreen kiosk on Windows', () => {
    let fullscreenElement: Element | null;
    let requestFullscreenMock: jest.Mock;
    let exitFullscreenMock: jest.Mock;

    beforeEach(() => {
      isWindowsPlatformMock.mockReturnValue(true);
      fullscreenElement = null;

      Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement });

      requestFullscreenMock = jest.fn(() => {
        fullscreenElement = document.documentElement;
        return Promise.resolve();
      });
      Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: requestFullscreenMock });

      exitFullscreenMock = jest.fn(() => {
        fullscreenElement = null;
        return Promise.resolve();
      });
      Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreenMock });
    });

    it('shows the fullscreen toggle with an accessible pressed state', () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      const button = fixture.nativeElement.querySelector('.kiosk-toggle');
      expect(button).not.toBeNull();
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });

    it('enters fullscreen via requestFullscreen and reflects the state', async () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      await fixture.componentInstance.toggleFullscreen();
      fixture.detectChanges();

      expect(requestFullscreenMock).toHaveBeenCalled();
      expect(fixture.componentInstance.isFullscreen()).toBe(true);

      const button = fixture.nativeElement.querySelector('.kiosk-toggle');
      expect(button.getAttribute('aria-pressed')).toBe('true');
    });

    it('exits fullscreen when Escape is pressed', async () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      await fixture.componentInstance.toggleFullscreen();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      expect(exitFullscreenMock).toHaveBeenCalled();
      expect(fixture.componentInstance.isFullscreen()).toBe(false);
    });

    it('ignores non-Escape keys while in fullscreen', async () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      await fixture.componentInstance.toggleFullscreen();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

      expect(exitFullscreenMock).not.toHaveBeenCalled();
    });

    it('cleans up fullscreen listeners on destroy', () => {
      const removeSpy = jest.spyOn(document, 'removeEventListener');

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();
      fixture.destroy();

      expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
      expect(removeSpy).toHaveBeenCalledWith('fullscreenchange', expect.any(Function));

      removeSpy.mockRestore();
    });
  });

  it('keeps the newest load result and drops a stale load that resolves later', () => {
    const firstLoadSubjects: Subject<{ items: any[]; totalItems: number }>[] = [];
    let callCount = 0;

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      callCount += 1;
      if (callCount <= 5) {
        const subject = new Subject<{ items: any[]; totalItems: number }>();
        firstLoadSubjects.push(subject);
        return subject.asObservable();
      }
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: 'fresh', code: 'FRESH', customerName: 'Novo' })], totalItems: 1 });
      }
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'prep', code: 'PREP', status: OrderStatus.Preparing })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.load({ silent: true });
    fixture.detectChanges();

    expect(fixture.componentInstance.orders().map((order) => order.id)).toContain('fresh');

    for (const subject of firstLoadSubjects) {
      subject.next({ items: [], totalItems: 0 });
      subject.complete();
    }
    fixture.detectChanges();

    expect(fixture.componentInstance.orders().map((order) => order.id)).toContain('fresh');
  });

  it('opens full order details from the expanded new-order card', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({
          items: [buildOrder({ id: '1', code: 'URB-123', customerName: 'Maria', customerPhoneNumber: '119888', addressSummary: 'Av. Principal 100', paymentMethod: PaymentMethod.PixOnline, total: 75 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1',
      code: 'URB-123',
      items: [{ productName: 'X-Burger', quantity: 2, unitPrice: 30, totalPrice: 60 }],
      total: 75,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    const detailsTrigger = card.querySelector<HTMLButtonElement>('.details-trigger');
    expect(detailsTrigger).not.toBeNull();
    detailsTrigger!.click();
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('URB-123');
    expect(dialog.textContent).toContain('Maria');
    expect(dialog.textContent).toContain('119888');
    expect(dialog.textContent).toContain('Av. Principal 100');
    expect(dialog.textContent).toContain('Pix já pago');
    expect(dialog.textContent).toContain('X-Burger');
  });

  it('opens the same full details modal from the expanded top-panel card without triggering accept', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({
          items: [buildOrder({ id: '1', code: 'URB-123', customerName: 'Maria', customerPhoneNumber: '119888', addressSummary: 'Av. Principal 100', paymentMethod: PaymentMethod.PixOnline, total: 75 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1',
      code: 'URB-123',
      items: [{ productName: 'X-Burger', quantity: 2, unitPrice: 30, totalPrice: 60 }],
      total: 75,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    const detailsTrigger = card.querySelector<HTMLButtonElement>('.details-trigger');
    expect(detailsTrigger).not.toBeNull();

    const acceptBtn = card.querySelector('.board-action');
    expect(acceptBtn).not.toBeNull();

    detailsTrigger!.click();
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('URB-123');
    expect(dialog.textContent).toContain('Maria');
    expect(dialog.textContent).toContain('X-Burger');

    expect(orderServiceMock.updateStoreOrderStatus).not.toHaveBeenCalled();
    expect(fixture.componentInstance.pendingAction()).toBeNull();
  });

  it('shows a details trigger in every status column card that opens details without advancing', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      const items: any[] = [];
      if (status === OrderStatus.Preparing) items.push(buildOrder({ id: 'prep', code: 'PREP', status: OrderStatus.Preparing }));
      if (status === OrderStatus.Ready) items.push(buildOrder({ id: 'ready', code: 'READY', status: OrderStatus.Ready }));
      if (status === OrderStatus.OnDelivery) items.push(buildOrder({ id: 'deliv', code: 'DELIV', status: OrderStatus.OnDelivery }));
      if (status === OrderStatus.Delivered) items.push(buildOrder({ id: 'done', code: 'DONE', status: OrderStatus.Delivered, deliveryConfirmedAtUtc: '2026-08-04T11:00:00Z' }));
      return of({ items, totalItems: items.length });
    });
    orderServiceMock.getStoreOrder.mockImplementation((id: string) => of({
      id,
      code: { prep: 'PREP', ready: 'READY', deliv: 'DELIV', done: 'DONE' }[id] ?? '',
      customerName: 'Cliente',
      items: [],
      subtotal: 0,
      deliveryFee: 0,
      total: 0,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    for (const [id, code] of [['prep', 'PREP'], ['ready', 'READY'], ['deliv', 'DELIV'], ['done', 'DONE']] as const) {
      const card = expandOrderCard(fixture, id);
      const detailsButton = card.querySelector<HTMLButtonElement>('.details-trigger');
      expect(detailsButton).not.toBeNull();
      detailsButton!.click();
      fixture.detectChanges();

      const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
      expect(dialog.textContent).toContain(code);

      fixture.componentInstance.closeOrderDetails();
      fixture.detectChanges();
    }

    expect(orderServiceMock.updateStoreOrderStatus).not.toHaveBeenCalled();
    expect(fixture.componentInstance.pendingAction()).toBeNull();
  });

  it('prefetches order items for accepted orders', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'prep-1', code: 'PREP-1', status: OrderStatus.Preparing, customerName: 'Carlos', total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: 'prep-1',
      code: 'PREP-1',
      items: [{ productName: 'Suco', quantity: 1, unitPrice: 12, totalPrice: 12 }],
      subtotal: 40,
      deliveryFee: 0,
      total: 40,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(orderServiceMock.getStoreOrder).toHaveBeenCalledWith('prep-1');
    const card = expandOrderCard(fixture, 'prep-1');
    expect(card.textContent).toContain('Suco');
  });

  it('closes the details modal via the close button', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-123', customerName: 'Maria' })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('1');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.order-details-dialog')).not.toBeNull();

    fixture.nativeElement.querySelector('.details-close').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.order-details-dialog')).toBeNull();
  });

  it('does not let a late detail response overwrite the newly selected order', () => {
    const aSubject = new Subject<any>();
    const bSubject = new Subject<any>();

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({
          items: [
            buildOrder({ id: 'a', code: 'A-1', status: OrderStatus.Preparing, customerName: 'Ana', total: 10 }),
            buildOrder({ id: 'b', code: 'B-2', status: OrderStatus.Preparing, customerName: 'Bia', total: 20 }),
          ],
          totalItems: 2,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    orderServiceMock.getStoreOrder.mockImplementation((id: string) => {
      if (id === 'a') return aSubject.asObservable();
      if (id === 'b') return bSubject.asObservable();
      return of({ id, code: '', items: [], total: 0, createdAtUtc: '' });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('a');
    fixture.componentInstance.openOrderDetails('b');

    expect(fixture.componentInstance.selectedOrderId()).toBe('b');
    expect(fixture.componentInstance.selectedOrderLoading()).toBe(true);

    aSubject.next({
      id: 'a',
      code: 'A-1',
      customerName: 'Ana',
      items: [{ productName: 'Item A', quantity: 1, unitPrice: 10, totalPrice: 10 }],
      subtotal: 10,
      deliveryFee: 0,
      total: 10,
      createdAtUtc: '',
    });
    aSubject.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.selectedOrderLoading()).toBe(true);
    expect(fixture.componentInstance.orderItems('b').length).toBe(0);

    bSubject.next({
      id: 'b',
      code: 'B-2',
      customerName: 'Bia',
      items: [{ productName: 'Item B', quantity: 2, unitPrice: 10, totalPrice: 20 }],
      subtotal: 20,
      deliveryFee: 5,
      total: 25,
      createdAtUtc: '',
    });
    bSubject.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.selectedOrderLoading()).toBe(false);
    expect(fixture.componentInstance.orderItems('b')[0].productName).toBe('Item B');

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog.textContent).toContain('Item B');
    expect(dialog.textContent).not.toContain('Item A');
  });

  it('ignores a detail response that resolves after the details were closed', () => {
    const subject = new Subject<any>();

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'a', code: 'A-1', status: OrderStatus.Preparing, customerName: 'Ana', total: 10 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(subject.asObservable());

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('a');
    fixture.componentInstance.closeOrderDetails();

    subject.next({
      id: 'a',
      code: 'A-1',
      customerName: 'Ana',
      items: [{ productName: 'Item A', quantity: 1, unitPrice: 10, totalPrice: 10 }],
      subtotal: 10,
      deliveryFee: 0,
      total: 10,
      createdAtUtc: '',
    });
    subject.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.selectedOrderId()).toBeNull();
    expect(fixture.nativeElement.querySelector('.order-details-dialog')).toBeNull();
  });

  it('restores focus to the element that opened the details after closing', () => {
    jest.useFakeTimers();

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-123', customerName: 'Maria' })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1', code: 'URB-123', customerName: 'Maria', items: [], subtotal: 0, deliveryFee: 0, total: 0, createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    const detailsButton = card.querySelector<HTMLButtonElement>('.details-trigger');
    expect(detailsButton).not.toBeNull();
    const focusSpy = jest.spyOn(detailsButton!, 'focus').mockImplementation(jest.fn());

    detailsButton!.click();
    fixture.detectChanges();

    fixture.componentInstance.closeOrderDetails();
    jest.runAllTimers();

    expect(focusSpy).toHaveBeenCalled();
  });

  it('closes the details when Escape is pressed on the dialog', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-123', customerName: 'Maria' })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1', code: 'URB-123', customerName: 'Maria', items: [], subtotal: 0, deliveryFee: 0, total: 0, createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('1');
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog).not.toBeNull();

    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.order-details-dialog')).toBeNull();
  });

  it('closes the details when the overlay is clicked', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-123', customerName: 'Maria' })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1', code: 'URB-123', customerName: 'Maria', items: [], subtotal: 0, deliveryFee: 0, total: 0, createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('1');
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.order-details-overlay').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.order-details-dialog')).toBeNull();
  });

  it('renders full order details including subtotal, fee, total and item annotations', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({
          items: [buildOrder({ id: '1', code: 'URB-123', customerName: 'Maria', customerPhoneNumber: '119888', addressSummary: 'Av. Principal 100', paymentMethod: PaymentMethod.PixOnline, total: 75 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1',
      code: 'URB-123',
      customerName: 'Maria',
      customerPhoneNumber: '119888',
      addressStreet: 'Av. Principal',
      addressNumber: '100',
      paymentMethod: PaymentMethod.PixOnline,
      subtotal: 70,
      deliveryFee: 5,
      total: 75,
      createdAtUtc: '',
      items: [
        {
          productName: 'X-Burger',
          quantity: 2,
          unitPrice: 30,
          totalPrice: 60,
          notes: 'sem cebola',
          variationName: 'Grande',
          additionalNames: 'Bacon, Queijo',
        },
      ],
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    card.querySelector<HTMLButtonElement>('.details-trigger')!.click();
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog).not.toBeNull();
    const text = dialog.textContent.replace(/\u00a0/g, ' ');

    expect(text).toContain('Maria');
    expect(text).toContain('119888');
    expect(text).toContain('Av. Principal 100');
    expect(text).toContain('Pix já pago');
    expect(text).toContain('X-Burger');
    expect(text).toContain('sem cebola');
    expect(text).toContain('Grande');
    expect(text).toContain('Bacon, Queijo');
    expect(text).toContain('Subtotal');
    expect(text).toContain('Taxa de entrega');
    expect(text).toContain('R$ 70,00');
    expect(text).toContain('R$ 5,00');
    expect(text).toContain('R$ 75,00');
  });

  it('does not let a stale loadOrderItems response overwrite newer order details', () => {
    const detailSubjects: Subject<any>[] = [];

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: 'x', code: 'X-1', customerName: 'X', total: 10 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockImplementation(() => {
      const subject = new Subject<any>();
      detailSubjects.push(subject);
      return subject.asObservable();
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(detailSubjects.length).toBe(1);

    fixture.componentInstance.load({ silent: true });
    fixture.detectChanges();

    expect(detailSubjects.length).toBe(2);

    detailSubjects[1].next({
      id: 'x',
      code: 'X-1',
      customerName: 'X',
      items: [{ productName: 'NEW', quantity: 1, unitPrice: 10, totalPrice: 10 }],
      total: 10,
      createdAtUtc: '',
    });
    detailSubjects[1].complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.orderItems('x')[0].productName).toBe('NEW');

    detailSubjects[0].next({
      id: 'x',
      code: 'X-1',
      customerName: 'X',
      items: [{ productName: 'OLD', quantity: 1, unitPrice: 5, totalPrice: 5 }],
      total: 5,
      createdAtUtc: '',
    });
    detailSubjects[0].complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.orderItems('x')[0].productName).toBe('NEW');
  });

  it('does not let a stale prefetch overwrite details loaded manually for the same order', () => {
    const prefetch = new Subject<any>();
    const manual = new Subject<any>();
    let getStoreOrderCalls = 0;

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: 'x', code: 'X-1', customerName: 'X', total: 10 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockImplementation((id: string) => {
      if (id !== 'x') return of({ id, code: '', items: [], total: 0, createdAtUtc: '' });
      getStoreOrderCalls += 1;
      return getStoreOrderCalls === 1 ? prefetch.asObservable() : manual.asObservable();
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(getStoreOrderCalls).toBe(1);

    fixture.componentInstance.openOrderDetails('x');

    manual.next({
      id: 'x',
      code: 'X-1',
      customerName: 'X',
      items: [{ productName: 'FRESH', quantity: 1, unitPrice: 10, totalPrice: 10 }],
      subtotal: 10,
      deliveryFee: 0,
      total: 10,
      createdAtUtc: '',
    });
    manual.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.orderItems('x')[0].productName).toBe('FRESH');

    prefetch.next({
      id: 'x',
      code: 'X-1',
      customerName: 'X',
      items: [{ productName: 'STALE', quantity: 1, unitPrice: 5, totalPrice: 5 }],
      total: 5,
      createdAtUtc: '',
    });
    prefetch.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.orderItems('x')[0].productName).toBe('FRESH');
  });

  it('does not let a prefetch started after a manual open overwrite the manual detail', () => {
    const manual = new Subject<any>();
    const prefetch = new Subject<any>();
    let getStoreOrderCalls = 0;

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'x', code: 'X-1', status: OrderStatus.Preparing, customerName: 'X', total: 10 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockImplementation((id: string) => {
      if (id !== 'x') return of({ id, code: '', items: [], total: 0, createdAtUtc: '' });
      getStoreOrderCalls += 1;
      return getStoreOrderCalls === 1 ? prefetch.asObservable() : manual.asObservable();
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(getStoreOrderCalls).toBe(1);

    fixture.componentInstance.openOrderDetails('x');
    expect(getStoreOrderCalls).toBe(2);

    manual.next({
      id: 'x',
      code: 'X-1',
      customerName: 'X',
      items: [{ productName: 'FRESH', quantity: 1, unitPrice: 10, totalPrice: 10 }],
      subtotal: 10,
      deliveryFee: 0,
      total: 10,
      createdAtUtc: '',
    });
    manual.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.orderItems('x')[0].productName).toBe('FRESH');

    prefetch.next({
      id: 'x',
      code: 'X-1',
      customerName: 'X',
      items: [{ productName: 'STALE', quantity: 1, unitPrice: 5, totalPrice: 5 }],
      subtotal: 5,
      deliveryFee: 0,
      total: 5,
      createdAtUtc: '',
    });
    prefetch.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.orderItems('x')[0].productName).toBe('FRESH');
  });

  it('renders full order details including full address, fulfillment type, notes and status', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-123', customerName: 'Maria', total: 75 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1',
      code: 'URB-123',
      customerName: 'Maria',
      customerPhoneNumber: '119888',
      fulfillmentType: FulfillmentType.Delivery,
      status: OrderStatus.Received,
      paymentMethod: PaymentMethod.PixOnline,
      addressCep: '01234-567',
      addressStreet: 'Rua das Flores',
      addressNumber: '100',
      addressNeighborhood: 'Centro',
      addressCity: 'Sao Paulo',
      addressState: 'SP',
      addressComplement: 'Apto 42',
      addressReference: 'Proximo a padaria',
      notes: 'Entregar no portao',
      subtotal: 70,
      deliveryFee: 5,
      total: 75,
      createdAtUtc: '2026-08-04T10:00:00Z',
      items: [
        {
          productName: 'X-Burger',
          quantity: 2,
          unitPrice: 30,
          totalPrice: 60,
          notes: 'sem cebola',
          variationName: 'Grande',
          choiceOptionName: 'Com fritas',
          additionalNames: 'Bacon, Queijo',
        },
      ],
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('1');
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog).not.toBeNull();
    const text = dialog.textContent.replace(/\u00a0/g, ' ');

    expect(text).toContain('CEP 01234-567');
    expect(text).toContain('Rua das Flores 100');
    expect(text).toContain('Centro');
    expect(text).toContain('Sao Paulo - SP');
    expect(text).toContain('Apto 42');
    expect(text).toContain('Proximo a padaria');
    expect(text).toContain('Entrega');
    expect(text).toContain('Recebido');
    expect(text).toContain('Entregar no portao');
    expect(text).toContain('Com fritas');
  });

  it('shows an explicit error state with retry and close when details fail to load', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'prep-1', code: 'PREP-1', status: OrderStatus.Preparing, customerName: 'Carlos', total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(throwError(() => new Error('boom')));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('prep-1');
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Não foi possível');
    expect(dialog.textContent).toContain('Tentar novamente');
    expect(dialog.textContent).toContain('Fechar');
    expect(dialog.textContent).not.toContain('R$ 0,00');
  });

  it('retries loading details after an error', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'prep-1', code: 'PREP-1', status: OrderStatus.Preparing, customerName: 'Carlos', total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder
      .mockReturnValueOnce(throwError(() => new Error('boom')))
      .mockReturnValueOnce(throwError(() => new Error('boom')))
      .mockReturnValueOnce(of({
        id: 'prep-1',
        code: 'PREP-1',
        customerName: 'Carlos',
        items: [{ productName: 'Suco', quantity: 1, unitPrice: 12, totalPrice: 12 }],
        total: 40,
        createdAtUtc: '',
      }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('prep-1');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.order-details-dialog').textContent).toContain('Tentar novamente');

    fixture.nativeElement.querySelector('.btn-retry').click();
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog.textContent).toContain('Suco');
    expect(dialog.textContent).not.toContain('Tentar novamente');
  });

  it('preserves the trigger and restores focus to it when closing after a retry', () => {
    jest.useFakeTimers();

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'prep-1', code: 'PREP-1', status: OrderStatus.Preparing, customerName: 'Carlos', total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder
      .mockReturnValueOnce(throwError(() => new Error('boom')))
      .mockReturnValueOnce(throwError(() => new Error('boom')))
      .mockReturnValueOnce(of({
        id: 'prep-1',
        code: 'PREP-1',
        customerName: 'Carlos',
        items: [],
        subtotal: 0,
        deliveryFee: 0,
        total: 40,
        createdAtUtc: '',
      }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, 'prep-1');
    const detailsButton = card.querySelector<HTMLButtonElement>('.details-trigger');
    expect(detailsButton).not.toBeNull();
    const focusSpy = jest.spyOn(detailsButton!, 'focus').mockImplementation(jest.fn());

    detailsButton!.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.btn-retry')).not.toBeNull();

    fixture.nativeElement.querySelector('.btn-retry').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.order-details-dialog').textContent).toContain('Carlos');

    fixture.componentInstance.closeOrderDetails();
    jest.runAllTimers();

    expect(focusSpy).toHaveBeenCalled();
  });

  it('traps focus within the details dialog', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'prep-1', code: 'PREP-1', status: OrderStatus.Preparing, customerName: 'Carlos', total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(throwError(() => new Error('boom')));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('prep-1');
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog).not.toBeNull();

    const buttons = Array.from(dialog.querySelectorAll('button')).filter((b: HTMLButtonElement) => !b.hasAttribute('disabled'));
    expect(buttons.length).toBeGreaterThan(1);

    const first = buttons[0] as HTMLElement;
    const last = buttons[buttons.length - 1] as HTMLElement;

    last.focus();
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(first);

    first.focus();
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(last);
  });

  it('traps Shift+Tab to the last focusable element when focus is on the dialog itself', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'prep-1', code: 'PREP-1', status: OrderStatus.Preparing, customerName: 'Carlos', total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(throwError(() => new Error('boom')));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('prep-1');
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog).not.toBeNull();

    const buttons = Array.from(dialog.querySelectorAll('button')).filter((b: HTMLButtonElement) => !b.hasAttribute('disabled'));
    const last = buttons[buttons.length - 1] as HTMLElement;

    dialog.focus();
    expect(document.activeElement).toBe(dialog);

    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));

    expect(document.activeElement).toBe(last);
  });

  it('traps forward Tab to the first focusable element when focus is on the dialog itself', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'prep-1', code: 'PREP-1', status: OrderStatus.Preparing, customerName: 'Carlos', total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(throwError(() => new Error('boom')));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('prep-1');
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog).not.toBeNull();

    const buttons = Array.from(dialog.querySelectorAll('button')).filter((b: HTMLButtonElement) => !b.hasAttribute('disabled'));
    const first = buttons[0] as HTMLElement;

    dialog.focus();
    expect(document.activeElement).toBe(dialog);

    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));

    expect(document.activeElement).toBe(first);
  });

  it('shows the updated status in the details modal after advancing and reloading', () => {
    let firstLoad = true;
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received && firstLoad) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-123', customerName: 'Maria', total: 75 })], totalItems: 1 });
      }
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-123', status: OrderStatus.Preparing, customerName: 'Maria', total: 75 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1',
      code: 'URB-123',
      customerName: 'Maria',
      status: OrderStatus.Received,
      fulfillmentType: FulfillmentType.Delivery,
      paymentMethod: PaymentMethod.PixOnline,
      subtotal: 70,
      deliveryFee: 5,
      total: 75,
      createdAtUtc: '',
      items: [{ productName: 'X-Burger', quantity: 2, unitPrice: 30, totalPrice: 60 }],
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('1');
    fixture.detectChanges();

    let dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog.textContent).toContain('Recebido');
    expect(dialog.textContent).toContain('X-Burger');

    firstLoad = false;
    fixture.componentInstance.confirmAdvance(
      buildOrder({ id: '1', code: 'URB-123', status: OrderStatus.Received }),
      OrderStatus.Preparing,
      'Aceitar pedido',
    );
    fixture.componentInstance.executeAdvance();
    fixture.detectChanges();

    dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog.textContent).toContain('Preparando');
    expect(dialog.textContent).not.toContain('Recebido');
    expect(dialog.textContent).toContain('X-Burger');
  });

  it('shows a blue pickup badge on pickup orders in the board cards', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({
          items: [buildOrder({ id: '1', code: 'URB-1', fulfillmentType: FulfillmentType.PickUp, total: 30 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({ id: '1', code: 'URB-1', items: [], subtotal: 30, deliveryFee: 0, total: 30, createdAtUtc: '' }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    const badge = card.querySelector('.pickup-badge');
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toContain('Retirada pessoalmente');
  });

  it('keeps the pickup badge visible on the collapsed card header', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildOrder({ id: 'pickup-ready', code: 'PU-9', status: OrderStatus.Ready, fulfillmentType: FulfillmentType.PickUp, total: 30 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = findOrderCard(fixture, 'pickup-ready');
    const readyColumn = fixture.nativeElement.querySelector('.status-col[data-status-tone="ready"]') as HTMLElement;
    expect(readyColumn.querySelector('.order-card[data-order-id="pickup-ready"]')).not.toBeNull();
    const header = card.querySelector('.order-card-toggle');
    expect(header!.querySelector('.pickup-badge')!.textContent).toContain('Retirada pessoalmente');
    expect(header!.querySelector('.order-status-chip')!.textContent).toContain('Pronto para retirada');
    expect(card.textContent).not.toContain('Saiu para entrega');
  });

  it('updates a pickup order to Ready and shows Pronto para retirada immediately', () => {
    let boardStatus = OrderStatus.Preparing;
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === boardStatus) {
        return of({
          items: [buildOrder({ id: 'pickup-prep', code: 'PU-5', status: boardStatus, fulfillmentType: FulfillmentType.PickUp, total: 40 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.updateStoreOrderStatus.mockImplementation(() => {
      boardStatus = OrderStatus.Ready;
      return of({
        id: 'pickup-prep',
        code: 'PU-5',
        status: OrderStatus.Ready,
        fulfillmentType: FulfillmentType.PickUp,
        items: [],
        total: 40,
        createdAtUtc: '2026-08-04T10:00:00Z',
      });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.confirmAdvance(
      fixture.componentInstance.statusGroups().preparing[0],
      OrderStatus.Ready,
      'Marcar como pronto',
    );
    fixture.componentInstance.executeAdvance();
    fixture.detectChanges();

    expect(fixture.componentInstance.statusGroups().ready.map((order) => order.id)).toEqual(['pickup-prep']);
    const readyColumn = fixture.nativeElement.querySelector('.status-col[data-status-tone="ready"]') as HTMLElement;
    expect(readyColumn.querySelector('.order-card[data-order-id="pickup-prep"]')).not.toBeNull();
    const card = findOrderCard(fixture, 'pickup-prep');
    expect(card.textContent).toContain('Pronto para retirada');
    expect(card.querySelector('.order-status-chip')!.textContent).toContain('Pronto para retirada');
  });

  it('keeps a Ready delivery order on the motoboy-gated transition only', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({
          items: [buildOrder({ id: 'delivery-ready', code: 'DL-7', status: OrderStatus.Ready, fulfillmentType: FulfillmentType.Delivery, total: 50 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, 'delivery-ready');
    expect(card.textContent).toContain('Saiu para entrega');
    expect(card.textContent).not.toContain('Entregue no balcão');
    expect(card.textContent).not.toContain('Marcar como entregue');
    expect(fixture.componentInstance.cardAction(
      fixture.componentInstance.statusGroups().ready[0],
    )).toEqual({
      kind: 'advance',
      label: 'Saiu para entrega',
      nextStatus: OrderStatus.OnDelivery,
      css: 'action-blue',
    });
  });

  it('does not show the pickup badge on delivery orders', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({
          items: [buildOrder({ id: '1', code: 'URB-1', fulfillmentType: FulfillmentType.Delivery, total: 30 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({ id: '1', code: 'URB-1', items: [], subtotal: 30, deliveryFee: 0, total: 30, createdAtUtc: '' }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.new-orders-list .pickup-badge')).toBeNull();
  });

  it('renders each item line with quantity, name and line total, plus option names and prices', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-1', total: 68 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1',
      code: 'URB-1',
      items: [
        {
          productName: 'X-Burger',
          quantity: 2,
          unitPrice: 30,
          totalPrice: 60,
          variationName: 'Grande',
          optionPrices: [
            { name: 'Bacon', price: 4 },
            { name: 'Cheddar', price: 4 },
          ],
        },
      ],
      subtotal: 68,
      deliveryFee: 0,
      total: 68,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    const text = card.textContent.replace(/\u00a0/g, ' ');
    expect(text).toContain('2x');
    expect(text).toContain('X-Burger');
    expect(text).toContain('R$ 60,00');
    expect(text).toContain('Grande');
    expect(text).toContain('Bacon');
    expect(text).toContain('R$ 4,00');
    expect(text).toContain('Cheddar');
    expect(text).not.toContain('cada');
    expect(text).not.toContain('Sem opções');
  });

  it('keeps two lines of the same product with different customizations distinct', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-1', total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1',
      code: 'URB-1',
      items: [
        { productName: 'Refri', quantity: 1, unitPrice: 10, totalPrice: 10, optionPrices: [{ name: 'Coca', price: 0 }] },
        { productName: 'Refri', quantity: 1, unitPrice: 10, totalPrice: 10, optionPrices: [{ name: 'Guarana', price: 0 }] },
      ],
      subtotal: 20,
      deliveryFee: 0,
      total: 20,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    expect(card.querySelectorAll('.item-row').length).toBe(2);
    expect(card.textContent).toContain('Coca');
    expect(card.textContent).toContain('Guarana');
  });

  it('renders subtotal, delivery fee and total from the backend summary', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({
          items: [buildOrder({ id: '1', code: 'URB-1', subtotal: 70, deliveryFee: 5, total: 75 })],
          totalItems: 1,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({ id: '1', code: 'URB-1', items: [], subtotal: 70, deliveryFee: 5, total: 75, createdAtUtc: '' }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    const text = card.textContent.replace(/\u00a0/g, ' ');
    expect(text).toContain('Subtotal');
    expect(text).toContain('Taxa de entrega');
    expect(text).toContain('Total');
    expect(text).toContain('R$ 70,00');
    expect(text).toContain('R$ 5,00');
    expect(text).toContain('R$ 75,00');
  });

  it('renders the status columns with empty groups and without order cards', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.status-flow')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.status-grid')).not.toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.status-col').length).toBe(4);
    expect(fixture.nativeElement.querySelector('.accepted-orders-list')).toBeNull();
    expect(fixture.nativeElement.querySelector('.order-card')).toBeNull();
    expect(fixture.nativeElement.querySelector('.order-card-toggle')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Novos pedidos');
    expect(fixture.nativeElement.textContent).toContain('Nenhum pedido novo');
    expect(fixture.nativeElement.textContent).not.toContain('Pedidos aceitos');
    expect(fixture.nativeElement.textContent).not.toContain('Nenhum pedido aceito');
    expect(fixture.nativeElement.textContent).toContain('Preparando');
    expect(fixture.nativeElement.textContent).toContain('Em entrega');
    expect(fixture.nativeElement.textContent).toContain('Concluído');
  });

  it('shows detailed items in the accepted-order column card', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'prep', code: 'PREP', status: OrderStatus.Preparing, total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: 'prep',
      code: 'PREP',
      items: [{ productName: 'Suco', quantity: 1, unitPrice: 12, totalPrice: 12 }],
      subtotal: 40,
      deliveryFee: 0,
      total: 40,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, 'prep');
    expect(card.textContent).toContain('Suco');
    expect(card.textContent).toContain('Marcar como pronto');
    const detailsButton = card.querySelector('.details-trigger');
    expect(detailsButton).not.toBeNull();
  });

  it('renders optionPrices with individual names and values in the details modal without duplicating legacy names', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-1', total: 68 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1',
      code: 'URB-1',
      items: [
        {
          productName: 'X-Burger',
          quantity: 1,
          unitPrice: 60,
          totalPrice: 60,
          choiceOptionName: 'Com fritas',
          additionalNames: 'Bacon, Queijo',
          optionPrices: [
            { name: 'Bacon', price: 4 },
            { name: 'Cheddar', price: 4 },
          ],
        },
      ],
      subtotal: 68,
      deliveryFee: 0,
      total: 68,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('1');
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    const text = dialog.textContent.replace(/\u00a0/g, ' ');
    expect(text).toContain('Bacon');
    expect(text).toContain('R$ 4,00');
    expect(text).toContain('Cheddar');
    expect(text).not.toContain('Com fritas');
    expect(text).not.toContain('Bacon, Queijo');
  });

  it('renders legacy customization names on the card when optionPrices are absent', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-1', total: 60 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1',
      code: 'URB-1',
      items: [
        {
          productName: 'X-Burger',
          quantity: 1,
          unitPrice: 60,
          totalPrice: 60,
          choiceOptionName: 'Com fritas',
          additionalNames: 'Bacon, Queijo',
        },
      ],
      subtotal: 60,
      deliveryFee: 0,
      total: 60,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    const text = card.textContent.replace(/\u00a0/g, ' ');
    expect(text).toContain('Com fritas');
    expect(text).toContain('Bacon, Queijo');
    expect(text).not.toContain('R$ 4,00');
  });

  it('offers Concluir retirada for a pickup order in Ready status without changing status', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Ready) {
        return of({ items: [buildOrder({ id: 'pickup-ready', code: 'PU-1', status: OrderStatus.Ready, fulfillmentType: FulfillmentType.PickUp, total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, 'pickup-ready');
    expect(card.textContent).toContain('Concluir retirada');
    expect(card.textContent).not.toContain('Saiu para entrega');

    const action = fixture.componentInstance.cardAction(
      fixture.componentInstance.statusGroups().ready[0],
    );
    expect(action).toEqual({ kind: 'complete', label: 'Concluir retirada', css: 'action-green' });
    expect(fixture.componentInstance.canComplete(fixture.componentInstance.statusGroups().ready[0])).toBe(true);
    fixture.componentInstance.completeOrder(fixture.componentInstance.statusGroups().ready[0]);
    expect(orderServiceMock.completeOrder).toHaveBeenCalledWith('pickup-ready');
  });

  it('keeps other order details when a single prefetch fails and exposes a retry state', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({
          items: [
            buildOrder({ id: 'a', code: 'A-1', status: OrderStatus.Preparing, total: 10 }),
            buildOrder({ id: 'b', code: 'B-2', status: OrderStatus.Preparing, total: 20 }),
          ],
          totalItems: 2,
        });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockImplementation((id: string) => {
      if (id === 'a') return throwError(() => new Error('boom'));
      return of({ id, code: 'B-2', customerName: 'Bia', items: [{ productName: 'Suco', quantity: 1, unitPrice: 20, totalPrice: 20 }], subtotal: 20, deliveryFee: 0, total: 20, createdAtUtc: '' });
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.orderItems('b')[0].productName).toBe('Suco');
    expect(fixture.componentInstance.hasItemsError('a')).toBe(true);

    const cardB = expandOrderCard(fixture, 'b');
    expect(cardB.textContent).toContain('Suco');

    const cardA = expandOrderCard(fixture, 'a');
    expect(cardA.querySelector('.items-retry')).not.toBeNull();
  });

  it('retries loading items for a card whose prefetch failed', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'a', code: 'A-1', status: OrderStatus.Preparing, total: 10 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder
      .mockImplementationOnce(() => throwError(() => new Error('boom')))
      .mockImplementationOnce(() => of({ id: 'a', code: 'A-1', customerName: 'Ana', items: [{ productName: 'Suco', quantity: 1, unitPrice: 10, totalPrice: 10 }], subtotal: 10, deliveryFee: 0, total: 10, createdAtUtc: '' }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.hasItemsError('a')).toBe(true);

    fixture.componentInstance.retryItems('a');
    fixture.detectChanges();

    expect(fixture.componentInstance.orderItems('a')[0].productName).toBe('Suco');
    expect(fixture.componentInstance.hasItemsError('a')).toBe(false);
  });

  it('ignores a stale retry response when a newer retry supersedes it', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'a', code: 'A-1', status: OrderStatus.Preparing, total: 10 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    const older = new Subject<any>();
    const newer = new Subject<any>();
    orderServiceMock.getStoreOrder
      .mockImplementationOnce(() => throwError(() => new Error('boom')))
      .mockImplementationOnce(() => older.asObservable())
      .mockImplementationOnce(() => newer.asObservable());

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.hasItemsError('a')).toBe(true);

    fixture.componentInstance.retryItems('a');
    fixture.componentInstance.retryItems('a');

    older.next({ id: 'a', code: 'A-1', customerName: 'Ana', items: [{ productName: 'Antigo', quantity: 1, unitPrice: 10, totalPrice: 10 }], subtotal: 10, deliveryFee: 0, total: 10, createdAtUtc: '' });
    older.complete();

    expect(fixture.componentInstance.orderItems('a').length).toBe(0);
    expect(fixture.componentInstance.isRetrying('a')).toBe(true);

    newer.next({ id: 'a', code: 'A-1', customerName: 'Ana', items: [{ productName: 'Suco', quantity: 1, unitPrice: 10, totalPrice: 10 }], subtotal: 10, deliveryFee: 0, total: 10, createdAtUtc: '' });
    newer.complete();

    expect(fixture.componentInstance.orderItems('a')[0].productName).toBe('Suco');
    expect(fixture.componentInstance.isRetrying('a')).toBe(false);
    expect(fixture.componentInstance.hasItemsError('a')).toBe(false);
  });

  it('marks an order as retrying while the request is in flight', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'a', code: 'A-1', status: OrderStatus.Preparing, total: 10 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    const inFlight = new Subject<any>();
    orderServiceMock.getStoreOrder
      .mockImplementationOnce(() => throwError(() => new Error('boom')))
      .mockImplementationOnce(() => inFlight.asObservable());

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.hasItemsError('a')).toBe(true);

    fixture.componentInstance.retryItems('a');
    expect(fixture.componentInstance.isRetrying('a')).toBe(true);

    inFlight.next({ id: 'a', code: 'A-1', customerName: 'Ana', items: [{ productName: 'Suco', quantity: 1, unitPrice: 10, totalPrice: 10 }], subtotal: 10, deliveryFee: 0, total: 10, createdAtUtc: '' });
    inFlight.complete();

    expect(fixture.componentInstance.isRetrying('a')).toBe(false);
    expect(fixture.componentInstance.orderItems('a')[0].productName).toBe('Suco');
  });

  it('does not let a stale prefetch overwrite items retried for the same order', () => {
    const prefetch = new Subject<any>();
    const retryResp = new Subject<any>();
    let getStoreOrderCalls = 0;

    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'a', code: 'A-1', status: OrderStatus.Preparing, total: 10 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockImplementation((id: string) => {
      if (id !== 'a') return of({ id, code: '', items: [], total: 0, createdAtUtc: '' });
      getStoreOrderCalls += 1;
      return getStoreOrderCalls === 1 ? prefetch.asObservable() : retryResp.asObservable();
    });

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    expect(getStoreOrderCalls).toBe(1);

    fixture.componentInstance.retryItems('a');
    expect(getStoreOrderCalls).toBe(2);

    retryResp.next({
      id: 'a',
      code: 'A-1',
      customerName: 'Ana',
      items: [{ productName: 'FRESH', quantity: 1, unitPrice: 10, totalPrice: 10 }],
      subtotal: 10,
      deliveryFee: 0,
      total: 10,
      createdAtUtc: '',
    });
    retryResp.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.orderItems('a')[0].productName).toBe('FRESH');

    prefetch.next({
      id: 'a',
      code: 'A-1',
      customerName: 'Ana',
      items: [{ productName: 'STALE', quantity: 1, unitPrice: 5, totalPrice: 5 }],
      subtotal: 5,
      deliveryFee: 0,
      total: 5,
      createdAtUtc: '',
    });
    prefetch.complete();
    fixture.detectChanges();

    expect(fixture.componentInstance.orderItems('a')[0].productName).toBe('FRESH');
  });

  describe('day board (period selector removed)', () => {
    const statusOrder = [
      OrderStatus.Received,
      OrderStatus.Preparing,
      OrderStatus.Ready,
      OrderStatus.OnDelivery,
      OrderStatus.Delivered,
      // Cancelled orders are loaded with the day board as well, so they appear in the
      // Concluído column from the authoritative server state without an extra request.
      OrderStatus.Cancelled,
    ];

    it('loads orders with Sao Paulo today boundaries by default', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-07-29T12:00:00.000Z'));

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      const calls = orderServiceMock.getStoreOrders.mock.calls;
      expect(calls.map(([query]: any) => query.status)).toEqual(statusOrder);
      for (const [query] of calls) {
        expect(query.pageSize).toBe(50);
        expect(query.startDateUtc).toBe('2026-07-29T03:00:00.000Z');
        // The board upper bound is the exclusive next local midnight, not the browser instant,
        // so a brand-new order is never filtered out by device clock skew.
        expect(query.endExclusiveUtc).toBe('2026-07-30T03:00:00.000Z');
        expect(query.endDateUtc).toBeUndefined();
      }
    });

    it('defaults to the Hoje period', () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      expect(fixture.componentInstance.selectedPeriod()).toBe('today');
    });

    it('keeps the page title on the day board', () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      const title = fixture.nativeElement.querySelector('.page-title');
      expect(title.textContent).toContain('Pedidos do dia');
    });

    it('does not render the Hoje/Semana/Mês period selector and keeps refresh', () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.segmented')).toBeNull();
      expect(fixture.nativeElement.querySelector('[aria-label="Filtrar pedidos por período"]')).toBeNull();

      const topButtons = Array.from(
        fixture.nativeElement.querySelectorAll<HTMLButtonElement>('.top-actions button'),
      ).map((button) => button.textContent?.trim() ?? '');

      expect(topButtons.some((label) => ['Hoje', 'Semana', 'Mês'].includes(label))).toBe(false);
      expect(topButtons).toContain('Atualizar');
    });
  });

  it('omits the delivery fee line for pickup orders in the card', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-1', fulfillmentType: FulfillmentType.PickUp, subtotal: 30, deliveryFee: 0, total: 30 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({ id: '1', code: 'URB-1', fulfillmentType: FulfillmentType.PickUp, items: [], subtotal: 30, deliveryFee: 0, total: 30, createdAtUtc: '' }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    expect(card.textContent).toContain('Subtotal');
    expect(card.textContent).toContain('Total');
    expect(card.textContent).not.toContain('Taxa de entrega');
  });

  it('omits the delivery fee line for pickup orders in the details dialog', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-1', fulfillmentType: FulfillmentType.PickUp, total: 30 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({
      id: '1',
      code: 'URB-1',
      fulfillmentType: FulfillmentType.PickUp,
      items: [{ productName: 'X-Burger', quantity: 1, unitPrice: 30, totalPrice: 30 }],
      subtotal: 30,
      deliveryFee: 0,
      total: 30,
      createdAtUtc: '',
    }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.openOrderDetails('1');
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('.order-details-dialog');
    expect(dialog.textContent).toContain('Subtotal');
    expect(dialog.textContent).toContain('Total');
    expect(dialog.textContent).not.toContain('Taxa de entrega');
  });

  it('keeps the delivery fee line for delivery orders', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Received) {
        return of({ items: [buildOrder({ id: '1', code: 'URB-1', fulfillmentType: FulfillmentType.Delivery, subtotal: 70, deliveryFee: 5, total: 75 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(of({ id: '1', code: 'URB-1', fulfillmentType: FulfillmentType.Delivery, items: [], subtotal: 70, deliveryFee: 5, total: 75, createdAtUtc: '' }));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, '1');
    const text = card.textContent.replace(/\u00a0/g, ' ');
    expect(text).toContain('Taxa de entrega');
    expect(text).toContain('R$ 5,00');
  });

  it('shows a loading state while prefetching items for a card', () => {
    const prefetch = new Subject<any>();
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'prep-1', code: 'PREP-1', status: OrderStatus.Preparing, total: 40 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(prefetch.asObservable());

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, 'prep-1');
    expect(card.textContent).toContain('Carregando itens');

    prefetch.next({ id: 'prep-1', code: 'PREP-1', items: [{ productName: 'Suco', quantity: 1, unitPrice: 12, totalPrice: 12 }], subtotal: 40, deliveryFee: 0, total: 40, createdAtUtc: '' });
    prefetch.complete();
    fixture.detectChanges();

    expect(card.textContent).toContain('Suco');
    expect(card.textContent).not.toContain('Carregando itens');
  });

  it('clears the loading state and shows the retry state when prefetch fails', () => {
    orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
      if (status === OrderStatus.Preparing) {
        return of({ items: [buildOrder({ id: 'a', code: 'A-1', status: OrderStatus.Preparing, total: 10 })], totalItems: 1 });
      }
      return of({ items: [], totalItems: 0 });
    });
    orderServiceMock.getStoreOrder.mockReturnValue(throwError(() => new Error('boom')));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const card = expandOrderCard(fixture, 'a');
    expect(card.textContent).not.toContain('Carregando itens');
    expect(card.querySelector('.items-retry')).not.toBeNull();
  });

  describe('detached orders window', () => {
    it('renders the split action in the top bar and opens the dedicated window from the click', () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      const button = fixture.nativeElement.querySelector('.orders-window-toggle') as HTMLButtonElement | null;
      expect(button).not.toBeNull();
      expect(button?.textContent).toContain('Separar tela pedidos');

      button?.click();

      expect(ordersWindowMock.openDetachedWindow).toHaveBeenCalledTimes(1);
      expect(ordersWindowMock.markDetachedRoute).not.toHaveBeenCalled();
    });

    it('reports a blocked popup and keeps the dashboard in normal mode', () => {
      ordersWindowMock.openDetachedWindow.mockReturnValue(false);

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      fixture.nativeElement.querySelector('.orders-window-toggle').click();

      expect(toastServiceMock.showError).toHaveBeenCalledWith(
        expect.stringContaining('janela separada'),
      );
      expect(ordersWindowMock.isDetached()).toBe(false);
    });

    it('registers the dedicated route and turns the action into Fixar ao Dashboard', () => {
      activatedRouteMock.snapshot.data = { detachedOrdersWindow: true };

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      expect(ordersWindowMock.markDetachedRoute).toHaveBeenCalledTimes(1);

      const button = fixture.nativeElement.querySelector('.orders-window-toggle') as HTMLButtonElement;
      expect(button.textContent).toContain('Fixar ao Dashboard');

      button.click();

      expect(ordersWindowMock.closeDetachedWindow).toHaveBeenCalledTimes(1);
      expect(ordersWindowMock.openDetachedWindow).not.toHaveBeenCalled();
    });

    it('keeps the live board rendered on the dedicated route', () => {
      activatedRouteMock.snapshot.data = { detachedOrdersWindow: true };
      orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
        if (status === OrderStatus.Received) {
          return of({ items: [buildOrder({ id: 'live-order', code: 'LIVE' })], totalItems: 1 });
        }
        if (status === OrderStatus.Preparing) {
          return of({ items: [buildOrder({ id: 'live-accepted', code: 'ACCEPTED', status: OrderStatus.Preparing })], totalItems: 1 });
        }
        return of({ items: [], totalItems: 0 });
      });

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      expect(ordersWindowMock.isDetachedHost()).toBe(false);
      const board = fixture.nativeElement.querySelector('.orders-board');
      expect(board.classList.contains('is-detached-host')).toBe(false);
      expect(fixture.nativeElement.querySelector('.order-card[data-order-id="live-order"]')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.status-col .order-card[data-order-id="live-accepted"]')).not.toBeNull();
    });

    it('grays out the host board without rendering cards and keeps the top controls accessible', () => {
      isWindowsPlatformMock.mockReturnValue(true);
      orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
        if (status === OrderStatus.Received) {
          return of({ items: [buildOrder({ id: 'new-order', code: 'NEW' })], totalItems: 1 });
        }
        return of({ items: [], totalItems: 0 });
      });

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.order-card[data-order-id="new-order"]')).not.toBeNull();

      ordersWindowMock.isDetached.set(true);
      fixture.detectChanges();

      const board = fixture.nativeElement.querySelector('.orders-board');
      expect(board).not.toBeNull();
      expect(board.classList.contains('is-detached-host')).toBe(true);
      expect(board.getAttribute('aria-disabled')).toBe('true');
      expect(board.textContent).toContain('Os pedidos estão abertos na janela separada.');
      expect(fixture.nativeElement.querySelector('.order-card')).toBeNull();

      expect(fixture.nativeElement.querySelector('.page-title').textContent).toContain('Pedidos do dia');
      const topButtons = Array.from(
        fixture.nativeElement.querySelectorAll<HTMLButtonElement>('.top-actions button'),
      ).map((button) => button.textContent?.trim() ?? '');
      expect(topButtons).toContain('Separar tela pedidos');
      expect(topButtons).toContain('Tela cheia');
      expect(topButtons).toContain('Atualizar');
    });

    it('skips new-order pulses while detached and reloads once after the host is restored', () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      ordersWindowMock.isDetached.set(true);
      fixture.detectChanges();

      orderServiceMock.getStoreOrders.mockClear();
      shellMock.newOrderPulse.mockReturnValue({ id: 'detached-pulse' });
      fixture.componentInstance['effectScheduler']?.();
      fixture.detectChanges();

      expect(orderServiceMock.getStoreOrders).not.toHaveBeenCalled();

      ordersWindowMock.isDetached.set(false);
      fixture.detectChanges();

      expect(orderServiceMock.getStoreOrders).toHaveBeenCalled();
    });

    it('does not load orders when the host is opened already detached and loads once on restore', () => {
      ordersWindowMock.isDetached.set(true);

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      expect(orderServiceMock.getStoreOrders).not.toHaveBeenCalled();
      const board = fixture.nativeElement.querySelector('.orders-board');
      expect(board.classList.contains('is-detached-host')).toBe(true);

      ordersWindowMock.isDetached.set(false);
      fixture.detectChanges();

      expect(orderServiceMock.getStoreOrders).toHaveBeenCalled();
    });

    it('ignores realtime status events while detached and reconciles on restore', () => {
      orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
        if (status === OrderStatus.Preparing) {
          return of({ items: [buildOrder({ id: '2', code: 'DEF', status: OrderStatus.Preparing })], totalItems: 1 });
        }
        return of({ items: [], totalItems: 0 });
      });

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      const listener = signalRServiceMock.onSellerEvent.mock.calls.find(
        ([name]: [string]) => name === 'OrderStatusUpdated',
      )?.[1];
      expect(listener).toBeDefined();

      ordersWindowMock.isDetached.set(true);
      fixture.detectChanges();

      const before = orderServiceMock.getStoreOrders.mock.calls.length;
      listener({ orderId: '2', status: OrderStatus.Ready });
      expect(orderServiceMock.getStoreOrders.mock.calls.length).toBe(before);

      ordersWindowMock.isDetached.set(false);
      fixture.detectChanges();

      expect(orderServiceMock.getStoreOrders.mock.calls.length).toBeGreaterThan(before);
    });

    it('releases the detached route instead of disposing the service on destroy', () => {
      activatedRouteMock.snapshot.data = { detachedOrdersWindow: true };

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();
      expect(ordersWindowMock.markDetachedRoute).toHaveBeenCalledTimes(1);
      expect(ordersWindowMock.isDetachedRoute()).toBe(true);

      fixture.destroy();

      expect(ordersWindowMock.releaseDetachedRoute).toHaveBeenCalledTimes(1);
      expect(ordersWindowMock.dispose).not.toHaveBeenCalled();
      expect(ordersWindowMock.closeDetachedWindow).not.toHaveBeenCalled();
      expect(ordersWindowMock.isDetachedRoute()).toBe(false);
      expect(ordersWindowMock.isDetachedHost()).toBe(false);
    });

    it('does not release the detached route when the dashboard view is destroyed', () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      fixture.destroy();

      expect(ordersWindowMock.releaseDetachedRoute).not.toHaveBeenCalled();
      expect(ordersWindowMock.dispose).not.toHaveBeenCalled();
    });
  });

  it('requires an active motoboy before moving a delivery order to OnDelivery', () => {
    deliveryDriverServiceMock.listStoreDrivers.mockReturnValue(of([{
      id: 'link-1',
      deliveryDriverId: 'driver-1',
      name: 'Ana Motoboy',
      phoneNumber: '11999999999',
      whatsAppPhoneNumber: '11988887777',
      isActive: true,
      status: 2,
    }]));

    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const order = buildOrder({ id: 'ready', code: 'READY', status: OrderStatus.Ready, fulfillmentType: FulfillmentType.Delivery });

    component.confirmAdvance(order, OrderStatus.OnDelivery, 'Saiu para entrega');
    expect(component.pendingRequiresDriver()).toBe(true);
    expect(component.canConfirmPending()).toBe(false);

    component.executeAdvance();
    expect(orderServiceMock.updateStoreOrderStatus).not.toHaveBeenCalled();

    component.setPendingDriver('link-1');
    expect(component.canConfirmPending()).toBe(true);
    component.executeAdvance();

    expect(orderServiceMock.updateStoreOrderStatus).toHaveBeenCalledWith(
      'ready',
      OrderStatus.OnDelivery,
      'Atualizado pelo painel do lojista',
      'link-1',
    );
  });

  it('keeps dialogs outside the layout container so fixed overlays stay viewport-bound', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    fixture.componentInstance.confirmAdvance(
      buildOrder({ id: 'modal-order' }),
      OrderStatus.Preparing,
      'Aceitar pedido',
    );
    fixture.detectChanges();

    const page = fixture.nativeElement.querySelector('.orders-page') as HTMLElement | null;
    const overlay = fixture.nativeElement.querySelector('.confirm-overlay') as HTMLElement | null;

    expect(page).not.toBeNull();
    expect(overlay).not.toBeNull();
    // `container-type: inline-size` adds layout containment, which would trap
    // `position: fixed` descendants inside the page box.
    expect(page!.contains(overlay!)).toBe(false);
  });

  it('exposes labeled header actions and a pressed state for the detached window toggle', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const actions = Array.from(
      fixture.nativeElement.querySelectorAll<HTMLButtonElement>('.top-actions > button'),
    );

    expect(actions.length).toBeGreaterThanOrEqual(2);
    for (const action of actions) {
      expect(action.getAttribute('type')).toBe('button');
      const accessibleName = (action.getAttribute('aria-label') ?? action.textContent ?? '').trim();
      expect(accessibleName.length).toBeGreaterThan(0);
    }

    const windowToggle = fixture.nativeElement.querySelector(
      '.orders-window-toggle',
    ) as HTMLButtonElement | null;
    expect(windowToggle).not.toBeNull();
    expect(windowToggle!.getAttribute('aria-pressed')).toBe('false');
  });

  it('marks the header toggle as detached so the mobile layout never hides the way back', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const toggle = fixture.nativeElement.querySelector(
      '.orders-window-toggle',
    ) as HTMLButtonElement | null;
    expect(toggle).not.toBeNull();
    expect(toggle!.classList.contains('is-detached')).toBe(false);

    ordersWindowMock.markDetachedRoute();
    fixture.detectChanges();

    expect(toggle!.classList.contains('is-detached')).toBe(true);
    expect(toggle!.textContent).toContain('Fixar ao Dashboard');
    expect(toggle!.getAttribute('aria-pressed')).toBe('true');
  });

  it('hides decorative header icons from assistive technology', () => {
    const fixture = TestBed.createComponent(SellerOrdersPageComponent);
    fixture.detectChanges();

    const icons = Array.from(
      fixture.nativeElement.querySelectorAll<HTMLElement>('.top-actions .bi'),
    );

    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      expect(icon.getAttribute('aria-hidden')).toBe('true');
    }
  });

  describe('store order cancellation', () => {
    const reason = 'Cliente pediu para cancelar';

    const mockBoardWithStatuses = (itemsByStatus: Partial<Record<OrderStatus, any[]>>) => {
      orderServiceMock.getStoreOrders.mockImplementation(({ status }: any) => {
        const items = itemsByStatus[status] ?? [];
        return of({ items, totalItems: items.length });
      });
    };

    const openCancelDialog = (fixture: ComponentFixture<SellerOrdersPageComponent>, orderId: string): void => {
      const card = findOrderCard(fixture, orderId);
      const button = card.querySelector<HTMLButtonElement>('.order-cancel-button');
      expect(button).not.toBeNull();
      button!.click();
      fixture.detectChanges();
    };

    it('offers the cancel control only on Received and Preparing cards', () => {
      mockBoardWithStatuses({
        [OrderStatus.Received]: [buildOrder({ id: 'received', code: 'REC', status: OrderStatus.Received })],
        [OrderStatus.Preparing]: [buildOrder({ id: 'preparing', code: 'PREP', status: OrderStatus.Preparing })],
        [OrderStatus.Ready]: [buildOrder({ id: 'ready', code: 'READY', status: OrderStatus.Ready })],
        [OrderStatus.OnDelivery]: [buildOrder({ id: 'delivery', code: 'DLV', status: OrderStatus.OnDelivery })],
      });

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      const received = findOrderCard(fixture, 'received').querySelector<HTMLButtonElement>('.order-cancel-button');
      const preparing = findOrderCard(fixture, 'preparing').querySelector<HTMLButtonElement>('.order-cancel-button');
      expect(received).not.toBeNull();
      expect(preparing).not.toBeNull();
      expect(received!.getAttribute('aria-label')).toContain('REC');
      expect(received!.getAttribute('title')).toContain('REC');
      expect(findOrderCard(fixture, 'ready').querySelector('.order-cancel-button')).toBeNull();
      expect(findOrderCard(fixture, 'delivery').querySelector('.order-cancel-button')).toBeNull();

      expect(fixture.componentInstance.canCancelOrder(buildOrder({ status: OrderStatus.Received }))).toBe(true);
      expect(fixture.componentInstance.canCancelOrder(buildOrder({ status: OrderStatus.Preparing }))).toBe(true);
      expect(fixture.componentInstance.canCancelOrder(buildOrder({ status: OrderStatus.Ready }))).toBe(false);
      expect(fixture.componentInstance.canCancelOrder(buildOrder({ status: OrderStatus.Ready, sellerCompletedAtUtc: '2026-08-04T11:00:00Z' }))).toBe(false);
      expect(orderServiceMock.cancelOrder).not.toHaveBeenCalled();
    });

    it('opens the cancel confirmation without expanding the card or opening the details', () => {
      mockBoardWithStatuses({
        [OrderStatus.Received]: [buildOrder({ id: 'received', code: 'REC', status: OrderStatus.Received })],
      });

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      openCancelDialog(fixture, 'received');

      const dialog = fixture.nativeElement.querySelector('.cancel-modal') as HTMLElement | null;
      expect(dialog).not.toBeNull();
      expect(dialog!.textContent).toContain('Cancelar pedido?');
      expect(dialog!.textContent).toContain('#REC');
      expect(dialog!.querySelector('textarea')).not.toBeNull();
      expect(dialog!.querySelector('.btn-cancel')?.textContent).toContain('Voltar');
      expect(dialog!.querySelector('.btn-danger')?.textContent).toContain('Cancelar pedido');

      expect(fixture.componentInstance.isOrderExpanded('received')).toBe(false);
      expect(fixture.componentInstance.pendingAction()).toBeNull();
      expect(fixture.componentInstance.selectedOrderId()).toBeNull();
      expect(orderServiceMock.cancelOrder).not.toHaveBeenCalled();
    });

    it('requires a trimmed reason with at least five characters before calling the API', () => {
      mockBoardWithStatuses({
        [OrderStatus.Received]: [buildOrder({ id: 'received', code: 'REC', status: OrderStatus.Received })],
      });

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      openCancelDialog(fixture, 'received');
      fixture.componentInstance.setCancelReason('  abcd  ');
      fixture.componentInstance.confirmCancel();
      fixture.detectChanges();

      expect(orderServiceMock.cancelOrder).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelector('.cancel-error')).not.toBeNull();
      expect(fixture.componentInstance.cancelTarget()).not.toBeNull();

      fixture.componentInstance.setCancelReason('a'.repeat(fixture.componentInstance.cancelReasonMaxLength + 1));
      fixture.componentInstance.confirmCancel();
      fixture.detectChanges();

      expect(orderServiceMock.cancelOrder).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelector('.cancel-error')?.textContent).toContain('no máximo 500');

      fixture.componentInstance.setCancelReason(`  ${reason}  `);
      fixture.componentInstance.confirmCancel();

      expect(orderServiceMock.cancelOrder).toHaveBeenCalledWith('received', reason);
    });

    it('moves a cancelled order to the Concluído column and leaves the operational columns', () => {
      let status = OrderStatus.Received;
      orderServiceMock.getStoreOrders.mockImplementation(({ status: requested }: any) => {
        const matches = requested === status;
        return of({ items: matches ? [buildOrder({ id: 'order-1', code: 'ABC', status })] : [], totalItems: matches ? 1 : 0 });
      });
      orderServiceMock.cancelOrder.mockImplementation(() => {
        status = OrderStatus.Cancelled;
        return of({
          ...buildOrder({ id: 'order-1', code: 'ABC', status: OrderStatus.Cancelled }),
          items: [],
          history: [],
        });
      });

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      openCancelDialog(fixture, 'order-1');
      fixture.componentInstance.setCancelReason(reason);
      fixture.componentInstance.confirmCancel();
      fixture.detectChanges();

      expect(orderServiceMock.cancelOrder).toHaveBeenCalledWith('order-1', reason);
      expect(fixture.componentInstance.statusGroups().received).toEqual([]);
      expect(fixture.componentInstance.statusGroups().preparing).toEqual([]);
      expect(fixture.componentInstance.statusGroups().delivered.map((order) => order.id)).toEqual(['order-1']);
      expect(fixture.componentInstance.boardColumns()[3].title).toBe('Concluído');
      expect(fixture.componentInstance.boardColumns()[3].orders.map((order) => order.id)).toEqual(['order-1']);
      expect(toastServiceMock.showSuccess).toHaveBeenCalledWith('Pedido cancelado.');
      expect(fixture.componentInstance.cancellingOrderId()).toBeNull();
      expect(fixture.componentInstance.cancelTarget()).toBeNull();

      const concludedColumn = fixture.nativeElement.querySelector(
        '.status-col[data-status-tone="delivered"]',
      ) as HTMLElement | null;
      expect(concludedColumn).not.toBeNull();
      // Cancelled orders share the existing terminal column; there is no separate section.
      expect(fixture.nativeElement.querySelector('.cancelled-orders-panel')).toBeNull();
      expect(fixture.nativeElement.textContent).not.toContain('Cancelados');
      expect(fixture.nativeElement.querySelector('.new-orders-list .order-card[data-order-id="order-1"]')).toBeNull();
      expect(fixture.nativeElement.querySelector('.status-col[data-status-tone="preparing"] .order-card')).toBeNull();

      const card = concludedColumn!.querySelector('.order-card[data-order-id="order-1"]') as HTMLElement | null;
      expect(card).not.toBeNull();
      expect(card!.querySelector('.order-status-chip')?.textContent?.trim()).toBe('Cancelado');
      expect(card!.querySelector('.status-done-label')?.textContent?.trim()).toBe('Cancelado');
      expect(card!.querySelector('.order-cancel-button')).toBeNull();
      expect(card!.querySelector('.board-action')).toBeNull();
      expect(card!.textContent).not.toContain('Cancelar pedido');
    });

    it('renders a cancelled order in the Concluído column next to delivered orders', () => {
      mockBoardWithStatuses({
        [OrderStatus.Delivered]: [buildOrder({
          id: 'delivered',
          code: 'DLV',
          status: OrderStatus.Delivered,
          createdAtUtc: '2026-08-04T10:00:00Z',
          deliveryConfirmedAtUtc: '2026-08-04T10:03:00Z',
        })],
        [OrderStatus.Cancelled]: [buildOrder({
          id: 'cancelled',
          code: 'CXL',
          status: OrderStatus.Cancelled,
          createdAtUtc: '2026-08-04T10:05:00Z',
        })],
      });

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      // Both are terminal states on the same board column, sorted newest first.
      expect(fixture.componentInstance.statusGroups().delivered.map((order) => order.id))
        .toEqual(['cancelled', 'delivered']);

      const concludedColumn = fixture.nativeElement.querySelector(
        '.status-col[data-status-tone="delivered"]',
      ) as HTMLElement;
      expect(concludedColumn.querySelector('.order-card[data-order-id="cancelled"]')).not.toBeNull();
      expect(concludedColumn.querySelector('.order-card[data-order-id="delivered"]')).not.toBeNull();
      expect(concludedColumn.querySelector('.order-card[data-order-id="cancelled"] .order-status-chip')
        ?.textContent?.trim()).toBe('Cancelado');
      expect(concludedColumn.querySelector('.order-card[data-order-id="cancelled"] .order-cancel-button')).toBeNull();
      expect(fixture.nativeElement.querySelector('.cancelled-orders-panel')).toBeNull();
    });

    it('keeps the card and reports the error when the cancellation fails', () => {
      mockBoardWithStatuses({
        [OrderStatus.Preparing]: [buildOrder({ id: 'order-1', code: 'ABC', status: OrderStatus.Preparing })],
      });
      orderServiceMock.cancelOrder.mockReturnValue(
        throwError(() => ({ error: { error: 'Somente pedidos recebidos ou em preparo podem ser cancelados pela loja.' } })),
      );

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      openCancelDialog(fixture, 'order-1');
      fixture.componentInstance.setCancelReason(reason);
      fixture.componentInstance.confirmCancel();
      fixture.detectChanges();

      expect(fixture.componentInstance.statusGroups().preparing.map((order) => order.id)).toEqual(['order-1']);
      expect(fixture.componentInstance.statusGroups().delivered).toEqual([]);
      expect(fixture.nativeElement.querySelector('.status-col .order-card[data-order-id="order-1"]')).not.toBeNull();
      expect(toastServiceMock.showError).toHaveBeenCalledWith(
        'Somente pedidos recebidos ou em preparo podem ser cancelados pela loja.',
      );
      expect(fixture.nativeElement.querySelector('.cancel-error')?.textContent)
        .toContain('Somente pedidos recebidos ou em preparo');
      expect(fixture.componentInstance.cancellingOrderId()).toBeNull();
    });

    it('blocks a second cancellation request while the first is in flight', () => {
      mockBoardWithStatuses({
        [OrderStatus.Received]: [buildOrder({ id: 'order-1', code: 'ABC', status: OrderStatus.Received })],
      });
      const inFlight = new Subject<any>();
      orderServiceMock.cancelOrder.mockReturnValue(inFlight.asObservable());

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      openCancelDialog(fixture, 'order-1');
      fixture.componentInstance.setCancelReason(reason);
      fixture.componentInstance.confirmCancel();
      expect(fixture.componentInstance.cancellingOrderId()).toBe('order-1');

      fixture.componentInstance.confirmCancel();
      expect(orderServiceMock.cancelOrder).toHaveBeenCalledTimes(1);

      inFlight.next({ ...buildOrder({ id: 'order-1', code: 'ABC', status: OrderStatus.Cancelled }), items: [], history: [] });
      inFlight.complete();
      fixture.detectChanges();

      expect(fixture.componentInstance.cancellingOrderId()).toBeNull();
    });

    it('closes the confirmation without cancelling when the seller chooses Voltar', () => {
      mockBoardWithStatuses({
        [OrderStatus.Received]: [buildOrder({ id: 'order-1', code: 'ABC', status: OrderStatus.Received })],
      });

      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      openCancelDialog(fixture, 'order-1');
      (fixture.nativeElement.querySelector('.cancel-modal .btn-cancel') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.cancel-modal')).toBeNull();
      expect(fixture.componentInstance.cancelReason()).toBe('');
      expect(orderServiceMock.cancelOrder).not.toHaveBeenCalled();
    });

    it('never renders a separate Cancelados section', () => {
      const fixture = TestBed.createComponent(SellerOrdersPageComponent);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.cancelled-orders-panel')).toBeNull();
      expect(fixture.nativeElement.textContent).not.toContain('Cancelados');
      expect(fixture.nativeElement.querySelectorAll('.status-col').length).toBe(4);
    });
  });
});

/**
 * jsdom does not apply stylesheets, so the responsive behaviour is locked with a
 * contract over the component stylesheet. The rules themselves are exercised in
 * the browser at small/medium/large containers with the sidebar open, collapsed
 * and the detached orders window.
 */
describe('SellerOrdersPageComponent responsive contract', () => {
  const componentDir = path.resolve(__dirname);
  const scss = fs.readFileSync(path.join(componentDir, 'seller-orders-page.component.scss'), 'utf8');
  const template = fs.readFileSync(path.join(componentDir, 'seller-orders-page.component.html'), 'utf8');

  const blockFor = (selector: string): string => {
    const start = scss.indexOf(selector);
    expect(start).toBeGreaterThanOrEqual(0);
    const open = scss.indexOf('{', start);
    expect(open).toBeGreaterThanOrEqual(0);

    let depth = 0;
    for (let index = open; index < scss.length; index += 1) {
      if (scss[index] === '{') depth += 1;
      else if (scss[index] === '}') {
        depth -= 1;
        if (depth === 0) return scss.slice(open + 1, index);
      }
    }
    throw new Error(`Unbalanced block for ${selector}`);
  };

  const minHeight = (selector: string): number => {
    const match = /min-height:\s*(\d+)px/.exec(blockFor(selector));
    expect(match).not.toBeNull();
    return Number(match![1]);
  };

  const blockFrom = (start: number): string => {
    const open = scss.indexOf('{', start);
    expect(open).toBeGreaterThanOrEqual(0);
    let depth = 0;
    for (let index = open; index < scss.length; index += 1) {
      if (scss[index] === '{') depth += 1;
      else if (scss[index] === '}') {
        depth -= 1;
        if (depth === 0) return scss.slice(open + 1, index);
      }
    }
    throw new Error('Unbalanced block');
  };

  const mediaBlockFor = (query: string): string => {
    const start = scss.indexOf(`@media ${query}`);
    expect(start).toBeGreaterThanOrEqual(0);
    const open = scss.indexOf('{', start);
    let depth = 0;
    for (let index = open; index < scss.length; index += 1) {
      if (scss[index] === '{') depth += 1;
      else if (scss[index] === '}') {
        depth -= 1;
        if (depth === 0) return scss.slice(open + 1, index);
      }
    }
    throw new Error(`Unbalanced media block for ${query}`);
  };

  it('measures the page against its own container instead of the viewport', () => {
    const page = blockFor('.orders-page');
    expect(page).toContain('container-type: inline-size');
    expect(scss).toContain('container-name: orders-page');
  });

  it('scrolls only the item list, never the card body that holds the actions', () => {
    const items = blockFor('.card-items');
    expect(items).toMatch(/max-height:\s*clamp\(/);
    expect(items).toContain('overflow-y: auto');
    expect(items).toContain('overscroll-behavior: contain');
    // Edge shadows that only appear on the side with hidden items.
    expect(items).toContain('background-attachment: local, local, scroll, scroll');

    // The body stays a plain container: bounding it would clip the footer on the
    // "Novos pedidos" row, whose viewport hides vertical overflow.
    const body = blockFor('.order-card-body');
    expect(body).not.toContain('overflow-y');
    expect(body).not.toContain('overflow: hidden');

    expect(blockFor('.card-footer')).toContain('margin-top: auto');
  });

  it('keeps the status columns responsive to the real content width', () => {
    const grid = blockFor('.status-grid');
    expect(grid).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))');

    expect(scss).toMatch(/@container\s+orders-page\s*\(max-width:\s*1100px\)\s*{[\s\S]*?\.status-grid[\s\S]*?repeat\(2, minmax\(0, 1fr\)\)/);
    expect(scss).toMatch(/@container\s+orders-page\s*\(max-width:\s*620px\)\s*{[\s\S]*?\.status-grid[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\)/);

    // The status flow keeps the responsive collapse; only the incoming board
    // scrolls horizontally, so the flow must not own an overflow viewport.
    expect(grid).not.toContain('overflow-x: auto');
  });

  it('scrolls only the incoming orders board horizontally, on a single row', () => {
    const viewport = blockFor('.incoming-orders-scroll');
    expect(viewport).toContain('overflow-x: auto');
    // Horizontal only: the incoming board never becomes a second vertical
    // scroll region; that job belongs to each status column stack.
    expect(viewport).toContain('overflow-y: hidden');
    expect(viewport).not.toContain('overflow-y: auto');
    expect(viewport).not.toMatch(/max-height:/);
    expect(viewport).toContain('overscroll-behavior: contain');
    expect(viewport).toContain('-webkit-overflow-scrolling: touch');
    expect(viewport).toContain('min-width: 0');
    expect(scss).toMatch(/\.incoming-orders-scroll:focus-visible\s*{[^}]*outline:\s*2px solid/);

    const list = blockFor('.new-orders-list');
    expect(list).toContain('display: flex');
    expect(list).toContain('flex-wrap: nowrap');
    expect(list).not.toContain('repeat(auto-fill');

    expect(blockFor('.new-orders-list > .order-card')).toMatch(/min-width:\s*\d+px/);
  });

  it('keeps the status board outside the incoming horizontal viewport', () => {
    const incomingStart = template.indexOf('class="incoming-orders-scroll"');
    const flowStart = template.indexOf('class="status-flow"');
    const gridStart = template.indexOf('class="status-grid"');

    expect(incomingStart).toBeGreaterThanOrEqual(0);
    expect(flowStart).toBeGreaterThan(incomingStart);
    expect(gridStart).toBeGreaterThan(flowStart);
    expect(template.slice(incomingStart, flowStart)).toContain('class="new-orders-list"');
  });

  it('gives every status column its own vertical scroll for the order cards', () => {
    const column = blockFor('.status-col');
    expect(column).toContain('display: flex');
    expect(column).toContain('flex-direction: column');
    expect(column).toContain('min-height: 0');

    const stack = blockFor('.status-stack');
    expect(stack).toContain('overflow-y: auto');
    expect(stack).toContain('overscroll-behavior-y: contain');
    expect(stack).toContain('-webkit-overflow-scrolling: touch');
    expect(stack).toContain('min-height: 0');
    expect(stack).toMatch(/max-height:\s*clamp\(/);
  });

  it('stacks the header actions by container width and lets the labels wrap', () => {
    const actions = blockFor('.top-actions');
    expect(actions).toContain('flex-wrap: wrap');
    expect(scss).toMatch(/@container\s+orders-page\s*\(max-width:\s*860px\)\s*{[\s\S]*?\.top-actions/);
    expect(scss).toMatch(/@container\s+orders-page\s*\(max-width:\s*430px\)\s*{[\s\S]*?flex:\s*1 1 100%/);
  });

  it('scopes viewport grid fallbacks to engines without container query support', () => {
    const supportsIndex = scss.indexOf('@supports not (container-type: inline-size)');
    expect(supportsIndex).toBeGreaterThanOrEqual(0);

    const fallback = blockFrom(supportsIndex);
    expect(fallback).toContain('@media (max-width: 1199px)');
    expect(fallback).toContain('repeat(2, minmax(0, 1fr))');
    expect(fallback).toContain('@media (max-width: 767px)');

    // Outside the guard, the viewport rule would beat the container query at a
    // <=1199px window whose useful width is >1100px (collapsed sidebar/detached).
    expect(scss.indexOf('@media (max-width: 1199px)')).toBeGreaterThan(supportsIndex);
    expect(scss.match(/@media \(max-width: 1199px\)/g)).toHaveLength(1);
  });

  it('hides the detached-window trigger on the seller shell mobile breakpoint', () => {
    const mobile = mediaBlockFor('(max-width: 899px)');

    expect(mobile).toContain('.orders-window-toggle:not(.is-detached)');
    expect(mobile).toContain('display: none');
  });

  it('leaves the hidden trigger out of the tab order and the accessibility tree', () => {
    const hiddenRule = blockFor('.orders-window-toggle:not(.is-detached)');

    // `display: none` removes the control from sequential focus navigation and from
    // the accessibility tree. Opacity/visibility tricks would keep it focusable.
    expect(hiddenRule).toContain('display: none');
    expect(hiddenRule).not.toContain('visibility');
    expect(hiddenRule).not.toContain('opacity');
    expect(hiddenRule).not.toContain('pointer-events');
  });

  it('shares the mobile breakpoint with the seller shell', () => {
    const shellScss = fs.readFileSync(
      path.resolve(componentDir, '../seller-shell/seller-app-shell.component.scss'),
      'utf8',
    );

    expect(scss).toContain('@media (max-width: 899px)');
    expect(shellScss).toContain('@media (max-width: 899px)');
  });

  it('keeps the detached-window toggle in the template with a detached modifier', () => {
    expect(template).toContain('class="btn-soft orders-window-toggle"');
    expect(template).toContain('[class.is-detached]="isDetachedRoute()"');
  });

  it('keeps every interactive control at a 44px minimum target', () => {
    expect(minHeight('.items-retry')).toBeGreaterThanOrEqual(44);
    expect(minHeight('.confirm-actions')).toBeGreaterThanOrEqual(44);
    expect(minHeight('.details-error-actions')).toBeGreaterThanOrEqual(44);
    expect(minHeight('.card-print-button')).toBeGreaterThanOrEqual(44);
    expect(minHeight('.order-cancel-button')).toBeGreaterThanOrEqual(44);
  });

  it('bounds dialogs by the available width instead of the viewport unit alone', () => {
    expect(blockFor('.confirm-modal')).toMatch(/width:\s*min\(520px, 100%\)/);
    expect(blockFor('.order-details-dialog')).toMatch(/width:\s*min\(460px, 100%\)/);
  });

  it('wraps long order metadata instead of overflowing the card', () => {
    expect(blockFor('.card-meta')).toContain('overflow-wrap: anywhere');
  });

  it('renders the page container around the board only, never around the overlays', () => {
    const pageStart = template.indexOf('<section class="orders-page">');
    const pageEnd = template.indexOf('</section>');

    expect(pageStart).toBe(0);
    expect(pageEnd).toBeGreaterThan(pageStart);
    expect(template.slice(0, pageEnd)).not.toContain('confirm-overlay');
    expect(template.slice(0, pageEnd)).not.toContain('order-details-overlay');
  });
});
