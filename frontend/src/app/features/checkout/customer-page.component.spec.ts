import { Location } from '@angular/common';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { ActivatedRoute } from '@angular/router';
import { Observable, of, throwError } from 'rxjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { CustomerPageComponent } from './customer-page.component';
import { AddressService } from '../../core/services/address.service';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { CartService } from '../../core/services/cart.service';
import { CheckoutService } from '../../core/services/checkout.service';
import { SignalRService } from '../../core/services/signalr.service';
import { ToastService } from '../../core/services/toast.service';
import { StoreService } from '../../core/services/store.service';
import { FulfillmentType } from '../../shared/enums/fulfillment-type.enum';
import { customerProfileFieldError } from '../../shared/utils/customer-profile.rules';

describe('CustomerPageComponent', () => {
  let cart: CartService;
  let checkoutServiceMock: {
    fulfillmentType: ReturnType<typeof signal<FulfillmentType>>;
    customerInfo: ReturnType<typeof signal<any>>;
    customerAddress: ReturnType<typeof signal<any>>;
    customerAddressId: ReturnType<typeof signal<string | null>>;
    verificationId: ReturnType<typeof signal<string | null>>;
    verificationExpiresAtUtc: ReturnType<typeof signal<string | null>>;
    verificationResendAvailableAtUtc: ReturnType<typeof signal<string | null>>;
    verificationMaskedPhone: ReturnType<typeof signal<string | null>>;
    startCustomerVerification: jest.Mock;
    createCustomerSession: jest.Mock;
  };
  let authServiceMock: {
    saveToken: jest.Mock;
    customerProfile: ReturnType<typeof signal<any>>;
    restoreCustomerSession: jest.Mock;
    updateCustomerProfile: jest.Mock;
  };
  let routerMock: { navigate: jest.Mock; url: string };
  let storeServiceMock: { getStoreById: jest.Mock };
  let addressServiceMock: { lookupCep: jest.Mock; list: jest.Mock; update: jest.Mock; create: jest.Mock };
  let activatedRouteMock: { snapshot: { routeConfig: { path: string } } };
  let signalRServiceMock: { startCustomerHub: jest.Mock; invokeCustomerMethod: jest.Mock; joinStore: jest.Mock; leaveStore: jest.Mock; onCustomerEvent: jest.Mock; removeCustomerListener: jest.Mock };
  let apiServiceMock: { get: jest.Mock };

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();

    checkoutServiceMock = {
      fulfillmentType: signal(FulfillmentType.Delivery),
      customerInfo: signal(null),
      customerAddress: signal(null),
      customerAddressId: signal(null),
      verificationId: signal(null),
      verificationExpiresAtUtc: signal(null),
      verificationResendAvailableAtUtc: signal(null),
      verificationMaskedPhone: signal(null),
      startCustomerVerification: jest.fn().mockReturnValue(of({
        verificationId: 'verification-1',
        expiresAtUtc: '2026-07-28T22:31:00.000Z',
        resendAvailableAtUtc: '2026-07-28T22:31:00.000Z',
        maskedPhone: '*******9999',
      })),
      createCustomerSession: jest.fn().mockReturnValue(of({
        succeeded: true,
        accessToken: 'access-token',
        expiresAtUtc: '2026-07-28T22:45:00.000Z',
        customerAddressId: 'addr1',
      })),
    };
    authServiceMock = {
      saveToken: jest.fn(),
      customerProfile: signal(null),
      restoreCustomerSession: jest.fn(),
      updateCustomerProfile: jest.fn(),
    };
    addressServiceMock = {
      lookupCep: jest.fn(),
      list: jest.fn().mockReturnValue(of([])),
      update: jest.fn(),
      create: jest.fn().mockReturnValue(of({ id: 'addr1' })),
    };
    activatedRouteMock = { snapshot: { routeConfig: { path: 'checkout/cadastro' } } };
    routerMock = { navigate: jest.fn(), url: '/loja/checkout/cadastro' };
    apiServiceMock = { get: jest.fn().mockReturnValue(of({ covered: true, deliveryFee: 0 })) };
    storeServiceMock = {
      getStoreById: jest.fn().mockReturnValue(of({
        id: 'store-1',
        address: { city: 'Campos dos Goytacazes', zipCode: '28010-000', neighborhood: 'Centro' },
      })),
    };
    signalRServiceMock = {
      startCustomerHub: jest.fn().mockResolvedValue(undefined),
      invokeCustomerMethod: jest.fn(),
      joinStore: jest.fn().mockResolvedValue(undefined),
      leaveStore: jest.fn().mockResolvedValue(undefined),
      onCustomerEvent: jest.fn(),
      removeCustomerListener: jest.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [CustomerPageComponent],
      providers: [
        CartService,
        { provide: CheckoutService, useValue: checkoutServiceMock },
        { provide: AddressService, useValue: addressServiceMock },
        { provide: AuthService, useValue: authServiceMock },
        { provide: StoreService, useValue: storeServiceMock },
        { provide: ApiService, useValue: apiServiceMock },
        { provide: SignalRService, useValue: signalRServiceMock },
        { provide: ToastService, useValue: { showWarning: jest.fn(), showGrouped: jest.fn(), showError: jest.fn(), showSuccess: jest.fn() } },
        { provide: Router, useValue: routerMock },
        { provide: ActivatedRoute, useValue: activatedRouteMock },
        { provide: Location, useValue: { back: jest.fn() } },
      ],
    }).compileComponents();

    cart = TestBed.inject(CartService);
  });

  /**
   * Types through the same bindings the user triggers (input event -> ngModelChange),
   * so the test covers the real setters instead of poking the signals directly.
   */
  async function typeInto(
    fixture: ComponentFixture<CustomerPageComponent>,
    name: string,
    value: string,
  ): Promise<void> {
    const input = fixture.debugElement.query(By.css(`input[name="${name}"]`)).nativeElement as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
  }

  async function fillCheckoutForm(fixture: ComponentFixture<CustomerPageComponent>): Promise<void> {
    await typeInto(fixture, 'fullName', 'Maria Oliveira');
    await typeInto(fixture, 'phone', '(22) 99999-9999');
    await typeInto(fixture, 'email', 'maria@email.com');
    await typeInto(fixture, 'cep', '28893-000');
    await typeInto(fixture, 'number', '123');
  }

  it('should render visible labels for customer and address fields', () => {
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();

    const labels = fixture.debugElement
      .queryAll(By.css('.field-label'))
      .map(label => (label.nativeElement as HTMLElement).textContent?.trim());

    expect(labels).toEqual(expect.arrayContaining([
      'Nome completo',
      'Celular',
      'E-mail',
      'CEP',
      'Cidade',
      'UF',
      'Bairro',
      'Rua',
      'Número',
      'Complemento',
    ]));
  });

  it('should connect the CEP input to the visible CEP error message', () => {
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.componentInstance.cepError.set(true);
    fixture.detectChanges();

    const cepInput = fixture.debugElement.query(By.css('input[name="cep"]')).nativeElement as HTMLInputElement;
    const error = fixture.debugElement.query(By.css('#cep-error')).nativeElement as HTMLElement;

    expect(cepInput.getAttribute('aria-describedby')).toBe('cep-error');
    expect(error.textContent).toContain('CEP não encontrado');
  });

  it('should render checkout when persisted cart items do not have ids', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    cart.items.set([
      { productId: 'p1', productName: 'X-burguer', quantity: 1, unitPrice: 20 } as any,
      { productId: 'p2', productName: 'Batata', quantity: 1, unitPrice: 10 } as any,
    ]);

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();

    const title = fixture.debugElement.query(By.css('.form-section-title')).nativeElement as HTMLElement;
    expect(title.textContent).toContain('Seus dados');
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('NG0955'));
    warnSpy.mockRestore();
  });

  it('should disable continue until required customer and address fields are valid', () => {
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();

    const bar = fixture.debugElement.query(By.css('app-sticky-action-bar'));
    expect(bar).not.toBeNull();
    expect(bar.nativeElement.classList.contains('sticky-action-primary')).toBe(true);
    expect(bar.nativeElement.classList.contains('in-flow')).toBe(true);
    // Rendered inside the form so the CTA follows Número/Complemento instead of
    // being pinned to the bottom of the layout.
    const form = fixture.debugElement.query(By.css('.checkout-form')).nativeElement as HTMLElement;
    expect((bar.nativeElement as HTMLElement).parentElement).toBe(form);

    const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
    expect(button.disabled).toBe(true);

    fixture.componentInstance.fullName.set('Maria Oliveira');
    fixture.componentInstance.onPhoneInput('(22) 99999-9999');
    fixture.componentInstance.email.set('maria@email.com');
    fixture.componentInstance.cep.set('28000-000');
    fixture.componentInstance.city.set('Campos dos Goytacazes');
    fixture.componentInstance.state.set('RJ');
    fixture.componentInstance.neighborhood.set('Centro');
    fixture.componentInstance.street.set('Rua Principal');
    fixture.componentInstance.number.set('123');
    fixture.detectChanges();

    expect(button.disabled).toBe(false);
  });

  it('should show inline criticism after a required field is touched', () => {
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.componentInstance.markTouched('fullName');
    fixture.detectChanges();

    const error = fixture.debugElement.query(By.css('#fullName-error')).nativeElement as HTMLElement;
    const input = fixture.debugElement.query(By.css('input[name="fullName"]')).nativeElement as HTMLInputElement;

    expect(error.textContent).toContain('Informe seu nome completo.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('fullName-error');
  });

  it('uses the shared profile rules for every field error so checkout and account cannot diverge', () => {
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;
    component.fullName.set('An');
    component.onPhoneInput('123');
    component.email.set('bad');
    component.cep.set('123');
    component.state.set('R');

    const fields = {
      fullName: component.fullName(),
      phone: component.phone(),
      email: component.email(),
      cep: component.cep(),
      street: component.street(),
      number: component.number(),
      complement: component.complement(),
      neighborhood: component.neighborhood(),
      city: component.city(),
      state: component.state(),
    };

    for (const field of ['fullName', 'phone', 'email', 'cep', 'city', 'state', 'neighborhood', 'street', 'number'] as const) {
      expect(component.fieldError(field)).toBe(customerProfileFieldError(field, fields));
    }
  });

  it('should create a customer session and navigate to payment when form is valid', () => {
    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.componentInstance.fullName.set('Maria Oliveira');
    fixture.componentInstance.onPhoneInput('(22) 99999-9999');
    fixture.componentInstance.email.set('maria@email.com');
    fixture.componentInstance.cep.set('28000-000');
    fixture.componentInstance.city.set('Campos dos Goytacazes');
    fixture.componentInstance.state.set('RJ');
    fixture.componentInstance.neighborhood.set('Centro');
    fixture.componentInstance.street.set('Rua Principal');
    fixture.componentInstance.number.set('123');

    fixture.componentInstance.continue();

    expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledWith(expect.objectContaining({
      storeId: 'store-1',
      customer: expect.objectContaining({ email: 'maria@email.com' }),
    }));
    expect(authServiceMock.saveToken).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 'access-token' }));
    expect(checkoutServiceMock.customerAddressId()).toBe('addr1');
    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);
  });

  it('should show the delivery coverage modal instead of navigating when the neighborhood is not covered', () => {
    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;
    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28000-000');
    component.city.set('Campos dos Goytacazes');
    component.state.set('RJ');
    component.neighborhood.set('Jardim Aurora');
    component.street.set('Rua Principal');
    component.number.set('123');
    component.deliveryNotCovered.set(true);
    fixture.detectChanges();

    component.continue();
    fixture.detectChanges();

    expect(fixture.debugElement.query(By.css('.delivery-coverage-modal'))).not.toBeNull();
    expect(fixture.debugElement.query(By.css('.delivery-coverage-message')).nativeElement.textContent)
      .toContain('Esta loja não faz entrega neste bairro');
    expect(routerMock.navigate).not.toHaveBeenCalled();
  });

  it('loads and saves only the changed profile section in account mode', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    authServiceMock.updateCustomerProfile.mockReturnValue(of({
      fullName: 'Maria Atualizada',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    }));
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));
    addressServiceMock.update.mockReturnValue(of({ id: 'addr1' }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.fullName.set('Maria Atualizada');
    component.updateAccountDirty();

    expect(component.isAccountEdit()).toBe(true);
    expect(component.canSaveAccount()).toBe(true);
    component.continue();

    expect(authServiceMock.updateCustomerProfile).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'Maria Atualizada' }));
    expect(addressServiceMock.update).not.toHaveBeenCalled();
  });

  it('saves only the address section when only the address changed in account mode', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));
    addressServiceMock.update.mockReturnValue(of({ id: 'addr1' }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.street.set('Rua Nova');
    component.updateAccountDirty();

    expect(component.canSaveAccount()).toBe(true);
    component.continue();

    expect(addressServiceMock.update).toHaveBeenCalledWith('addr1', expect.objectContaining({ street: 'Rua Nova' }));
    expect(authServiceMock.updateCustomerProfile).not.toHaveBeenCalled();
  });

  it('enables a profile-only save in account mode when the primary address is missing', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: null,
    });
    authServiceMock.updateCustomerProfile.mockReturnValue(of({
      fullName: 'Maria Atualizada',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: null,
    }));
    addressServiceMock.list.mockReturnValue(of([]));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.fullName.set('Maria Atualizada');
    component.updateAccountDirty();

    expect(component.canSaveAccount()).toBe(true);
    component.continue();

    expect(authServiceMock.updateCustomerProfile).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'Maria Atualizada' }));
    expect(addressServiceMock.create).not.toHaveBeenCalled();
  });

  it('keeps the address dirty and reports a partial update when the address fails after the profile succeeded', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    authServiceMock.updateCustomerProfile.mockReturnValue(of({
      fullName: 'Maria Atualizada',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    }));
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));
    addressServiceMock.update.mockReturnValue(throwError(() => new Error('falha')));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.fullName.set('Maria Atualizada');
    component.street.set('Rua Nova');
    component.updateAccountDirty();

    expect(component.canSaveAccount()).toBe(true);
    component.continue();

    expect(authServiceMock.updateCustomerProfile).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'Maria Atualizada' }));
    expect(addressServiceMock.update).toHaveBeenCalled();

    expect(component.accountProfileDirty()).toBe(false);
    expect(component.accountAddressDirty()).toBe(true);

    const toast = TestBed.inject(ToastService) as unknown as { showWarning: jest.Mock };
    expect(toast.showWarning).toHaveBeenCalledWith(expect.stringContaining('não foi possível salvar o endereço'));
  });

  it('does not save any section when the profile is changed but invalid', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.fullName.set('Ma');
    component.street.set('Rua Nova');
    component.updateAccountDirty();

    expect(component.accountProfileDirty()).toBe(true);
    expect(component.accountAddressDirty()).toBe(true);
    expect(component.canSaveAccount()).toBe(false);

    component.continue();

    expect(authServiceMock.updateCustomerProfile).not.toHaveBeenCalled();
    expect(addressServiceMock.update).not.toHaveBeenCalled();
    expect(component.attemptedSubmit()).toBe(true);
  });

  it('does not save any section when the address is changed but invalid', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.fullName.set('Maria Atualizada');
    component.street.set('');
    component.updateAccountDirty();

    expect(component.canSaveAccount()).toBe(false);

    component.continue();

    expect(authServiceMock.updateCustomerProfile).not.toHaveBeenCalled();
    expect(addressServiceMock.update).not.toHaveBeenCalled();
  });

  it('updates the profile baseline after a successful profile-only save so a second submit is a no-op', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    authServiceMock.updateCustomerProfile.mockReturnValue(of({
      fullName: 'Maria Atualizada',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    }));
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.fullName.set('Maria Atualizada');
    component.updateAccountDirty();

    component.continue();

    expect(authServiceMock.updateCustomerProfile).toHaveBeenCalledTimes(1);
    expect(component.accountProfileDirty()).toBe(false);
    expect(component.canSaveAccount()).toBe(false);

    component.continue();

    expect(authServiceMock.updateCustomerProfile).toHaveBeenCalledTimes(1);
  });

  it('updates the address baseline after a successful address-only save so a second submit is a no-op', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));
    addressServiceMock.update.mockReturnValue(of({ id: 'addr1' }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.street.set('Rua Nova');
    component.updateAccountDirty();

    component.continue();

    expect(addressServiceMock.update).toHaveBeenCalledTimes(1);
    expect(component.accountAddressDirty()).toBe(false);
    expect(component.canSaveAccount()).toBe(false);

    component.continue();

    expect(addressServiceMock.update).toHaveBeenCalledTimes(1);
  });

  it('updates both baselines after a combined save so a second submit is a no-op', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    authServiceMock.updateCustomerProfile.mockReturnValue(of({
      fullName: 'Maria Atualizada',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    }));
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));
    addressServiceMock.update.mockReturnValue(of({ id: 'addr1' }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.fullName.set('Maria Atualizada');
    component.street.set('Rua Nova');
    component.updateAccountDirty();

    component.continue();

    expect(authServiceMock.updateCustomerProfile).toHaveBeenCalledTimes(1);
    expect(addressServiceMock.update).toHaveBeenCalledTimes(1);
    expect(component.accountProfileDirty()).toBe(false);
    expect(component.accountAddressDirty()).toBe(false);
    expect(component.canSaveAccount()).toBe(false);

    component.continue();

    expect(authServiceMock.updateCustomerProfile).toHaveBeenCalledTimes(1);
    expect(addressServiceMock.update).toHaveBeenCalledTimes(1);
  });

  it('loads customer profile and address and scrolls to top when opening account edit', async () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const scrollSpy = jest.fn();
    (fixture.componentInstance as any).content = { scrollToTop: scrollSpy };
    await new Promise((resolve) => setTimeout(resolve, 0));

    const component = fixture.componentInstance;
    expect(component.isAccountEdit()).toBe(true);
    expect(component.fullName()).toBe('Maria Oliveira');
    expect(component.email()).toBe('maria@email.com');
    expect(component.phone()).toBe('22999999999');
    expect(component.cep()).toBe('28000000');
    expect(component.street()).toBe('Rua Principal');
    expect(scrollSpy).toHaveBeenCalled();
  });

  it('does not scroll to top during checkout', async () => {
    activatedRouteMock.snapshot.routeConfig.path = 'checkout/cadastro';

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const scrollSpy = jest.fn();
    (fixture.componentInstance as any).content = { scrollToTop: scrollSpy };
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it('renders a single Salvar button at the end of the form and no shared sticky action bar in account mode', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();

    expect(fixture.debugElement.query(By.css('app-sticky-action-bar'))).toBeNull();
    expect(fixture.debugElement.query(By.css('.sticky-action-bar'))).toBeNull();

    const buttons = fixture.debugElement.queryAll(By.css('.account-save-btn'));
    expect(buttons.length).toBe(1);

    const form = fixture.debugElement.query(By.css('.checkout-form')).nativeElement as HTMLElement;
    const button = buttons[0].nativeElement as HTMLButtonElement;
    expect(form.contains(button)).toBe(true);
    expect(button.textContent).toContain('Salvar');
  });

  it('disables the account Salvar button while clean and enables it after a valid change', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();

    const button = fixture.debugElement.query(By.css('.account-save-btn')).nativeElement as HTMLButtonElement;
    expect(button.disabled).toBe(true);

    fixture.componentInstance.fullName.set('Maria Atualizada');
    fixture.componentInstance.updateAccountDirty();
    fixture.detectChanges();

    expect(button.disabled).toBe(false);
  });

  it('keeps the shared sticky action bar with the Continuar action in checkout mode', () => {
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();

    const bar = fixture.debugElement.query(By.css('app-sticky-action-bar'));
    expect(bar).not.toBeNull();
    expect(bar.nativeElement.classList.contains('sticky-action-primary')).toBe(true);
    expect((bar.nativeElement as HTMLElement).textContent).toContain('Continuar');
    expect(fixture.debugElement.query(By.css('.account-save-btn'))).toBeNull();
  });

  it('renders the Continuar bar inside the form right below Número/Complemento so the CTA follows the fields', () => {
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();

    const bar = fixture.debugElement.query(By.css('app-sticky-action-bar')).nativeElement as HTMLElement;
    const form = fixture.debugElement.query(By.css('.checkout-form')).nativeElement as HTMLElement;
    const content = fixture.debugElement.query(By.css('ion-content')).nativeElement as HTMLElement;
    const numberInput = fixture.debugElement.query(By.css('input[name="number"]')).nativeElement as HTMLElement;
    const complementInput = fixture.debugElement.query(By.css('input[name="complement"]')).nativeElement as HTMLElement;

    // In-flow, not `position: fixed`: the CTA is part of the scroll content.
    expect(bar.classList.contains('in-flow')).toBe(true);
    expect(bar.classList.contains('in-flow-safe-area')).toBe(true);
    expect(bar.classList.contains('checkout-cta')).toBe(true);
    expect(bar.classList.contains('sticky-action-primary')).toBe(true);

    // The CTA is a child of the form, not the page column's footer, and it stays
    // reachable inside the scrollport.
    expect(bar.parentElement).toBe(form);
    expect(content.contains(form)).toBe(true);
    expect(content.contains(bar)).toBe(true);

    // DOM order: Número/Complemento first, then the CTA.
    expect(numberInput.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(complementInput.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar.previousElementSibling?.classList.contains('field-row')).toBe(true);
    // Nothing else is rendered after the CTA in checkout mode.
    expect(form.lastElementChild).toBe(bar);

    const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
    expect(button.textContent).toContain('Continuar');
    // The accessible name carries the blocking reason so a disabled CTA explains itself.
    expect(button.getAttribute('aria-label')).toContain('Continuar');
    expect(button.getAttribute('aria-label')).toContain('Informe seus dados');
    // Inside a form the shared bar must never trigger a native submit.
    expect(button.getAttribute('type')).toBe('button');
  });

  it('declares the in-flow placement and safe-area inset inside the checkout form, after Número/Complemento', () => {
    const template = readFileSync(resolve(__dirname, 'customer-page.component.html'), 'utf8');

    expect(template).toMatch(/<app-sticky-action-bar[\s\S]*?placement="inline"[\s\S]*?\[safeArea\]="true"[\s\S]*?appearance="primary"[\s\S]*?label="Continuar"[\s\S]*?\[disabled\]="!canContinue\(\)"[\s\S]*?\(action\)="continue\(\)"/);

    const numberIndex = template.indexOf('name="number"');
    const complementIndex = template.indexOf('name="complement"');
    const barIndex = template.indexOf('<app-sticky-action-bar');
    const formEndIndex = template.indexOf('</form>');

    expect(numberIndex).toBeGreaterThan(-1);
    expect(complementIndex).toBeGreaterThan(-1);
    expect(barIndex).toBeGreaterThan(numberIndex);
    expect(barIndex).toBeGreaterThan(complementIndex);
    expect(formEndIndex).toBeGreaterThan(barIndex);
    expect(template).toMatch(/@if \(!isAccountEdit\(\)\) \{\s*<app-sticky-action-bar/);
  });

  it('navigates to payment when the primary Continuar bar is clicked with a valid form', () => {
    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;
    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28000-000');
    component.city.set('Campos dos Goytacazes');
    component.state.set('RJ');
    component.neighborhood.set('Centro');
    component.street.set('Rua Principal');
    component.number.set('123');
    fixture.detectChanges();

    const bar = fixture.debugElement.query(By.css('app-sticky-action-bar'));
    expect(bar.nativeElement.classList.contains('sticky-action-primary')).toBe(true);

    const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();

    expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledWith(expect.objectContaining({ storeId: 'store-1' }));
    expect(authServiceMock.saveToken).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 'access-token' }));
    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);
  });

  it('keeps the primary Continuar bar rendered and enables it after a callback-driven fill with a covered neighborhood', async () => {
    cart.setStore('store-1', 'Loja', '');
    addressServiceMock.lookupCep.mockReturnValue(of({
      street: 'Rua das Flores',
      neighborhood: 'Novo Rio das Ostras',
      city: 'Rio das Ostras',
      state: 'RJ',
    }));
    apiServiceMock.get.mockReturnValue(of({ covered: true, deliveryFee: 5 }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await fillCheckoutForm(fixture);

    const component = fixture.componentInstance;
    expect(component.neighborhood()).toBe('Novo Rio das Ostras');
    expect(component.deliveryCheckLoading()).toBe(false);
    expect(component.deliveryNotCovered()).toBe(false);
    expect(apiServiceMock.get).toHaveBeenCalledWith(
      expect.stringContaining('/delivery-check?neighborhood=Novo%20Rio%20das%20Ostras'),
    );

    const bar = fixture.debugElement.query(By.css('app-sticky-action-bar'));
    expect(bar).not.toBeNull();
    expect(bar.nativeElement.classList.contains('sticky-action-primary')).toBe(true);
    expect((bar.nativeElement as HTMLElement).parentElement).toBe(
      fixture.debugElement.query(By.css('.checkout-form')).nativeElement,
    );

    const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(bar.nativeElement.textContent).toContain('Ir para o pagamento');
  });

  it('keeps Continuar actionable when the neighborhood is not covered so the modal explains the block', async () => {
    cart.setStore('store-1', 'Loja', '');
    addressServiceMock.lookupCep.mockReturnValue(of({
      street: 'Rua das Flores',
      neighborhood: 'Jardim Aurora',
      city: 'Rio das Ostras',
      state: 'RJ',
    }));
    apiServiceMock.get.mockReturnValue(of({ covered: false, deliveryFee: 5 }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await fillCheckoutForm(fixture);

    const component = fixture.componentInstance;
    expect(component.deliveryNotCovered()).toBe(true);
    expect(fixture.debugElement.query(By.css('.delivery-warning'))).not.toBeNull();

    const bar = fixture.debugElement.query(By.css('app-sticky-action-bar'));
    expect(bar).not.toBeNull();
    expect(bar.nativeElement.classList.contains('sticky-action-primary')).toBe(true);
    expect((bar.nativeElement as HTMLElement).textContent).toContain('Bairro fora da área de entrega');

    const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();
    fixture.detectChanges();

    expect(fixture.debugElement.query(By.css('.delivery-coverage-modal'))).not.toBeNull();
    expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
    expect(routerMock.navigate).not.toHaveBeenCalled();
  });

  it('resolves delivery coverage for an address restored from the checkout state', () => {
    cart.setStore('store-1', 'Loja', '');
    checkoutServiceMock.customerAddress.set({
      cep: '28893000',
      street: 'Rua das Flores',
      number: '123',
      neighborhood: 'Novo Rio das Ostras',
      city: 'Rio das Ostras',
      state: 'RJ',
      isPrimary: true,
    });
    apiServiceMock.get.mockReturnValue(of({ covered: false, deliveryFee: 5 }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();

    expect(apiServiceMock.get).toHaveBeenCalledWith(
      expect.stringContaining('/delivery-check?neighborhood=Novo%20Rio%20das%20Ostras'),
    );
    expect(fixture.componentInstance.deliveryNotCovered()).toBe(true);
    expect(fixture.debugElement.query(By.css('.delivery-warning'))).not.toBeNull();
  });

  it('re-checks delivery coverage after the neighborhood is edited manually', () => {
    jest.useFakeTimers();
    try {
      apiServiceMock.get.mockReturnValue(of({ covered: true, deliveryFee: 5 }));
      cart.setStore('store-1', 'Loja', '');
      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      component.onAddressFieldChange('neighborhood', 'Novo Rio das Ostras');
      expect(apiServiceMock.get).not.toHaveBeenCalled();

      jest.advanceTimersByTime(350);

      expect(apiServiceMock.get).toHaveBeenCalledWith(
        expect.stringContaining('/delivery-check?neighborhood=Novo%20Rio%20das%20Ostras'),
      );
      expect(component.deliveryCheckLoading()).toBe(false);
      expect(component.deliveryNotCovered()).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the primary bar actionable while the edited neighborhood is re-verified and only advances after covered', () => {
    jest.useFakeTimers();
    try {
      cart.setStore('store-1', 'Loja', '');
      addressServiceMock.lookupCep.mockReturnValue(of({
        street: 'Rua das Flores',
        neighborhood: 'Jardim Aurora',
        city: 'Rio das Ostras',
        state: 'RJ',
      }));

      // Each delivery-check call is answered by the test so the interleaving is explicit.
      const pending: { neighborhood: string; next: (res: unknown) => void; complete: () => void }[] = [];
      apiServiceMock.get.mockImplementation((url: string) => new Observable((subscriber) => {
        const neighborhood = decodeURIComponent(url.split('neighborhood=')[1] ?? '');
        pending.push({
          neighborhood,
          next: (res) => subscriber.next(res),
          complete: () => subscriber.complete(),
        });
      }));

      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      // 1. Valid form, typed through the same callbacks the inputs use.
      component.fullName.set('Maria Oliveira');
      component.onPhoneInput('(22) 99999-9999');
      component.email.set('maria@email.com');
      component.onCepInput('28893-000');
      component.onAddressFieldChange('city', 'Rio das Ostras');
      component.onAddressFieldChange('state', 'RJ');
      component.onAddressFieldChange('street', 'Rua das Flores');
      component.onAddressFieldChange('number', '123');
      fixture.detectChanges();

      // 2. The API answers "not covered" for the CEP neighborhood.
      expect(pending.length).toBe(1);
      expect(pending[0].neighborhood).toBe('Jardim Aurora');
      pending[0].next({ covered: false, deliveryFee: 0 });
      pending[0].complete();
      fixture.detectChanges();

      const bar = fixture.debugElement.query(By.css('app-sticky-action-bar'));
      expect(bar).not.toBeNull();
      expect(bar.nativeElement.classList.contains('sticky-action-primary')).toBe(true);
      const form = fixture.debugElement.query(By.css('.checkout-form')).nativeElement as HTMLElement;
      expect((bar.nativeElement as HTMLElement).parentElement).toBe(form);
      expect(component.deliveryNotCovered()).toBe(true);
      expect((bar.nativeElement as HTMLElement).textContent).toContain('Bairro fora da área de entrega');

      // 3. The customer edits Bairro to a covered neighborhood. The debounced
      //    verification starts and the bar must not turn into a dead gray bar.
      component.onAddressFieldChange('neighborhood', 'Centro');
      jest.advanceTimersByTime(350);
      fixture.detectChanges();

      expect(pending.length).toBe(2);
      expect(pending[1].neighborhood).toBe('Centro');
      expect(component.deliveryCheckLoading()).toBe(true);
      expect(component.deliveryNotCovered()).toBe(false);
      expect(component.canContinue()).toBe(true);

      const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      expect((bar.nativeElement as HTMLElement).textContent).toContain('Verificando área de entrega');

      // Fields that were already valid stay valid while the coverage is re-checked.
      expect(component.fieldError('neighborhood')).toBe('');
      expect(component.fieldError('street')).toBe('');

      // 4. Tapping while the verification runs must re-verify, never advance blind.
      button.click();
      fixture.detectChanges();
      expect(pending.length).toBe(3);
      expect(pending[2].neighborhood).toBe('Centro');
      expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
      expect(routerMock.navigate).not.toHaveBeenCalled();

      // 5. The explicit covered result enables the advance to payment.
      pending[2].next({ covered: true, deliveryFee: 0 });
      pending[2].complete();
      fixture.detectChanges();

      expect(component.deliveryCheckLoading()).toBe(false);
      expect(component.deliveryNotCovered()).toBe(false);
      expect(button.disabled).toBe(false);
      expect((bar.nativeElement as HTMLElement).textContent).toContain('Ir para o pagamento');
      expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledWith(expect.objectContaining({ storeId: 'store-1' }));
      expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);

      pending[1].next({ covered: true, deliveryFee: 0 });
      pending[1].complete();
      fixture.destroy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('never advances while the edited neighborhood verification is still inconclusive', () => {
    jest.useFakeTimers();
    try {
      cart.setStore('store-1', 'Loja', '');
      addressServiceMock.lookupCep.mockReturnValue(of({
        street: 'Rua das Flores',
        neighborhood: 'Jardim Aurora',
        city: 'Rio das Ostras',
        state: 'RJ',
      }));
      const pending: { next: (res: unknown) => void; error: (err: unknown) => void }[] = [];
      apiServiceMock.get.mockImplementation(() => new Observable((subscriber) => {
        pending.push({
          next: (res) => subscriber.next(res),
          error: (err) => subscriber.error(err),
        });
      }));

      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      component.fullName.set('Maria Oliveira');
      component.onPhoneInput('(22) 99999-9999');
      component.email.set('maria@email.com');
      component.onCepInput('28893-000');
      component.onAddressFieldChange('city', 'Rio das Ostras');
      component.onAddressFieldChange('state', 'RJ');
      component.onAddressFieldChange('street', 'Rua das Flores');
      component.onAddressFieldChange('number', '123');
      pending[0].next({ covered: false, deliveryFee: 0 });
      fixture.detectChanges();

      component.onAddressFieldChange('neighborhood', 'Centro');
      jest.advanceTimersByTime(350);
      fixture.detectChanges();

      const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
      expect(button.disabled).toBe(false);

      // The re-verification fails: the bar stays actionable but never starts the session.
      button.click();
      fixture.detectChanges();
      pending[pending.length - 1].error(new Error('offline'));
      fixture.detectChanges();

      expect(component.deliveryCheckLoading()).toBe(false);
      expect(component.deliveryCoverageError()).toBe(true);
      expect(component.deliveryNotCovered()).toBe(false);
      expect(button.disabled).toBe(false);
      expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
      expect(routerMock.navigate).not.toHaveBeenCalled();

      fixture.destroy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('lets only the newest of two taps conclude the submit and ignores the older answer', () => {
    cart.setStore('store-1', 'Loja', '');
    const pending: { next: (res: unknown) => void; complete: () => void }[] = [];
    apiServiceMock.get.mockImplementation(() => new Observable((subscriber) => {
      pending.push({ next: (res) => subscriber.next(res), complete: () => subscriber.complete() });
    }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;
    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28893-000');
    component.city.set('Rio das Ostras');
    component.state.set('RJ');
    component.neighborhood.set('Centro');
    component.street.set('Rua das Flores');
    component.number.set('123');

    // Double tap: both requests are in flight when the first answer arrives.
    component.continue();
    component.continue();
    expect(pending.length).toBe(2);

    // The newest tap is the only one allowed to conclude.
    pending[1].next({ covered: true, deliveryFee: 0 });
    pending[1].complete();
    fixture.detectChanges();

    expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledTimes(1);
    expect(routerMock.navigate).toHaveBeenCalledTimes(1);
    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);

    // The superseded answer arrives afterwards and must be completely silent.
    pending[0].next({ covered: true, deliveryFee: 0 });
    pending[0].complete();
    fixture.detectChanges();

    const toast = TestBed.inject(ToastService) as unknown as { showWarning: jest.Mock };
    expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledTimes(1);
    expect(routerMock.navigate).toHaveBeenCalledTimes(1);
    expect(toast.showWarning).not.toHaveBeenCalledWith(expect.stringContaining('Não foi possível confirmar'));
    expect(component.deliveryCoverageError()).toBe(false);
    expect(component.deliveryNotCovered()).toBe(false);

    fixture.destroy();
  });

  it('re-verifies when DeliveryAreaUpdated invalidates a resolved coverage before advancing', () => {
    jest.useFakeTimers();
    try {
      cart.setStore('store-1', 'Loja', '');
      const pending: { next: (res: unknown) => void; complete: () => void }[] = [];
      apiServiceMock.get.mockImplementation(() => new Observable((subscriber) => {
        pending.push({ next: (res) => subscriber.next(res), complete: () => subscriber.complete() });
      }));

      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      component.fullName.set('Maria Oliveira');
      component.onPhoneInput('(22) 99999-9999');
      component.email.set('maria@email.com');
      component.cep.set('28893-000');
      component.onAddressFieldChange('city', 'Rio das Ostras');
      component.onAddressFieldChange('state', 'RJ');
      component.onAddressFieldChange('street', 'Rua das Flores');
      component.onAddressFieldChange('number', '123');
      component.onAddressFieldChange('neighborhood', 'Centro');
      jest.advanceTimersByTime(350);
      fixture.detectChanges();

      // The neighborhood is resolved as covered for the current address.
      expect(pending.length).toBe(1);
      pending[0].next({ covered: true, deliveryFee: 0 });
      pending[0].complete();
      fixture.detectChanges();
      expect(component.deliveryNotCovered()).toBe(false);

      // The store updates its delivery area: the resolved result is re-checked.
      const deliveryAreaHandler = signalRServiceMock.onCustomerEvent.mock.calls
        .find(([event]: [string]) => event === 'DeliveryAreaUpdated')?.[1] as (data: { storeId: string }) => void;
      expect(deliveryAreaHandler).toBeDefined();
      deliveryAreaHandler({ storeId: 'store-1' });
      fixture.detectChanges();

      expect(component.deliveryCheckLoading()).toBe(true);
      expect(pending.length).toBe(2);

      // Tapping during the re-check must not reuse the previous "covered" result.
      const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      button.click();
      fixture.detectChanges();

      expect(pending.length).toBe(3);
      expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
      expect(routerMock.navigate).not.toHaveBeenCalled();

      // Only the explicit covered answer of the newest check advances.
      pending[2].next({ covered: true, deliveryFee: 0 });
      pending[2].complete();
      fixture.detectChanges();

      expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledTimes(1);
      expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);

      // The superseded DeliveryAreaUpdated answer stays silent.
      pending[1].next({ covered: false, deliveryFee: 0 });
      pending[1].complete();
      fixture.detectChanges();

      expect(component.deliveryNotCovered()).toBe(false);
      expect(fixture.debugElement.query(By.css('.delivery-coverage-modal'))).toBeNull();
      expect(routerMock.navigate).toHaveBeenCalledTimes(1);

      fixture.destroy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('re-verifies a previously uncovered neighborhood after DeliveryAreaUpdated instead of reopening the old modal', () => {
    jest.useFakeTimers();
    try {
      cart.setStore('store-1', 'Loja', '');
      const pending: { next: (res: unknown) => void; complete: () => void }[] = [];
      apiServiceMock.get.mockImplementation(() => new Observable((subscriber) => {
        pending.push({ next: (res) => subscriber.next(res), complete: () => subscriber.complete() });
      }));

      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      component.fullName.set('Maria Oliveira');
      component.onPhoneInput('(22) 99999-9999');
      component.email.set('maria@email.com');
      component.cep.set('28893-000');
      component.onAddressFieldChange('city', 'Rio das Ostras');
      component.onAddressFieldChange('state', 'RJ');
      component.onAddressFieldChange('street', 'Rua das Flores');
      component.onAddressFieldChange('number', '123');
      component.onAddressFieldChange('neighborhood', 'Jardim Aurora');
      jest.advanceTimersByTime(350);
      fixture.detectChanges();

      // The API says the neighborhood is not covered.
      expect(pending.length).toBe(1);
      pending[0].next({ covered: false, deliveryFee: 0 });
      pending[0].complete();
      fixture.detectChanges();

      const bar = fixture.debugElement.query(By.css('app-sticky-action-bar'));
      const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
      expect(component.deliveryNotCovered()).toBe(true);
      expect((bar.nativeElement as HTMLElement).textContent).toContain('Bairro fora da área de entrega');

      // The store updates the delivery area: the old "not covered" answer is discarded
      // before the new check, so the bar is actionable and reports the verification.
      const deliveryAreaHandler = signalRServiceMock.onCustomerEvent.mock.calls
        .find(([event]: [string]) => event === 'DeliveryAreaUpdated')?.[1] as (data: { storeId: string }) => void;
      deliveryAreaHandler({ storeId: 'store-1' });
      fixture.detectChanges();

      expect(component.deliveryNotCovered()).toBe(false);
      expect(component.deliveryCheckLoading()).toBe(true);
      expect(pending.length).toBe(2);
      expect((bar.nativeElement as HTMLElement).textContent).toContain('Verificando área de entrega');

      // Tapping during the request must not open the outdated modal nor navigate.
      button.click();
      fixture.detectChanges();

      expect(pending.length).toBe(3);
      expect(fixture.debugElement.query(By.css('.delivery-coverage-modal'))).toBeNull();
      expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
      expect(routerMock.navigate).not.toHaveBeenCalled();

      // The explicit covered answer of the newest check advances to payment.
      pending[2].next({ covered: true, deliveryFee: 0 });
      pending[2].complete();
      fixture.detectChanges();

      expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledTimes(1);
      expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);

      // The superseded re-check answer stays silent (no modal, no second navigation).
      pending[1].next({ covered: false, deliveryFee: 0 });
      pending[1].complete();
      fixture.detectChanges();

      expect(component.deliveryNotCovered()).toBe(false);
      expect(fixture.debugElement.query(By.css('.delivery-coverage-modal'))).toBeNull();
      expect(routerMock.navigate).toHaveBeenCalledTimes(1);

      fixture.destroy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps a retry available when the DeliveryAreaUpdated recheck fails', () => {
    jest.useFakeTimers();
    try {
      cart.setStore('store-1', 'Loja', '');
      const pending: { next: (res: unknown) => void; error: (err: unknown) => void; complete: () => void }[] = [];
      apiServiceMock.get.mockImplementation(() => new Observable((subscriber) => {
        pending.push({
          next: (res) => subscriber.next(res),
          error: (err) => subscriber.error(err),
          complete: () => subscriber.complete(),
        });
      }));

      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      component.fullName.set('Maria Oliveira');
      component.onPhoneInput('(22) 99999-9999');
      component.email.set('maria@email.com');
      component.cep.set('28893-000');
      component.onAddressFieldChange('city', 'Rio das Ostras');
      component.onAddressFieldChange('state', 'RJ');
      component.onAddressFieldChange('street', 'Rua das Flores');
      component.onAddressFieldChange('number', '123');
      component.onAddressFieldChange('neighborhood', 'Jardim Aurora');
      jest.advanceTimersByTime(350);
      fixture.detectChanges();

      pending[0].next({ covered: false, deliveryFee: 0 });
      pending[0].complete();
      fixture.detectChanges();
      expect(component.deliveryNotCovered()).toBe(true);

      const deliveryAreaHandler = signalRServiceMock.onCustomerEvent.mock.calls
        .find(([event]: [string]) => event === 'DeliveryAreaUpdated')?.[1] as (data: { storeId: string }) => void;
      deliveryAreaHandler({ storeId: 'store-1' });
      fixture.detectChanges();
      expect(component.deliveryCheckLoading()).toBe(true);
      expect(pending.length).toBe(2);

      // The re-check fails: the inconclusive state must allow a retry, not a locked modal.
      pending[1].error(new Error('offline'));
      fixture.detectChanges();

      const bar = fixture.debugElement.query(By.css('app-sticky-action-bar'));
      const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
      expect(component.deliveryCheckLoading()).toBe(false);
      expect(component.deliveryNotCovered()).toBe(false);
      expect(component.deliveryCoverageError()).toBe(true);
      expect(button.disabled).toBe(false);
      expect((bar.nativeElement as HTMLElement).textContent).toContain('Área de entrega não confirmada');
      expect(fixture.debugElement.query(By.css('.delivery-coverage-modal'))).toBeNull();
      expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();

      // The retry verifies again and advances only with a confirmed covered result.
      button.click();
      fixture.detectChanges();
      expect(pending.length).toBe(3);
      expect(fixture.debugElement.query(By.css('.delivery-coverage-modal'))).toBeNull();

      pending[2].next({ covered: true, deliveryFee: 0 });
      pending[2].complete();
      fixture.detectChanges();

      expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledTimes(1);
      expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);

      fixture.destroy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps a retry available when the DeliveryAreaUpdated recheck times out', () => {
    jest.useFakeTimers();
    try {
      cart.setStore('store-1', 'Loja', '');
      const pending: { next: (res: unknown) => void; complete: () => void }[] = [];
      apiServiceMock.get.mockImplementation(() => new Observable((subscriber) => {
        pending.push({ next: (res) => subscriber.next(res), complete: () => subscriber.complete() });
      }));

      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      component.fullName.set('Maria Oliveira');
      component.onPhoneInput('(22) 99999-9999');
      component.email.set('maria@email.com');
      component.cep.set('28893-000');
      component.onAddressFieldChange('city', 'Rio das Ostras');
      component.onAddressFieldChange('state', 'RJ');
      component.onAddressFieldChange('street', 'Rua das Flores');
      component.onAddressFieldChange('number', '123');
      component.onAddressFieldChange('neighborhood', 'Jardim Aurora');
      jest.advanceTimersByTime(350);
      fixture.detectChanges();

      pending[0].next({ covered: false, deliveryFee: 0 });
      pending[0].complete();
      fixture.detectChanges();
      expect(component.deliveryNotCovered()).toBe(true);

      const deliveryAreaHandler = signalRServiceMock.onCustomerEvent.mock.calls
        .find(([event]: [string]) => event === 'DeliveryAreaUpdated')?.[1] as (data: { storeId: string }) => void;
      deliveryAreaHandler({ storeId: 'store-1' });
      fixture.detectChanges();
      expect(component.deliveryCheckLoading()).toBe(true);

      // The re-check never answers: the timeout must release the state for a retry.
      jest.advanceTimersByTime(8_000);
      fixture.detectChanges();

      expect(component.deliveryCheckLoading()).toBe(false);
      expect(component.deliveryNotCovered()).toBe(false);
      expect(component.deliveryCoverageError()).toBe(true);
      expect(fixture.debugElement.query(By.css('.delivery-coverage-modal'))).toBeNull();
      expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();

      const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      button.click();
      fixture.detectChanges();
      expect(pending.length).toBe(3);

      pending[2].next({ covered: true, deliveryFee: 0 });
      pending[2].complete();
      fixture.detectChanges();

      expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledTimes(1);
      expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);

      fixture.destroy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not replace an in-flight submit check with an automatic DeliveryAreaUpdated recheck', () => {
    cart.setStore('store-1', 'Loja', '');
    const pending: { next: (res: unknown) => void; complete: () => void }[] = [];
    apiServiceMock.get.mockImplementation(() => new Observable((subscriber) => {
      pending.push({ next: (res) => subscriber.next(res), complete: () => subscriber.complete() });
    }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28893-000');
    component.city.set('Rio das Ostras');
    component.state.set('RJ');
    component.neighborhood.set('Centro');
    component.street.set('Rua das Flores');
    component.number.set('123');

    component.continue();
    expect(pending.length).toBe(1);
    expect(component.deliveryCheckLoading()).toBe(true);

    // The store updates the delivery area while the submit check owns the callback.
    const deliveryAreaHandler = signalRServiceMock.onCustomerEvent.mock.calls
      .find(([event]: [string]) => event === 'DeliveryAreaUpdated')?.[1] as (data: { storeId: string }) => void;
    deliveryAreaHandler({ storeId: 'store-1' });
    fixture.detectChanges();

    expect(pending.length).toBe(1);
    expect(component.deliveryCheckLoading()).toBe(true);

    // The submit check still concludes the tap.
    pending[0].next({ covered: true, deliveryFee: 0 });
    pending[0].complete();
    fixture.detectChanges();

    const toast = TestBed.inject(ToastService) as unknown as { showWarning: jest.Mock };
    expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledTimes(1);
    expect(routerMock.navigate).toHaveBeenCalledTimes(1);
    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);
    expect(toast.showWarning).not.toHaveBeenCalledWith(expect.stringContaining('Não foi possível confirmar'));
    expect(component.deliveryCoverageError()).toBe(false);

    fixture.destroy();
  });

  it('does not start a session when the form changes while the coverage request runs', () => {
    cart.setStore('store-1', 'Loja', '');
    const pending: { next: (res: unknown) => void; complete: () => void }[] = [];
    apiServiceMock.get.mockImplementation(() => new Observable((subscriber) => {
      pending.push({ next: (res) => subscriber.next(res), complete: () => subscriber.complete() });
    }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28893-000');
    component.city.set('Rio das Ostras');
    component.state.set('RJ');
    component.neighborhood.set('Centro');
    component.street.set('Rua das Flores');
    component.number.set('123');

    component.continue();
    expect(pending.length).toBe(1);

    // The address is edited (street cleared) while the coverage request is in flight.
    component.onAddressFieldChange('street', '');
    pending[0].next({ covered: true, deliveryFee: 0 });
    pending[0].complete();
    fixture.detectChanges();

    const toast = TestBed.inject(ToastService) as unknown as { showGrouped: jest.Mock };
    expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
    expect(routerMock.navigate).not.toHaveBeenCalled();
    expect(component.attemptedSubmit()).toBe(true);
    expect(toast.showGrouped).toHaveBeenCalled();
    // The bar stays available for the customer to fix the field and retry.
    expect(fixture.debugElement.query(By.css('app-sticky-action-bar'))).not.toBeNull();

    fixture.destroy();
  });

  it('does not start a session when the CEP lookup is running while the coverage answer arrives', () => {
    jest.useFakeTimers();
    try {
      cart.setStore('store-1', 'Loja', '');
      addressServiceMock.lookupCep.mockReturnValue(new Observable(() => { /* lookup stays in flight */ }));
      const pending: { next: (res: unknown) => void; complete: () => void }[] = [];
      apiServiceMock.get.mockImplementation(() => new Observable((subscriber) => {
        pending.push({ next: (res) => subscriber.next(res), complete: () => subscriber.complete() });
      }));

      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;
      component.fullName.set('Maria Oliveira');
      component.onPhoneInput('(22) 99999-9999');
      component.email.set('maria@email.com');
      component.cep.set('28893-000');
      component.city.set('Rio das Ostras');
      component.state.set('RJ');
      component.neighborhood.set('Centro');
      component.street.set('Rua das Flores');
      component.number.set('123');

      component.continue();
      expect(pending.length).toBe(1);

      // The customer changes the CEP: the lookup takes over the address and the
      // previous coverage request is no longer authoritative.
      component.onCepInput('28893-001');
      expect(component.cepLoading()).toBe(true);

      pending[0].next({ covered: true, deliveryFee: 0 });
      pending[0].complete();
      fixture.detectChanges();

      const toast = TestBed.inject(ToastService) as unknown as { showWarning: jest.Mock };
      expect(component.cepLoading()).toBe(true);
      expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
      expect(routerMock.navigate).not.toHaveBeenCalled();
      expect(component.deliveryNotCovered()).toBe(false);
      expect(component.deliveryCoverageError()).toBe(false);
      // The superseded answer must not claim the area is unconfirmed.
      expect(toast.showWarning).not.toHaveBeenCalledWith(expect.stringContaining('Não foi possível confirmar'));

      fixture.destroy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not warn about the delivery area when a newer verification supersedes a pending submit check', () => {
    cart.setStore('store-1', 'Loja', '');
    const pending: { next: (res: unknown) => void; complete: () => void }[] = [];
    apiServiceMock.get.mockImplementation(() => new Observable((subscriber) => {
      pending.push({ next: (res) => subscriber.next(res), complete: () => subscriber.complete() });
    }));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;
    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28893-000');
    component.city.set('Rio das Ostras');
    component.state.set('RJ');
    component.neighborhood.set('Centro');
    component.street.set('Rua das Flores');
    component.number.set('123');

    // A second tap while the first verification runs starts a newer, authoritative check.
    component.continue();
    component.continue();
    expect(pending.length).toBe(2);

    pending[0].next({ covered: true, deliveryFee: 0 });
    pending[0].complete();
    fixture.detectChanges();

    const toast = TestBed.inject(ToastService) as unknown as { showWarning: jest.Mock };
    expect(toast.showWarning).not.toHaveBeenCalledWith(expect.stringContaining('Não foi possível confirmar'));
    expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
    expect(component.deliveryCheckLoading()).toBe(true);

    pending[1].next({ covered: false, deliveryFee: 0 });
    pending[1].complete();
    fixture.detectChanges();

    expect(component.deliveryNotCovered()).toBe(true);
    expect(fixture.debugElement.query(By.css('.delivery-coverage-modal'))).not.toBeNull();
    expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
    expect(routerMock.navigate).not.toHaveBeenCalled();

    fixture.destroy();
  });

  it('does not drop a resolved coverage result when unrelated address fields change', () => {
    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;
    component.deliveryNotCovered.set(true);

    component.onAddressFieldChange('street', 'Rua Nova');
    component.onAddressFieldChange('number', '456');

    expect(component.deliveryNotCovered()).toBe(true);
  });

  it('resolves coverage on submit and opens the modal instead of navigating to an uncovered area', () => {
    cart.setStore('store-1', 'Loja', '');
    apiServiceMock.get.mockReturnValue(of({ covered: false, deliveryFee: 5 }));
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28893-000');
    component.city.set('Rio das Ostras');
    component.state.set('RJ');
    component.neighborhood.set('Jardim Aurora');
    component.street.set('Rua das Flores');
    component.number.set('123');

    component.continue();
    fixture.detectChanges();

    expect(apiServiceMock.get).toHaveBeenCalledWith(
      expect.stringContaining('/delivery-check?neighborhood=Jardim%20Aurora'),
    );
    expect(fixture.debugElement.query(By.css('.delivery-coverage-modal'))).not.toBeNull();
    expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
    expect(routerMock.navigate).not.toHaveBeenCalled();
  });

  it('navigates to payment after resolving a covered neighborhood on submit', () => {
    cart.setStore('store-1', 'Loja', '');
    apiServiceMock.get.mockReturnValue(of({ covered: true, deliveryFee: 5 }));
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28893-000');
    component.city.set('Rio das Ostras');
    component.state.set('RJ');
    component.neighborhood.set('Novo Rio das Ostras');
    component.street.set('Rua das Flores');
    component.number.set('123');

    component.continue();

    expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledWith(expect.objectContaining({ storeId: 'store-1' }));
    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);
  });

  it('does not start a session when the submit coverage check fails and allows a retry', () => {
    cart.setStore('store-1', 'Loja', '');
    apiServiceMock.get.mockReturnValue(throwError(() => new Error('offline')));
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28893-000');
    component.city.set('Rio das Ostras');
    component.state.set('RJ');
    component.neighborhood.set('Novo Rio das Ostras');
    component.street.set('Rua das Flores');
    component.number.set('123');

    component.continue();
    fixture.detectChanges();

    expect(apiServiceMock.get).toHaveBeenCalled();
    expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
    expect(routerMock.navigate).not.toHaveBeenCalled();
    expect(component.deliveryCoverageError()).toBe(true);

    const toast = TestBed.inject(ToastService) as unknown as { showWarning: jest.Mock };
    expect(toast.showWarning).toHaveBeenCalledWith(expect.stringContaining('Não foi possível confirmar a área de entrega'));

    const bar = fixture.debugElement.query(By.css('app-sticky-action-bar'));
    const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect((bar.nativeElement as HTMLElement).textContent).toContain('Área de entrega não confirmada');

    apiServiceMock.get.mockReturnValue(of({ covered: true, deliveryFee: 5 }));
    button.click();

    expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalledWith(expect.objectContaining({ storeId: 'store-1' }));
    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);
  });

  it('does not start a session when the submit coverage check times out, but enables a retry', () => {
    jest.useFakeTimers();
    try {
      cart.setStore('store-1', 'Loja', '');
      apiServiceMock.get.mockReturnValue(new Observable(() => { /* never emits */ }));
      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      component.fullName.set('Maria Oliveira');
      component.onPhoneInput('(22) 99999-9999');
      component.email.set('maria@email.com');
      component.cep.set('28893-000');
      component.city.set('Rio das Ostras');
      component.state.set('RJ');
      component.neighborhood.set('Novo Rio das Ostras');
      component.street.set('Rua das Flores');
      component.number.set('123');

      component.continue();
      expect(component.deliveryCheckLoading()).toBe(true);
      expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();

      jest.advanceTimersByTime(8_000);
      fixture.detectChanges();

      expect(component.deliveryCheckLoading()).toBe(false);
      expect(component.deliveryCoverageError()).toBe(true);
      expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
      expect(routerMock.navigate).not.toHaveBeenCalled();

      const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
      expect(button.disabled).toBe(false);

      apiServiceMock.get.mockReturnValue(of({ covered: true, deliveryFee: 5 }));
      button.click();

      expect(checkoutServiceMock.createCustomerSession).toHaveBeenCalled();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'loja', 'checkout', 'pagamento']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('ignores a submit coverage response when the neighborhood changed meanwhile', () => {
    cart.setStore('store-1', 'Loja', '');
    const pending: ((res: any) => void)[] = [];
    apiServiceMock.get.mockImplementation(
      () =>
        new Observable((subscriber) => {
          pending.push((res) => subscriber.next(res));
        }),
    );
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28893-000');
    component.city.set('Rio das Ostras');
    component.state.set('RJ');
    component.neighborhood.set('Centro');
    component.street.set('Rua das Flores');
    component.number.set('123');

    component.continue();
    expect(pending.length).toBe(1);

    component.onAddressFieldChange('neighborhood', 'Jardim Aurora');
    pending[0]({ covered: true, deliveryFee: 0 });

    expect(checkoutServiceMock.createCustomerSession).not.toHaveBeenCalled();
    expect(routerMock.navigate).not.toHaveBeenCalled();

    fixture.destroy();
  });

  it('releases the CEP loading state when the lookup times out', () => {
    jest.useFakeTimers();
    try {
      addressServiceMock.lookupCep.mockReturnValue(new Observable(() => { /* never emits */ }));
      cart.setStore('store-1', 'Loja', '');
      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      component.fullName.set('Maria Oliveira');
      component.onPhoneInput('(22) 99999-9999');
      component.email.set('maria@email.com');
      component.cep.set('28893-000');
      component.city.set('Rio das Ostras');
      component.state.set('RJ');
      component.neighborhood.set('Novo Rio das Ostras');
      component.street.set('Rua das Flores');
      component.number.set('123');

      component.onCepInput('28893-000');
      expect(component.cepLoading()).toBe(true);
      expect(component.canContinue()).toBe(false);

      jest.advanceTimersByTime(10_000);
      fixture.detectChanges();

      expect(component.cepLoading()).toBe(false);
      expect(component.cepError()).toBe(true);
      expect(component.canContinue()).toBe(true);

      const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      expect(component.isAccountEdit()).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('releases the delivery coverage loading state when the check times out', () => {
    jest.useFakeTimers();
    try {
      apiServiceMock.get.mockReturnValue(new Observable(() => { /* never emits */ }));
      addressServiceMock.lookupCep.mockReturnValue(of({
        street: 'Rua das Flores',
        neighborhood: 'Novo Rio das Ostras',
        city: 'Rio das Ostras',
        state: 'RJ',
      }));
      cart.setStore('store-1', 'Loja', '');
      const fixture = TestBed.createComponent(CustomerPageComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;

      component.fullName.set('Maria Oliveira');
      component.onPhoneInput('(22) 99999-9999');
      component.email.set('maria@email.com');
      component.cep.set('28893-000');
      component.city.set('Rio das Ostras');
      component.state.set('RJ');
      component.neighborhood.set('Novo Rio das Ostras');
      component.street.set('Rua das Flores');
      component.number.set('123');

      component.onCepInput('28893-000');
      expect(component.deliveryCheckLoading()).toBe(true);
      // A transient coverage request never owns the primary action: the customer keeps
      // the bar enabled and the tap re-verifies instead of silently doing nothing.
      expect(component.canContinue()).toBe(true);
      fixture.detectChanges();

      // The bar is never removed and never turns dead while the coverage request is in
      // flight; it explains the wait and stays actionable.
      const bar = fixture.debugElement.query(By.css('app-sticky-action-bar'));
      expect(bar).not.toBeNull();
      expect((bar.nativeElement as HTMLElement).textContent).toContain('Verificando área de entrega');
      const button = fixture.debugElement.query(By.css('app-sticky-action-bar button')).nativeElement as HTMLButtonElement;
      expect(button.disabled).toBe(false);

      jest.advanceTimersByTime(8_000);
      fixture.detectChanges();

      expect(component.deliveryCheckLoading()).toBe(false);
      expect(component.deliveryNotCovered()).toBe(false);
      expect(component.canContinue()).toBe(true);
      expect(component.deliveryCoverageError()).toBe(true);
      expect((bar.nativeElement as HTMLElement).textContent).toContain('Área de entrega não confirmada');
    } finally {
      jest.useRealTimers();
    }
  });

  it('submits the account save flow through the Salvar button', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    });
    authServiceMock.updateCustomerProfile.mockReturnValue(of({
      fullName: 'Maria Atualizada',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: 'addr1',
    }));
    addressServiceMock.list.mockReturnValue(of([{
      id: 'addr1', cep: '28000000', street: 'Rua Principal', number: '10',
      neighborhood: 'Centro', city: 'Campos', state: 'RJ', isPrimary: true,
    }]));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.fullName.set('Maria Atualizada');
    component.updateAccountDirty();
    fixture.detectChanges();

    const button = fixture.debugElement.query(By.css('.account-save-btn')).nativeElement as HTMLButtonElement;
    button.click();
    fixture.detectChanges();

    expect(authServiceMock.updateCustomerProfile).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'Maria Atualizada' }));
  });

  it('removes the DeliveryAreaUpdated listener when subscribing again and on destroy', () => {
    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance as any;

    component.subscribeStoreDeliveryUpdates();
    component.subscribeStoreDeliveryUpdates();
    fixture.destroy();

    expect(signalRServiceMock.removeCustomerListener).toHaveBeenCalledTimes(2);
    expect(signalRServiceMock.removeCustomerListener).toHaveBeenNthCalledWith(1, 'DeliveryAreaUpdated', expect.any(Function));
    expect(signalRServiceMock.removeCustomerListener).toHaveBeenNthCalledWith(2, 'DeliveryAreaUpdated', expect.any(Function));
  });

  it('registers DeliveryAreaUpdated before starting the customer hub', () => {
    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance as any;

    component.subscribeStoreDeliveryUpdates();

    expect(signalRServiceMock.onCustomerEvent).toHaveBeenCalledWith('DeliveryAreaUpdated', expect.any(Function));
    expect(signalRServiceMock.startCustomerHub).toHaveBeenCalled();

    const onCustomerEventOrder = signalRServiceMock.onCustomerEvent.mock.invocationCallOrder[0];
    const startCustomerHubOrder = signalRServiceMock.startCustomerHub.mock.invocationCallOrder[0];
    expect(onCustomerEventOrder).toBeLessThan(startCustomerHubOrder);

    fixture.destroy();
  });

  it('does not JoinStore after the component is destroyed', async () => {
    cart.setStore('store-1', 'Loja', '');
    let resolveStart: (() => void) | undefined;
    signalRServiceMock.startCustomerHub.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveStart = resolve;
      }),
    );

    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance as any;
    component.subscribeStoreDeliveryUpdates();
    fixture.destroy();

    resolveStart?.();
    await Promise.resolve();

    expect(signalRServiceMock.joinStore).not.toHaveBeenCalledWith('store-1');
  });

  it('joins the store only once across repeated subscriptions', async () => {
    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance as any;

    component.subscribeStoreDeliveryUpdates();
    component.subscribeStoreDeliveryUpdates();
    await Promise.resolve();

    expect(signalRServiceMock.joinStore).toHaveBeenCalledTimes(1);
    expect(signalRServiceMock.joinStore).toHaveBeenCalledWith('store-1');

    fixture.destroy();
  });

  it('leaves the store on destroy only after joining', async () => {
    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance as any;

    component.subscribeStoreDeliveryUpdates();
    await Promise.resolve();
    fixture.destroy();

    expect(signalRServiceMock.leaveStore).toHaveBeenCalledWith('store-1');
  });

  it('does not leave a store it never joined', () => {
    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.destroy();

    expect(signalRServiceMock.leaveStore).not.toHaveBeenCalled();
  });

  it('handles a JoinStore rejection without unhandled rejection', async () => {
    cart.setStore('store-1', 'Loja', '');
    signalRServiceMock.joinStore.mockRejectedValue(new Error('offline'));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance as any;
    component.subscribeStoreDeliveryUpdates();
    await Promise.resolve();

    expect(signalRServiceMock.joinStore).toHaveBeenCalledWith('store-1');

    fixture.destroy();
  });

  it('handles a LeaveStore rejection on destroy without unhandled rejection', async () => {
    cart.setStore('store-1', 'Loja', '');
    signalRServiceMock.leaveStore.mockRejectedValue(new Error('closed'));

    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance as any;
    component.subscribeStoreDeliveryUpdates();
    await Promise.resolve();
    fixture.destroy();
    await Promise.resolve();

    expect(signalRServiceMock.leaveStore).toHaveBeenCalledWith('store-1');
  });

  it('discards a stale CEP lookup response when a newer lookup resolves first', () => {
    const pending: ((res: any) => void)[] = [];
    addressServiceMock.lookupCep.mockImplementation(
      () =>
        new Observable((subscriber) => {
          pending.push((res) => subscriber.next(res));
        }),
    );

    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;

    component.onCepInput('28000-000');
    component.onCepInput('28010-001');

    pending[1]({ street: 'Rua Nova', neighborhood: 'Jardim Aurora', city: 'Campos', state: 'RJ' });
    pending[0]({ street: 'Rua Antiga', neighborhood: 'Centro', city: 'Campos', state: 'RJ' });

    expect(component.street()).toBe('Rua Nova');
    expect(component.neighborhood()).toBe('Jardim Aurora');
  });

  it('does not apply a stale CEP lookup response after the CEP becomes incomplete', () => {
    const pending: ((res: any) => void)[] = [];
    addressServiceMock.lookupCep.mockImplementation(
      () =>
        new Observable((subscriber) => {
          pending.push((res) => subscriber.next(res));
        }),
    );

    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;

    component.onCepInput('28000-000');
    component.onCepInput('28000');

    pending[0]({ street: 'Rua Antiga', neighborhood: 'Centro', city: 'Campos', state: 'RJ' });

    expect(component.street()).toBe('');
    expect(component.neighborhood()).toBe('');
  });

  it('discards a stale delivery coverage response when the neighborhood changes', () => {
    const apiServiceMock = TestBed.inject(ApiService) as unknown as { get: jest.Mock };
    const pending: ((res: any) => void)[] = [];
    apiServiceMock.get.mockImplementation(
      () =>
        new Observable((subscriber) => {
          pending.push((res) => subscriber.next(res));
        }),
    );

    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;

    component.neighborhood.set('Centro');
    (component as any).checkDeliveryCoverage();
    component.neighborhood.set('Jardim Aurora');
    (component as any).checkDeliveryCoverage();

    pending[1]({ covered: false, deliveryFee: 5 });
    pending[0]({ covered: true, deliveryFee: 0 });

    expect(component.deliveryNotCovered()).toBe(true);
  });

  it('clears delivery check loading when the neighborhood changed before the response', () => {
    const apiServiceMock = TestBed.inject(ApiService) as unknown as { get: jest.Mock };
    const pending: ((res: any) => void)[] = [];
    apiServiceMock.get.mockImplementation(
      () =>
        new Observable((subscriber) => {
          pending.push((res) => subscriber.next(res));
        }),
    );

    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;

    component.neighborhood.set('Centro');
    (component as any).checkDeliveryCoverage();
    component.neighborhood.set('Jardim Aurora');

    pending[0]({ covered: true, deliveryFee: 0 });

    expect(component.deliveryCheckLoading()).toBe(false);
    expect(component.deliveryNotCovered()).toBe(false);
  });

  it('clears deliveryNotCovered when the neighborhood is manually edited', () => {
    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;
    component.deliveryNotCovered.set(true);

    component.onAddressFieldChange('neighborhood', 'Centro');

    expect(component.deliveryNotCovered()).toBe(false);
  });

  it('discards an in-flight delivery check when the neighborhood is manually edited', () => {
    const apiServiceMock = TestBed.inject(ApiService) as unknown as { get: jest.Mock };
    const pending: ((res: any) => void)[] = [];
    apiServiceMock.get.mockImplementation(
      () =>
        new Observable((subscriber) => {
          pending.push((res) => subscriber.next(res));
        }),
    );

    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;

    component.neighborhood.set('Centro');
    (component as any).checkDeliveryCoverage();
    component.onAddressFieldChange('neighborhood', 'Jardim Aurora');

    pending[0]({ covered: false, deliveryFee: 5 });

    expect(component.deliveryNotCovered()).toBe(false);
    expect(component.deliveryCheckLoading()).toBe(false);

    fixture.destroy();
  });

  it('does not update or navigate after destroy when createCustomerSession resolves', () => {
    const pending: ((session: any) => void)[] = [];
    checkoutServiceMock.createCustomerSession.mockImplementation(
      () =>
        new Observable((subscriber) => {
          pending.push((session) => subscriber.next(session));
        }),
    );

    cart.setStore('store-1', 'Loja', '');
    const fixture = TestBed.createComponent(CustomerPageComponent);
    const component = fixture.componentInstance;
    component.fullName.set('Maria Oliveira');
    component.onPhoneInput('(22) 99999-9999');
    component.email.set('maria@email.com');
    component.cep.set('28000-000');
    component.city.set('Campos');
    component.state.set('RJ');
    component.neighborhood.set('Centro');
    component.street.set('Rua Principal');
    component.number.set('123');

    component.continue();
    fixture.destroy();

    pending[0]({ succeeded: true, accessToken: 't', customerAddressId: 'addr1' });

    expect(authServiceMock.saveToken).not.toHaveBeenCalled();
    expect(checkoutServiceMock.customerAddressId()).toBeNull();
    expect(routerMock.navigate).not.toHaveBeenCalled();
  });

  it('cancels the account address list subscription when the page is destroyed', () => {
    activatedRouteMock.snapshot.routeConfig.path = 'conta/cadastro';
    authServiceMock.customerProfile.set({
      fullName: 'Maria Oliveira',
      email: 'maria@email.com',
      phoneNumber: '22999999999',
      primaryAddressId: null,
    });
    let unsubscribed = false;
    addressServiceMock.list.mockReturnValue(
      new Observable(() => () => {
        unsubscribed = true;
      }),
    );

    const fixture = TestBed.createComponent(CustomerPageComponent);
    fixture.detectChanges();
    fixture.destroy();

    expect(unsubscribed).toBe(true);
  });
});

describe('CustomerPageComponent footer clearance', () => {
  it('keeps the account form clear of the fixed footer or the device safe area', () => {
    const styles = readFileSync(resolve(__dirname, 'customer-page.component.scss'), 'utf8');

    expect(styles).toMatch(/\.checkout-form--account\s*\{[\s\S]*padding-bottom:\s*calc\(max\(var\(--store-footer-clearance, 0px\), env\(safe-area-inset-bottom, 0px\)\) \+ 24px\)/);
  });

  it('fills the routed desktop shell width like every other checkout step', () => {
    const styles = readFileSync(resolve(__dirname, 'customer-page.component.scss'), 'utf8');
    const host = styles.match(/:host\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    expect(host).toContain('width: 100%');
  });

  it('lays the checkout CTA out in the form flow below the last fields instead of reserving room for a fixed overlay', () => {
    const styles = readFileSync(resolve(__dirname, 'customer-page.component.scss'), 'utf8');

    // The page still bounds the scrollport as a flex column, but the CTA is no
    // longer a page-level flex item.
    expect(styles).toMatch(/:host\s*\{[\s\S]*display:\s*flex;[\s\S]*flex-direction:\s*column;[\s\S]*flex:\s*1 1 0;[\s\S]*min-height:\s*0;/);
    expect(styles).toMatch(/\.checkout-content\s*\{[\s\S]*min-height:\s*0;/);
    expect(styles).toMatch(/\.checkout-form\s*\{[\s\S]*padding:\s*0 18px 24px;/);
    // The in-form CTA drops the page-level gutters the bar adds by default, so
    // the button aligns with Número/Complemento and only adds a small gap.
    expect(styles).toMatch(/\.checkout-form \.checkout-cta\s*\{[\s\S]*margin-top:\s*2px;[\s\S]*padding-left:\s*0;[\s\S]*padding-right:\s*0;/);
    // No space is reserved for an overlay that does not exist anymore.
    expect(styles).not.toMatch(/padding:\s*0 18px calc\(max\(var\(--store-footer-clearance/);
    expect(styles).not.toMatch(/--checkout-action-space/);
  });
});
