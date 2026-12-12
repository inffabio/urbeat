import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterModule, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs/operators';
import { IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  cardOutline,
  chevronBackOutline,
  chevronForwardOutline,
  closeOutline,
  clipboardOutline,
  downloadOutline,
  gridOutline,
  logOutOutline,
  menuOutline,
  logoWhatsapp,
  mapOutline,
  peopleOutline,
  printOutline,
  restaurantOutline,
  settingsOutline,
  timeOutline,
  bicycleOutline,
  carOutline,
  volumeHighOutline,
  volumeMuteOutline,
} from 'ionicons/icons';
import { AuthService } from '../../core/services/auth.service';
import { AdminStoreSessionService } from '../../core/services/admin-store-session.service';
import { AdminStoreBannerComponent } from '../../shared/components/admin-store-banner/admin-store-banner.component';
import { SellerNotificationBellComponent } from './seller-notification-bell.component';
import { SellerShellFacade } from './seller-shell.facade';

addIcons({
  'card-outline': cardOutline,
  'chevron-back-outline': chevronBackOutline,
  'chevron-forward-outline': chevronForwardOutline,
  'close-outline': closeOutline,
  'clipboard-outline': clipboardOutline,
  'download-outline': downloadOutline,
  'grid-outline': gridOutline,
  'log-out-outline': logOutOutline,
  'menu-outline': menuOutline,
  'logo-whatsapp': logoWhatsapp,
  'map-outline': mapOutline,
  'people-outline': peopleOutline,
  'print-outline': printOutline,
  'restaurant-outline': restaurantOutline,
  'settings-outline': settingsOutline,
  'time-outline': timeOutline,
  'bicycle-outline': bicycleOutline,
  'car-outline': carOutline,
  'volume-high-outline': volumeHighOutline,
  'volume-mute-outline': volumeMuteOutline,
});

@Component({
  selector: 'app-seller-app-shell',
  standalone: true,
  imports: [
    CommonModule,
    IonIcon,
    RouterModule,
    RouterOutlet,
    AdminStoreBannerComponent,
    SellerNotificationBellComponent,
  ],
  templateUrl: './seller-app-shell.component.html',
  styleUrl: './seller-app-shell.component.scss',
})
export class SellerAppShellComponent implements OnInit, OnDestroy {
  private static readonly DETACHED_ORDERS_PATH = '/app/pedidos-separados';

  readonly facade = inject(SellerShellFacade);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly adminStoreSession = inject(AdminStoreSessionService);
  readonly sidebarCollapsed = signal(false);
  readonly mobileMenuOpen = signal(false);
  /** Delegated administrator mode: the same screens, without seller-only modules. */
  readonly isAdminDelegated = computed(() => this.adminStoreSession.isAdminMode());
  /**
   * The dedicated orders window reuses the authenticated seller shell only for
   * guards and the router outlet; every dashboard chrome element is hidden so
   * the page fills the whole window.
   */
  readonly isDetachedOrdersRoute = signal(
    SellerAppShellComponent.matchesDetachedOrdersUrl(this.router.url),
  );
  readonly storeStatus = computed(() => {
    const store = this.facade.store();
    if (store?.isSubscriptionBlocked) return { title: 'Loja fechada', detail: 'Assinatura bloqueada', open: false };
    if (store?.isOpen === false) return { title: 'Loja fechada', detail: 'Operação pausada', open: false };
    if (store?.isOpenNow === true) return { title: 'Loja aberta', detail: 'Recebendo pedidos', open: true };
    if (store?.isOpenNow === false) return { title: 'Loja fechada', detail: 'Fora do horário de atendimento', open: false };
    return { title: 'Status da loja', detail: 'Disponibilidade não confirmada', open: false };
  });

  constructor() {
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((event) => {
        this.isDetachedOrdersRoute.set(
          SellerAppShellComponent.matchesDetachedOrdersUrl(event.urlAfterRedirects),
        );
      });
  }

  readonly menuItems = computed(() => {
    const items = [
      { label: 'Dashboard', route: '/app/dashboard', icon: 'grid-outline', badge: false },
      { label: 'Pedidos', route: '/app/pedidos', icon: 'clipboard-outline', badge: true },
      { label: 'Cardápio', route: '/app/cardapio/categorias', icon: 'restaurant-outline', badge: false },
      { label: 'Motoboys', route: '/app/entregadores', icon: 'bicycle-outline', badge: false },
      { label: 'Clientes', route: '/app/clientes', icon: 'people-outline', badge: false },
    ];

    return this.isAdminDelegated()
      ? items.filter((item) => item.route !== '/app/entregadores' && item.route !== '/app/clientes')
      : items;
  });

  readonly systemItems = computed(() => {
    const items = [
      { label: 'Mensalidade', route: '/app/mensalidade', icon: 'card-outline' },
      { label: 'Instalar', route: '/app/instalar', icon: 'download-outline' },
      { label: 'Configurações', route: '/app/configuracoes/informacoes', icon: 'settings-outline' },
    ];

    return this.isAdminDelegated()
      ? items.filter((item) => item.route === '/app/configuracoes/informacoes')
      : items;
  });

  ngOnInit(): void {
    void this.facade.init();
  }

  enableSound(): Promise<void> {
    return this.facade.enableSound();
  }

  disableSound(): void {
    this.facade.disableSound();
  }

  toggleSound(): void {
    // Browsers only allow audio after a gesture. When sound is wanted but this
    // document is still locked, the sidebar touch is that gesture: it unlocks
    // playback instead of muting a seller who never asked to mute.
    if (this.facade.soundNeedsActivation()) {
      void this.facade.enableSound();
      return;
    }

    if (this.facade.soundEnabled()) {
      this.facade.disableSound();
      return;
    }

    void this.facade.enableSound();
  }

  /**
   * The collapsed sidebar hides `.nav-text`, so the icon-only button needs the
   * state the visible copy used to announce.
   */
  soundToggleLabel(): string {
    if (!this.facade.soundEnabled()) return 'Ativar som de pedidos';
    if (this.facade.soundNeedsActivation()) return 'Liberar som de pedidos';
    return 'Silenciar som de pedidos';
  }

  toggleSidebar(): void {
    this.sidebarCollapsed.update((value) => !value);
  }

  openMobileMenu(): void {
    this.mobileMenuOpen.set(true);
  }

  closeMobileMenu(): void {
    this.mobileMenuOpen.set(false);
  }

  storefrontUrl(): string | null {
    const slug = this.facade.store()?.slug;
    if (!slug) return null;
    return this.router.serializeUrl(this.router.createUrlTree(['/', slug]));
  }

  isDashboardRoute(): boolean {
    return this.router.url === '/app/dashboard' || this.router.url.startsWith('/app/dashboard?');
  }

  private static matchesDetachedOrdersUrl(url: string): boolean {
    const path = (url.split(/[?#]/)[0] ?? '').replace(/\/+$/, '');
    return path === SellerAppShellComponent.DETACHED_ORDERS_PATH;
  }

  isNavItemActive(item: { route: string }): boolean {
    const currentUrl = this.router.url.split('?')[0].replace(/\/$/, '');
    const route = item.route.replace(/\/$/, '');

    if (route === '/app/dashboard') return currentUrl === route;
    if (route === '/app/cardapio/categorias') return currentUrl.startsWith('/app/cardapio/');
    if (route === '/app/configuracoes/informacoes') return currentUrl.startsWith('/app/configuracoes/');
    return currentUrl === route;
  }

  logout(): void {
    this.closeMobileMenu();
    this.facade.reset();

    if (this.isAdminDelegated()) {
      // Administrative logout: close the delegated context, then end the administrator session.
      this.adminStoreSession.end();
      this.auth.logout();
      void this.router.navigate(['/painel/login']);
      return;
    }

    this.auth.logout();
    this.router.navigate(['/login-vendedor']);
  }

  ngOnDestroy(): void {
    this.facade.reset();
  }
}
