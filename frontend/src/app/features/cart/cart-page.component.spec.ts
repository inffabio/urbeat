import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { By } from '@angular/platform-browser';
import { signal } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { CartPageComponent } from './cart-page.component';
import { CartService } from '../../core/services/cart.service';
import { CartCheckoutActionService } from '../../core/services/cart-checkout-action.service';
import { CheckoutService } from '../../core/services/checkout.service';
import { StoreService } from '../../core/services/store.service';
import { Router } from '@angular/router';
import { ActivatedRoute } from '@angular/router';
import { Location } from '@angular/common';
import { FulfillmentType } from '../../shared/enums/fulfillment-type.enum';
import { AuthService } from '../../core/services/auth.service';

describe('CartPageComponent', () => {
  let cart: CartService;
  let storeServiceMock: { getStoreById: jest.Mock; getStoreByPath: jest.Mock };
  let checkoutServiceMock: {
    fulfillmentType: ReturnType<typeof signal<FulfillmentType>>;
    customerAddressId: ReturnType<typeof signal<string | null>>;
    setFulfillmentType: jest.Mock;
    preview: jest.Mock;
  };
  let routerMock: { navigate: jest.Mock; url: string };
  let routeParentParamGetMock: jest.Mock;
  let authServiceMock: { customerProfile: jest.Mock; isLoggedIn: jest.Mock; restoreCustomerSession: jest.Mock };

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    storeServiceMock = {
      getStoreById: jest.fn().mockReturnValue(of({ id: 's1', name: 'Loja', slug: 'loja', logoUrl: '', isOpenNow: true, supportsDelivery: true, supportsPickup: true })),
      getStoreByPath: jest.fn().mockReturnValue(of({ id: 's1', name: 'Loja', slug: 'loja', logoUrl: '' })),
    };
    checkoutServiceMock = {
      fulfillmentType: signal(FulfillmentType.Delivery),
      customerAddressId: signal(null),
      setFulfillmentType: jest.fn((type: FulfillmentType) => checkoutServiceMock.fulfillmentType.set(type)),
      preview: jest.fn().mockReturnValue(of({ deliveryFee: 0, minimumOrderValue: 15, freeShippingApplied: false })),
    };
    routerMock = { navigate: jest.fn(), url: '/loja/carrinho' };
    routeParentParamGetMock = jest.fn().mockReturnValue('loja');
    authServiceMock = {
      customerProfile: jest.fn().mockReturnValue(null),
      isLoggedIn: jest.fn().mockReturnValue(false),
      restoreCustomerSession: jest.fn().mockReturnValue(of(null)),
    };

    await TestBed.configureTestingModule({
      imports: [CartPageComponent],
      providers: [
        CartService,
        { provide: CheckoutService, useValue: checkoutServiceMock },
        { provide: StoreService, useValue: storeServiceMock },
        { provide: AuthService, useValue: authServiceMock },
        { provide: Router, useValue: routerMock },
        { provide: ActivatedRoute, useValue: { parent: { snapshot: { paramMap: { get: routeParentParamGetMock } } } } },
        { provide: Location, useValue: { back: jest.fn() } },
      ],
    }).compileComponents();

    cart = TestBed.inject(CartService);
  });

  it('should render a cart item placeholder instead of a broken image when product image is missing', () => {
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();

    expect(fixture.debugElement.query(By.css('.cart-item-placeholder'))).not.toBeNull();
    expect(fixture.debugElement.query(By.css('.cart-product-card img'))).toBeNull();
  });

  it('should use registered add and remove icons for quantity controls', () => {
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();

    expect(fixture.debugElement.query(By.css('.qty-minus ion-icon')).componentInstance.name).toBe('remove');
    expect(fixture.debugElement.query(By.css('.qty-plus ion-icon')).componentInstance.name).toBe('add');
  });

  it('keeps the price and the quantity control on the same row so the cart list stays compact', () => {
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 2, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();

    const foot = fixture.debugElement.query(By.css('.cart-product-card .cart-item-foot'));
    expect(foot).not.toBeNull();
    expect(foot.query(By.css('.cart-product-price'))).not.toBeNull();
    expect(foot.query(By.css('.cart-qty-pill .qty-minus'))).not.toBeNull();
    expect(foot.query(By.css('.cart-qty-pill .qty-plus'))).not.toBeNull();
  });

  it('caps the item description at two lines and tightens the mobile card without shrinking the quantity control', () => {
    const styles = readFileSync(resolve(__dirname, 'cart-page.component.scss'), 'utf8');

    expect(styles).toMatch(/\.cart-product-info\s*\{[\s\S]*?p\s*\{[^}]*-webkit-line-clamp:\s*2;/);
    expect(styles).toMatch(/@media\s*\(max-width:\s*400px\)\s*\{[\s\S]*?\.cart-product-card\s*\{[^}]*padding:\s*8px;/);
    expect(styles).toMatch(/@media\s*\(max-width:\s*400px\)\s*\{[\s\S]*?\.cart-qty-pill\s*\{[^}]*height:\s*38px;/);
  });

  it('removes the clicked item from the cart page even when the item has no id', () => {
    cart.items.set([
      { productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 },
      { productId: 'p2', productName: 'Suco', quantity: 1, unitPrice: 5 },
    ]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();

    const removeButtons = fixture.debugElement.queryAll(By.css('.cart-remove'));
    expect(removeButtons.length).toBe(2);

    removeButtons[0].nativeElement.click();
    fixture.detectChanges();

    expect(cart.items().map((item) => item.productName)).toEqual(['Suco']);
  });

  it('publishes the checkout action visibility and disabled state for the shell', () => {
    const action = TestBed.inject(CartCheckoutActionService);
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();
    TestBed.flushEffects();

    expect(action.visible()).toBe(true);
    expect(action.disabled()).toBe(false);
  });

  it('publishes the registration detail while no customer profile is loaded', () => {
    const action = TestBed.inject(CartCheckoutActionService);
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();
    TestBed.flushEffects();

    expect(action.detail()).toBe('Registrar endereço e pagamento');
  });

  it('publishes the registration detail for an authenticated customer without a primary address', () => {
    authServiceMock.isLoggedIn.mockReturnValue(true);
    authServiceMock.customerProfile.mockReturnValue({ primaryAddressId: null });
    const action = TestBed.inject(CartCheckoutActionService);
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();
    TestBed.flushEffects();

    expect(action.detail()).toBe('Registrar endereço e pagamento');
  });

  it('publishes the payment detail once the authenticated customer profile is loaded', () => {
    authServiceMock.isLoggedIn.mockReturnValue(true);
    authServiceMock.customerProfile.mockReturnValue({ primaryAddressId: 'addr1' });
    const action = TestBed.inject(CartCheckoutActionService);
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();
    TestBed.flushEffects();

    expect(action.detail()).toBe('Pagamento');
  });

  it('marks the shell checkout action disabled while the cart is below the delivery minimum', () => {
    const action = TestBed.inject(CartCheckoutActionService);
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 5 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();
    TestBed.flushEffects();

    expect(action.visible()).toBe(true);
    expect(action.disabled()).toBe(true);
  });

  it('publishes the missing amount as the reason while the cart is below the delivery minimum', () => {
    const action = TestBed.inject(CartCheckoutActionService);
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 5 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();
    TestBed.flushEffects();

    expect(action.detail()).toContain('Faltam');
    expect(action.detail()).toContain('10,00');
    expect(action.detail()).not.toBe('Registrar endereço e pagamento');
  });

  it('publishes the closed store as the reason while the store cannot take orders', () => {
    const action = TestBed.inject(CartCheckoutActionService);
    storeServiceMock.getStoreById.mockReturnValue(
      of({ id: 's1', name: 'Loja', slug: 'loja', logoUrl: '', isOpenNow: false, supportsDelivery: true, supportsPickup: true }),
    );
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();
    TestBed.flushEffects();

    expect(action.disabled()).toBe(true);
    expect(action.detail()).toBe('Loja fechada');
  });

  it('exposes the blocking reasons through a polite live region in the cart', () => {
    const template = readFileSync(resolve(__dirname, 'cart-page.component.html'), 'utf8');
    const warnings = template.match(/class="min-warning"/g) ?? [];

    expect(warnings.length).toBe(2);
    expect(template.match(/class="min-warning"[^>]*role="status"/g)?.length).toBe(2);
  });

  it('routes a continue request from the shell action into checkout navigation', () => {
    const action = TestBed.inject(CartCheckoutActionService);
    routerMock.url = '/carrinho';
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();

    action.requestContinue();

    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'cadastro']);
  });

  it('resets the shared checkout action state when the cart page is destroyed', () => {
    const action = TestBed.inject(CartCheckoutActionService);
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();
    TestBed.flushEffects();
    expect(action.visible()).toBe(true);

    fixture.destroy();

    expect(action.visible()).toBe(false);
    expect(action.disabled()).toBe(false);
  });

  it('should keep the cart content out of fullscreen mode so the header is not clipped', () => {
    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();

    const content = fixture.debugElement.query(By.css('.cart-content')).nativeElement as HTMLElement;

    expect(content.hasAttribute('fullscreen')).toBe(false);
  });

  it('does not reserve scrollport space for a fixed checkout action bar now that the CTA is in flow', () => {
    const styles = readFileSync(resolve(__dirname, 'cart-page.component.scss'), 'utf8');

    expect(styles).not.toMatch(/--padding-bottom:\s*calc\(var\(--store-footer-clearance/);
    expect(styles).not.toMatch(/\+\s*48px/);
  });

  it('does not render the checkout action inside the routed cart page', () => {
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();

    expect(fixture.debugElement.query(By.css('app-sticky-action-bar'))).toBeNull();
  });

  it('uses the available viewport height without a fixed height that breaks scrolling', () => {
    const styles = readFileSync(resolve(__dirname, 'cart-page.component.scss'), 'utf8');
    const hostBlock = styles.match(/:host\s*\{([\s\S]*?)\n\s*\}/)?.[1] ?? '';
    const contentBlock = styles.match(/\.cart-content\s*\{([\s\S]*?)\n\s*\}/)?.[1] ?? '';

    expect(hostBlock).toContain('flex: 1 1 auto');
    expect(hostBlock).toContain('min-height: 0');
    expect(hostBlock).not.toMatch(/(?<!min-)height:\s*(100vh|100dvh|\d+px)/);
    expect(contentBlock).toContain('flex: 1 1 auto');
    expect(contentBlock).toContain('min-height: 0');
    expect(contentBlock).not.toMatch(/(?<!min-)height:\s*(100vh|100dvh|\d+px)/);
  });

  it('stretches the desktop cart to the shell width instead of collapsing in the column flex route', () => {
    const styles = readFileSync(resolve(__dirname, 'cart-page.component.scss'), 'utf8');
    const desktopStart = styles.indexOf('@media (min-width: 900px)');
    const desktopStyles = desktopStart >= 0 ? styles.slice(desktopStart) : '';
    const desktopHost = desktopStyles.match(/:host\s*\{([\s\S]*?)\}/)?.[1] ?? '';

    // A column flex item with inline auto margins is not stretched: without an
    // explicit width the routed host and its ion-content resolve to 0px on
    // desktop and the whole cart renders as a blank shell.
    expect(desktopHost).toContain('width: 100%');
    expect(desktopHost).not.toMatch(/margin:\s*28px\s+auto\s+0/);
    expect(desktopHost).not.toMatch(/max-width:\s*\d+px/);
  });

  it('never re-creates the phone frame around the cart on desktop', () => {
    const styles = readFileSync(resolve(__dirname, 'cart-page.component.scss'), 'utf8');
    const desktopStart = styles.indexOf('@media (min-width: 900px)');
    const desktopStyles = desktopStart >= 0 ? styles.slice(desktopStart) : '';

    expect(desktopStyles).not.toMatch(/border-radius:\s*34px/);
    expect(desktopStyles).not.toMatch(/box-shadow:\s*0 30px 90px/);
  });

  it('should restore the store context from the route when persisted items have no store id', () => {
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    routeParentParamGetMock.mockReturnValue('loja');
    storeServiceMock.getStoreById.mockReturnValue(of({ id: 's1' } as any));
    storeServiceMock.getStoreByPath = jest.fn().mockReturnValue(of({ id: 's1', name: 'Loja', slug: 'loja', logoUrl: '' }));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();

    expect(storeServiceMock.getStoreByPath).toHaveBeenCalledWith('loja');
    expect(cart.storeId()).toBe('s1');
  });

  it('does not render the clear-all cart button on the cart page', () => {
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();

    expect(fixture.debugElement.query(By.css('[aria-label="Limpar carrinho"]'))).toBeNull();
    expect(fixture.debugElement.query(By.css('.modal-overlay'))).toBeNull();
    expect(fixture.debugElement.query(By.css('.modal'))).toBeNull();
  });

  it('does not expose the removed clear-all cart flow on the component instance', () => {
    const fixture = TestBed.createComponent(CartPageComponent);
    const instance = fixture.componentInstance as unknown as Record<string, unknown>;

    expect(instance['showClearConfirm']).toBeUndefined();
    expect(instance['promptClear']).toBeUndefined();
    expect(instance['confirmClear']).toBeUndefined();
    expect(instance['cancelClear']).toBeUndefined();
  });

  it('does not mark the cart content inert because there is no clear-all dialog anymore', () => {
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();

    const content = fixture.debugElement.query(By.css('ion-content')).nativeElement as HTMLElement;
    expect(content.hasAttribute('inert')).toBe(false);
  });

  it('should use backend computed open status for cart availability and estimates', () => {
    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.store.set({ isOpen: true, isOpenNow: false, initialMinute: 30, finalMinute: 60 } as any);

    expect(fixture.componentInstance.storeOpen()).toBe(false);
    expect(fixture.componentInstance.etaDelivery()).toBe('');
    expect(fixture.componentInstance.etaPickup()).toBe('');
  });

  it('should refresh store status at backend-provided transition time', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-07-28T20:59:59.000Z'));
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    storeServiceMock.getStoreById
      .mockReturnValueOnce(of({ id: 's1', isOpenNow: true, nextStatusChangeAt: '2026-07-28T21:00:00.000Z' } as any))
      .mockReturnValueOnce(of({ id: 's1', isOpenNow: false, closedMessage: 'A loja só estará aberta Quarta às 18:00.' } as any));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();
    jest.advanceTimersByTime(2000);

    expect(storeServiceMock.getStoreById).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.storeOpen()).toBe(false);
    expect(fixture.componentInstance.store()?.closedMessage).toBe('A loja só estará aberta Quarta às 18:00.');
    jest.useRealTimers();
  });

  it('should use preview summary from below-minimum response without showing calculation error', () => {
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 10 }]);
    storeServiceMock.getStoreById.mockReturnValue(of({ id: 's1', isOpenNow: true, supportsDelivery: true, supportsPickup: true } as any));
    checkoutServiceMock.preview.mockReturnValue(throwError(() => ({
      status: 400,
      error: {
        error: 'Order is below minimum value.',
        summary: {
          deliveryFee: 0,
          minimumOrderValue: 20,
          freeShippingApplied: false,
        },
      },
    })));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();

    expect(fixture.componentInstance.checkoutPreviewError()).toBe(false);
    expect(fixture.componentInstance.minimumOrderValue()).toBe(20);
    expect(fixture.componentInstance.belowMinimum()).toBe(true);
  });

  it('should keep an uncovered neighborhood silent in the cart for the payment modal', () => {
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    storeServiceMock.getStoreById.mockReturnValue(of({ id: 's1', isOpenNow: true, supportsDelivery: true, supportsPickup: true } as any));
    checkoutServiceMock.preview.mockReturnValue(throwError(() => ({
      status: 400,
      error: { error: 'Ainda nao entregamos no seu bairro.' },
    })));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.checkoutPreviewError()).toBe(false);
    expect(fixture.debugElement.query(By.css('.error-banner'))).toBeNull();
    expect(fixture.componentInstance.deliveryFeePending()).toBe(true);
  });

  it('should navigate to checkout cadastro using the parent store route', () => {
    routerMock.url = '/carrinho';
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    storeServiceMock.getStoreById.mockReturnValue(of({ id: 's1', isOpenNow: true, supportsDelivery: true, supportsPickup: true } as any));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();
    fixture.componentInstance.continueCheckout();

    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'cadastro']);
  });

  it('should skip cadastro and navigate to payment when the returning customer has a saved address', () => {
    authServiceMock.isLoggedIn.mockReturnValue(true);
    checkoutServiceMock.customerAddressId.set('addr1');
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    storeServiceMock.getStoreById.mockReturnValue(of({ id: 's1', isOpenNow: true, supportsDelivery: true, supportsPickup: true } as any));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();
    fixture.componentInstance.continueCheckout();

    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);
  });

  it('delegates the fulfillment choice to the checkout service', () => {
    const fixture = TestBed.createComponent(CartPageComponent);

    fixture.componentInstance.setFulfillment(FulfillmentType.PickUp);

    expect(checkoutServiceMock.setFulfillmentType).toHaveBeenCalledWith(FulfillmentType.PickUp);
  });

  it('does not restore the saved address when the customer selected pickup', () => {
    authServiceMock.isLoggedIn.mockReturnValue(true);
    authServiceMock.customerProfile.mockReturnValue({ primaryAddressId: 'addr1' });
    checkoutServiceMock.fulfillmentType.set(FulfillmentType.PickUp);
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    storeServiceMock.getStoreById.mockReturnValue(of({ id: 's1', isOpenNow: true, supportsDelivery: true, supportsPickup: true } as any));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();

    expect(checkoutServiceMock.customerAddressId()).toBeNull();
  });

  it('routes a logged-in pickup order straight to payment without restoring the address', () => {
    authServiceMock.isLoggedIn.mockReturnValue(true);
    authServiceMock.customerProfile.mockReturnValue({ primaryAddressId: 'addr1' });
    checkoutServiceMock.fulfillmentType.set(FulfillmentType.PickUp);
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    storeServiceMock.getStoreById.mockReturnValue(of({ id: 's1', isOpenNow: true, supportsDelivery: true, supportsPickup: true } as any));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();
    fixture.componentInstance.continueCheckout();

    expect(checkoutServiceMock.customerAddressId()).toBeNull();
    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);
  });

  it('should calculate delivery fee with the returning customer address before checkout', () => {
    authServiceMock.isLoggedIn.mockReturnValue(true);
    authServiceMock.customerProfile.mockReturnValue({ primaryAddressId: 'addr1' });
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    checkoutServiceMock.preview.mockReturnValue(of({ deliveryFee: 8, minimumOrderValue: 15, freeShippingApplied: false }));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.detectChanges();

    expect(checkoutServiceMock.preview).toHaveBeenCalledWith(expect.objectContaining({ customerAddressId: 'addr1' }));
    expect(fixture.componentInstance.deliveryFee()).toBe(8);
    expect(fixture.componentInstance.deliveryFeePending()).toBe(false);
    fixture.detectChanges();

    const summaryText = (fixture.debugElement.query(By.css('.summary-card')).nativeElement.textContent as string)
      .replace(/\u00a0/g, ' ');
    expect(summaryText).toContain('R$ 8,00');
    expect(summaryText).toContain('R$ 28,00');
  });

  it('does not apply or reschedule a pending store request that resolves after destroy', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-07-28T20:59:59.000Z'));
    const pending = new Subject<any>();
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    storeServiceMock.getStoreById.mockReturnValue(pending.asObservable());

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();

    fixture.destroy();
    pending.next({ id: 's1', isOpenNow: true, nextStatusChangeAt: '2026-07-28T21:00:00.000Z' });
    jest.advanceTimersByTime(5000);

    expect(fixture.componentInstance.store()).toBeNull();
    expect(storeServiceMock.getStoreById).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('ignores a pending route store lookup that resolves after destroy', () => {
    const pending = new Subject<any>();
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    routeParentParamGetMock.mockReturnValue('loja');
    storeServiceMock.getStoreByPath.mockReturnValue(pending.asObservable());

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();

    fixture.destroy();
    pending.next({ id: 's1', name: 'Loja', logoUrl: '' });

    expect(cart.storeId()).toBeNull();
    expect(storeServiceMock.getStoreById).not.toHaveBeenCalled();
  });

  it('ignores a pending checkout preview that resolves after destroy', () => {
    const pending = new Subject<any>();
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    checkoutServiceMock.preview.mockReturnValue(pending.asObservable());

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();

    fixture.destroy();
    pending.next({ deliveryFee: 9, minimumOrderValue: 30, freeShippingApplied: true });

    expect(fixture.componentInstance.deliveryFee()).toBe(0);
    expect(fixture.componentInstance.deliveryFeeKnown()).toBe(false);
    expect(fixture.componentInstance.minimumOrderValue()).toBe(15);
  });

  it('ignores a pending customer session restore that resolves after destroy', () => {
    const pending = new Subject<any>();
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
    authServiceMock.restoreCustomerSession.mockReturnValue(pending.asObservable());

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();

    fixture.destroy();
    pending.next({ primaryAddressId: 'addr1' });

    expect(checkoutServiceMock.customerAddressId()).toBeNull();
    expect(checkoutServiceMock.preview).not.toHaveBeenCalled();
  });
});

describe('CartPageComponent public storefront identity policy', () => {
  function encodeToken(payload: unknown): string {
    return `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(payload))}.signature`;
  }

  let httpMock: HttpTestingController;
  let cart: CartService;
  let preview: jest.Mock;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();

    preview = jest.fn().mockReturnValue(of({ deliveryFee: 0, minimumOrderValue: 15, freeShippingApplied: false }));

    await TestBed.configureTestingModule({
      imports: [CartPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        CartService,
        {
          provide: CheckoutService,
          useValue: {
            fulfillmentType: signal(FulfillmentType.Delivery),
            customerAddressId: signal<string | null>(null),
            preview,
          },
        },
        {
          provide: StoreService,
          useValue: {
            getStoreById: jest.fn().mockReturnValue(of({
              id: 's1', name: 'Loja', slug: 'loja', logoUrl: '', isOpenNow: true,
              supportsDelivery: true, supportsPickup: true,
            })),
          },
        },
        { provide: Router, useValue: { navigate: jest.fn(), url: '/loja/carrinho' } },
        { provide: ActivatedRoute, useValue: { parent: { snapshot: { paramMap: { get: () => 'loja' } } } } },
        { provide: Location, useValue: { back: jest.fn() } },
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    cart = TestBed.inject(CartService);
    cart.setStore('s1', 'Loja', '');
    cart.items.set([{ id: 'i1', productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 }]);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('keeps the cart anonymous instead of requesting a customer profile with an administrative token', () => {
    localStorage.setItem('urbeat_token', encodeToken({ role: 'Admin' }));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();

    httpMock.expectNone('/api/customer/me');
    httpMock.expectNone('/api/auth/refresh');
    expect(preview).toHaveBeenCalled();
  });

  it('restores the customer session for a customer token', () => {
    localStorage.setItem('urbeat_token', encodeToken({ role: 'Customer' }));

    const fixture = TestBed.createComponent(CartPageComponent);
    fixture.componentInstance.ngOnInit();

    httpMock.expectNone('/api/auth/refresh');
    const profileRequest = httpMock.expectOne('/api/customer/me');
    profileRequest.flush({ fullName: 'Maria Oliveira', email: 'maria@email.com', primaryAddressId: 'addr-1' });

    expect(preview).toHaveBeenCalled();
  });
});
