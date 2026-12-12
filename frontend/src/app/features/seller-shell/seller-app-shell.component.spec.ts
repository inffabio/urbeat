import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { AuthService } from '../../core/services/auth.service';
import { AdminStoreSessionService } from '../../core/services/admin-store-session.service';
import { routes } from '../../app.routes';
import { SellerShellFacade } from './seller-shell.facade';
import { SellerAppShellComponent } from './seller-app-shell.component';

@Component({ standalone: true, template: '' })
class StubRouteComponent {}

function stubLazyRoutes(routeList: Routes): Routes {
  return routeList.map((route) => {
    const stubbed: Routes[number] = { ...route };
    if (stubbed.loadComponent) {
      stubbed.component = StubRouteComponent;
      delete stubbed.loadComponent;
    }
    if (stubbed.children) {
      stubbed.children = stubLazyRoutes(stubbed.children);
    }
    return stubbed;
  });
}

describe('SellerAppShellComponent', () => {
  let fixture: ComponentFixture<SellerAppShellComponent>;
  let facadeMock: any;
  let authMock: { logout: jest.Mock; getToken: jest.Mock; isLoggedIn: jest.Mock };
  let adminSessionMock: {
    session: jest.Mock;
    isAdminMode: jest.Mock;
    isExpired: jest.Mock;
    returnUrl: jest.Mock;
    end: jest.Mock;
  };

  beforeEach(async () => {
    facadeMock = {
      init: jest.fn().mockResolvedValue(undefined),
      enableSound: jest.fn().mockResolvedValue(undefined),
      disableSound: jest.fn(),
      reset: jest.fn(),
      storeName: jest.fn(() => 'Loja Teste'),
      store: jest.fn(() => ({ isOpen: true, slug: 'loja-teste' })),
      unreadCount: jest.fn(() => 2),
      notifications: jest.fn(() => []),
      markAsRead: jest.fn(),
      markAllAsRead: jest.fn(),
      ordersCount: jest.fn(() => 2),
      loading: jest.fn(() => false),
      soundEnabled: jest.fn(() => false),
      soundNeedsActivation: jest.fn(() => true),
      newOrderPulse: jest.fn(() => null),
      realtimeConnected: jest.fn(() => true),
      printerWarning: jest.fn(() => null),
    };
    // Seller JWT payload used by authGuard while navigating in the tests.
    const sellerToken = `header.${btoa(JSON.stringify({ role: 'Seller' }))}.signature`;
    authMock = {
      logout: jest.fn(),
      getToken: jest.fn(() => sellerToken),
      isLoggedIn: jest.fn(() => true),
    };
    adminSessionMock = {
      session: jest.fn(() => null),
      isAdminMode: jest.fn(() => false),
      isExpired: jest.fn(() => false),
      returnUrl: jest.fn(() => '/admin/lojas'),
      end: jest.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [SellerAppShellComponent],
      providers: [
        provideRouter(stubLazyRoutes(routes)),
        { provide: SellerShellFacade, useValue: facadeMock },
        { provide: AuthService, useValue: authMock },
        { provide: AdminStoreSessionService, useValue: adminSessionMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SellerAppShellComponent);
  });

  it('should initialize the seller shell facade', () => {
    fixture.detectChanges();

    expect(facadeMock.init).toHaveBeenCalled();
  });

  it.each([
    [true, false, 'Fora do horário de atendimento'],
    [false, false, 'Operação pausada'],
    [true, undefined, 'Disponibilidade não confirmada'],
  ])('describes availability separately from the operation flag (%s, %s)', (isOpen, isOpenNow, message) => {
    facadeMock.store.mockReturnValue({ isOpen, isOpenNow, slug: 'loja-teste' });
    fixture.detectChanges();
    const status = fixture.nativeElement.querySelector('.store-card');
    expect(status.textContent).toContain(message);
    expect(status.textContent).not.toContain('Loja aberta');
  });

  it('keeps the sound control in the sidebar instead of a dashboard shortcut', () => {
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.activation-banner')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Ativar som de pedidos');
    expect(fixture.nativeElement.querySelector('.sound-btn')).not.toBeNull();
  });

  it('should render the documented dashboard navigation entries', () => {
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Dashboard');
    expect(fixture.nativeElement.textContent).toContain('Pedidos');
    expect(fixture.nativeElement.textContent).toContain('Cardápio');
    expect(fixture.nativeElement.textContent).toContain('Clientes');
    expect(fixture.nativeElement.textContent).toContain('Mensalidade');
    expect(fixture.nativeElement.textContent).toContain('Instalar');
    expect(fixture.nativeElement.textContent).toContain('Configurações');
  });

  it('keeps the parent navigation item active inside dashboard sections', () => {
    fixture.detectChanges();

    expect(fixture.componentInstance.isNavItemActive({ label: 'Cardápio', route: '/app/cardapio/categorias' })).toBe(false);
    Object.defineProperty(TestBed.inject(Router), 'url', { configurable: true, get: () => '/app/cardapio/produtos' });

    expect(fixture.componentInstance.isNavItemActive({ label: 'Cardápio', route: '/app/cardapio/categorias' })).toBe(true);
  });

  it('should render the documented support and mobile navigation affordances', () => {
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Precisa de ajuda?');
    expect(fixture.nativeElement.textContent).toContain('Fale com nosso suporte');
    expect(fixture.nativeElement.textContent).toContain('Painel do Restaurante');
    expect(fixture.nativeElement.querySelector('.mobile-menu-btn')).not.toBeNull();
  });

  it('should reset seller shell state on logout', () => {
    fixture.detectChanges();

    fixture.componentInstance.logout();

    expect(facadeMock.reset).toHaveBeenCalled();
  });

  describe('delegated administrator mode', () => {
    const delegatedSession = {
      token: 'opaque-token',
      contextId: 'context-1',
      storeId: 'store-1',
      storeName: 'Loja Teste',
      storeSlug: 'loja-teste',
      adminUserId: 'admin-1',
      expiresAtUtc: '2026-11-16T12:30:00Z',
      returnUrl: '/admin/lojas?page=2',
    };

    function enableAdminMode(): void {
      adminSessionMock.session.mockReturnValue(delegatedSession);
      adminSessionMock.isAdminMode.mockReturnValue(true);
      adminSessionMock.returnUrl.mockReturnValue('/admin/lojas?page=2');
    }

    it('does not render the banner for a seller session', () => {
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.admin-store-banner')).toBeNull();
    });

    it('renders the permanent administator banner with the store name', () => {
      enableAdminMode();
      fixture.detectChanges();

      const banner = fixture.nativeElement.querySelector('.admin-store-banner') as HTMLElement;
      expect(banner).not.toBeNull();
      expect(banner.textContent).toContain('modo administrador — loja Loja Teste');
      expect(banner.textContent).toContain('Voltar ao painel administrativo');
    });

    it('announces the expired state with an alert-style banner', () => {
      enableAdminMode();
      adminSessionMock.isExpired.mockReturnValue(true);
      fixture.detectChanges();

      const banner = fixture.nativeElement.querySelector('.admin-store-banner') as HTMLElement;
      expect(banner.classList.contains('is-expired')).toBe(true);
      expect(banner.textContent).toContain('Sessão administrativa expirada');
      expect(banner.getAttribute('aria-live')).toBe('polite');
    });

    it('hides non-delegable modules and the printing tab entry', () => {
      enableAdminMode();
      fixture.detectChanges();

      const text = fixture.nativeElement.textContent;
      expect(text).toContain('Dashboard');
      expect(text).toContain('Pedidos');
      expect(text).toContain('Cardápio');
      expect(text).toContain('Configurações');
      expect(text).not.toContain('Motoboys');
      expect(text).not.toContain('Clientes');
      expect(text).not.toContain('Mensalidade');
      expect(text).not.toContain('Instalar');
      expect(fixture.nativeElement.querySelector('.sound-btn')).toBeNull();
    });

    it('revokes the context and returns to the administrative list', () => {
      enableAdminMode();
      const router = TestBed.inject(Router);
      const navigate = jest.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
      fixture.detectChanges();

      const cta = fixture.nativeElement.querySelector('.admin-store-banner-action') as HTMLButtonElement;
      cta.click();

      expect(adminSessionMock.end).toHaveBeenCalled();
      expect(navigate).toHaveBeenCalledWith('/admin/lojas?page=2');
    });

    it('keeps the return CTA at a 44px touch target', () => {
      const bannerSource = readFileSync(
        resolve(
          __dirname,
          '../../shared/components/admin-store-banner/admin-store-banner.component.ts',
        ),
        'utf8',
      );

      expect(bannerSource).toContain('min-height: 44px');
    });

    it('ends the administrative session on logout and goes to the admin login', () => {
      enableAdminMode();
      const router = TestBed.inject(Router);
      const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
      fixture.detectChanges();

      fixture.componentInstance.logout();

      expect(adminSessionMock.end).toHaveBeenCalled();
      expect(authMock.logout).toHaveBeenCalled();
      expect(navigate).toHaveBeenCalledWith(['/painel/login']);
    });
  });

  it('resets the seller shell facade when the shell is destroyed (session expiry)', () => {
    fixture.detectChanges();

    fixture.destroy();

    expect(facadeMock.reset).toHaveBeenCalled();
  });

  it('should show realtime fallback when seller notifications are disconnected', () => {
    facadeMock.realtimeConnected.mockReturnValue(false);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Conexao em tempo real instavel');
    expect(fixture.nativeElement.textContent).toContain('Use Atualizar se um pedido nao aparecer automaticamente.');
  });

  it('should show subscription blocked banner when backend marks the store as blocked', () => {
    facadeMock.store.mockReturnValue({ isOpen: false, isSubscriptionBlocked: true });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Mensalidade bloqueada');
    expect(fixture.nativeElement.textContent).toContain('Regularizar mensalidade');
  });

  describe('printer offline banner', () => {
    const warning = 'Impressão automática ligada, mas o celular da impressão está fora. Os pedidos não estão saindo no papel.';

    it('renders the facade printer warning above the routed screen', () => {
      facadeMock.printerWarning.mockReturnValue(warning);
      fixture.detectChanges();

      const banner = fixture.nativeElement.querySelector('.printer-offline-banner') as HTMLElement | null;
      expect(banner).not.toBeNull();
      expect(banner!.getAttribute('role')).toBe('alert');
      expect(banner!.textContent).toContain('Pedidos saindo sem papel');
      expect(banner!.textContent).toContain(warning);

      const link = banner!.querySelector('a') as HTMLAnchorElement;
      expect(link.getAttribute('href')).toBe('/app/configuracoes/impressao');
      expect(link.textContent).toContain('Verificar impressão');
    });

    it('keeps the correction link at a 44px touch target', () => {
      const source = readFileSync(resolve(__dirname, './seller-app-shell.component.scss'), 'utf8');

      expect(source).toContain('.printer-offline-banner a');
      expect(source).toMatch(/\.printer-offline-banner a\s*\{[^}]*min-height: 44px/);
    });

    it('renders nothing while the facade reports no warning', () => {
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.printer-offline-banner')).toBeNull();
    });

    it('stays visible in the detached orders window, where the operator spends the day', async () => {
      facadeMock.printerWarning.mockReturnValue(warning);
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/app/pedidos-separados');
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.printer-offline-banner')).not.toBeNull();
    });

    it('never shows the seller warning in delegated administrator mode', () => {
      adminSessionMock.session.mockReturnValue({
        token: 'opaque-token',
        contextId: 'context-1',
        storeId: 'store-1',
        storeName: 'Loja Teste',
        storeSlug: 'loja-teste',
        adminUserId: 'admin-1',
        expiresAtUtc: '2026-11-16T12:30:00Z',
        returnUrl: '/admin/lojas?page=2',
      });
      adminSessionMock.isAdminMode.mockReturnValue(true);
      facadeMock.printerWarning.mockReturnValue(warning);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.printer-offline-banner')).toBeNull();
    });
  });

  it('renders a scrollable sidebar-nav in both desktop and mobile sidebars, separate from seller-main', () => {
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.desktop-sidebar .sidebar-nav')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.mobile-sidebar .sidebar-nav')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.seller-main')).not.toBeNull();
  });

  it('uses the current schedule status instead of the manual store flag', () => {
    facadeMock.store.mockReturnValue({ isOpen: true, isOpenNow: false });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.store-card strong')?.textContent).toContain('Loja fechada');
    expect(fixture.nativeElement.querySelector('.store-card')?.classList.contains('open')).toBe(false);
  });

  it('shows the sound toggle as disabled with the muted icon and Som desligado', () => {
    fixture.detectChanges();

    const toggle = fixture.nativeElement.querySelector('.sound-btn');
    expect(toggle.textContent).toContain('Som desligado');
    expect(toggle.querySelector('ion-icon').getAttribute('name')).toBe('volume-mute-outline');
  });

  it('shows the sound toggle as enabled with the high-volume icon and Som ligado', () => {
    facadeMock.soundEnabled.mockReturnValue(true);
    facadeMock.soundNeedsActivation.mockReturnValue(false);
    fixture.detectChanges();

    const toggle = fixture.nativeElement.querySelector('.sound-btn');
    expect(toggle.textContent).toContain('Som ligado');
    expect(toggle.querySelector('ion-icon').getAttribute('name')).toBe('volume-high-outline');
  });

  it('enables sound through the facade when toggled from the disabled state', () => {
    facadeMock.soundEnabled.mockReturnValue(false);
    facadeMock.soundNeedsActivation.mockReturnValue(false);
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.sound-btn').click();

    expect(facadeMock.enableSound).toHaveBeenCalled();
    expect(facadeMock.disableSound).not.toHaveBeenCalled();
  });

  it('disables sound through the facade when toggled from the enabled state', () => {
    facadeMock.soundEnabled.mockReturnValue(true);
    facadeMock.soundNeedsActivation.mockReturnValue(false);
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.sound-btn').click();

    expect(facadeMock.disableSound).toHaveBeenCalled();
    expect(facadeMock.enableSound).not.toHaveBeenCalled();
  });

  describe('sidebar sound toggle', () => {
    it('activates audio from the sidebar when sound is enabled but needs browser activation', async () => {
      facadeMock.soundEnabled.mockReturnValue(true);
      facadeMock.soundNeedsActivation.mockReturnValue(true);

      fixture.componentInstance.toggleSound();
      await Promise.resolve();

      expect(facadeMock.enableSound).toHaveBeenCalled();
      expect(facadeMock.disableSound).not.toHaveBeenCalled();
    });

    it('disables an already activated sound from the sidebar', () => {
      facadeMock.soundEnabled.mockReturnValue(true);
      facadeMock.soundNeedsActivation.mockReturnValue(false);

      fixture.componentInstance.toggleSound();

      expect(facadeMock.disableSound).toHaveBeenCalled();
      expect(facadeMock.enableSound).not.toHaveBeenCalled();
    });

    it('enables sound from the sidebar when it is disabled', () => {
      facadeMock.soundEnabled.mockReturnValue(false);
      facadeMock.soundNeedsActivation.mockReturnValue(false);

      fixture.componentInstance.toggleSound();

      expect(facadeMock.enableSound).toHaveBeenCalled();
      expect(facadeMock.disableSound).not.toHaveBeenCalled();
    });

    it('unlocks audio from the mobile sidebar on the first tap without muting', async () => {
      facadeMock.soundEnabled.mockReturnValue(true);
      facadeMock.soundNeedsActivation.mockReturnValue(true);
      fixture.detectChanges();

      fixture.nativeElement.querySelector('.mobile-menu-btn').click();
      fixture.detectChanges();

      const mobileToggle = fixture.nativeElement.querySelector('.mobile-sidebar .sound-btn') as HTMLButtonElement;
      expect(mobileToggle).not.toBeNull();
      expect(mobileToggle.textContent).toContain('Som ligado');

      mobileToggle.click();
      await Promise.resolve();

      expect(facadeMock.enableSound).toHaveBeenCalled();
      expect(facadeMock.disableSound).not.toHaveBeenCalled();
    });
  });

  describe('collapsed sidebar sound toggle accessible name', () => {
    function collapsedSoundButton(): HTMLButtonElement {
      fixture.componentInstance.sidebarCollapsed.set(true);
      fixture.detectChanges();

      return fixture.nativeElement.querySelector('.desktop-sidebar .sound-btn') as HTMLButtonElement;
    }

    it('announces activation while the sound is off', () => {
      facadeMock.soundEnabled.mockReturnValue(false);
      facadeMock.soundNeedsActivation.mockReturnValue(false);

      const toggle = collapsedSoundButton();

      expect(toggle.textContent).toContain('Som desligado');
      expect(toggle.getAttribute('aria-label')).toBe('Ativar som de pedidos');
      expect(toggle.getAttribute('title')).toBe('Ativar som de pedidos');
    });

    it('announces the pending browser unlock while sound is enabled but not activated', () => {
      facadeMock.soundEnabled.mockReturnValue(true);
      facadeMock.soundNeedsActivation.mockReturnValue(true);

      const toggle = collapsedSoundButton();

      expect(toggle.getAttribute('aria-label')).toBe('Liberar som de pedidos');
      expect(toggle.getAttribute('title')).toBe('Liberar som de pedidos');
    });

    it('announces muting once the sound is enabled and already unlocked', () => {
      facadeMock.soundEnabled.mockReturnValue(true);
      facadeMock.soundNeedsActivation.mockReturnValue(false);

      const toggle = collapsedSoundButton();

      expect(toggle.getAttribute('aria-label')).toBe('Silenciar som de pedidos');
      expect(toggle.getAttribute('title')).toBe('Silenciar som de pedidos');
    });

    it('keeps relying on the visible copy while the sidebar is expanded', () => {
      facadeMock.soundEnabled.mockReturnValue(true);
      facadeMock.soundNeedsActivation.mockReturnValue(false);
      fixture.detectChanges();

      const toggle = fixture.nativeElement.querySelector('.desktop-sidebar .sound-btn') as HTMLButtonElement;

      expect(toggle.textContent).toContain('Som ligado');
      expect(toggle.getAttribute('aria-label')).toBeNull();
      expect(toggle.getAttribute('title')).toBe('');
    });

    it('keeps the accessible name in sync when the collapsed state changes', () => {
      facadeMock.soundEnabled.mockReturnValue(false);
      facadeMock.soundNeedsActivation.mockReturnValue(false);
      fixture.detectChanges();

      const ariaLabel = () =>
        (fixture.nativeElement.querySelector('.desktop-sidebar .sound-btn') as HTMLButtonElement)
          .getAttribute('aria-label');

      expect(ariaLabel()).toBeNull();

      fixture.componentInstance.sidebarCollapsed.set(true);
      fixture.detectChanges();
      expect(ariaLabel()).toBe('Ativar som de pedidos');

      facadeMock.soundEnabled.mockReturnValue(true);
      fixture.detectChanges();
      expect(ariaLabel()).toBe('Silenciar som de pedidos');

      fixture.componentInstance.sidebarCollapsed.set(false);
      fixture.detectChanges();
      expect(ariaLabel()).toBeNull();
    });
  });

  describe('notification bell', () => {
    function bells(scope: string): HTMLElement[] {
      return Array.from(fixture.nativeElement.querySelectorAll(`${scope} app-seller-notification-bell`)) as HTMLElement[];
    }

    it('mounts the real bell in the desktop sidebar and in the mobile topbar', () => {
      fixture.detectChanges();

      const [desktopBell] = bells('.desktop-sidebar');
      const [mobileBell] = bells('.mobile-sidebar');
      const [topbarBell] = bells('.mobile-topbar');

      expect(desktopBell).toBeDefined();
      expect(mobileBell).toBeDefined();
      expect(topbarBell).toBeDefined();
      // A sidebar azul pede o botão em vidro escuro; o topbar branco, o botão claro.
      expect(desktopBell.classList.contains('is-dark')).toBe(true);
      expect(mobileBell.classList.contains('is-dark')).toBe(true);
      expect(topbarBell.classList.contains('is-dark')).toBe(false);
    });

    it('renders one bell per visible surface, never a placeholder badge', () => {
      fixture.detectChanges();

      expect(bells('.desktop-sidebar').length).toBe(1);
      expect(bells('.mobile-topbar').length).toBe(1);
      expect(fixture.nativeElement.querySelector('.sidebar-actions app-seller-notification-bell')).not.toBeNull();
    });

    it('hides the bell from the delegated administrator', () => {
      adminSessionMock.session.mockReturnValue({
        token: 'opaque-token',
        contextId: 'context-1',
        storeId: 'store-1',
        storeName: 'Loja Teste',
        storeSlug: 'loja-teste',
        adminUserId: 'admin-1',
        expiresAtUtc: '2026-11-16T12:30:00Z',
        returnUrl: '/admin/lojas?page=2',
      });
      adminSessionMock.isAdminMode.mockReturnValue(true);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelectorAll('app-seller-notification-bell')).toHaveLength(0);
    });

    it('stays out of the detached orders window', async () => {
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/app/pedidos-separados');
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelectorAll('app-seller-notification-bell')).toHaveLength(0);
    });
  });

  it('declares the sound controls in the sidebar and the detached window only', () => {
    const template = readFileSync(resolve(__dirname, './seller-app-shell.component.html'), 'utf8');

    expect(template).not.toContain('class="activation-banner"');
    expect(template).toContain('class="mini-btn sound-btn"');
    expect(template).toContain('class="detached-sound-bar"');
  });

  it('links every dashboard logo variant to the storefront in a new tab', () => {
    fixture.detectChanges();

    const links = Array.from(fixture.nativeElement.querySelectorAll('a.storefront-logo-link')) as HTMLAnchorElement[];

    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(link.getAttribute('href')).toBe('/loja-teste');
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.getAttribute('title')).toBe('Clique para ir para loja');
      expect(link.getAttribute('aria-label')).toBe('Clique para ir para loja');
    }
  });

  it('generates the storefront href through the router and resolves it to the public :storePath route', async () => {
    const router = TestBed.inject(Router);
    const serializeSpy = jest.spyOn(router, 'serializeUrl');

    fixture.detectChanges();

    expect(serializeSpy).toHaveBeenCalled();
    const url = fixture.componentInstance.storefrontUrl();
    expect(url).toBe('/loja-teste');

    await router.navigateByUrl(url!);

    let storePath: string | null = null;
    let route = router.routerState.root;
    while (route.firstChild) {
      route = route.firstChild;
      if (route.routeConfig?.path === ':storePath') {
        storePath = route.snapshot.paramMap.get('storePath');
      }
    }

    expect(storePath).toBe('loja-teste');
  });

  it('omits the storefront href on every logo variant when the store slug is unavailable', () => {
    facadeMock.store.mockReturnValue(null);
    fixture.detectChanges();

    const links = Array.from(fixture.nativeElement.querySelectorAll('a.storefront-logo-link')) as HTMLAnchorElement[];

    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(link.hasAttribute('href')).toBe(false);
      expect(link.getAttribute('href')).toBeNull();
    }
  });

  it('keeps the logo fallback when the store has no logo', () => {
    fixture.detectChanges();

    const marks = fixture.nativeElement.querySelectorAll('.brand-mark, .mobile-brand-mark');

    expect(marks).toHaveLength(3);
    expect(Array.from(marks).every((mark: Element) => mark.textContent?.trim() === 'H')).toBe(true);
  });

  describe('detached orders route', () => {
    it('keeps the dashboard chrome on regular seller routes', async () => {
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/app/pedidos');
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.seller-shell').classList.contains('is-detached-orders')).toBe(false);
      expect(fixture.nativeElement.querySelector('.desktop-sidebar')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.mobile-topbar')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('router-outlet')).not.toBeNull();
    });

    it('renders only the routed orders page and its own header on /app/pedidos-separados', async () => {
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/app/pedidos-separados');
      fixture.detectChanges();

      const shell = fixture.nativeElement.querySelector('.seller-shell');
      expect(shell).not.toBeNull();
      expect(shell.classList.contains('is-detached-orders')).toBe(true);
      expect(fixture.nativeElement.querySelector('.desktop-sidebar')).toBeNull();
      expect(fixture.nativeElement.querySelector('.mobile-sidebar')).toBeNull();
      expect(fixture.nativeElement.querySelector('.mobile-sidebar-backdrop')).toBeNull();
      expect(fixture.nativeElement.querySelector('.mobile-topbar')).toBeNull();
      expect(fixture.nativeElement.querySelector('.activation-banner')).toBeNull();
      expect(fixture.nativeElement.querySelector('.detached-sound-bar')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.subscription-banner')).toBeNull();
      expect(fixture.nativeElement.querySelector('.realtime-fallback')).toBeNull();
      // The sr-only live region is not visual chrome and keeps announcing new orders from SignalR.
      expect(fixture.nativeElement.querySelector('.new-order-live')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('router-outlet')).not.toBeNull();
      expect(authMock.logout).not.toHaveBeenCalled();
    });

    it('offers accessible activation and mute controls inside the detached window', async () => {
      facadeMock.soundEnabled.mockReturnValue(true);
      facadeMock.soundNeedsActivation.mockReturnValue(true);
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/app/pedidos-separados');
      fixture.detectChanges();

      const bar = fixture.nativeElement.querySelector('.detached-sound-bar') as HTMLElement | null;
      expect(bar).not.toBeNull();
      expect(bar!.getAttribute('role')).toBe('group');
      expect(bar!.getAttribute('aria-label')).toBe('Som de novos pedidos');

      const labels = Array.from(bar!.querySelectorAll('button'))
        .map((button) => button.textContent?.trim() ?? '');
      // Each window is its own document: audio still needs a gesture here.
      expect(labels).toContain('Ativar som de pedidos');
      expect(labels).toContain('Silenciar');

      const activate = Array.from(bar!.querySelectorAll('button'))
        .find((button) => button.textContent?.includes('Ativar som'))!;
      activate.click();
      expect(facadeMock.enableSound).toHaveBeenCalledTimes(1);

      const mute = Array.from(bar!.querySelectorAll('button'))
        .find((button) => button.textContent?.includes('Silenciar'))!;
      mute.click();
      expect(facadeMock.disableSound).toHaveBeenCalledTimes(1);
      // The dashboard has no activation banner at all, including here.
      expect(fixture.nativeElement.querySelector('.activation-banner')).toBeNull();
    });

    it('offers turning the sound back on when the detached window starts muted', async () => {
      facadeMock.soundEnabled.mockReturnValue(false);
      facadeMock.soundNeedsActivation.mockReturnValue(false);
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/app/pedidos-separados');
      fixture.detectChanges();

      const bar = fixture.nativeElement.querySelector('.detached-sound-bar') as HTMLElement;
      const buttons = Array.from(bar.querySelectorAll('button'));
      expect(buttons.map((button) => button.textContent?.trim())).toEqual(['Ativar som']);

      buttons[0].click();
      expect(facadeMock.enableSound).toHaveBeenCalledTimes(1);
      expect(facadeMock.disableSound).not.toHaveBeenCalled();
    });

    it('does not duplicate the sound controls on regular seller routes', async () => {
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/app/pedidos');
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.detached-sound-bar')).toBeNull();
      expect(fixture.nativeElement.querySelector('.activation-banner')).toBeNull();
      expect(fixture.nativeElement.querySelector('.sound-btn')).not.toBeNull();
    });

    it('restores the dashboard chrome after leaving the detached route', async () => {
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/app/pedidos-separados');
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.desktop-sidebar')).toBeNull();

      await router.navigateByUrl('/app/dashboard');
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.seller-shell').classList.contains('is-detached-orders')).toBe(false);
      expect(fixture.nativeElement.querySelector('.desktop-sidebar')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.mobile-topbar')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('router-outlet')).not.toBeNull();
    });
  });
});
