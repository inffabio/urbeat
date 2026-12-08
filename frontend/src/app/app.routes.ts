import { Routes } from '@angular/router';
import { authChildGuard, authGuard, customerGuard } from './core/guards/auth.guard';
import { adminGuard } from './core/guards/admin.guard';
import { pendingChangesGuard } from './core/guards/pending-changes.guard';
import { androidAppEntryGuard } from './core/guards/android-app-entry.guard';

export const routes: Routes = [
  {
    // The standalone Android app is the print agent, so opening it lands on the phone's
    // print screen; the browser keeps the marketing page.
    path: '',
    canActivate: [androidAppEntryGuard],
    loadComponent: () =>
      import('./features/landing-page/landing-page.component').then(
        (m) => m.LandingPageComponent,
      ),
  },
  {
    path: 'landpage',
    loadComponent: () =>
      import('./features/landing-page/landing-page.component').then(
        (m) => m.LandingPageComponent,
      ),
  },
  {
    path: 'login-vendedor',
    loadComponent: () =>
      import('./features/seller-login/seller-login-page.component').then(
        (m) => m.SellerLoginPageComponent,
      ),
  },
  {
    path: 'recuperar-senha',
    loadComponent: () =>
      import('./features/forgot-password/forgot-password-page.component').then(
        (m) => m.ForgotPasswordPageComponent,
      ),
  },
  {
    path: 'recuperar-senha/email-enviado',
    loadComponent: () =>
      import('./features/forgot-password/email-sent-page.component').then(
        (m) => m.EmailSentPageComponent,
      ),
  },
  {
    path: 'redefinir-senha',
    loadComponent: () =>
      import('./features/forgot-password/reset-password-page.component').then(
        (m) => m.ResetPasswordPageComponent,
      ),
  },
  {
    path: 'cadastro',
    loadComponent: () =>
      import('./features/seller-register/seller-register-page.component').then(
        (m) => m.SellerRegisterPageComponent,
      ),
  },
  {
    path: 'painel/login',
    loadComponent: () =>
      import('./features/admin-login/admin-login-page.component').then(
        (m) => m.AdminLoginPageComponent,
      ),
  },
  {
    path: 'painel/landing-page',
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./features/landing-page-admin/landing-page-admin.component').then(
        (m) => m.LandingPageAdminComponent,
      ),
  },
  {
    path: 'admin',
    canActivate: [adminGuard],
    canActivateChild: [adminGuard],
    loadComponent: () =>
      import('./features/admin-shell/admin-shell.component').then(
        (m) => m.AdminShellComponent,
      ),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'lojas' },
      { path: 'visao-geral', pathMatch: 'full', redirectTo: 'lojas' },
      {
        path: 'lojas',
        loadComponent: () =>
          import('./features/admin-stores/admin-stores-page.component').then(
            (m) => m.AdminStoresPageComponent,
          ),
      },
      {
        path: 'operacoes',
        loadComponent: () =>
          import('./features/admin-operations/admin-operations-page.component').then(
            (m) => m.AdminOperationsPageComponent,
          ),
      },
      {
        path: 'planos',
        loadComponent: () =>
          import('./features/admin-plans/admin-plans-page.component').then(
            (m) => m.AdminPlansPageComponent,
          ),
      },
      {
        path: 'administradores',
        loadComponent: () =>
          import('./features/admin-administrators/admin-administrators-page.component').then(
            (m) => m.AdminAdministratorsPageComponent,
          ),
      },
      {
        path: 'configuracoes',
        loadComponent: () =>
          import('./features/admin-settings/admin-settings-page.component').then(
            (m) => m.AdminSettingsPageComponent,
          ),
      },
    ],
  },
  {
    path: 'confirmacao-email',
    loadComponent: () =>
      import('./features/email-confirmation/email-confirmation-page.component').then(
        (m) => m.EmailConfirmationPageComponent,
      ),
  },
  {
    path: 'c/:code',
    loadComponent: () =>
      import('./features/email-confirm/email-confirm-page.component').then(
        (m) => m.EmailConfirmPageComponent,
      ),
  },
  {
    path: 'confirmar-email',
    loadComponent: () =>
      import('./features/email-confirm/email-confirm-page.component').then(
        (m) => m.EmailConfirmPageComponent,
      ),
  },
  {
    path: 'convite-admin',
    loadComponent: () =>
      import('./features/admin-invite/admin-invite-page.component').then(
        (m) => m.AdminInvitePageComponent,
      ),
  },
  {
    path: 'redefinir-senha-admin',
    loadComponent: () =>
      import('./features/admin-password-reset/admin-password-reset-page.component').then(
        (m) => m.AdminPasswordResetPageComponent,
      ),
  },
  {
    path: 'configurar-loja',
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/store-config/store-config-page.component').then(
            (m) => m.StoreConfigPageComponent,
          ),
      },
      {
        path: 'horarios',
        loadComponent: () =>
          import('./features/store-config/hours/store-hours-page.component').then(
            (m) => m.StoreHoursPageComponent,
          ),
      },
      {
        path: 'entrega',
        canDeactivate: [pendingChangesGuard],
        loadComponent: () =>
          import('./features/store-config/delivery/store-delivery-page.component').then(
            (m) => m.StoreDeliveryPageComponent,
          ),
      },
      {
        path: 'produtos',
        canDeactivate: [pendingChangesGuard],
        loadComponent: () =>
          import('./features/store-config/products/store-products-page.component').then(
            (m) => m.StoreProductsPageComponent,
          ),
      },
      {
        path: 'publicar',
        loadComponent: () =>
          import('./features/store-config/publish/store-publish-page.component').then(
            (m) => m.StorePublishPageComponent,
          ),
      }
    ]
  },
  {
    path: 'produtos',
    loadComponent: () =>
      import('./features/products/products-page.component').then(
        (m) => m.ProductsPageComponent,
      ),
  },
  {
    // The phone that prints has no seller session — the pairing code comes from the dashboard on
    // another device. Declared before `/app`, so the entry redirect lands on the print screen
    // instead of the seller login. The dashboard links here too; that only costs it the shell.
    path: 'app/impressao/celular',
    loadComponent: () =>
      import('./features/print-agent-pairing/print-agent-pairing-page.component').then(
        (m) => m.PrintAgentPairingPageComponent,
      ),
  },
  {
    path: 'app',
    canActivate: [authGuard],
    canActivateChild: [authChildGuard],
    loadComponent: () =>
      import('./features/seller-shell/seller-app-shell.component').then(
        (m) => m.SellerAppShellComponent,
      ),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      {
        path: 'dashboard',
        loadComponent: () =>
          import('./features/seller-dashboard/seller-dashboard-page.component').then(
            (m) => m.SellerDashboardPageComponent,
          ),
      },
      {
        path: 'pedidos',
        loadComponent: () =>
          import('./features/seller-orders/seller-orders-page.component').then(
            (m) => m.SellerOrdersPageComponent,
          ),
      },
      {
        path: 'pedidos-separados',
        loadComponent: () =>
          import('./features/seller-orders/seller-orders-page.component').then(
            (m) => m.SellerOrdersPageComponent,
          ),
        data: { detachedOrdersWindow: true },
      },
      {
        path: 'clientes',
        loadComponent: () =>
          import('./features/seller-customers/seller-customers-page.component').then(
            (m) => m.SellerCustomersPageComponent,
          ),
      },
      {
        path: 'avaliacoes',
        loadComponent: () =>
          import('./features/seller-reviews/seller-reviews-page.component').then(
            (m) => m.SellerReviewsPageComponent,
          ),
      },
      {
        path: 'marketing',
        loadComponent: () =>
          import('./features/seller-marketing/seller-marketing-page.component').then(
            (m) => m.SellerMarketingPageComponent,
          ),
      },
      {
        path: 'cardapio',
        redirectTo: 'cardapio/produtos',
        pathMatch: 'full',
      },
      {
        path: 'cardapio/produtos',
        canDeactivate: [pendingChangesGuard],
        loadComponent: () =>
          import('./features/seller-products/seller-products-page.component').then(
            (m) => m.SellerProductsPageComponent,
          ),
      },
      {
        path: 'cardapio/categorias',
        loadComponent: () =>
          import('./features/seller-categories/seller-categories-page.component').then(
            (m) => m.SellerCategoriesPageComponent,
          ),
      },
      {
        path: 'cardapio/adicionais',
        loadComponent: () =>
          import('./features/seller-additionals/seller-additionals-page.component').then(
            (m) => m.SellerAdditionalsPageComponent,
          ),
      },
      {
        path: 'configuracoes/informacoes',
        loadComponent: () =>
          import('./features/seller-store-info/seller-store-info-page.component').then(
            (m) => m.SellerStoreInfoPageComponent,
          ),
      },
      {
        path: 'configuracoes/bio',
        canDeactivate: [pendingChangesGuard],
        loadComponent: () =>
          import('./features/seller-bio/seller-bio-page.component').then(
            (m) => m.SellerBioPageComponent,
          ),
      },
      {
        path: 'configuracoes/horarios',
        canDeactivate: [pendingChangesGuard],
        loadComponent: () =>
          import('./features/seller-hours/seller-hours-page.component').then(
            (m) => m.SellerHoursPageComponent,
          ),
      },
      {
        path: 'configuracoes/bairros',
        canDeactivate: [pendingChangesGuard],
        loadComponent: () =>
          import('./features/seller-neighborhoods/seller-neighborhoods-page.component').then(
            (m) => m.SellerNeighborhoodsPageComponent,
          ),
      },
      {
        path: 'configuracoes/impressao',
        loadComponent: () =>
          import('./features/seller-printing/seller-printing-page.component').then(
            (m) => m.SellerPrintingPageComponent,
          ),
      },
      {
        path: 'mensalidade',
        loadComponent: () =>
          import('./features/seller-subscription/seller-subscription-page.component').then(
            (m) => m.SellerSubscriptionPageComponent,
          ),
      },
      {
        path: 'instalar',
        loadComponent: () =>
          import('./features/seller-install/seller-install-page.component').then(
            (m) => m.SellerInstallPageComponent,
          ),
      },
      {
        path: 'entregadores',
        loadComponent: () =>
          import('./features/seller-delivery-drivers/seller-delivery-drivers-page.component').then(
            (m) => m.SellerDeliveryDriversPageComponent,
          ),
      },
    ],
  },
  {
    path: 'rota/:token',
    loadComponent: () =>
      import('./features/public-delivery-route/public-delivery-route-page.component').then(
        (m) => m.PublicDeliveryRoutePageComponent,
      ),
  },
  {
    path: 'entrega/:token',
    data: { individual: true },
    loadComponent: () =>
      import('./features/public-delivery-route/public-delivery-route-page.component').then(
        (m) => m.PublicDeliveryRoutePageComponent,
      ),
  },
  {
    path: ':storePath',
    loadComponent: () =>
      import('./features/store/store-shell.component').then((m) => m.StoreShellComponent),
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/store/store-page.component').then((m) => m.StorePageComponent),
      },
      {
        path: 'produto/:productId',
        loadComponent: () =>
          import('./features/product-detail/product-detail-page.component').then(
            (m) => m.ProductDetailPageComponent,
          ),
      },
      {
        path: 'carrinho',
        loadComponent: () =>
          import('./features/cart/cart-page.component').then((m) => m.CartPageComponent),
      },
      {
        path: 'checkout/cadastro',
        loadComponent: () =>
          import('./features/checkout/customer-page.component').then((m) => m.CustomerPageComponent),
      },
      {
        path: 'checkout/pagamento',
        loadComponent: () =>
          import('./features/checkout/payment-page.component').then((m) => m.PaymentPageComponent),
      },
      {
        path: 'conta/cadastro',
        canActivate: [customerGuard],
        loadComponent: () =>
          import('./features/customer-account/customer-account-page.component').then(
            (m) => m.CustomerAccountPageComponent,
          ),
      },
      {
        path: 'checkout/confirmar-sms',
        loadComponent: () =>
          import('./features/checkout/sms-verification-page.component').then(
            (m) => m.SmsVerificationPageComponent,
          ),
      },
      {
        path: 'checkout/pagar',
        loadComponent: () =>
          import('./features/payment/online/online-payment-page.component').then(
            (m) => m.OnlinePaymentPageComponent,
          ),
      },
      {
        path: 'checkout/entrega',
        redirectTo: 'checkout/pagamento',
        pathMatch: 'full',
      },
      {
        path: 'pedidos',
        loadComponent: () =>
          import('./features/customer-orders/customer-orders-page.component').then(
            (m) => m.CustomerOrdersPageComponent,
          ),
      },
      {
        path: 'pedido/:orderId',
        loadComponent: () =>
          import('./features/order-tracking/tracking-page.component').then(
            (m) => m.TrackingPageComponent,
          ),
      },
    ],
  },
  { path: '', redirectTo: '', pathMatch: 'full' },
  { path: '**', redirectTo: '' },
];
