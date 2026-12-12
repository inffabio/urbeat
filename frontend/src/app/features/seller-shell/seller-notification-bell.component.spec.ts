import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NotificationType, SellerNotification, SellerNotificationSource } from '../../shared/models/seller-notification.model';
import { SellerShellFacade } from './seller-shell.facade';
import { SellerNotificationBellComponent } from './seller-notification-bell.component';

jest.mock('../../shared/utils/relative-time.utils', () => ({
  formatRelativeTime: jest.fn(() => 'há 2 horas'),
}));

function billingNotification(overrides: Partial<SellerNotification> = {}): SellerNotification {
  return {
    id: 'billing-1',
    orderId: null,
    type: null,
    source: SellerNotificationSource.Billing,
    title: 'Fatura do plano disponível',
    message: 'Sua fatura vence em 5 dias. Pague pelo app para manter a loja ativa.',
    linkUrl: '/app/mensalidade',
    isRead: false,
    createdAtUtc: '2026-12-10T13:00:00.000Z',
    ...overrides,
  };
}

function orderNotification(overrides: Partial<SellerNotification> = {}): SellerNotification {
  return {
    id: 'order-1',
    orderId: 'order-1',
    type: NotificationType.NewOrder,
    source: SellerNotificationSource.Order,
    title: 'Novo pedido #123',
    message: 'Um pedido de R$ 58,90 acabou de entrar.',
    linkUrl: '/app/pedidos',
    isRead: true,
    createdAtUtc: '2026-12-10T12:00:00.000Z',
    ...overrides,
  };
}

describe('SellerNotificationBellComponent', () => {
  let fixture: ComponentFixture<SellerNotificationBellComponent>;
  const notifications = signal<SellerNotification[]>([]);
  const unreadCount = signal(0);
  const markAsRead = jest.fn((id: string) => {
    notifications.update((items) => items.map((item) => (item.id === id ? { ...item, isRead: true } : item)));
    unreadCount.update((count) => Math.max(count - 1, 0));
  });
  const markAllAsRead = jest.fn(() => {
    notifications.update((items) => items.map((item) => ({ ...item, isRead: true })));
    unreadCount.set(0);
  });

  const facadeMock = { notifications, unreadCount, markAsRead, markAllAsRead };

  beforeEach(() => {
    // TestBed is torn down between tests; a fixture from the previous test is dead.
    fixture = undefined as unknown as ComponentFixture<SellerNotificationBellComponent>;
  });

  async function render(items: SellerNotification[], unread = 0): Promise<void> {
    notifications.set(items);
    unreadCount.set(unread);
    markAsRead.mockClear();
    markAllAsRead.mockClear();

    if (!fixture) {
      await TestBed.configureTestingModule({
        imports: [SellerNotificationBellComponent],
        providers: [provideRouter([]), { provide: SellerShellFacade, useValue: facadeMock }],
      }).compileComponents();
      fixture = TestBed.createComponent(SellerNotificationBellComponent);
    }
    fixture.detectChanges();
  }

  function trigger(): HTMLButtonElement {
    return fixture.nativeElement.querySelector('.bell-trigger') as HTMLButtonElement;
  }

  function badge(): HTMLElement | null {
    return fixture.nativeElement.querySelector('.bell-badge');
  }

  function panel(): HTMLElement | null {
    return fixture.nativeElement.querySelector('.bell-panel');
  }

  function items(): HTMLElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('.bell-item')) as HTMLElement[];
  }

  function detail(): HTMLElement | null {
    return fixture.nativeElement.querySelector('.bell-detail');
  }

  function openPanel(): void {
    trigger().click();
    fixture.detectChanges();
  }

  it('renders an accessible trigger with no badge while everything is read', async () => {
    await render([orderNotification({ isRead: true })], 0);

    expect(trigger().getAttribute('aria-label')).toBe('Notificações');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(trigger().getAttribute('aria-haspopup')).toBe('dialog');
    expect(badge()).toBeNull();
  });

  it('shows the unread counter, capped at 99+', async () => {
    await render([billingNotification()], 3);
    expect(badge()?.textContent?.trim()).toBe('3');

    unreadCount.set(120);
    fixture.detectChanges();
    expect(badge()?.textContent?.trim()).toBe('99+');
  });

  it('opens the popover listing items with relative time and read state', async () => {
    await render([billingNotification(), orderNotification()], 1);
    expect(panel()).toBeNull();

    openPanel();

    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(panel()?.getAttribute('role')).toBe('dialog');
    const [first, second] = items();
    expect(first.textContent).toContain('Fatura do plano disponível');
    expect(first.textContent).toContain('há 2 horas');
    expect(first.classList.contains('is-unread')).toBe(true);
    expect(first.querySelector('.bell-item-dot')).not.toBeNull();
    expect(second.classList.contains('is-read')).toBe(true);
    expect(second.querySelector('.bell-item-dot')).toBeNull();
  });

  it('opens the full notification on click and marks it as read in real time', async () => {
    await render([billingNotification()], 1);

    openPanel();
    items()[0].click();
    fixture.detectChanges();

    expect(markAsRead).toHaveBeenCalledWith('billing-1');
    expect(markAsRead).toHaveBeenCalledTimes(1);
    expect(badge()).toBeNull();
    expect(detail()?.textContent).toContain('Sua fatura vence em 5 dias');
    const link = detail()?.querySelector('.bell-detail-link') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/app/mensalidade');
  });

  it('does not mark an already-read notification again', async () => {
    await render([orderNotification({ isRead: true })], 0);

    openPanel();
    items()[0].click();
    fixture.detectChanges();

    expect(markAsRead).not.toHaveBeenCalled();
    expect(detail()).not.toBeNull();
  });

  it('marks every notification as read from the popover header', async () => {
    await render([billingNotification(), billingNotification({ id: 'billing-2' })], 2);

    openPanel();
    const markAll = fixture.nativeElement.querySelector('.bell-mark-all') as HTMLButtonElement;
    markAll.click();
    fixture.detectChanges();

    expect(markAllAsRead).toHaveBeenCalledTimes(1);
    expect(badge()).toBeNull();
  });

  it('closes the popover and the detail with Escape and returns focus to the trigger', async () => {
    await render([billingNotification()], 1);

    openPanel();
    items()[0].click();
    fixture.detectChanges();
    expect(detail()).not.toBeNull();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(detail()).toBeNull();
    expect(panel()).toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger());
  });

  it('shows an empty state when there is nothing to read', async () => {
    await render([], 0);
    openPanel();

    expect(fixture.nativeElement.querySelector('.bell-empty')?.textContent).toContain('Nenhuma notificação');
    expect(fixture.nativeElement.querySelector('.bell-mark-all')).toBeNull();
  });

  it('shows the visible label only in the sidebar row mode', async () => {
    await render([billingNotification()], 1);
    expect(fixture.nativeElement.querySelector('.bell-label')).toBeNull();

    fixture.componentRef.setInput('row', true);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.bell-label')?.textContent?.trim()).toBe('Notificações');
    // O rótulo visível repete o nome acessível; o aria-label continua sendo a fonte única.
    expect(trigger().getAttribute('aria-label')).toBe('Notificações');
  });
});

describe('SellerNotificationBellComponent no desktop (popover ancorado)', () => {
  let fixture: ComponentFixture<SellerNotificationBellComponent>;
  let originalMatchMedia: typeof window.matchMedia | undefined;
  let originalInnerWidth: number;
  let originalInnerHeight: number;

  const notifications = signal<SellerNotification[]>([billingNotification()]);
  const unreadCount = signal(1);
  const facadeMock = {
    notifications,
    unreadCount,
    markAsRead: jest.fn(),
    markAllAsRead: jest.fn(),
  };

  beforeEach(() => {
    originalMatchMedia = window.matchMedia;
    originalInnerWidth = window.innerWidth;
    originalInnerHeight = window.innerHeight;
    // jsdom não implementa matchMedia; aqui simulamos a viewport de desktop.
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: jest.fn((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
      })),
    });
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 800 });
  });

  afterEach(() => {
    if (originalMatchMedia) {
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: originalMatchMedia });
    } else {
      delete (window as unknown as Record<string, unknown>)['matchMedia'];
    }
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: originalInnerWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: originalInnerHeight });
  });

  async function renderAt(top: number, right: number): Promise<HTMLElement> {
    await TestBed.configureTestingModule({
      imports: [SellerNotificationBellComponent],
      providers: [provideRouter([]), { provide: SellerShellFacade, useValue: facadeMock }],
    }).compileComponents();
    fixture = TestBed.createComponent(SellerNotificationBellComponent);
    fixture.detectChanges();

    const trigger = fixture.nativeElement.querySelector('.bell-trigger') as HTMLButtonElement;
    trigger.getBoundingClientRect = () =>
      ({ top, bottom: top + 44, left: right - 44, right, width: 44, height: 44, x: right - 44, y: top, toJSON: () => ({}) }) as DOMRect;

    trigger.click();
    fixture.detectChanges();
    return fixture.nativeElement.querySelector('.bell-panel') as HTMLElement;
  }

  it('abre para baixo quando há espaço abaixo do sininho', async () => {
    const panel = await renderAt(100, 250);

    expect(panel.style.position === '' || panel.style.position === 'fixed').toBe(true);
    expect(panel.style.top).toBe('154px');
    expect(panel.style.bottom).toBe('');
    expect(panel.style.right).toBe('1030px');
    expect(panel.style.maxHeight).toBe('520px');
  });

  it('abre para cima quando o sininho fica no rodapé da sidebar', async () => {
    const panel = await renderAt(700, 250);

    expect(panel.style.top).toBe('');
    expect(panel.style.bottom).toBe('110px');
    expect(panel.style.right).toBe('1030px');
    expect(panel.style.maxHeight).toBe('520px');
  });

  it('limita a altura do painel ao espaço disponível', async () => {
    const panel = await renderAt(330, 250);

    expect(panel.style.top).toBe('384px');
    expect(panel.style.maxHeight).toBe('404px');
  });
});
