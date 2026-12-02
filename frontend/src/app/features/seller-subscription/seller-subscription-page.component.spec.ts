import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { MercadoPagoBrickService } from '../../core/services/mercadopago-brick.service';
import type { MercadoPagoPaymentBrickSubmitData } from '../../core/services/mercadopago-sdk.types';
import { SubscriptionService } from '../../core/services/subscription.service';
import { formatSaoPauloDate, formatSaoPauloDateTime } from '../../core/utils/sao-paulo-date.helper';
import {
  CurrentSubscriptionCharge,
  SellerSubscriptionBillingStatus,
  SellerSubscriptionChargeStatus,
  SellerSubscriptionPlan,
  SubscriptionBillingPeriod,
  SubscriptionPaymentMethod,
} from '../../shared/models/subscription.model';
import { SellerSubscriptionPageComponent } from './seller-subscription-page.component';

function plan(overrides: Partial<SellerSubscriptionPlan>): SellerSubscriptionPlan {
  return {
    id: 'plan-base',
    name: 'Plano Base',
    amount: 19.9,
    monthlyAmount: 19.9,
    annualAmount: 214.92,
    annualDiscountPercent: 10,
    monthlyEnabled: true,
    annualEnabled: true,
    description: 'Plano base',
    isActive: true,
    trialDays: 15,
    benefits: ['Cardápio digital'],
    level: 0,
    ...overrides,
  };
}

function charge(overrides: Partial<CurrentSubscriptionCharge> = {}): CurrentSubscriptionCharge {
  return {
    chargeId: 'charge:1',
    planName: 'Começar',
    amount: 19.9,
    billingPeriod: SubscriptionBillingPeriod.Monthly,
    status: SellerSubscriptionChargeStatus.AwaitingGateway,
    statusLabel: 'Aguardando pagamento',
    dueDateUtc: '2026-12-03T00:00:00Z',
    dueDateLabel: '03/12/2026',
    billingPeriodStartUtc: '2026-11-03T00:00:00Z',
    billingPeriodEndUtc: '2026-12-03T00:00:00Z',
    isPayable: true,
    ...overrides,
  };
}

const BASE_PLAN = plan({ id: 'plan-base', name: 'Começar', level: 0 });
const GROWTH_PLAN = plan({ id: 'plan-growth', name: 'Crescer', level: 1, monthlyAmount: 39.9, amount: 39.9, annualAmount: 407 });
const PREMIUM_PLAN = plan({ id: 'plan-premium', name: 'Profissional', level: 2, monthlyAmount: 79.9, amount: 79.9, annualAmount: 767.04 });

describe('SellerSubscriptionPageComponent', () => {
  let subscriptionServiceMock: {
    getMySubscription: jest.Mock;
    listMyCharges: jest.Mock;
    listPlans: jest.Mock;
    contract: jest.Mock;
    getPaymentBrickConfiguration: jest.Mock;
    createChargePayment: jest.Mock;
    getCharge: jest.Mock;
    verifyCharge: jest.Mock;
    cancelChargePix: jest.Mock;
  };
  let brickServiceMock: { createPaymentBrick: jest.Mock; load: jest.Mock };
  let unmountMock: jest.Mock;

  beforeEach(async () => {
    unmountMock = jest.fn().mockResolvedValue(undefined);
    subscriptionServiceMock = {
      getMySubscription: jest.fn(),
      listMyCharges: jest.fn().mockReturnValue(of([])),
      listPlans: jest.fn().mockReturnValue(of([BASE_PLAN])),
      contract: jest.fn(),
      getPaymentBrickConfiguration: jest.fn().mockReturnValue(of({
        publicKey: 'public-key',
        chargeId: 'charge:1',
        planName: 'Começar',
        amount: 19.9,
        amountInCents: 1990,
        payerEmail: 'loja@urbeat.com',
        payerFirstName: null,
        payerLastName: null,
        maxInstallments: 12,
      })),
      createChargePayment: jest.fn(),
      getCharge: jest.fn().mockReturnValue(of(charge())),
      verifyCharge: jest.fn().mockReturnValue(of({
        charge: charge(),
        gatewayChecked: true,
        paymentConfirmed: false,
        unverifiable: false,
        notice: null,
      })),
      cancelChargePix: jest.fn().mockReturnValue(of({
        charge: charge(),
        gatewayChecked: true,
        cancelled: true,
        paymentConfirmed: false,
        notice: null,
      })),
    };
    brickServiceMock = {
      load: jest.fn(),
      createPaymentBrick: jest.fn().mockResolvedValue({ unmount: unmountMock }),
    };

    await TestBed.configureTestingModule({
      imports: [SellerSubscriptionPageComponent],
      providers: [
        { provide: SubscriptionService, useValue: subscriptionServiceMock },
        { provide: MercadoPagoBrickService, useValue: brickServiceMock },
      ],
    }).compileComponents();
  });

  function create() {
    const fixture = TestBed.createComponent(SellerSubscriptionPageComponent);
    fixture.detectChanges();
    return fixture;
  }

  async function flush(fixture: ReturnType<typeof create>): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function buttonByText(fixture: ReturnType<typeof create>, text: string): HTMLButtonElement | undefined {
    return Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .find((button) => (button.textContent ?? '').trim().includes(text));
  }

  it('renders the contracted plan, period and trial from the server snapshot', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planDescription: 'Plano de entrada',
      planAmount: 214.92,
      billingPeriod: SubscriptionBillingPeriod.Annual,
      billingPeriodLabel: 'Anual',
      planLevel: 0,
      trialDays: 15,
      trialEndsAtUtc: '2026-12-03T00:00:00Z',
      isTrialActive: true,
      trialDaysRemaining: 4,
      hasGatewaySubscription: false,
      currentCharge: charge({ billingPeriod: SubscriptionBillingPeriod.Annual, amount: 214.92 }),
      billingStatus: SellerSubscriptionBillingStatus.Active,
      nextDueDateUtc: '2026-12-03T00:00:00Z',
      lastChargeStatus: 'Periodo gratuito',
      storeBlocked: false,
      regularizationMessage: '',
    }));

    const fixture = create();
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('Começar');
    expect(text).toContain('Periodicidade');
    expect(text).toContain('Anual');
    expect(text).toContain('Período grátis');
    expect(text).toContain('Faltam 4 dias');
    expect(text).toContain('214,92');
    expect(text).toContain(formatSaoPauloDate('2026-12-03T00:00:00Z'));
  });

  it('renders the PIX and card payment panel for a payable charge', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      planLevel: 0,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));

    const fixture = create();
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('Pagar mensalidade');
    expect(text).toContain('PIX');
    expect(text).toContain('Cartão de crédito');
    expect(text).toContain('CPF do titular');
    expect(fixture.nativeElement.querySelector('#payment-tab-pix')?.getAttribute('aria-selected')).toBe('true');
    expect(text).not.toContain('Boleto');
    expect(text).not.toContain('integração de gateway');
  });

  it('moves the payment tab selection with the arrow keys and keeps a single tab stop', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));

    const fixture = create();
    const pixTab = fixture.nativeElement.querySelector('#payment-tab-pix') as HTMLButtonElement;
    const cardTab = fixture.nativeElement.querySelector('#payment-tab-card') as HTMLButtonElement;

    // Roving tabindex: só a aba selecionada entra no tab order.
    expect(pixTab.getAttribute('tabindex')).toBe('0');
    expect(cardTab.getAttribute('tabindex')).toBe('-1');

    pixTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();

    expect(cardTab.getAttribute('aria-selected')).toBe('true');
    expect(cardTab.getAttribute('tabindex')).toBe('0');
    expect(pixTab.getAttribute('tabindex')).toBe('-1');

    cardTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    fixture.detectChanges();

    expect(pixTab.getAttribute('aria-selected')).toBe('true');
    expect(pixTab.getAttribute('tabindex')).toBe('0');
  });

  it('asks the server to consult the gateway instead of only rereading the database', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge({
        status: SellerSubscriptionChargeStatus.Pending,
        statusLabel: 'Aguardando pagamento',
        isPayable: false,
      }),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.verifyCharge.mockReturnValue(of({
      charge: charge({
        status: SellerSubscriptionChargeStatus.Pending,
        statusLabel: 'Aguardando pagamento',
        isPayable: false,
      }),
      gatewayChecked: true,
      paymentConfirmed: false,
      unverifiable: false,
      notice: 'O Mercado Pago ainda está processando este pagamento.',
    }));

    const fixture = create();
    (buttonByText(fixture, 'Verificar agora') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(subscriptionServiceMock.verifyCharge).toHaveBeenCalledWith('charge:1');
    expect(subscriptionServiceMock.getCharge).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('ainda está processando');
  });

  it('announces the confirmation and reloads the state when the gateway approves', () => {
    const pendingCharge = {
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge({
        status: SellerSubscriptionChargeStatus.Pending,
        statusLabel: 'Aguardando pagamento',
        isPayable: false,
      }),
      storeBlocked: false,
      regularizationMessage: '',
    };
    subscriptionServiceMock.getMySubscription.mockReturnValue(of(pendingCharge));
    subscriptionServiceMock.verifyCharge.mockReturnValue(of({
      charge: charge({
        status: SellerSubscriptionChargeStatus.Paid,
        statusLabel: 'Pago',
        isPayable: false,
        paidAtUtc: '2026-12-01T12:00:00Z',
      }),
      gatewayChecked: true,
      paymentConfirmed: true,
      unverifiable: false,
      notice: 'Pagamento confirmado. Sua assinatura está em dia.',
    }));

    const fixture = create();
    subscriptionServiceMock.getMySubscription.mockClear();
    (buttonByText(fixture, 'Verificar agora') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Pagamento confirmado.');
    expect(subscriptionServiceMock.getMySubscription).toHaveBeenCalled();
  });

  it('marks the check button busy and blocks a second request while verifying', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge({
        status: SellerSubscriptionChargeStatus.Pending,
        statusLabel: 'Aguardando pagamento',
        isPayable: false,
      }),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    const verify$ = new Subject<{
      charge: CurrentSubscriptionCharge;
      gatewayChecked: boolean;
      paymentConfirmed: boolean;
      unverifiable: boolean;
      notice: string | null;
    }>();
    subscriptionServiceMock.verifyCharge.mockReturnValue(verify$);

    const fixture = create();
    const button = buttonByText(fixture, 'Verificar agora') as HTMLButtonElement;
    button.click();
    fixture.detectChanges();

    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toContain('Verificando');

    button.click();
    expect(subscriptionServiceMock.verifyCharge).toHaveBeenCalledTimes(1);

    verify$.next({
      charge: charge({
        status: SellerSubscriptionChargeStatus.Pending,
        statusLabel: 'Aguardando pagamento',
        isPayable: false,
      }),
      gatewayChecked: false,
      paymentConfirmed: false,
      unverifiable: true,
      notice: 'O Mercado Pago ainda não reconhece este pagamento.',
    });
    verify$.complete();
    fixture.detectChanges();

    expect(button.disabled).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('ainda não reconhece');
  });

  it('warns instead of failing silently when the manual payment check fails', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge({
        status: SellerSubscriptionChargeStatus.Pending,
        statusLabel: 'Aguardando pagamento',
        isPayable: false,
      }),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.verifyCharge.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );

    const fixture = create();
    (buttonByText(fixture, 'Verificar agora') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Não foi possível verificar o pagamento agora.');
  });

  it('reads the server detail from a problem+json failure when verifying the payment', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge({
        status: SellerSubscriptionChargeStatus.Pending,
        statusLabel: 'Aguardando pagamento',
        isPayable: false,
      }),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.verifyCharge.mockReturnValue(
      throwError(() => new HttpErrorResponse({
        status: 502,
        error: {
          type: 'https://httpstatuses.com/502',
          title: 'Bad Gateway',
          status: 502,
          // O `detail` é distinto do fallback do status 502 de propósito: com o fallback
          // sozinho a asserção passaria mesmo sem o mapper ler o corpo problem+json.
          detail: 'O Mercado Pago recusou a consulta deste pagamento.',
        },
      })),
    );

    const fixture = create();
    (buttonByText(fixture, 'Verificar agora') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('O Mercado Pago recusou a consulta deste pagamento.');
  });

  it('generates the PIX QR code with the seller CPF', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.createChargePayment.mockReturnValue(of({
      charge: charge({
        status: SellerSubscriptionChargeStatus.Pending,
        statusLabel: 'Aguardando pagamento',
        isPayable: false,
        gatewayPaymentId: 'mp-1',
        qrCode: '00020126580014BR.GOV.BCB.PIX0136abc',
        qrCodeBase64: 'iVBORw0KGgoAAAANSUhEUg==',
        ticketUrl: 'https://www.mercadopago.com.br/payments/mp-1/ticket',
        paymentExpiresAtUtc: '2026-12-03T15:30:00Z',
      }),
      paymentId: 'mp-1',
      status: 'pending',
      statusDetail: 'pending_waiting_transfer',
      isSimulated: false,
    }));

    const fixture = create();
    const cpfInput = fixture.nativeElement.querySelector('#pix-cpf') as HTMLInputElement;
    cpfInput.value = '12345678901';
    cpfInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    buttonByText(fixture, 'Gerar QR Code PIX')!.click();
    fixture.detectChanges();

    expect(subscriptionServiceMock.createChargePayment).toHaveBeenCalledWith('charge:1', {
      paymentMethod: SubscriptionPaymentMethod.Pix,
      payerCpf: '12345678901',
    });

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Escaneie o QR Code');
    expect(text).toContain('Abrir no Mercado Pago');
    expect(text).toContain(formatSaoPauloDateTime('2026-12-03T15:30:00Z'));

    const code = fixture.nativeElement.querySelector('#pix-code-copy') as HTMLTextAreaElement;
    expect(code.value).toBe('00020126580014BR.GOV.BCB.PIX0136abc');

    const qr = fixture.nativeElement.querySelector('.pix-qr') as HTMLImageElement;
    expect(qr.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==');
  });

  it('blocks the PIX generation when the CPF is incomplete', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));

    const fixture = create();
    const cpfInput = fixture.nativeElement.querySelector('#pix-cpf') as HTMLInputElement;
    cpfInput.value = '123';
    cpfInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    buttonByText(fixture, 'Gerar QR Code PIX')!.click();
    fixture.detectChanges();

    expect(subscriptionServiceMock.createChargePayment).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Informe um CPF válido');
  });

  it('mounts the card Brick and posts the token to the backend', async () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.createChargePayment.mockReturnValue(of({
      charge: charge({ status: SellerSubscriptionChargeStatus.Paid, statusLabel: 'Pago', isPayable: false }),
      paymentId: 'mp-2',
      status: 'approved',
      statusDetail: 'accredited',
      isSimulated: false,
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-tab-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    expect(subscriptionServiceMock.getPaymentBrickConfiguration).toHaveBeenCalledWith('charge:1');
    expect(brickServiceMock.createPaymentBrick).toHaveBeenCalledTimes(1);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      publicKey: string;
      containerId: string;
      amount: number;
      payerEmail?: string;
      callbacks: { onSubmit: (data: MercadoPagoPaymentBrickSubmitData) => Promise<void> };
    };
    expect(options.publicKey).toBe('public-key');
    expect(options.containerId).toBe('mp-subscription-payment-brick');
    expect(options.amount).toBe(19.9);
    expect(options.payerEmail).toBe('loja@urbeat.com');

    await options.callbacks.onSubmit({
      selectedPaymentMethod: 'credit_card',
      formData: {
        token: 'card-token',
        payment_method_id: 'master',
        payment_type_id: 'credit_card',
        installments: 3,
        issuer_id: 'issuer-1',
        payer: { identification: { type: 'CPF', number: '12345678901' } },
      },
    });
    fixture.detectChanges();

    expect(subscriptionServiceMock.createChargePayment).toHaveBeenCalledWith('charge:1', {
      paymentMethod: SubscriptionPaymentMethod.CreditCard,
      cardToken: 'card-token',
      paymentMethodId: 'master',
      paymentTypeId: 'credit_card',
      installments: 3,
      issuerId: 'issuer-1',
      payerCpf: '12345678901',
    });
    expect(unmountMock).toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Pagamento de');
  });

  it('reports an unavailable card payment when the platform public key is empty', async () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.getPaymentBrickConfiguration.mockReturnValue(of({
      publicKey: '',
      chargeId: 'charge:1',
      planName: 'Começar',
      amount: 19.9,
      amountInCents: 1990,
      payerEmail: 'loja@urbeat.com',
      payerFirstName: null,
      payerLastName: null,
      maxInstallments: 12,
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-tab-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    // Sem chave pública o SDK não monta nada: o lojista precisa saber que é uma
    // indisponibilidade do serviço, não um problema de conexão dele.
    expect(brickServiceMock.createPaymentBrick).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Pagamento com cartão indisponível');
    expect(fixture.nativeElement.textContent).toContain('Pague com PIX');
    expect(fixture.nativeElement.textContent).not.toContain('Verifique sua conexão');
    // O aviso de carregamento não pode coexistir com o erro: seria uma contradição na tela.
    expect(fixture.nativeElement.textContent).not.toContain('Carregando o formulário seguro');
  });

  it('shows a live processing status while the card payment is in flight', async () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    // Requisição sem resposta: o Brick já montou (`onReady`), o POST fica em voo.
    const inFlight = new Subject<unknown>();
    subscriptionServiceMock.createChargePayment.mockReturnValue(inFlight.asObservable());

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-tab-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onReady: () => void; onSubmit: (data: MercadoPagoPaymentBrickSubmitData) => Promise<void> };
    };
    options.callbacks.onReady();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Processando pagamento');

    const submitted = options.callbacks.onSubmit({
      selectedPaymentMethod: 'credit_card',
      formData: { token: 'card-token' },
    });
    fixture.detectChanges();

    const status = fixture.nativeElement.querySelector('.brick-status') as HTMLElement | null;
    expect(status).not.toBeNull();
    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.textContent).toContain('Processando pagamento');

    inFlight.next({
      charge: charge({ status: SellerSubscriptionChargeStatus.Paid, statusLabel: 'Pago', isPayable: false }),
      paymentId: 'mp-2',
      status: 'approved',
      statusDetail: 'accredited',
      isSimulated: false,
    });
    inFlight.complete();
    await submitted;
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('Processando pagamento');
  });

  it('keeps the Brick mounted and shows the error when the card payment is rejected', async () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.createChargePayment.mockReturnValue(throwError(() => new HttpErrorResponse({
      status: 400,
      error: { detail: 'O cartão foi recusado pelo emissor.' },
    })));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-tab-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onSubmit: (data: MercadoPagoPaymentBrickSubmitData) => Promise<void> };
    };

    await expect(options.callbacks.onSubmit({
      selectedPaymentMethod: 'credit_card',
      formData: { token: 'card-token' },
    })).rejects.toBeDefined();
    fixture.detectChanges();

    expect(unmountMock).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('O cartão foi recusado pelo emissor.');
  });

  it('shows the server decline reason and keeps the Brick mounted when the card is refused with 200', async () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    // Recusa síncrona do gateway: 200 com a cobrança em `Failed`, sem QR e sem cartão.
    subscriptionServiceMock.createChargePayment.mockReturnValue(of({
      charge: charge({
        status: SellerSubscriptionChargeStatus.Failed,
        statusLabel: 'Pagamento recusado',
        isPayable: true,
      }),
      paymentId: 'mp-3',
      status: 'rejected',
      statusDetail: 'cc_rejected_insufficient_amount',
      isSimulated: false,
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-tab-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onSubmit: (data: MercadoPagoPaymentBrickSubmitData) => Promise<void> };
    };

    // Rejeitar mantém o Brick utilizável: promessa resolvida faria o SDK tratar a recusa
    // como submissão concluída e limpar o formulário.
    await expect(options.callbacks.onSubmit({
      selectedPaymentMethod: 'credit_card',
      formData: { token: 'card-token' },
    })).rejects.toBeDefined();
    fixture.detectChanges();

    expect(unmountMock).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      'Pagamento recusado. O cartão não foi aprovado. Revise os dados ou pague com PIX.',
    );
  });

  it('does not call the backend and explains when the Brick submits without a token', async () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-tab-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onSubmit: (data: MercadoPagoPaymentBrickSubmitData) => Promise<void> };
    };

    await expect(options.callbacks.onSubmit({
      selectedPaymentMethod: 'credit_card',
      formData: {},
    })).rejects.toBeDefined();
    fixture.detectChanges();

    expect(subscriptionServiceMock.createChargePayment).not.toHaveBeenCalled();
    expect(unmountMock).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      'Não foi possível tokenizar o cartão. Revise os dados e tente novamente.',
    );
  });

  it('does not call the backend when the Brick submits without formData', async () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-tab-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onSubmit: (data: MercadoPagoPaymentBrickSubmitData) => Promise<void> };
    };

    // O SDK omite `formData` quando o meio não é cartão; sem o envelope o componente não
    // pode confundir "formulário vazio" com "cartão recusado".
    await expect(options.callbacks.onSubmit({ selectedPaymentMethod: 'credit_card' })).rejects.toBeDefined();
    fixture.detectChanges();

    expect(subscriptionServiceMock.createChargePayment).not.toHaveBeenCalled();
    expect(unmountMock).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Não foi possível ler os dados do cartão.');
  });

  it('does not post a non credit-card selection', async () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-tab-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onSubmit: (data: MercadoPagoPaymentBrickSubmitData) => Promise<void> };
    };

    // O backend recebe `paymentMethod: CreditCard` fixo; um token de débito viraria uma
    // cobrança de cartão de crédito e seria recusada no gateway.
    await expect(options.callbacks.onSubmit({
      selectedPaymentMethod: 'debit_card',
      formData: { token: 'card-token' },
    })).rejects.toBeDefined();
    fixture.detectChanges();

    expect(subscriptionServiceMock.createChargePayment).not.toHaveBeenCalled();
    expect(unmountMock).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Este formulário aceita apenas cartão de crédito.');
  });

  it('shows the server decline reason when the PIX generation returns a failed charge', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.createChargePayment.mockReturnValue(of({
      charge: charge({
        status: SellerSubscriptionChargeStatus.Failed,
        statusLabel: 'Pagamento recusado',
        isPayable: true,
      }),
      paymentId: 'mp-4',
      status: 'rejected',
      statusDetail: 'payer_identification_error',
      isSimulated: false,
    }));

    const fixture = create();
    const cpfInput = fixture.nativeElement.querySelector('#pix-cpf') as HTMLInputElement;
    cpfInput.value = '12345678901';
    cpfInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    buttonByText(fixture, 'Gerar QR Code PIX')!.click();
    fixture.detectChanges();

    // Sem o aviso o lojista concluiria que o QR foi gerado e não veria nada na tela.
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Pagamento recusado. Não foi possível gerar o PIX.');
    expect(fixture.nativeElement.querySelector('#pix-cpf')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps both tab panels in the DOM so each aria-controls resolves', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge(),
      storeBlocked: false,
      regularizationMessage: '',
    }));

    const fixture = create();
    const pixPanel = fixture.nativeElement.querySelector('#payment-panel-pix') as HTMLElement | null;
    const cardPanel = fixture.nativeElement.querySelector('#payment-panel-card') as HTMLElement | null;

    expect(pixPanel).not.toBeNull();
    expect(cardPanel).not.toBeNull();
    expect(pixPanel!.hidden).toBe(false);
    expect(cardPanel!.hidden).toBe(true);

    (fixture.nativeElement.querySelector('#payment-tab-card') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(pixPanel!.hidden).toBe(true);
    expect(cardPanel!.hidden).toBe(false);
  });

  it('shows the QR code instead of the form while a PIX payment is pending', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge({
        status: SellerSubscriptionChargeStatus.Pending,
        statusLabel: 'Aguardando pagamento',
        isPayable: false,
        qrCode: '0002012658',
        qrCodeBase64: 'iVBORw0KGgo=',
      }),
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.getCharge.mockReturnValue(of(charge({
      status: SellerSubscriptionChargeStatus.Pending,
      statusLabel: 'Aguardando pagamento',
      isPayable: false,
      qrCode: '0002012658',
    })));

    const fixture = create();
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('Escaneie o QR Code');
    expect(text).toContain('Já paguei');
    expect(fixture.nativeElement.querySelector('#payment-tab-pix')).toBeNull();
    expect(fixture.nativeElement.querySelector('#payment-tab-card')).toBeNull();
  });

  describe('Cancelar PIX e pagar com cartão', () => {
    function pendingPixCharge(): CurrentSubscriptionCharge {
      return charge({
        status: SellerSubscriptionChargeStatus.Pending,
        statusLabel: 'Aguardando pagamento',
        isPayable: false,
        gatewayPaymentId: 'mp-1',
        qrCode: '0002012658',
        qrCodeBase64: 'iVBORw0KGgo=',
      });
    }

    function subscriptionWithPendingPix(): ReturnType<typeof Object> {
      return {
        hasSubscription: true,
        storeId: 'store-1',
        planId: 'plan-base',
        planName: 'Começar',
        planAmount: 19.9,
        billingPeriod: SubscriptionBillingPeriod.Monthly,
        billingStatus: SellerSubscriptionBillingStatus.Active,
        hasGatewaySubscription: false,
        currentCharge: pendingPixCharge(),
        storeBlocked: false,
        regularizationMessage: '',
      };
    }

    it('asks for an inline confirmation before cancelling anything', () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));

      const fixture = create();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(subscriptionServiceMock.cancelChargePix).not.toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).toContain('Cancelar o PIX em aberto?');
      expect(fixture.nativeElement.textContent).toContain('Manter PIX');
    });

    it('dismisses the confirmation and keeps the QR code alive', () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));

      const fixture = create();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      (buttonByText(fixture, 'Manter PIX') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(subscriptionServiceMock.cancelChargePix).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelector('.pix-qr')).not.toBeNull();
      expect(fixture.nativeElement.textContent).not.toContain('Cancelar o PIX em aberto?');
    });

    it('clears any stale "verificar agora" outcome when the cancel confirmation opens', () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));

      const fixture = create();
      const component = fixture.componentInstance;
      // O "verificar agora" só aparece no painel em análise e o cancelamento só no painel do
      // QR, mas o desfecho é do mesmo `chargeId`: abrir a confirmação não pode deixar o aviso
      // anterior vivo para reaparecer quando o painel voltar.
      component.checkNotice.set('Ainda não identificamos o pagamento.');
      component.checkError.set('Falha ao verificar.');

      component.requestCancelPix();

      expect(component.checkNotice()).toBeNull();
      expect(component.checkError()).toBeNull();
      expect(component.cancelPixConfirmVisible()).toBe(true);
    });

    it('cancels the PIX and drops the seller straight on the card tab', async () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));
      subscriptionServiceMock.cancelChargePix.mockReturnValue(of({
        charge: charge(),
        gatewayChecked: true,
        cancelled: true,
        paymentConfirmed: false,
        notice: 'PIX cancelado. Escolha o cartão de crédito para concluir o pagamento.',
      }));

      const fixture = create();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll('.contract-actions button') as NodeListOf<HTMLButtonElement>;
      (Array.from(buttons).find((button) => button.textContent?.includes('pagar com cartão')) as HTMLButtonElement).click();
      await flush(fixture);

      expect(subscriptionServiceMock.cancelChargePix).toHaveBeenCalledWith('charge:1');
      expect(fixture.nativeElement.textContent).toContain('PIX cancelado');
      expect(fixture.nativeElement.querySelector('#payment-tab-card')?.getAttribute('aria-selected')).toBe('true');
    });

    it('announces a payment that was already confirmed instead of discarding it', () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));
      subscriptionServiceMock.cancelChargePix.mockReturnValue(of({
        charge: charge({
          status: SellerSubscriptionChargeStatus.Paid,
          statusLabel: 'Pago',
          isPayable: false,
          paidAtUtc: '2026-12-01T12:00:00Z',
        }),
        gatewayChecked: true,
        cancelled: false,
        paymentConfirmed: true,
        notice: 'Pagamento confirmado. Sua assinatura está em dia.',
      }));

      const fixture = create();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      subscriptionServiceMock.getMySubscription.mockClear();
      const buttons = fixture.nativeElement.querySelectorAll('.contract-actions button') as NodeListOf<HTMLButtonElement>;
      (Array.from(buttons).find((button) => button.textContent?.includes('pagar com cartão')) as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('Pagamento confirmado.');
      expect(subscriptionServiceMock.getMySubscription).toHaveBeenCalled();
    });

    it('shows the server notice and stays on the PIX when the cancel does not go through', () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));
      subscriptionServiceMock.cancelChargePix.mockReturnValue(of({
        charge: pendingPixCharge(),
        gatewayChecked: true,
        cancelled: false,
        paymentConfirmed: false,
        notice: 'O Mercado Pago ainda está processando o cancelamento.',
      }));

      const fixture = create();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll('.contract-actions button') as NodeListOf<HTMLButtonElement>;
      (Array.from(buttons).find((button) => button.textContent?.includes('pagar com cartão')) as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('ainda está processando o cancelamento');
      expect(fixture.nativeElement.querySelector('.pix-qr')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('#payment-tab-card')).toBeNull();
    });

    it('surfaces the gateway refusal as a real error', () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));
      subscriptionServiceMock.cancelChargePix.mockReturnValue(
        throwError(() => new HttpErrorResponse({
          status: 409,
          error: { error: 'O Mercado Pago não permitiu cancelar este PIX agora. Tente novamente em instantes.' },
        })),
      );

      const fixture = create();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll('.contract-actions button') as NodeListOf<HTMLButtonElement>;
      (Array.from(buttons).find((button) => button.textContent?.includes('pagar com cartão')) as HTMLButtonElement).click();
      fixture.detectChanges();

      const alert = fixture.nativeElement.querySelector('.field-error[role="alert"]') as HTMLElement | null;
      expect(alert?.textContent).toContain('não permitiu cancelar este PIX');
      expect(fixture.nativeElement.querySelector('.pix-qr')).not.toBeNull();
    });

    it('reads the server detail from a problem+json refusal', () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));
      subscriptionServiceMock.cancelChargePix.mockReturnValue(
        throwError(() => new HttpErrorResponse({
          status: 409,
          error: {
            type: 'https://httpstatuses.com/409',
            title: 'Conflict',
            status: 409,
            detail: 'Este pagamento está em análise e não pode ser cancelado; aguarde a confirmação do Mercado Pago.',
          },
        })),
      );

      const fixture = create();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll('.contract-actions button') as NodeListOf<HTMLButtonElement>;
      (Array.from(buttons).find((button) => button.textContent?.includes('pagar com cartão')) as HTMLButtonElement).click();
      fixture.detectChanges();

      const alert = fixture.nativeElement.querySelector('.field-error[role="alert"]') as HTMLElement | null;
      expect(alert?.textContent).toContain('Este pagamento está em análise e não pode ser cancelado');
    });

    it('shows the backend detail on a 502 instead of the generic gateway copy', () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));
      subscriptionServiceMock.cancelChargePix.mockReturnValue(
        throwError(() => new HttpErrorResponse({
          status: 502,
          error: {
            type: 'https://httpstatuses.com/502',
            title: 'Bad Gateway',
            status: 502,
            detail: 'Não foi possível cancelar o PIX no Mercado Pago agora. Tente novamente em instantes.',
          },
        })),
      );

      const fixture = create();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll('.contract-actions button') as NodeListOf<HTMLButtonElement>;
      (Array.from(buttons).find((button) => button.textContent?.includes('pagar com cartão')) as HTMLButtonElement).click();
      fixture.detectChanges();

      const alert = fixture.nativeElement.querySelector('.field-error[role="alert"]') as HTMLElement | null;
      expect(alert?.textContent).toContain('Não foi possível cancelar o PIX no Mercado Pago agora');
      expect(alert?.textContent).not.toContain('não respondeu');
    });

    it('marks the confirmation busy and blocks a second cancel request', () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));
      const cancel$ = new Subject<{
        charge: CurrentSubscriptionCharge;
        gatewayChecked: boolean;
        cancelled: boolean;
        paymentConfirmed: boolean;
        notice: string | null;
      }>();
      subscriptionServiceMock.cancelChargePix.mockReturnValue(cancel$);

      const fixture = create();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll('.contract-actions button') as NodeListOf<HTMLButtonElement>;
      const confirmButton = Array.from(buttons).find(
        (button) => button.textContent?.includes('pagar com cartão'),
      ) as HTMLButtonElement;
      confirmButton.click();
      fixture.detectChanges();

      expect(confirmButton.disabled).toBe(true);
      expect(confirmButton.getAttribute('aria-busy')).toBe('true');
      expect(confirmButton.textContent).toContain('Cancelando');

      confirmButton.click();
      expect(subscriptionServiceMock.cancelChargePix).toHaveBeenCalledTimes(1);

      cancel$.next({
        charge: charge(),
        gatewayChecked: true,
        cancelled: true,
        paymentConfirmed: false,
        notice: 'PIX cancelado.',
      });
      cancel$.complete();
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('PIX cancelado.');
    });
  });

  it('marks a paid charge as settled without offering a new payment', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge({
        status: SellerSubscriptionChargeStatus.Paid,
        statusLabel: 'Pago',
        isPayable: false,
        paidAtUtc: '2026-11-20T13:00:00Z',
      }),
      storeBlocked: false,
      regularizationMessage: '',
    }));

    const fixture = create();
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('já foi paga');
    expect(fixture.nativeElement.querySelector('#payment-tab-pix')).toBeNull();
  });

  it('does not offer plan administration or a switch when there is only one active plan', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      planLevel: 0,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      storeBlocked: false,
      regularizationMessage: '',
    }));

    const fixture = create();
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('único plano ativo');
    expect(fixture.nativeElement.querySelectorAll('.plan-radio')).toHaveLength(0);
    expect(text).not.toContain('Solicitar upgrade');
    expect(text).not.toContain('Editar plano');
    expect(text).not.toContain('Desativar');
  });

  it('offers only superior plans when more than one plan is active', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      planLevel: 0,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.listPlans.mockReturnValue(of([BASE_PLAN, GROWTH_PLAN, PREMIUM_PLAN]));

    const fixture = create();
    const text = fixture.nativeElement.textContent as string;
    const planNames = Array.from(fixture.nativeElement.querySelectorAll('.plan-name') as NodeListOf<HTMLElement>)
      .map((element) => element.textContent?.trim());

    expect(fixture.nativeElement.querySelectorAll('.plan-radio')).toHaveLength(2);
    expect(planNames).toEqual(['Crescer', 'Profissional']);
    expect(text).toContain('somente upgrade');
  });

  it('offers no upgrade when the seller is already at the highest level', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-premium',
      planName: 'Profissional',
      planAmount: 79.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      planLevel: 2,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.listPlans.mockReturnValue(of([BASE_PLAN, GROWTH_PLAN, PREMIUM_PLAN]));

    const fixture = create();
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('nível mais alto');
    expect(text).not.toContain('Solicitar upgrade');
    expect(fixture.nativeElement.querySelectorAll('.plan-radio')).toHaveLength(0);
  });

  it('selects a superior plan and its annual period before confirming', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      planLevel: 0,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.listPlans.mockReturnValue(of([BASE_PLAN, GROWTH_PLAN]));
    subscriptionServiceMock.contract.mockReturnValue(of({
      subscriptionId: 'sub-1',
      storeId: 'store-1',
      sellerUserId: 'seller-1',
      planName: 'Crescer',
      planDescription: '',
      planAmount: 407,
      billingPeriod: SubscriptionBillingPeriod.Annual,
      status: SellerSubscriptionBillingStatus.Active,
      startDateUtc: '2026-11-18T00:00:00Z',
      trialEndsAtUtc: null,
      nextBillingDateUtc: '2026-11-18T00:00:00Z',
      awaitingGateway: true,
    }));

    const fixture = create();
    const growthRadio = fixture.nativeElement.querySelector('input[name="subscription-plan"]') as HTMLInputElement;
    growthRadio.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    const periodRadios = fixture.nativeElement.querySelectorAll('input[name="period-plan-growth"]') as NodeListOf<HTMLInputElement>;
    expect(periodRadios).toHaveLength(2);
    periodRadios[1].dispatchEvent(new Event('change'));
    fixture.detectChanges();

    buttonByText(fixture, 'Solicitar upgrade')!.click();
    fixture.detectChanges();

    expect(subscriptionServiceMock.contract).not.toHaveBeenCalled();
    buttonByText(fixture, 'Confirmar')!.click();
    fixture.detectChanges();

    expect(subscriptionServiceMock.contract).toHaveBeenCalledWith({
      storeId: 'store-1',
      planId: 'plan-growth',
      billingPeriod: SubscriptionBillingPeriod.Annual,
    });
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Crescer ativado no período anual');
    expect(text).toContain('disponível para pagamento abaixo');
    expect(text).not.toContain('integração de gateway');
  });

  it('renders the charge history with the gateway status labels', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.listMyCharges.mockReturnValue(of([
      {
        gatewayChargeId: 'charge:1',
        gatewayStatus: 'awaiting_gateway',
        billingStatus: SellerSubscriptionBillingStatus.Active,
        dueDateUtc: '2026-12-03T00:00:00Z',
        billingPeriodStartUtc: '2026-12-03T00:00:00Z',
        billingPeriodEndUtc: '2027-01-03T00:00:00Z',
        amount: 19.9,
      },
      {
        gatewayChargeId: 'charge:2',
        gatewayStatus: 'approved',
        billingStatus: SellerSubscriptionBillingStatus.Active,
        dueDateUtc: '2026-11-03T00:00:00Z',
        amount: 19.9,
        paidAtUtc: '2026-11-02T12:00:00Z',
      },
    ]));

    const fixture = create();
    const badges = Array.from(fixture.nativeElement.querySelectorAll('.table tbody .seller-status-badge') as NodeListOf<HTMLElement>)
      .map((element) => element.textContent?.trim());

    expect(badges).toHaveLength(2);
    expect(badges[0]).toBe('Aguardando pagamento');
    expect(badges[1]).toContain('Pago em');
    const text = fixture.nativeElement.textContent as string;
    expect(text).not.toContain('Boleto');
    expect(text).not.toContain('Regularização em breve');
  });

  it('renders overdue and blocked states with the payment panel and support action', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      billingStatus: SellerSubscriptionBillingStatus.Blocked,
      hasGatewaySubscription: false,
      currentCharge: charge({ status: SellerSubscriptionChargeStatus.AwaitingGateway }),
      storeBlocked: true,
      regularizationMessage: 'Regularize sua mensalidade para reabrir a loja.',
    }));

    const fixture = create();
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('Loja bloqueada');
    expect(text).toContain('Falar com o suporte');
    expect(text).toContain('Pagar mensalidade');
    expect(text).toContain('PIX');
  });

  it('reloads authoritative state when the upgrade is rejected', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(of({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      planLevel: 0,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      storeBlocked: false,
      regularizationMessage: '',
    }));
    subscriptionServiceMock.listPlans.mockReturnValue(of([BASE_PLAN, GROWTH_PLAN]));
    subscriptionServiceMock.contract.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409 })));

    const fixture = create();
    const growthRadio = fixture.nativeElement.querySelector('.plan-radio') as HTMLInputElement;
    growthRadio.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    buttonByText(fixture, 'Solicitar upgrade')!.click();
    fixture.detectChanges();

    buttonByText(fixture, 'Confirmar')!.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Downgrade não é permitido');
    expect(subscriptionServiceMock.getMySubscription).toHaveBeenCalledTimes(2);
  });

  it('shows retry state when subscription data fails to load', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(throwError(() => new Error('network')));

    const fixture = create();

    expect(fixture.nativeElement.textContent).toContain('Não foi possível carregar a mensalidade');
    expect(fixture.nativeElement.querySelector('.seller-state-card.is-error button').textContent).toContain('Tentar novamente');
  });
});
