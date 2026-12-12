import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SellerSubscriptionBillingStatus, SubscriptionPaymentMethod } from '../../shared/models/subscription.model';
import { ApiService } from './api.service';
import { SKIP_GLOBAL_ERROR_TOAST, SKIP_SERVER_ACCESS_OVERLAY } from '../interceptors/server-access.context';
import { SubscriptionService } from './subscription.service';

describe('SubscriptionService', () => {
  let service: SubscriptionService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [SubscriptionService, ApiService, provideHttpClient(), provideHttpClientTesting()],
    });

    service = TestBed.inject(SubscriptionService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('loads the current seller subscription', () => {
    service.getMySubscription().subscribe((res) => {
      expect(res.planName).toBe('Plano Pro');
      expect(res.billingStatus).toBe(SellerSubscriptionBillingStatus.Active);
    });

    const req = httpMock.expectOne('/api/subscriptions/my');
    expect(req.request.method).toBe('GET');
    req.flush({ hasSubscription: true, planName: 'Plano Pro', billingStatus: 1, lastChargeStatus: 'paid', storeBlocked: false, regularizationMessage: '' });
  });

  it('loads seller subscription charge history', () => {
    service.listMyCharges().subscribe((res) => {
      expect(res).toHaveLength(1);
      expect(res[0].gatewayChargeId).toBe('charge1');
    });

    const req = httpMock.expectOne('/api/subscriptions/my/charges');
    expect(req.request.method).toBe('GET');
    req.flush([{ gatewayChargeId: 'charge1', gatewayStatus: 'paid', billingStatus: 1, dueDateUtc: '2026-07-29T00:00:00Z', amount: 49.9 }]);
  });

  it('loads active subscription plans', () => {
    service.listPlans().subscribe((plans) => {
      expect(plans).toHaveLength(1);
      expect(plans[0].name).toBe('Plano Pro');
      expect(plans[0].trialDays).toBe(15);
      expect(plans[0].benefits).toEqual(['Cardápio digital']);
    });

    const req = httpMock.expectOne('/api/subscriptions/plans');
    expect(req.request.method).toBe('GET');
    req.flush([{
      id: 'plan-1',
      name: 'Plano Pro',
      amount: 49.9,
      description: 'Plano completo',
      isActive: true,
      trialDays: 15,
      benefits: ['Cardápio digital'],
    }]);
  });

  it('contracts a plan sending only store and plan identifiers', () => {
    service.contract({ storeId: 'store-1', planId: 'plan-1' }).subscribe((res) => {
      expect(res.planName).toBe('Plano Pro');
      expect(res.nextBillingDateUtc).toBe('2026-08-16T00:00:00Z');
    });

    const req = httpMock.expectOne('/api/subscriptions/contract');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ storeId: 'store-1', planId: 'plan-1' });
    req.flush({
      subscriptionId: 'subscription-1',
      storeId: 'store-1',
      sellerUserId: 'seller-1',
      planName: 'Plano Pro',
      planAmount: 49.9,
      status: 1,
      startDateUtc: '2026-08-01T00:00:00Z',
      nextBillingDateUtc: '2026-08-16T00:00:00Z',
    });
  });

  it('loads the payment brick configuration for a charge', () => {
    service.getPaymentBrickConfiguration('charge-1').subscribe((config) => {
      expect(config.publicKey).toBe('public-key');
      expect(config.amount).toBe(49.9);
      expect(config.maxInstallments).toBe(12);
    });

    const req = httpMock.expectOne((request) =>
      request.url === '/api/subscriptions/payment-brick'
      && request.params.get('chargeId') === 'charge-1',
    );
    expect(req.request.method).toBe('GET');
    req.flush({
      publicKey: 'public-key',
      chargeId: 'charge-1',
      planName: 'Plano Pro',
      amount: 49.9,
      amountInCents: 4990,
      payerEmail: 'loja@urbeat.com',
      payerFirstName: null,
      payerLastName: null,
      maxInstallments: 12,
    });
  });

  it('creates a PIX payment for a charge', () => {
    service.createChargePayment('charge-1', {
      paymentMethod: SubscriptionPaymentMethod.Pix,
      payerCpf: '12345678901',
    }).subscribe((res) => {
      expect(res.paymentId).toBe('mp-1');
      expect(res.charge.status).toBe(2);
    });

    const req = httpMock.expectOne('/api/subscriptions/charges/charge-1/payments');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ paymentMethod: 1, payerCpf: '12345678901' });
    req.flush({
      charge: {
        chargeId: 'charge-1',
        planName: 'Plano Pro',
        amount: 49.9,
        billingPeriod: 1,
        status: 2,
        statusLabel: 'Aguardando pagamento',
        dueDateUtc: '2026-08-01T00:00:00Z',
        dueDateLabel: '01/08/2026',
        isPayable: false,
      },
      paymentId: 'mp-1',
      status: 'pending',
      statusDetail: 'pending_waiting_transfer',
      isSimulated: false,
    });
  });

  it('creates a card payment with the Brick token', () => {
    service.createChargePayment('charge-1', {
      paymentMethod: SubscriptionPaymentMethod.CreditCard,
      cardToken: 'card-token',
      paymentMethodId: 'master',
      installments: 3,
      issuerId: 'issuer-1',
    }).subscribe((res) => {
      expect(res.status).toBe('approved');
    });

    const req = httpMock.expectOne('/api/subscriptions/charges/charge-1/payments');
    expect(req.request.body).toEqual({
      paymentMethod: 2,
      cardToken: 'card-token',
      paymentMethodId: 'master',
      installments: 3,
      issuerId: 'issuer-1',
    });
    req.flush({
      charge: {
        chargeId: 'charge-1',
        planName: 'Plano Pro',
        amount: 49.9,
        billingPeriod: 1,
        status: 3,
        statusLabel: 'Pago',
        dueDateUtc: '2026-08-01T00:00:00Z',
        dueDateLabel: '01/08/2026',
        isPayable: false,
      },
      paymentId: 'mp-2',
      status: 'approved',
      statusDetail: 'accredited',
      isSimulated: false,
    });
  });

  it('loads a single charge and silences background polling errors', () => {
    service.getCharge('charge-1', { background: true }).subscribe((res) => {
      expect(res.chargeId).toBe('charge-1');
    });

    const req = httpMock.expectOne('/api/subscriptions/charges/charge-1');
    expect(req.request.method).toBe('GET');
    expect(req.request.context.get(SKIP_SERVER_ACCESS_OVERLAY)).toBe(true);
    expect(req.request.context.get(SKIP_GLOBAL_ERROR_TOAST)).toBe(true);
    req.flush({
      chargeId: 'charge-1',
      planName: 'Plano Pro',
      amount: 49.9,
      billingPeriod: 1,
      status: 2,
      statusLabel: 'Aguardando pagamento',
      dueDateUtc: '2026-08-01T00:00:00Z',
      dueDateLabel: '01/08/2026',
      isPayable: false,
    });
  });

  it('keeps the default context when the charge query is not in the background', () => {
    service.getCharge('charge-1').subscribe();

    const req = httpMock.expectOne('/api/subscriptions/charges/charge-1');
    expect(req.request.context.get(SKIP_SERVER_ACCESS_OVERLAY)).toBeFalsy();
    expect(req.request.context.get(SKIP_GLOBAL_ERROR_TOAST)).toBeFalsy();
    req.flush({
      chargeId: 'charge-1',
      planName: 'Plano Pro',
      amount: 49.9,
      billingPeriod: 1,
      status: 3,
      statusLabel: 'Pago',
      dueDateUtc: '2026-08-01T00:00:00Z',
      dueDateLabel: '01/08/2026',
      isPayable: false,
    });
  });

  it('asks the server to verify the charge against the gateway', () => {
    service.verifyCharge('charge-1').subscribe((res) => {
      expect(res.paymentConfirmed).toBeTrue();
      expect(res.charge.status).toBe(3);
    });

    const req = httpMock.expectOne('/api/subscriptions/charges/charge-1/verify');
    expect(req.request.method).toBe('POST');
    req.flush({
      charge: {
        chargeId: 'charge-1',
        planName: 'Plano Pro',
        amount: 49.9,
        billingPeriod: 1,
        status: 3,
        statusLabel: 'Pago',
        dueDateUtc: '2026-08-01T00:00:00Z',
        dueDateLabel: '01/08/2026',
        isPayable: false,
        paidAtUtc: '2026-07-30T12:00:00Z',
      },
      gatewayChecked: true,
      paymentConfirmed: true,
      unverifiable: false,
      notice: 'Pagamento confirmado. Sua assinatura está em dia.',
    });
  });

  it('asks the server to cancel the open PIX so the charge can be paid again', () => {
    service.cancelChargePix('charge-1').subscribe((res) => {
      expect(res.cancelled).toBeTrue();
      expect(res.charge.isPayable).toBeTrue();
    });

    const req = httpMock.expectOne('/api/subscriptions/charges/charge-1/pix/cancel');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({});
    req.flush({
      charge: {
        chargeId: 'charge-1',
        planName: 'Plano Pro',
        amount: 49.9,
        billingPeriod: 1,
        status: 1,
        statusLabel: 'Aguardando pagamento',
        dueDateUtc: '2026-08-01T00:00:00Z',
        dueDateLabel: '01/08/2026',
        isPayable: true,
      },
      gatewayChecked: true,
      cancelled: true,
      paymentConfirmed: false,
      notice: 'PIX cancelado. Escolha o cartão de crédito para concluir o pagamento.',
    });
  });

  it('updates the preferred due day sending only the requested day', () => {
    service.updateDueDay(10).subscribe((res) => {
      expect(res.preferredDueDay).toBe(10);
      expect(res.chargeMoved).toBeTrue();
      expect(res.movedChargeId).toBe('charge-1');
    });

    const req = httpMock.expectOne('/api/subscriptions/my/due-day');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ preferredDueDay: 10 });
    req.flush({
      outcome: 1,
      preferredDueDay: 10,
      movedChargeId: 'charge-1',
      dueDateUtc: '2026-08-10T00:00:00Z',
      chargeMoved: true,
    });
  });
});
