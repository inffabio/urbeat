import { authChildGuard, authGuard, customerGuard } from './core/guards/auth.guard';
import { androidAppEntryGuard } from './core/guards/android-app-entry.guard';
import { routes } from './app.routes';
import { pendingChangesGuard } from './core/guards/pending-changes.guard';

describe('app routes', () => {
  it('opens the installed Android app on the phone print screen instead of the marketing page', () => {
    const landingRoute = routes.find((route) => route.path === '');
    // The phone has no seller session: the print screen must answer before the guarded /app
    // shell does, or a freshly installed APK dead-ends on the seller login.
    const printRouteIndex = routes.findIndex((route) => route.path === 'app/impressao/celular');
    const appIndex = routes.findIndex((route) => route.path === 'app');
    const printRoute = routes[printRouteIndex];

    expect(landingRoute?.canActivate).toEqual([androidAppEntryGuard]);
    expect(landingRoute?.loadComponent?.toString()).toContain('landing-page.component');
    expect(printRouteIndex).toBeGreaterThanOrEqual(0);
    expect(printRouteIndex).toBeLessThan(appIndex);
    expect(printRoute?.canActivate).toBeUndefined();
    expect(printRoute?.canActivateChild).toBeUndefined();
    expect(printRoute?.loadComponent?.toString()).toContain('print-agent-pairing-page.component');
  });
  it('does not expose any authenticated driver portal, login or invite route', () => {
    const driverRoutes = routes.filter((route) => route.path?.startsWith('entregador'));

    expect(driverRoutes).toEqual([]);
    expect(routes.some((route) => route.path === 'entregador')).toBe(false);
    expect(routes.some((route) => route.path === 'entregador/login')).toBe(false);
    expect(routes.some((route) => route.path === 'entregador/convite/:token')).toBe(false);
  });

  it('routes /app/entregadores to the seller delivery drivers page', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const driversRoute = appRoute?.children?.find((child) => child.path === 'entregadores');

    expect(driversRoute?.loadComponent?.toString()).toContain('seller-delivery-drivers-page.component');
  });

  it('does not expose the seller delivery routes management screen', () => {
    const appRoute = routes.find((route) => route.path === 'app');

    expect(appRoute?.children?.some((child) => child.path === 'rotas')).toBe(false);
  });

  it('declares the public tokenized route and individual delivery pages without guards', () => {
    const publicRouteIndex = routes.findIndex((route) => route.path === 'rota/:token');
    const publicDeliveryIndex = routes.findIndex((route) => route.path === 'entrega/:token');
    const storeIndex = routes.findIndex((route) => route.path === ':storePath');
    const publicRoute = routes.find((route) => route.path === 'rota/:token');
    const publicDelivery = routes.find((route) => route.path === 'entrega/:token');

    expect(publicRouteIndex).toBeGreaterThanOrEqual(0);
    expect(publicDeliveryIndex).toBeGreaterThanOrEqual(0);
    expect(publicRouteIndex).toBeLessThan(storeIndex);
    expect(publicDeliveryIndex).toBeLessThan(storeIndex);
    expect(publicRoute?.canActivate).toBeUndefined();
    expect(publicDelivery?.canActivate).toBeUndefined();
    expect(publicRoute?.loadComponent?.toString()).toContain('public-delivery-route-page.component');
    expect(publicDelivery?.loadComponent?.toString()).toContain('public-delivery-route-page.component');
    expect(publicDelivery?.data?.['individual']).toBe(true);
  });

  it('declares /app before the public store slug route', () => {
    const appIndex = routes.findIndex((route) => route.path === 'app');
    const storeIndex = routes.findIndex((route) => route.path === ':storePath');

    expect(appIndex).toBeGreaterThanOrEqual(0);
    expect(storeIndex).toBeGreaterThanOrEqual(0);
    expect(appIndex).toBeLessThan(storeIndex);
  });

  it('redirects the legacy delivery payment route to the main authoritative checkout', () => {
    const storeRoute = routes.find((route) => route.path === ':storePath');
    const legacyRoute = storeRoute?.children?.find((child) => child.path === 'checkout/entrega');

    expect(legacyRoute?.redirectTo).toBe('checkout/pagamento');
    expect(legacyRoute?.loadComponent).toBeUndefined();
  });

  it('protects /app children with the seller auth guard', () => {
    const appRoute = routes.find((route) => route.path === 'app');

    expect(appRoute?.canActivate).toEqual([authGuard]);
    expect(appRoute?.canActivateChild).toEqual([authChildGuard]);
  });

  it('configurar-loja children load their own components', () => {
    const legacyRoute = routes.find((route) => route.path === 'configurar-loja' && route.children);
    const children = legacyRoute?.children ?? [];
    expect(children.length).toBeGreaterThanOrEqual(5);
    expect(children.some((child) => child.path === 'horarios' && !!child.loadComponent)).toBe(true);
    expect(children.some((child) => child.path === 'produtos' && !!child.loadComponent)).toBe(true);
    expect(children.some((child) => child.path === 'publicar' && !!child.loadComponent)).toBe(true);
  });

  it('protects the editable store configuration wizard steps with the pending changes guard', () => {
    const wizardRoute = routes.find((route) => route.path === 'configurar-loja' && route.children);
    const children = wizardRoute?.children ?? [];
    const productsRoute = children.find((child) => child.path === 'produtos');
    const deliveryRoute = children.find((child) => child.path === 'entrega');

    expect(productsRoute?.canDeactivate).toEqual([pendingChangesGuard]);
    expect(deliveryRoute?.canDeactivate).toEqual([pendingChangesGuard]);
  });

  it('declares seller dashboard child routes for all documented dashboard screens', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const childPaths = appRoute?.children?.map((child) => child.path) ?? [];

    expect(childPaths).toContain('cardapio');
    expect(childPaths).toContain('cardapio/produtos');
    expect(childPaths).toContain('cardapio/categorias');
    expect(childPaths).toContain('cardapio/adicionais');
    expect(childPaths).toContain('configuracoes/horarios');
    expect(childPaths).toContain('configuracoes/bio');
    expect(childPaths).toContain('configuracoes/bairros');
    expect(childPaths).toContain('mensalidade');
    expect(childPaths).toContain('clientes');
    expect(childPaths).toContain('avaliacoes');
    expect(childPaths).toContain('marketing');
    expect(childPaths).toContain('instalar');
  });

  it('routes /app/instalar to the real seller install page', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const installRoute = appRoute?.children?.find((child) => child.path === 'instalar');

    expect(installRoute?.loadComponent?.toString()).toContain('seller-install-page.component');
  });

  it('routes /app/marketing to the seller marketing page', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const marketingRoute = appRoute?.children?.find((child) => child.path === 'marketing');

    expect(marketingRoute?.loadComponent?.toString()).toContain('seller-marketing-page.component');
  });

  it('routes /app/avaliacoes to the real seller reviews page', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const reviewsRoute = appRoute?.children?.find((child) => child.path === 'avaliacoes');

    expect(reviewsRoute?.loadComponent?.toString()).toContain('seller-reviews-page.component');
  });

  it('routes /app/clientes to the real seller customers page', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const customersRoute = appRoute?.children?.find((child) => child.path === 'clientes');

    expect(customersRoute?.loadComponent?.toString()).toContain('seller-customers-page.component');
  });

  it('routes /app/mensalidade to the real seller subscription page', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const subscriptionRoute = appRoute?.children?.find((child) => child.path === 'mensalidade');

    expect(subscriptionRoute?.loadComponent?.toString()).toContain('seller-subscription-page.component');
  });

  it('routes /app/cardapio to products and /app/cardapio/categorias to the dedicated categories manager', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const menuRoute = appRoute?.children?.find((child) => child.path === 'cardapio');
    const categoriesRoute = appRoute?.children?.find((child) => child.path === 'cardapio/categorias');

    expect(menuRoute?.redirectTo).toBe('cardapio/produtos');
    expect(categoriesRoute?.loadComponent?.toString()).toContain('seller-categories-page.component');
  });

  it('routes /app/cardapio/adicionais to the dedicated seller additionals page', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const additionalsRoute = appRoute?.children?.find((child) => child.path === 'cardapio/adicionais');

    expect(additionalsRoute?.loadComponent?.toString()).toContain('seller-additionals-page.component');
  });

  it('routes seller dashboard config and menu pages to dedicated seller components instead of wizard pages', () => {
    const appRoute = routes.find((route) => route.path === 'app');

    expect(appRoute?.children?.find((child) => child.path === 'cardapio/produtos')?.loadComponent?.toString()).toContain('seller-products-page.component');
    expect(appRoute?.children?.find((child) => child.path === 'configuracoes/informacoes')?.loadComponent?.toString()).toContain('seller-store-info-page.component');
    expect(appRoute?.children?.find((child) => child.path === 'configuracoes/horarios')?.loadComponent?.toString()).toContain('seller-hours-page.component');
    expect(appRoute?.children?.find((child) => child.path === 'configuracoes/bairros')?.loadComponent?.toString()).toContain('seller-neighborhoods-page.component');
  });

  it('routes storefront account registration to the dedicated account page', () => {
    const storeRoute = routes.find((route) => route.path === ':storePath');
    const accountRoute = storeRoute?.children?.find((child) => child.path === 'conta/cadastro');

    expect(accountRoute?.loadComponent?.toString()).toContain('customer-account-page.component');
    expect(accountRoute?.canActivate).toEqual([customerGuard]);
  });

  it('routes /app/configuracoes/bio to the dedicated bio page', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const bioRoute = appRoute?.children?.find((child) => child.path === 'configuracoes/bio');

    expect(bioRoute?.loadComponent?.toString()).toContain('seller-bio-page.component');
  });

  it('routes /app/pedidos to the real seller orders page', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const ordersRoute = appRoute?.children?.find((child) => child.path === 'pedidos');

    expect(ordersRoute?.loadComponent?.toString()).toContain('seller-orders-page.component');
  });

  it('declares the authenticated detached orders route reusing the seller orders page', () => {
    const appRoute = routes.find((route) => route.path === 'app');
    const ordersRoute = appRoute?.children?.find((child) => child.path === 'pedidos');
    const detachedRoute = appRoute?.children?.find((child) => child.path === 'pedidos-separados');

    expect(appRoute?.canActivate).toEqual([authGuard]);
    expect(appRoute?.canActivateChild).toEqual([authChildGuard]);
    expect(detachedRoute).toBeDefined();
    expect(detachedRoute?.data?.['detachedOrdersWindow']).toBe(true);
    expect(detachedRoute?.loadComponent?.toString()).toContain('seller-orders-page.component');
    expect(detachedRoute?.loadComponent?.toString()).toEqual(ordersRoute?.loadComponent?.toString());
  });

  it('routes /:storePath/pedidos to the customer orders list before the dynamic order route', () => {
    const storeRoute = routes.find((route) => route.path === ':storePath');
    const children = storeRoute?.children ?? [];

    const pedidosIndex = children.findIndex((child) => child.path === 'pedidos');
    const pedidoIndex = children.findIndex((child) => child.path === 'pedido/:orderId');

    expect(pedidosIndex).toBeGreaterThanOrEqual(0);
    expect(pedidoIndex).toBeGreaterThanOrEqual(0);
    expect(pedidosIndex).toBeLessThan(pedidoIndex);
    expect(children[pedidosIndex]?.loadComponent?.toString()).toContain('customer-orders-page.component');
  });
});
