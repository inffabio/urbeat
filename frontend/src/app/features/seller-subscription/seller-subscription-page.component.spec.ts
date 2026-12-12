import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { MercadoPagoBrickService } from '../../core/services/mercadopago-brick.service';
import type { MercadoPagoCardFormData } from '../../core/services/mercadopago-sdk.types';
import { SubscriptionService } from '../../core/services/subscription.service';
import { formatSaoPauloDate, formatSaoPauloDateTime } from '../../core/utils/sao-paulo-date.helper';
import {
  CurrentSubscriptionCharge,
  SellerDueDayUpdateOutcome,
  SellerSubscriptionBillingStatus,
  SellerSubscriptionChargeHistoryItem,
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
    isSandbox: false,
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
    updateDueDay: jest.Mock;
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
        isSandbox: false,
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
      updateDueDay: jest.fn(),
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

  /**
   * Assentar microtasks sem `whenStable`: com o PIX pendente o polling (`timer`) nunca fica
   * estável, então quem abre o QR usa só um tick e um `detectChanges`.
   */
  async function settle(fixture: ReturnType<typeof create>): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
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

    // A página oferece dois cartões de método; nada de formulário sempre visível.
    expect(fixture.nativeElement.querySelector('#payment-method-pix')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#payment-method-card')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#payment-tab-pix')).toBeNull();
    expect(fixture.nativeElement.querySelector('#payment-tab-card')).toBeNull();
    expect(fixture.nativeElement.querySelector('#pix-cpf')).toBeNull();
    expect(text).not.toContain('CPF do titular');
    expect(text).not.toContain('Boleto');
    expect(text).not.toContain('integração de gateway');
  });

  it('opens the PIX payment inline without a modal shell', async () => {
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
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    await flush(fixture);

    expect(fixture.nativeElement.querySelector('.urbeat-modal')).toBeNull();
    expect(fixture.nativeElement.querySelector('.payment-method-content')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Pagar com PIX');
    expect(fixture.nativeElement.querySelector('#pix-dialog-title')).not.toBeNull();
    // Sem QR ainda: o CPF aparece no painel PIX sem modal.
    expect(fixture.nativeElement.querySelector('#pix-cpf')).not.toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('switches the inline payment panel between PIX and card', async () => {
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
    const pixMethod = fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement;
    const cardMethod = fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement;

    pixMethod.click();
    await flush(fixture);
    expect(fixture.nativeElement.querySelector('#pix-cpf')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.urbeat-modal')).toBeNull();

    cardMethod.click();
    await flush(fixture);
    expect(fixture.nativeElement.querySelector('#pix-cpf')).toBeNull();
    expect(fixture.nativeElement.querySelector('#mp-subscription-payment-brick')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.urbeat-modal')).toBeNull();
  });

  it('warns that no real money is charged when the charge belongs to the sandbox environment', () => {
    const snapshot = (overrides: { isSandbox: boolean }) => ({
      hasSubscription: true,
      storeId: 'store-1',
      planId: 'plan-base',
      planName: 'Começar',
      planAmount: 19.9,
      billingPeriod: SubscriptionBillingPeriod.Monthly,
      planLevel: 0,
      billingStatus: SellerSubscriptionBillingStatus.Active,
      hasGatewaySubscription: false,
      currentCharge: charge({ isSandbox: overrides.isSandbox }),
      storeBlocked: false,
      regularizationMessage: '',
    });

    subscriptionServiceMock.getMySubscription.mockReturnValue(of(snapshot({ isSandbox: true })));
    const sandboxFixture = create();
    expect(sandboxFixture.nativeElement.textContent).toContain('AMBIENTE DE TESTE — nenhuma cobrança real será feita.');

    subscriptionServiceMock.getMySubscription.mockReturnValue(of(snapshot({ isSandbox: false })));
    const productionFixture = create();
    expect(productionFixture.nativeElement.textContent).not.toContain('AMBIENTE DE TESTE');
  });

  it('switches between inline PIX and card panels with only one Brick container', async () => {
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
    const pixMethod = fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement;
    const cardMethod = fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement;

    expect(pixMethod.getAttribute('aria-haspopup')).toBeNull();
    expect(cardMethod.getAttribute('aria-haspopup')).toBeNull();

    pixMethod.click();
    await flush(fixture);
    expect(fixture.nativeElement.querySelectorAll('.payment-method-content')).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('#pix-dialog-title')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#card-dialog-title')).toBeNull();
    expect(fixture.nativeElement.querySelector('#mp-subscription-payment-brick')).toBeNull();

    cardMethod.click();
    await flush(fixture);
    expect(fixture.nativeElement.querySelectorAll('.payment-method-content')).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('#pix-dialog-title')).toBeNull();
    expect(fixture.nativeElement.querySelector('#card-dialog-title')).not.toBeNull();
    expect(fixture.nativeElement.querySelectorAll('#mp-subscription-payment-brick')).toHaveLength(1);
    expect(brickServiceMock.createPaymentBrick).toHaveBeenCalledTimes(1);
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
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    fixture.detectChanges();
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
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    fixture.detectChanges();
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
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    fixture.detectChanges();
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
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    fixture.detectChanges();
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
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    fixture.detectChanges();
    (buttonByText(fixture, 'Verificar agora') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('O Mercado Pago recusou a consulta deste pagamento.');
  });

  it('keeps the inline PIX panel selected while the QR code is being generated', () => {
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
    // Sem resposta: a geração do PIX fica em voo.
    subscriptionServiceMock.createChargePayment.mockReturnValue(new Subject<unknown>().asObservable());

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    fixture.detectChanges();

    const cpfInput = fixture.nativeElement.querySelector('#pix-cpf') as HTMLInputElement;
    cpfInput.value = '12345678901';
    cpfInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    buttonByText(fixture, 'Gerar QR Code PIX')!.click();
    fixture.detectChanges();

    // A escolha do método permanece visível e bloqueada até a resposta do servidor,
    // evitando que a jornada PIX seja trocada enquanto o QR é gerado.
    expect(fixture.nativeElement.querySelectorAll('.payment-method-content')).toHaveLength(1);
    expect((fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).disabled).toBe(true);
    expect((fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).disabled).toBe(true);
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
      isSandbox: false,
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    fixture.detectChanges();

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
    expect(text).toContain('aponte a câmera');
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
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    fixture.detectChanges();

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
      isSandbox: false,
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    expect(subscriptionServiceMock.getPaymentBrickConfiguration).toHaveBeenCalledWith('charge:1');
    expect(brickServiceMock.createPaymentBrick).toHaveBeenCalledTimes(1);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      brick: 'cardPayment';
      publicKey: string;
      containerId: string;
      amount: number;
      payerEmail?: string;
      maxInstallments?: number;
      callbacks: { onSubmit: (card: MercadoPagoCardFormData) => Promise<void> };
    };
    // O diálogo do cartão monta o Brick dedicado, já travado no crédito: não existe
    // seletor de meio de pagamento dentro do formulário.
    expect(options.brick).toBe('cardPayment');
    expect(options.publicKey).toBe('public-key');
    expect(options.containerId).toBe('mp-subscription-payment-brick');
    expect(options.amount).toBe(19.9);
    expect(options.payerEmail).toBe('loja@urbeat.com');
    expect(options.maxInstallments).toBe(12);

    await options.callbacks.onSubmit({
      token: 'card-token',
      payment_method_id: 'master',
      payment_type_id: 'credit_card',
      installments: 3,
      issuer_id: 'issuer-1',
      payer: { identification: { type: 'CPF', number: '12345678901' } },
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
    expect(fixture.nativeElement.querySelector('.urbeat-modal')).toBeNull();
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
      isSandbox: false,
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).click();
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
    (fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onReady: () => void; onSubmit: (card: MercadoPagoCardFormData) => Promise<void> };
    };
    options.callbacks.onReady();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Processando pagamento');

    const submitted = options.callbacks.onSubmit({ token: 'card-token' });
    fixture.detectChanges();

    const status = fixture.nativeElement.querySelector('.brick-status') as HTMLElement | null;
    expect(status).not.toBeNull();
    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.textContent).toContain('Processando pagamento');

    // A escolha do método permanece bloqueada até a resposta do servidor,
    // evitando desmontar o Brick no meio do processamento.
    expect(fixture.nativeElement.querySelectorAll('.payment-method-content')).toHaveLength(1);
    expect((fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).disabled).toBe(true);
    expect((fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).disabled).toBe(true);

    inFlight.next({
      charge: charge({ status: SellerSubscriptionChargeStatus.Paid, statusLabel: 'Pago', isPayable: false }),
      paymentId: 'mp-2',
      status: 'approved',
      statusDetail: 'accredited',
      isSimulated: false,
      isSandbox: false,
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
    (fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onSubmit: (card: MercadoPagoCardFormData) => Promise<void> };
    };

    await expect(options.callbacks.onSubmit({ token: 'card-token' })).rejects.toBeDefined();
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
        isSandbox: false,
      }),
      paymentId: 'mp-3',
      status: 'rejected',
      statusDetail: 'cc_rejected_insufficient_amount',
      isSimulated: false,
      isSandbox: false,
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onSubmit: (card: MercadoPagoCardFormData) => Promise<void> };
    };

    // Rejeitar mantém o Brick utilizável: promessa resolvida faria o SDK tratar a recusa
    // como submissão concluída e limpar o formulário.
    await expect(options.callbacks.onSubmit({ token: 'card-token' })).rejects.toBeDefined();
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
    (fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onSubmit: (card: MercadoPagoCardFormData) => Promise<void> };
    };

    await expect(options.callbacks.onSubmit({})).rejects.toBeDefined();
    fixture.detectChanges();

    expect(subscriptionServiceMock.createChargePayment).not.toHaveBeenCalled();
    expect(unmountMock).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      'Não foi possível tokenizar o cartão. Revise os dados e tente novamente.',
    );
  });

  it('does not call the backend when the Brick submits without a card payload', async () => {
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
    (fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onSubmit: (card?: MercadoPagoCardFormData) => Promise<void> };
    };

    // O contrato do SDK declara o payload, mas o formulário de terceiro roda em runtime:
    // um submit sem objeto não pode virar requisição nem derrubar a tela.
    await expect(options.callbacks.onSubmit()).rejects.toBeDefined();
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
    (fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);

    const options = brickServiceMock.createPaymentBrick.mock.calls[0][0] as {
      callbacks: { onSubmit: (card: MercadoPagoCardFormData) => Promise<void> };
    };

    // O backend recebe `paymentMethod: CreditCard` fixo; um token de débito viraria uma
    // cobrança de cartão de crédito e seria recusada no gateway.
    await expect(options.callbacks.onSubmit({
      token: 'card-token',
      payment_type_id: 'debit_card',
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
        isSandbox: false,
      }),
      paymentId: 'mp-4',
      status: 'rejected',
      statusDetail: 'payer_identification_error',
      isSimulated: false,
      isSandbox: false,
    }));

    const fixture = create();
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    fixture.detectChanges();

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

  it('keeps one inline payment panel and unmounts the Brick when switching methods', async () => {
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
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    await flush(fixture);

    expect(fixture.nativeElement.querySelectorAll('.payment-method-content')).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('#mp-subscription-payment-brick')).toBeNull();

    (fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).click();
    await flush(fixture);

    expect(fixture.nativeElement.querySelectorAll('.payment-method-content')).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('#mp-subscription-payment-brick')).not.toBeNull();

    // Alternar de método desmonta o Brick antes de retirar seu container.
    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    await flush(fixture);

    expect(fixture.nativeElement.querySelector('#mp-subscription-payment-brick')).toBeNull();
    expect(unmountMock).toHaveBeenCalledTimes(1);

    // Voltar ao cartão cria uma instância nova no único container inline.
    (fixture.nativeElement.querySelector('#payment-method-card') as HTMLButtonElement).click();
    await flush(fixture);

    expect(fixture.nativeElement.querySelector('#mp-subscription-payment-brick')).not.toBeNull();
    expect(brickServiceMock.createPaymentBrick).toHaveBeenCalledTimes(2);

    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    await flush(fixture);

    expect(unmountMock).toHaveBeenCalledTimes(2);
  });

  it('opens the generated QR code instead of the CPF form while a PIX payment is pending', async () => {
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
    // Fora do diálogo, a página sinaliza que o PIX já existe e pede para abri-lo.
    expect(fixture.nativeElement.textContent).toContain('PIX gerado. Abra o PIX para acompanhar a confirmação');

    (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('#pix-cpf')).toBeNull();
    expect(fixture.nativeElement.querySelector('.pix-qr')).not.toBeNull();
    expect((fixture.nativeElement.querySelector('#pix-code-copy') as HTMLTextAreaElement).value).toBe('0002012658');
    expect(fixture.nativeElement.textContent).toContain('Já paguei, verificar agora');
    expect(fixture.nativeElement.textContent).toContain('PIX copia e cola');
  });

  it('greens the PIX copy hint only when the code was actually copied', async () => {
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
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });

    try {
      const fixture = create();
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();

      // Sem Clipboard API o desfecho é uma instrução neutra, não uma confirmação de sucesso.
      (buttonByText(fixture, 'Copiar código PIX') as HTMLButtonElement).click();
      await settle(fixture);
      const hint = fixture.nativeElement.querySelector('#pix-code-hint') as HTMLElement;
      expect(hint.textContent).toContain('Selecione o código e copie manualmente.');
      expect(hint.classList.contains('is-positive')).toBe(false);

      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: jest.fn().mockResolvedValue(undefined) },
      });
      (buttonByText(fixture, 'Copiar código PIX') as HTMLButtonElement).click();
      await settle(fixture);
      expect(hint.textContent).toContain('Código PIX copiado.');
      expect(hint.classList.contains('is-positive')).toBe(true);
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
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
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(subscriptionServiceMock.cancelChargePix).not.toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).toContain('Cancelar o PIX em aberto?');
      expect(fixture.nativeElement.textContent).toContain('Manter PIX');
    });

    it('dismisses the confirmation and keeps the QR code alive', () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));

      const fixture = create();
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();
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

    it('cancels the PIX and opens the inline card payment panel', async () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));
      subscriptionServiceMock.cancelChargePix.mockReturnValue(of({
        charge: charge(),
        gatewayChecked: true,
        cancelled: true,
        paymentConfirmed: false,
        notice: 'PIX cancelado. Escolha o cartão de crédito para concluir o pagamento.',
      }));

      const fixture = create();
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll('.contract-actions button') as NodeListOf<HTMLButtonElement>;
      (Array.from(buttons).find((button) => button.textContent?.includes('pagar com cartão')) as HTMLButtonElement).click();
      await flush(fixture);

      expect(subscriptionServiceMock.cancelChargePix).toHaveBeenCalledWith('charge:1');
      expect(fixture.nativeElement.textContent).toContain('PIX cancelado');
      // O cancelamento confirmado é o único desfecho que recebe o verde de sucesso.
      expect((fixture.nativeElement.querySelector('.pix-hint.is-positive') as HTMLElement | null)?.textContent)
        .toContain('PIX cancelado');
      expect(fixture.nativeElement.querySelector('#pix-dialog-title')).toBeNull();
      expect(fixture.nativeElement.querySelector('#card-dialog-title')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('#mp-subscription-payment-brick')).not.toBeNull();
      expect(brickServiceMock.createPaymentBrick).toHaveBeenCalledTimes(1);
    });

    it('keeps the cancel notice neutral while the gateway is still processing', async () => {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(subscriptionWithPendingPix()));
      subscriptionServiceMock.getCharge.mockReturnValue(of(pendingPixCharge()));
      subscriptionServiceMock.cancelChargePix.mockReturnValue(of({
        charge: pendingPixCharge(),
        gatewayChecked: true,
        cancelled: false,
        paymentConfirmed: false,
        notice: 'O Mercado Pago ainda está processando o cancelamento. A tela é atualizada sozinha.',
      }));

      const fixture = create();
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll('.contract-actions button') as NodeListOf<HTMLButtonElement>;
      (Array.from(buttons).find((button) => button.textContent?.includes('pagar com cartão')) as HTMLButtonElement).click();
      await settle(fixture);

      const hint = Array.from(fixture.nativeElement.querySelectorAll('.pix-hint') as NodeListOf<HTMLElement>)
        .find((element) => element.textContent?.includes('ainda está processando')) as HTMLElement | undefined;
      expect(hint).toBeDefined();
      expect(hint!.classList.contains('is-positive')).toBe(false);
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
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();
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
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();
      (buttonByText(fixture, 'Cancelar PIX e pagar com cartão') as HTMLButtonElement).click();
      fixture.detectChanges();
      const buttons = fixture.nativeElement.querySelectorAll('.contract-actions button') as NodeListOf<HTMLButtonElement>;
      (Array.from(buttons).find((button) => button.textContent?.includes('pagar com cartão')) as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('ainda está processando o cancelamento');
      expect(fixture.nativeElement.querySelector('.pix-qr')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('#card-dialog-title')).toBeNull();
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
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();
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
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();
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
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();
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
      (fixture.nativeElement.querySelector('#payment-method-pix') as HTMLButtonElement).click();
      fixture.detectChanges();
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
    expect(fixture.nativeElement.querySelector('#payment-method-pix')).toBeNull();
    expect(fixture.nativeElement.querySelector('#payment-method-card')).toBeNull();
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
    expect((fixture.nativeElement.querySelector('.charges-range') as HTMLElement).textContent?.trim())
      .toBe('Mostrando 1 a 2 de 2');
    expect(fixture.nativeElement.querySelector('#charges-prev')).toBeNull();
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

  it('explains the pending payment when the upgrade is blocked by a payment in progress', () => {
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
    subscriptionServiceMock.contract.mockReturnValue(throwError(() => new HttpErrorResponse({
      status: 409,
      error: {
        type: 'https://httpstatuses.com/409',
        title: 'Conflict',
        status: 409,
        detail: 'There is a payment in progress for the current plan.',
        code: 'subscription_payment_in_progress',
      },
    })));

    const fixture = create();
    const growthRadio = fixture.nativeElement.querySelector('.plan-radio') as HTMLInputElement;
    growthRadio.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    buttonByText(fixture, 'Solicitar upgrade')!.click();
    fixture.detectChanges();

    buttonByText(fixture, 'Confirmar')!.click();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('pagamento em andamento');
    expect(text).toContain('Cancele o PIX em aberto');
    expect(text).toContain('aguarde a análise do Mercado Pago');
    expect(text).not.toContain('A troca é somente para um plano de nível superior.');
  });

  it('shows retry state when subscription data fails to load', () => {
    subscriptionServiceMock.getMySubscription.mockReturnValue(throwError(() => new Error('network')));

    const fixture = create();

    expect(fixture.nativeElement.textContent).toContain('Não foi possível carregar a mensalidade');
    expect(fixture.nativeElement.querySelector('.seller-state-card.is-error button').textContent).toContain('Tentar novamente');
  });

  describe('Paginação do histórico de cobranças', () => {
    function historyItems(count: number): SellerSubscriptionChargeHistoryItem[] {
      return Array.from({ length: count }, (_, index) => ({
        gatewayChargeId: `charge:${count - index}`,
        gatewayStatus: 'approved',
        billingStatus: SellerSubscriptionBillingStatus.Active,
        dueDateUtc: '2026-11-03T00:00:00Z',
        amount: 19.9,
        paidAtUtc: '2026-11-02T12:00:00Z',
      }));
    }

    function openWithHistory(items: SellerSubscriptionChargeHistoryItem[]) {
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
      subscriptionServiceMock.listMyCharges.mockReturnValue(of(items));
      return create();
    }

    function rows(fixture: ReturnType<typeof create>): NodeListOf<HTMLTableRowElement> {
      return fixture.nativeElement.querySelectorAll('table tbody tr') as NodeListOf<HTMLTableRowElement>;
    }

    function rangeLabel(fixture: ReturnType<typeof create>): string | undefined {
      return (fixture.nativeElement.querySelector('.charges-range') as HTMLElement | null)?.textContent?.trim();
    }

    function pageLabel(fixture: ReturnType<typeof create>): string | undefined {
      return (fixture.nativeElement.querySelector('.charges-page') as HTMLElement | null)?.textContent?.trim();
    }

    it('shows 15 rows per page and moves through the history', () => {
      const fixture = openWithHistory(historyItems(43));

      expect(rows(fixture)).toHaveLength(15);
      expect(rangeLabel(fixture)).toBe('Mostrando 1 a 15 de 43');
      expect(pageLabel(fixture)).toBe('Página 1 de 3');

      (fixture.nativeElement.querySelector('#charges-next') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(rows(fixture)).toHaveLength(15);
      expect(rangeLabel(fixture)).toBe('Mostrando 16 a 30 de 43');
      expect(pageLabel(fixture)).toBe('Página 2 de 3');

      (fixture.nativeElement.querySelector('#charges-next') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(rows(fixture)).toHaveLength(13);
      expect(rangeLabel(fixture)).toBe('Mostrando 31 a 43 de 43');
      expect(pageLabel(fixture)).toBe('Página 3 de 3');
    });

    it('disables the pager at both ends of the history', () => {
      const fixture = openWithHistory(historyItems(43));

      expect((fixture.nativeElement.querySelector('#charges-prev') as HTMLButtonElement).disabled).toBe(true);
      expect((fixture.nativeElement.querySelector('#charges-next') as HTMLButtonElement).disabled).toBe(false);

      (fixture.nativeElement.querySelector('#charges-next') as HTMLButtonElement).click();
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('#charges-next') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect((fixture.nativeElement.querySelector('#charges-prev') as HTMLButtonElement).disabled).toBe(false);
      expect((fixture.nativeElement.querySelector('#charges-next') as HTMLButtonElement).disabled).toBe(true);

      (fixture.nativeElement.querySelector('#charges-prev') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(pageLabel(fixture)).toBe('Página 2 de 3');
    });

    it('returns to the first page when the seller refreshes explicitly', () => {
      const fixture = openWithHistory(historyItems(43));

      (fixture.nativeElement.querySelector('#charges-next') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(pageLabel(fixture)).toBe('Página 2 de 3');

      (fixture.nativeElement.querySelector('.top-actions button') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(rangeLabel(fixture)).toBe('Mostrando 1 a 15 de 43');
      expect(pageLabel(fixture)).toBe('Página 1 de 3');
    });

    it('clamps the page when a background reload returns fewer charges', () => {
      const fixture = openWithHistory(historyItems(43));

      (fixture.nativeElement.querySelector('#charges-next') as HTMLButtonElement).click();
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('#charges-next') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(pageLabel(fixture)).toBe('Página 3 de 3');

      subscriptionServiceMock.listMyCharges.mockReturnValue(of(historyItems(20)));
      fixture.componentInstance.load();
      fixture.detectChanges();

      expect(rangeLabel(fixture)).toBe('Mostrando 16 a 20 de 20');
      expect(pageLabel(fixture)).toBe('Página 2 de 2');
      expect(rows(fixture)).toHaveLength(5);
    });

    it('hides the pager when there is no charge history', () => {
      const fixture = openWithHistory([]);

      expect(fixture.nativeElement.textContent).toContain('Nenhuma cobrança registrada ainda.');
      expect(fixture.nativeElement.querySelector('.charges-footer')).toBeNull();
      expect(fixture.nativeElement.querySelector('#charges-prev')).toBeNull();
      expect(fixture.nativeElement.querySelector('#charges-next')).toBeNull();
    });
  });

  describe('Dia de vencimento preferencial', () => {
    function snapshot(preferredDueDay: number | null) {
      return {
        hasSubscription: true,
        storeId: 'store-1',
        planId: 'plan-base',
        planName: 'Começar',
        planAmount: 19.9,
        billingPeriod: SubscriptionBillingPeriod.Monthly,
        billingStatus: SellerSubscriptionBillingStatus.Active,
        hasGatewaySubscription: false,
        currentCharge: charge(),
        preferredDueDay,
        storeBlocked: false,
        regularizationMessage: '',
      };
    }

    function open(preferredDueDay: number | null = null) {
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(snapshot(preferredDueDay)));
      return create();
    }

    function byId<T extends Element>(fixture: ReturnType<typeof create>, id: string): T | null {
      return fixture.nativeElement.querySelector(`#${id}`) as T | null;
    }

    function chooseDay(fixture: ReturnType<typeof create>, day: number): void {
      const select = byId<HTMLSelectElement>(fixture, 'due-day-select')!;
      select.value = String(day);
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    }

    it('shows the saved due day and offers every day from 1 to 28', () => {
      const fixture = open(10);
      const select = byId<HTMLSelectElement>(fixture, 'due-day-select')!;

      expect(fixture.nativeElement.textContent).toContain('Dia de vencimento preferencial');
      expect(select.value).toBe('10');
      expect(select.options).toHaveLength(28);
      expect(select.options[0].textContent?.trim()).toBe('Dia 1');
      expect(select.options[27].textContent?.trim()).toBe('Dia 28');
    });

    it('requires a chosen day before saving', () => {
      const fixture = open(null);

      expect((byId<HTMLButtonElement>(fixture, 'due-day-save') as HTMLButtonElement).disabled).toBe(true);
    });

    it('saves the chosen day and reports the open charge moving with it', async () => {
      subscriptionServiceMock.updateDueDay.mockReturnValue(of({
        outcome: SellerDueDayUpdateOutcome.Updated,
        preferredDueDay: 15,
        movedChargeId: 'charge:1',
        previousDueDateUtc: '2026-12-03T00:00:00Z',
        dueDateUtc: '2026-12-15T00:00:00Z',
        chargeMoved: true,
      }));
      const fixture = open(10);
      // O servidor passa a devolver o novo dia: a tela recarrega o estado autoritativo.
      subscriptionServiceMock.getMySubscription.mockReturnValue(of(snapshot(15)));

      chooseDay(fixture, 15);
      (byId<HTMLButtonElement>(fixture, 'due-day-save') as HTMLButtonElement).click();
      await flush(fixture);

      expect(subscriptionServiceMock.updateDueDay).toHaveBeenCalledWith(15);
      const notice = byId(fixture, 'due-day-notice')!;
      expect(notice.getAttribute('role')).toBe('status');
      expect(notice.textContent).toContain('Vencimento atualizado para o dia 15');
      expect(notice.textContent).toContain(formatSaoPauloDate('2026-12-03T00:00:00Z'));
      expect(notice.textContent).toContain(formatSaoPauloDate('2026-12-15T00:00:00Z'));
      expect((byId<HTMLSelectElement>(fixture, 'due-day-select') as HTMLSelectElement).value).toBe('15');
    });

    it('explains that an overdue invoice keeps its original date', async () => {
      subscriptionServiceMock.updateDueDay.mockReturnValue(of({
        outcome: SellerDueDayUpdateOutcome.Updated,
        preferredDueDay: 15,
        movedChargeId: null,
        previousDueDateUtc: null,
        dueDateUtc: null,
        chargeMoved: false,
      }));
      const fixture = open(10);

      chooseDay(fixture, 15);
      (byId<HTMLButtonElement>(fixture, 'due-day-save') as HTMLButtonElement).click();
      await flush(fixture);

      const notice = byId(fixture, 'due-day-notice')!;
      expect(notice.textContent).toContain('Vencimento atualizado para o dia 15');
      expect(notice.textContent).toContain('já vencidas mantêm a data original');
    });

    it('blocks the change while a payment is in progress', async () => {
      subscriptionServiceMock.updateDueDay.mockReturnValue(throwError(() => new HttpErrorResponse({
        status: 409,
        error: {
          error: 'There is a payment in progress for the open charge.',
          code: 'subscription_payment_in_progress',
        },
      })));
      const fixture = open(10);

      chooseDay(fixture, 15);
      (byId<HTMLButtonElement>(fixture, 'due-day-save') as HTMLButtonElement).click();
      await flush(fixture);

      const error = byId(fixture, 'due-day-error')!;
      expect(error.getAttribute('role')).toBe('alert');
      expect(error.textContent).toContain('pagamento em andamento');
      expect(error.textContent).toContain('PIX');
    });

    it('asks the seller to refresh when the subscription is no longer found', async () => {
      subscriptionServiceMock.updateDueDay.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 404 })),
      );
      const fixture = open(10);

      chooseDay(fixture, 15);
      (byId<HTMLButtonElement>(fixture, 'due-day-save') as HTMLButtonElement).click();
      await flush(fixture);

      expect(byId(fixture, 'due-day-error')!.textContent).toContain('Não encontramos sua assinatura');
    });

    it('rejects a day outside the allowed range with the local hint', async () => {
      subscriptionServiceMock.updateDueDay.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'PreferredDueDay must be between 1 and 28.' } })),
      );
      const fixture = open(10);

      chooseDay(fixture, 15);
      (byId<HTMLButtonElement>(fixture, 'due-day-save') as HTMLButtonElement).click();
      await flush(fixture);

      expect(byId(fixture, 'due-day-error')!.textContent).toContain('entre 1 e 28');
    });
  });
});
