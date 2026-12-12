import { HttpErrorResponse } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import {
  Component,
  DestroyRef,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, forkJoin, lastValueFrom, switchMap, timer } from 'rxjs';
import { MercadoPagoBrickService } from '../../core/services/mercadopago-brick.service';
import { SubscriptionService } from '../../core/services/subscription.service';
import type {
  MercadoPagoBrickController,
  MercadoPagoCardFormData,
} from '../../core/services/mercadopago-sdk.types';
import {
  formatSaoPauloDate,
  formatSaoPauloDateTime,
} from '../../core/utils/sao-paulo-date.helper';
import { CardBrandStripComponent } from '../../shared/components/card-brand-strip/card-brand-strip.component';
import {
  BILLING_PERIOD_LABELS,
  BillingPeriodOption,
  CreateSubscriptionChargePaymentResponse,
  CurrentSubscriptionCharge,
  SellerDueDayUpdateOutcome,
  SellerSubscriptionBillingStatus,
  SellerSubscriptionChargeHistoryItem,
  SellerSubscriptionChargeStatus,
  SellerSubscriptionDueDayUpdateResult,
  SellerSubscriptionMyResponse,
  SellerSubscriptionPlan,
  SubscriptionBillingPeriod,
  SubscriptionPaymentMethod,
  subscriptionPlanPeriodOptions,
} from '../../shared/models/subscription.model';

export type SellerSubscriptionDisplayState =
  | 'none'
  | 'trial'
  | 'active'
  | 'due-soon'
  | 'overdue'
  | 'blocked'
  | 'cancelled';

export type SubscriptionPaymentDialog = 'pix' | 'card';

/** Id fixo do container: o Brick é montado dentro do elemento que já está no DOM. */
const CARD_BRICK_CONTAINER_ID = 'mp-subscription-payment-brick';
/** O polling só existe enquanto o gateway ainda não confirmou; 5s é o ritmo do webhook. */
const CHARGE_POLL_INTERVAL_MS = 5_000;

/**
 * Recusa de cartão devolvida como 200 (cobrança em `Failed`). A mensagem do gateway já está em
 * `cardError`; o erro existe só para rejeitar a promessa do `onSubmit` do Brick — promessa
 * resolvida faria o SDK limpar o formulário e o lojista não conseguiria corrigir os dados.
 */
class CardPaymentDeclinedError extends Error {
  constructor() {
    super('card-payment-declined');
    this.name = 'CardPaymentDeclinedError';
  }
}

/**
 * Visão do lojista sobre a própria assinatura. O lojista nunca administra o
 * catálogo: a tela mostra o plano contratado e, quando o catálogo tem mais de
 * um plano, oferece somente upgrade para um nível superior.
 *
 * O pagamento do ciclo é feito aqui com PIX (QR gerado pelo servidor) ou cartão
 * de crédito (Card Payment Brick do Mercado Pago), cada um em seu próprio diálogo.
 * O servidor é a única autoridade sobre valor, vencimento e se a cobrança ainda
 * aceita pagamento.
 */
@Component({
  selector: 'app-seller-subscription-page',
  standalone: true,
  imports: [CommonModule, CardBrandStripComponent],
  templateUrl: './seller-subscription-page.component.html',
  styleUrl: './seller-subscription-page.component.scss',
})
export class SellerSubscriptionPageComponent implements OnInit, OnDestroy {
  private readonly subscriptions = inject(SubscriptionService);
  private readonly bricks = inject(MercadoPagoBrickService);
  private readonly destroyRef = inject(DestroyRef);

  readonly BillingStatus = SellerSubscriptionBillingStatus;
  readonly BillingPeriod = SubscriptionBillingPeriod;
  readonly ChargeStatus = SellerSubscriptionChargeStatus;
  readonly loading = signal(true);
  readonly error = signal(false);
  readonly subscription = signal<SellerSubscriptionMyResponse | null>(null);
  readonly charges = signal<SellerSubscriptionChargeHistoryItem[]>([]);
  readonly plans = signal<SellerSubscriptionPlan[]>([]);
  readonly plansLoading = signal(true);
  readonly plansError = signal(false);
  readonly selectedPlanId = signal<string | null>(null);
  readonly selectedPeriod = signal<SubscriptionBillingPeriod | null>(null);
  readonly confirmVisible = signal(false);
  readonly contracting = signal(false);
  readonly contractError = signal<string | null>(null);
  readonly contractSuccess = signal<string | null>(null);

  /** Cobrança do ciclo em exibição; o polling sobrescreve o snapshot de `my`. */
  readonly liveCharge = signal<CurrentSubscriptionCharge | null>(null);
  /** Diálogo de pagamento aberto (`null` com a página em repouso): um único shell por vez. */
  readonly paymentDialog = signal<SubscriptionPaymentDialog | null>(null);
  /** Página corrente do histórico; 15 linhas por página. */
  readonly pageSize = 15;
  readonly chargesPage = signal(1);
  readonly pixCpf = signal('');
  readonly pixSubmitting = signal(false);
  readonly pixError = signal<string | null>(null);
  readonly copyFeedback = signal<string | null>(null);
  /**
   * `true` só quando o código foi de fato copiado. O fallback "copie manualmente" é uma
   * instrução neutra, não uma confirmação, e não deve herdar o verde de sucesso.
   */
  readonly copyFeedbackPositive = signal(false);
  readonly cardSubmitting = signal(false);
  readonly cardError = signal<string | null>(null);
  readonly brickLoading = signal(false);
  readonly brickReady = signal(false);
  readonly brickError = signal<string | null>(null);
  readonly paymentSuccess = signal<string | null>(null);
  /**
   * Falha da checagem manual do pagamento. Tem sinal próprio porque os botões
   * "Verificar agora" aparecem também fora dos diálogos, onde `cardError` não é renderizado.
   */
  readonly checkError = signal<string | null>(null);
  /** Consulta em andamento no botão "Já paguei, verificar agora". */
  readonly verifySubmitting = signal(false);
  /**
   * Desfecho informativo da verificação (ainda processando, gateway indisponível etc.).
   * Não é erro de formulário: aparece como `role="status"`, não como `field-error`.
   */
  readonly checkNotice = signal<string | null>(null);
  /** Confirmação inline antes de cancelar o PIX em aberto. */
  readonly cancelPixConfirmVisible = signal(false);
  /** Cancelamento em andamento no gateway. */
  readonly cancelPixSubmitting = signal(false);
  /** Falha real do cancelamento (409 do gateway, 502, sessão expirada). */
  readonly cancelPixError = signal<string | null>(null);
  /**
   * Desfecho informativo do cancelamento (PIX liberado, já pago, ainda processando). Como a
   * verificação, é `role="status"` e nunca um erro de formulário.
   */
  readonly cancelPixNotice = signal<string | null>(null);
  /**
   * `true` quando o PIX foi realmente cancelado nesta requisição. O aviso em análise ou o
   * fallback de falha continuam neutros.
   */
  readonly cancelPixNoticePositive = signal(false);

  /**
   * Dia de vencimento preferencial (1 a 28). O `preferredDueDay` do snapshot é a fonte;
   * `dueDayDirty` protege a escolha do lojista de um reload de background (polling) que
   * ainda não reflete a alteração.
   */
  readonly dueDaySelection = signal<number | null>(null);
  readonly dueDaySaving = signal(false);
  readonly dueDayError = signal<string | null>(null);
  readonly dueDayNotice = signal<string | null>(null);
  readonly dueDayOptions = Array.from({ length: 28 }, (_, index) => index + 1);
  private readonly dueDayDirty = signal(false);

  /**
   * Sandbox do ambiente de teste do Mercado Pago. A cobrança carrega o próprio flag (`isSandbox`)
   * depois de qualquer tentativa de pagamento; a configuração do Brick antecipa o aviso para o
   * lojista antes mesmo de ele preencher o cartão.
   */
  private readonly sandboxConfig = signal(false);

  private pollSubscription: Subscription | null = null;
  private cardController: MercadoPagoBrickController | null = null;
  private brickTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Token da montagem corrente do Brick. Cada `destroyBrick()` o incrementa; o
   * `mountCardForm` captura o valor e aborta (desmontando o controller órfão) se o
   * diálogo foi fechado, trocado ou a página destruída enquanto ele carregava.
   */
  private cardMountSession = 0;
  private lastChargeId: string | null = null;
  private destroyed = false;

  readonly charge = computed<CurrentSubscriptionCharge | null>(
    () => this.liveCharge() ?? this.subscription()?.currentCharge ?? null,
  );

  /** Quando verdadeiro, a tela avisa que o pagamento ocorre no ambiente de teste, sem dinheiro real. */
  readonly isSandbox = computed(() => this.sandboxConfig() || this.charge()?.isSandbox === true);

  /**
   * Conteúdo do diálogo PIX: uma cobrança sem QR e não pagável está em análise no
   * gateway; com QR, o lojista paga o código existente; pagável e sem QR pede o CPF.
   */
  readonly pixDialogMode = computed<'qrcode' | 'form' | 'analysis'>(() => {
    const charge = this.charge();
    if (!charge) return 'analysis';
    if (charge.qrCodeBase64 || charge.qrCode) return 'qrcode';
    return charge.isPayable ? 'form' : 'analysis';
  });

  /** O cartão só abre quando o servidor permite um novo pagamento naquela cobrança. */
  readonly canOpenCardDialog = computed(() => this.charge()?.isPayable === true);

  readonly pixMethodSubtitle = computed(() => {
    const charge = this.charge();
    if (!charge) return 'Pague na hora pelo aplicativo do banco';
    if (charge.qrCodeBase64 || charge.qrCode) return 'QR Code gerado · aguardando pagamento';
    return charge.isPayable ? 'Pague na hora pelo aplicativo do banco' : 'Pagamento em análise';
  });

  readonly cardMethodSubtitle = computed(() => {
    const charge = this.charge();
    if (charge && !charge.isPayable && (charge.qrCodeBase64 || charge.qrCode)) {
      return 'Cancele o PIX em aberto para pagar no cartão';
    }
    return 'Parcele em até 12x';
  });

  /** Faixa do histórico exibida agora: "Mostrando X a Y de Z". */
  readonly chargesRangeLabel = computed(() => {
    const total = this.charges().length;
    if (!total) return 'Nenhuma cobrança';
    const start = (this.chargesPage() - 1) * this.pageSize + 1;
    const end = Math.min(this.chargesPage() * this.pageSize, total);
    return `Mostrando ${start} a ${end} de ${total}`;
  });

  readonly chargesTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.charges().length / this.pageSize)),
  );

  readonly pagedCharges = computed(() => {
    const start = (this.chargesPage() - 1) * this.pageSize;
    return this.charges().slice(start, start + this.pageSize);
  });

  readonly chargesPageLabel = computed(
    () => `Página ${this.chargesPage()} de ${this.chargesTotalPages()}`,
  );

  readonly pixCpfLabel = computed(() => formatCpfDigits(this.pixCpf()));

  readonly selectedPlan = computed<SellerSubscriptionPlan | null>(() => {
    const selectedId = this.selectedPlanId();
    if (!selectedId) return null;
    return this.plans().find((plan) => plan.id === selectedId) ?? null;
  });

  readonly eligiblePlans = computed<SellerSubscriptionPlan[]>(() => {
    const current = this.subscription();
    const plans = this.plans();
    if (!current?.planId) return plans;

    const currentPlan = plans.find((plan) => plan.id === current.planId);
    const currentLevel = current.planLevel ?? currentPlan?.level ?? 0;
    return plans.filter((plan) => plan.level > currentLevel);
  });

  /** Só há troca quando o catálogo tem mais de um plano e existe nível superior. */
  readonly showPlanSwitcher = computed(
    () => !this.planChangesBlocked() && this.plans().length > 1 && this.eligiblePlans().length > 0,
  );

  readonly planChangesBlocked = computed(() => {
    const state = this.displayState();
    return state === 'blocked' || state === 'overdue' || state === 'cancelled';
  });

  readonly hasNoPlan = computed(() => !!this.subscription()?.storeId && !this.subscription()?.planId);
  readonly canSelectPlan = computed(
    () => !this.planChangesBlocked() && (this.showPlanSwitcher() || (this.hasNoPlan() && this.plans().length > 0)),
  );

  readonly selectedOptions = computed<BillingPeriodOption[]>(() => {
    const plan = this.selectedPlan();
    return plan ? subscriptionPlanPeriodOptions(plan) : [];
  });

  readonly selectedAmount = computed<number | null>(() => {
    const option = this.selectedOptions().find(
      (item) => item.period === this.selectedPeriod(),
    );
    return option?.amount ?? null;
  });

  readonly displayState = computed<SellerSubscriptionDisplayState>(() => {
    const current = this.subscription();
    if (!current) return 'none';

    if (current.storeBlocked || current.billingStatus === SellerSubscriptionBillingStatus.Blocked) {
      return 'blocked';
    }
    if (current.billingStatus === SellerSubscriptionBillingStatus.Overdue) {
      return 'overdue';
    }
    if (current.billingStatus === SellerSubscriptionBillingStatus.Cancelled) {
      return 'cancelled';
    }
    if (current.isTrialActive) {
      return 'trial';
    }
    // A janela de lembrete é calculada no servidor (`Subscription.DueSoonDays`).
    if (current.isDueSoon) {
      return 'due-soon';
    }
    if (this.charge() || current.hasGatewaySubscription) {
      return 'active';
    }
    return current.planId ? 'active' : 'none';
  });

  readonly needsRegularization = computed(() => {
    const state = this.displayState();
    return state === 'overdue' || state === 'blocked';
  });

  readonly stateTitle = computed(() => {
    switch (this.displayState()) {
      case 'trial':
        return 'Período grátis ativo';
      case 'active':
        return 'Assinatura ativa';
      case 'due-soon':
        return 'Assinatura vencendo';
      case 'overdue':
        return 'Assinatura em atraso';
      case 'blocked':
        return 'Loja bloqueada';
      case 'cancelled':
        return 'Assinatura cancelada';
      default:
        return 'Sem assinatura contratada';
    }
  });

  readonly stateStatusLabel = computed(() => {
    switch (this.displayState()) {
      case 'trial':
        return 'Período grátis';
      case 'active':
        return 'Ativa';
      case 'due-soon':
        return 'Vencendo';
      case 'overdue':
        return 'Em atraso';
      case 'blocked':
        return 'Bloqueada';
      case 'cancelled':
        return 'Cancelada';
      default:
        return 'Não contratada';
    }
  });

  readonly stateCopy = computed(() => {
    const current = this.subscription();
    if (!current) return '';
    const charge = this.charge();
    const amount = this.formatCurrency(charge?.amount ?? current.nextChargeAmount ?? current.planAmount);

    switch (this.displayState()) {
      case 'trial': {
        const trialEnd = this.formatDateValue(current.trialEndsAtUtc);
        const dueDate = this.formatDateValue(charge?.dueDateUtc ?? current.nextDueDateUtc);
        return `Seu período grátis vai até ${trialEnd}. A primeira cobrança de ${amount} vence em ${dueDate}.`;
      }
      case 'active':
        if (charge) {
          return `Sua assinatura está ativa. A cobrança de ${amount} vence em ${this.formatDateValue(charge.dueDateUtc)}.`;
        }
        return `Sua assinatura está em dia. Próxima cobrança de ${this.formatCurrency(current.planAmount)} em ${this.formatDateValue(current.nextDueDateUtc)}.`;
      case 'due-soon':
        return `Sua mensalidade de ${amount} vence em ${this.formatDateValue(charge?.dueDateUtc ?? current.nextDueDateUtc)}. Pague com PIX ou cartão abaixo para manter a loja ativa.`;
      case 'overdue':
        return 'A mensalidade está atrasada. Pague com PIX ou cartão abaixo para regularizar a assinatura e liberar o bloqueio da loja.';
      case 'blocked':
        return 'A loja está bloqueada por inadimplência. Pague a mensalidade abaixo para liberar o bloqueio; a loja volta a abrir sozinha nos horários de funcionamento.';
      case 'cancelled':
        return 'A assinatura foi cancelada. Fale com o suporte para contratar um novo plano.';
      default:
        return 'Escolha um plano ativo abaixo para ativar a assinatura da sua loja.';
    }
  });

  readonly planSelectionHint = computed(() => {
    const current = this.subscription();
    if (!current) return null;
    if (this.planChangesBlocked()) {
      return 'Pague a mensalidade desta página antes de solicitar qualquer troca de plano.';
    }
    if (this.hasNoPlan()) {
      return 'Sua loja ainda não possui plano vinculado. Escolha um plano ativo para regularizar a assinatura.';
    }
    if (this.plans().length <= 1) {
      return 'Você está no único plano ativo do catálogo. Não há troca disponível no momento.';
    }
    if (this.eligiblePlans().length === 0) {
      return 'Você já está no plano de nível mais alto disponível. Downgrade não é permitido.';
    }
    return 'Você pode solicitar somente upgrade para um plano de nível superior. O nível é definido pela urbeat.';
  });

  ngOnInit(): void {
    this.load();
    this.loadPlans();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.stopPolling();
    this.destroyBrick();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(false);

    forkJoin({
      subscription: this.subscriptions.getMySubscription(),
      charges: this.subscriptions.listMyCharges(),
    }).subscribe({
      next: ({ subscription, charges }) => {
        this.subscription.set(subscription);
        this.charges.set(charges);
        // Um reload de background não pode descartar o dia que o lojista acabou de escolher.
        if (!this.dueDayDirty()) {
          this.dueDaySelection.set(subscription.preferredDueDay ?? null);
        }
        // Reload de background (polling/verificação) não pode deixar o lojista numa
        // página que deixou de existir; o reload explícito volta para a página 1.
        const lastPage = Math.max(1, Math.ceil(charges.length / this.pageSize));
        this.chargesPage.set(Math.min(this.chargesPage(), lastPage));
        this.syncPaymentState(subscription.currentCharge ?? null);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(true);
        this.loading.set(false);
      },
    });
  }

  loadPlans(): void {
    this.plansLoading.set(true);
    this.plansError.set(false);

    this.subscriptions.listPlans().subscribe({
      next: (plans) => {
        this.plans.set(plans);
        const selectedId = this.selectedPlanId();
        if (selectedId && !plans.some((plan) => plan.id === selectedId)) {
          this.selectedPlanId.set(null);
          this.selectedPeriod.set(null);
          this.confirmVisible.set(false);
        }
        this.plansLoading.set(false);
      },
      error: () => {
        this.plansError.set(true);
        this.plansLoading.set(false);
      },
    });
  }

  refresh(): void {
    this.contractError.set(null);
    this.contractSuccess.set(null);
    this.paymentSuccess.set(null);
    this.checkError.set(null);
    this.checkNotice.set(null);
    this.pixError.set(null);
    this.cardError.set(null);
    this.brickError.set(null);
    this.resetCancelPixState();
    this.dueDayError.set(null);
    this.dueDayNotice.set(null);
    this.dueDayDirty.set(false);
    // Reload explícito do lojista: recomeça o histórico na primeira página.
    this.chargesPage.set(1);
    this.load();
    this.loadPlans();
  }

  goToChargesPage(page: number): void {
    this.chargesPage.set(Math.min(Math.max(1, page), this.chargesTotalPages()));
  }

  onDueDayChange(event: Event): void {
    const raw = (event.target as HTMLSelectElement | null)?.value ?? '';
    const day = Number(raw);
    this.dueDaySelection.set(Number.isInteger(day) && day >= 1 && day <= 28 ? day : null);
    this.dueDayDirty.set(true);
    this.dueDayError.set(null);
    this.dueDayNotice.set(null);
  }

  /**
   * Altera o dia de vencimento. O servidor decide se a cobrança em aberto acompanha o novo dia
   * (futura move, vencida fica) e a resposta diz exatamente o que aconteceu.
   */
  saveDueDay(): void {
    const day = this.dueDaySelection();
    if (day === null || this.dueDaySaving()) return;

    this.dueDaySaving.set(true);
    this.dueDayError.set(null);
    this.dueDayNotice.set(null);

    this.subscriptions.updateDueDay(day).subscribe({
      next: (result) => {
        this.dueDaySaving.set(false);
        if (result.outcome !== SellerDueDayUpdateOutcome.Updated) {
          this.dueDayError.set(this.dueDayOutcomeMessage(result.outcome));
          return;
        }
        this.dueDayDirty.set(false);
        this.dueDaySelection.set(result.preferredDueDay);
        this.dueDayNotice.set(this.dueDaySuccessMessage(result));
        this.load();
      },
      error: (error: unknown) => {
        this.dueDaySaving.set(false);
        this.dueDayError.set(this.dueDayErrorMessage(error));
      },
    });
  }

  selectPlan(plan: SellerSubscriptionPlan): void {
    if (!this.canSelectPlan()) return;
    this.selectedPlanId.set(plan.id);
    const firstOption = subscriptionPlanPeriodOptions(plan)[0] ?? null;
    this.selectedPeriod.set(firstOption?.period ?? null);
    this.contractError.set(null);
    this.confirmVisible.set(false);
  }

  selectPeriod(period: SubscriptionBillingPeriod): void {
    if (!this.selectedPlan()) return;
    this.selectedPeriod.set(period);
  }

  isSelectedPeriod(period: SubscriptionBillingPeriod): boolean {
    return this.selectedPeriod() === period;
  }

  periodOptions(plan: SellerSubscriptionPlan): BillingPeriodOption[] {
    return subscriptionPlanPeriodOptions(plan);
  }

  openConfirmation(): void {
    if (!this.canSelectPlan() || !this.selectedPlan() || !this.selectedPeriod() || this.contracting()) {
      return;
    }
    this.contractError.set(null);
    this.confirmVisible.set(true);
  }

  cancelConfirmation(): void {
    if (this.contracting()) return;
    this.confirmVisible.set(false);
  }

  confirmContract(): void {
    const plan = this.selectedPlan();
    const storeId = this.subscription()?.storeId ?? null;
    const billingPeriod = this.selectedPeriod();
    if (!plan || !storeId || !billingPeriod || this.contracting()) return;

    this.contracting.set(true);
    this.contractError.set(null);
    this.contractSuccess.set(null);

    this.subscriptions.contract({ storeId, planId: plan.id, billingPeriod }).subscribe({
      next: (contract) => {
        this.contracting.set(false);
        this.confirmVisible.set(false);
        this.selectedPlanId.set(null);
        this.selectedPeriod.set(null);
        this.contractSuccess.set(
          `${contract.planName} ativado no período ${BILLING_PERIOD_LABELS[contract.billingPeriod].toLowerCase()}. A cobrança de ${this.formatCurrency(contract.planAmount)} está disponível para pagamento abaixo.`,
        );
        this.load();
        this.loadPlans();
      },
      error: (error: unknown) => {
        this.contracting.set(false);
        this.confirmVisible.set(false);
        this.contractError.set(this.contractErrorMessage(error));
        if (error instanceof HttpErrorResponse && (error.status === 409 || error.status === 400)) {
          // O catálogo pode ter mudado durante a jornada: recarrega o estado
          // autoritativo em vez de manter dados defasados na tela.
          this.load();
          this.loadPlans();
        }
      },
    });
  }

  /**
   * Abre o diálogo da forma de pagamento. O mesmo shell é reaproveitado na troca PIX →
   * cartão, então o foco permanece no diálogo e nenhum container do Brick é recriado
   * fora da árvore de diálogos.
   */
  openPaymentDialog(dialog: SubscriptionPaymentDialog): void {
    if (this.paymentDialog() === dialog) return;
    if (dialog === 'card' && !this.canOpenCardDialog()) return;

    if (dialog === 'card') {
      this.paymentDialog.set(dialog);
      this.scheduleBrickMount();
    } else {
      this.destroyBrick();
      this.paymentDialog.set(dialog);
    }
    this.resetTransientPaymentState();
  }

  /** Escape, backdrop e botão Fechar passam por aqui antes de fechar de fato. */
  requestDismissPaymentDialog(): void {
    if (this.cardSubmitting() || this.pixSubmitting() || this.cancelPixSubmitting()) return;
    if (this.paymentDialog() === 'pix' && this.cancelPixConfirmVisible()) {
      this.dismissCancelPix();
      return;
    }
    this.closePaymentDialog();
  }

  closePaymentDialog(): void {
    if (this.cardSubmitting() || this.pixSubmitting()) return;
    // O `unmount` acontece antes de o Angular remover o container do Brick do DOM.
    this.destroyBrick();
    this.paymentDialog.set(null);
    this.copyFeedback.set(null);
    this.copyFeedbackPositive.set(false);
    this.resetCancelPixState();
  }

  onPixCpfInput(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    if (!input) return;
    const digits = input.value.replace(/\D/g, '').slice(0, 11);
    input.value = formatCpfDigits(digits);
    this.pixCpf.set(digits);
    this.pixError.set(null);
  }

  startPixPayment(): void {
    const charge = this.charge();
    if (!charge?.isPayable || this.pixSubmitting()) return;

    const cpf = this.pixCpf().replace(/\D/g, '');
    if (cpf.length !== 11) {
      this.pixError.set('Informe um CPF válido para pagar com PIX.');
      return;
    }

    this.pixSubmitting.set(true);
    this.pixError.set(null);
    this.paymentSuccess.set(null);
    this.resetCancelPixState();

    this.subscriptions
      .createChargePayment(charge.chargeId, {
        paymentMethod: SubscriptionPaymentMethod.Pix,
        payerCpf: cpf,
      })
      .subscribe({
        next: (response) => {
          this.pixSubmitting.set(false);
          this.pixCpf.set('');
          this.applyPaymentResult(response);
          if (response.charge.status === SellerSubscriptionChargeStatus.Failed) {
            // A recusa também pode vir como 200 com a cobrança em `Failed`: sem este
            // aviso o lojista concluiria que o QR foi gerado e nada apareceria na tela.
            this.pixError.set(
              this.rejectionMessage(
                response.charge.statusLabel,
                'Não foi possível gerar o PIX. Tente novamente ou pague com cartão.',
              ),
            );
          }
        },
        error: (error: unknown) => {
          this.pixSubmitting.set(false);
          this.pixError.set(this.paymentErrorMessage(error));
        },
      });
  }

  async copyPixCode(code: string | null | undefined): Promise<void> {
    const value = typeof code === 'string' ? code.trim() : '';
    if (!value) return;
    if (!navigator.clipboard) {
      this.copyFeedbackPositive.set(false);
      this.copyFeedback.set('Selecione o código e copie manualmente.');
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      this.copyFeedbackPositive.set(true);
      this.copyFeedback.set('Código PIX copiado.');
    } catch {
      this.copyFeedbackPositive.set(false);
      this.copyFeedback.set('Selecione o código e copie manualmente.');
    }
  }

  /**
   * "Já paguei, verificar agora". Reler o banco não confirma nada: o webhook é o outro
   * caminho e pode não chegar, então o servidor consulta o Mercado Pago e aplica o estado
   * devolvido. A resposta é sempre o estado persistido mais uma mensagem informativa — nunca
   * um erro de formulário só porque o gateway ainda não aprovou.
   */
  checkChargeNow(): void {
    const charge = this.charge();
    if (!charge || this.verifySubmitting()) return;

    this.verifySubmitting.set(true);
    this.checkError.set(null);
    this.checkNotice.set(null);

    this.subscriptions.verifyCharge(charge.chargeId).subscribe({
      next: (result) => {
        this.verifySubmitting.set(false);
        // Mesma transição do polling: estado persistido, polling só enquanto pendente e
        // não pagável, Brick apenas enquanto há como pagar.
        this.syncPaymentState(result.charge);

        if (result.paymentConfirmed) {
          this.paymentSuccess.set(
            result.notice?.trim() || 'Pagamento confirmado. Sua assinatura está em dia.',
          );
          this.load();
          return;
        }

        this.checkNotice.set(
          result.notice?.trim() ||
            'Ainda não identificamos o pagamento. A tela é atualizada sozinha assim que o Mercado Pago confirmar.',
        );
      },
      error: (error: unknown) => {
        this.verifySubmitting.set(false);
        this.paymentSuccess.set(null);
        this.checkNotice.set(null);
        this.checkError.set(this.verifyErrorMessage(error));
      },
    });
  }

  /**
   * "Cancelar PIX e pagar com cartão": cancela no Mercado Pago o PIX em aberto para liberar a
   * aba de cartão sem esperar a expiração. O pedido passa por uma confirmação inline porque o
   * QR deixa de valer e o lojista precisa saber disso antes.
   */
  requestCancelPix(): void {
    if (this.cancelPixSubmitting()) return;
    this.cancelPixError.set(null);
    this.cancelPixNotice.set(null);
    this.cancelPixNoticePositive.set(false);
    // O desfecho do cancelamento substitui qualquer aviso anterior de "verificar agora":
    // sem isso os dois sinais convivem, porque o cancelamento preserva o mesmo chargeId.
    this.checkNotice.set(null);
    this.checkError.set(null);
    this.cancelPixConfirmVisible.set(true);
  }

  dismissCancelPix(): void {
    if (this.cancelPixSubmitting()) return;
    this.cancelPixConfirmVisible.set(false);
  }

  confirmCancelPix(): void {
    const charge = this.charge();
    if (!charge || this.cancelPixSubmitting()) return;

    this.cancelPixSubmitting.set(true);
    this.cancelPixError.set(null);
    this.cancelPixNotice.set(null);
    this.cancelPixNoticePositive.set(false);

    this.subscriptions.cancelChargePix(charge.chargeId).subscribe({
      next: (result) => {
        this.cancelPixSubmitting.set(false);
        this.cancelPixConfirmVisible.set(false);
        // Mesma transição do polling: estado persistido, polling só enquanto pendente e
        // não pagável, Brick apenas enquanto há como pagar.
        this.syncPaymentState(result.charge);

        if (result.paymentConfirmed) {
          this.paymentSuccess.set(
            result.notice?.trim() || 'Pagamento confirmado. Sua assinatura está em dia.',
          );
          this.load();
          return;
        }

        this.cancelPixNoticePositive.set(result.cancelled);
        this.cancelPixNotice.set(
          result.notice?.trim() ||
            'Não foi possível cancelar o PIX agora. Tente novamente em instantes.',
        );

        if (result.charge.isPayable) {
          // O servidor liberou a cobrança: o mesmo diálogo troca o corpo para o cartão
          // e o Brick monta assim que o container renderizar.
          this.destroyBrick();
          this.paymentDialog.set('card');
          this.scheduleBrickMount();
        }
      },
      error: (error: unknown) => {
        this.cancelPixSubmitting.set(false);
        this.cancelPixError.set(this.cancelPixErrorMessage(error));
      },
    });
  }

  retryBrick(): void {
    this.brickError.set(null);
    this.destroyBrick();
    this.scheduleBrickMount();
  }

  qrImageSrc(charge: CurrentSubscriptionCharge): string | null {
    const base64 = typeof charge.qrCodeBase64 === 'string' ? charge.qrCodeBase64.trim() : '';
    return base64 ? `data:image/png;base64,${base64}` : null;
  }

  formatDateTime(value: string | null | undefined): string {
    if (!value) return 'Sem data';
    return formatSaoPauloDateTime(value);
  }

  stateIcon(): string {
    switch (this.displayState()) {
      case 'trial':
        return 'bi-gift';
      case 'active':
        return 'bi-check-circle';
      case 'due-soon':
        return 'bi-clock-history';
      case 'overdue':
      case 'blocked':
        return 'bi-exclamation-triangle';
      case 'cancelled':
        return 'bi-x-circle';
      default:
        return 'bi-info-circle';
    }
  }

  billingPeriodLabel(current: SellerSubscriptionMyResponse): string {
    if (current.billingPeriodLabel) return current.billingPeriodLabel;
    return current.billingPeriod ? BILLING_PERIOD_LABELS[current.billingPeriod] : 'Mensal';
  }

  chargePeriodLabel(charge: CurrentSubscriptionCharge): string {
    return BILLING_PERIOD_LABELS[charge.billingPeriod] ?? 'Mensal';
  }

  planMeta(current: SellerSubscriptionMyResponse): string {
    const period = this.billingPeriodLabel(current).toLowerCase();
    if (current.planAmount == null) {
      return `Periodicidade ${period}`;
    }
    return `${this.formatCurrency(current.planAmount)}/${period === 'anual' ? 'ano' : 'mês'}`;
  }

  trialMeta(current: SellerSubscriptionMyResponse): string {
    if (current.isTrialActive) {
      const remaining = current.trialDaysRemaining ?? null;
      if (remaining != null && remaining > 0) {
        return `Faltam ${remaining} ${remaining === 1 ? 'dia' : 'dias'}. Depois dessa data a assinatura passa a ser cobrada.`;
      }
      return 'Depois dessa data a assinatura passa a ser cobrada.';
    }
    if (current.isTrialExpired) {
      return 'O período grátis terminou e a cobrança está em aberto.';
    }
    return 'O plano atual não possui período grátis ativo.';
  }

  nextChargeDate(current: SellerSubscriptionMyResponse): string {
    if (this.displayState() === 'none') return 'Após contratar';
    const charge = this.charge();
    return this.formatDate(charge?.dueDateUtc ?? current.nextDueDateUtc);
  }

  nextChargeMeta(current: SellerSubscriptionMyResponse): string {
    const charge = this.charge();
    if (charge) {
      return `${charge.statusLabel} · ${this.formatCurrency(charge.amount)}`;
    }
    const value = current.nextChargeAmount ?? current.planAmount;
    if (this.displayState() === 'none') {
      return 'O valor e a data são definidos pelo plano escolhido.';
    }
    if (value == null) {
      return 'Valor definido pelo plano contratado.';
    }
    const amount = this.formatCurrency(value);
    return current.isTrialActive ? `${amount} após o período grátis` : amount;
  }

  statusLabel(status: SellerSubscriptionBillingStatus | null | undefined): string {
    switch (status) {
      case SellerSubscriptionBillingStatus.Active:
        return 'Ativa';
      case SellerSubscriptionBillingStatus.DueSoon:
        return 'Vencendo';
      case SellerSubscriptionBillingStatus.Overdue:
        return 'Em atraso';
      case SellerSubscriptionBillingStatus.Blocked:
        return 'Bloqueada';
      case SellerSubscriptionBillingStatus.Cancelled:
        return 'Cancelada';
      default:
        return 'Não contratada';
    }
  }

  /** Status textual do histórico; o backend envia o gateway em snake_case. */
  chargeStatusLabel(charge: SellerSubscriptionChargeHistoryItem): string {
    if (charge.paidAtUtc) {
      return `Pago em ${this.formatDate(charge.paidAtUtc)}`;
    }
    switch ((charge.gatewayStatus ?? '').toLowerCase()) {
      case 'approved':
        return 'Pago';
      case 'pending':
      case 'in_process':
      case 'authorized':
        return 'Pagamento em análise';
      case 'awaiting_gateway':
        return 'Aguardando pagamento';
      case 'rejected':
        return 'Pagamento recusado';
      case 'cancelled':
        return 'Pagamento cancelado';
      case 'refunded':
      case 'charged_back':
        return 'Pagamento estornado';
      default:
        break;
    }
    if (charge.billingStatus === SellerSubscriptionBillingStatus.Overdue
      || charge.billingStatus === SellerSubscriptionBillingStatus.Blocked) {
      return 'Cobrança vencida';
    }
    return this.statusLabel(charge.billingStatus);
  }

  chargeStatusClass(charge: SellerSubscriptionChargeHistoryItem): string {
    if (charge.paidAtUtc || (charge.gatewayStatus ?? '').toLowerCase() === 'approved') {
      return 'is-success';
    }
    switch ((charge.gatewayStatus ?? '').toLowerCase()) {
      case 'pending':
      case 'in_process':
      case 'authorized':
        return 'is-warning';
      case 'rejected':
      case 'cancelled':
      case 'refunded':
      case 'charged_back':
        return 'is-danger';
      default:
        break;
    }
    if (charge.billingStatus === SellerSubscriptionBillingStatus.Overdue
      || charge.billingStatus === SellerSubscriptionBillingStatus.Blocked) {
      return 'is-danger';
    }
    return 'is-neutral';
  }

  chargeBadgeClass(charge: CurrentSubscriptionCharge): string {
    switch (charge.status) {
      case SellerSubscriptionChargeStatus.Paid:
        return 'is-success';
      case SellerSubscriptionChargeStatus.Pending:
        return 'is-warning';
      case SellerSubscriptionChargeStatus.Failed:
        return 'is-danger';
      case SellerSubscriptionChargeStatus.Cancelled:
        return 'is-neutral';
      default:
        return 'is-neutral';
    }
  }

  formatCurrency(value: number | null | undefined): string {
    if (value == null) return '—';
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  }

  formatDate(value: string | null | undefined): string {
    if (!value) return 'Sem data';
    return formatSaoPauloDate(value);
  }

  formatDateValue(value: string | null | undefined): string {
    if (!value) return 'data a definir';
    return formatSaoPauloDate(value);
  }

  formatPeriod(charge: SellerSubscriptionChargeHistoryItem): string {
    if (!charge.billingPeriodStartUtc || !charge.billingPeriodEndUtc) {
      return 'Sem período';
    }
    return `${this.formatDate(charge.billingPeriodStartUtc)} - ${this.formatDate(charge.billingPeriodEndUtc)}`;
  }

  planTrialLabel(plan: SellerSubscriptionPlan): string {
    if (plan.trialDays > 0) {
      return `${plan.trialDays} ${plan.trialDays === 1 ? 'dia' : 'dias'} grátis`;
    }
    return 'Primeira cobrança imediata';
  }

  planAmountLabel(option: BillingPeriodOption): string {
    const suffix = option.period === SubscriptionBillingPeriod.Annual ? '/ano' : '/mês';
    const discount = option.discountPercent
      ? ` · ${option.discountPercent}% off`
      : '';
    return `${this.formatCurrency(option.amount)}${suffix}${discount}`;
  }

  /**
   * O Brick nunca é montado com a cobrança já paga ou aguardando o gateway: ou
   * existe um container no DOM (diálogo do cartão aberto), ou o formulário nem aparece.
   */
  private scheduleBrickMount(): void {
    this.clearBrickTimer();
    // Dá um tick para o `@if` do diálogo renderizar o container antes do Brick.
    this.brickTimer = setTimeout(() => {
      this.brickTimer = null;
      void this.mountCardForm();
    }, 0);
  }

  private async mountCardForm(): Promise<void> {
    const charge = this.charge();
    if (!charge?.isPayable || this.cardController || this.brickLoading()) return;

    // Cada tentativa de montagem carrega o token da sessão corrente: se o diálogo
    // fechar/trocar (ou a tela morrer) enquanto o SDK carrega, a montagem que chega
    // tarde desmonta o controller órfão em vez de prendê-lo num container que sumiu.
    const session = this.cardMountSession;

    this.brickLoading.set(true);
    this.brickError.set(null);
    this.brickReady.set(false);

    const isStale = (): boolean =>
      this.destroyed || session !== this.cardMountSession || this.paymentDialog() !== 'card';

    try {
      const config = await lastValueFrom(
        this.subscriptions.getPaymentBrickConfiguration(charge.chargeId),
      );

      if (isStale()) return;

      // O aviso de ambiente de teste não pode depender de já existir uma tentativa de pagamento:
      // a configuração do Brick já sabe que a credencial usada é a de sandbox.
      this.sandboxConfig.set(config.isSandbox);

      // O backend devolve a chave vazia quando a credencial de plataforma não está
      // configurada. O SDK não tem como montar o Brick nesse caso, e a mensagem de
      // "verifique sua conexão" mandaria o lojista caçar um problema que não é dele.
      if (!config.publicKey?.trim()) {
        this.brickLoading.set(false);
        this.brickError.set('Pagamento com cartão indisponível no momento. Pague com PIX ou tente novamente mais tarde.');
        return;
      }

      const controller = await this.bricks.createPaymentBrick({
        brick: 'cardPayment',
        publicKey: config.publicKey,
        containerId: CARD_BRICK_CONTAINER_ID,
        amount: config.amount,
        payerEmail: config.payerEmail,
        maxInstallments: config.maxInstallments,
        callbacks: {
          onReady: () => {
            if (isStale()) return;
            this.brickLoading.set(false);
            this.brickReady.set(true);
          },
          onSubmit: (card) => {
            if (isStale()) return Promise.reject(new Error('card-dialog-closed'));
            return this.handleCardBrickSubmit(charge.chargeId, card);
          },
          onError: (brickError) => {
            if (isStale()) return;
            this.brickLoading.set(false);
            this.brickError.set(
              brickError?.message?.trim()
                || 'Não foi possível carregar o formulário do cartão. Use o PIX ou tente novamente.',
            );
          },
        },
      });

      if (isStale()) {
        try {
          void controller?.unmount();
        } catch {
          // O diálogo já saiu da árvore; nada a limpar no DOM.
        }
        return;
      }

      if (!controller) {
        this.brickLoading.set(false);
        this.brickError.set('O formulário de cartão não carregou. Verifique sua conexão ou pague com PIX.');
        return;
      }

      this.cardController = controller;
    } catch {
      if (isStale()) return;
      this.brickLoading.set(false);
      this.brickError.set('O formulário de cartão não carregou. Verifique sua conexão ou pague com PIX.');
    }
  }

  /**
   * O `onSubmit` do Card Payment Brick recebe o payload plano do cartão já tokenizado
   * pelo SDK (sem o envelope `selectedPaymentMethod`/`formData` do Payment Brick).
   *
   * Rejeitar a promessa mantém o Brick montado, então o lojista corrige os dados no lugar.
   */
  private handleCardBrickSubmit(
    chargeId: string,
    card: MercadoPagoCardFormData,
  ): Promise<void> {
    if (!card || typeof card !== 'object') {
      this.cardError.set('Não foi possível ler os dados do cartão. Preencha novamente e tente outra vez.');
      return Promise.reject(new Error('card-form-missing'));
    }

    // A tela envia `paymentMethod: CreditCard` incondicionalmente ao backend; um token de
    // outro meio chegaria como cobrança de cartão de crédito e seria recusado no gateway.
    const method = typeof card.payment_type_id === 'string' ? card.payment_type_id.trim() : '';
    if (method && method !== 'credit_card') {
      this.cardError.set('Este formulário aceita apenas cartão de crédito. Use o PIX para pagar de outra forma.');
      return Promise.reject(new Error('card-method-unsupported'));
    }

    return this.submitCardPayment(chargeId, card);
  }

  private async submitCardPayment(
    chargeId: string,
    cardFormData: MercadoPagoCardFormData,
  ): Promise<void> {
    const token = typeof cardFormData.token === 'string' ? cardFormData.token.trim() : '';
    if (!token) {
      this.cardError.set('Não foi possível tokenizar o cartão. Revise os dados e tente novamente.');
      // Rejeitar mantém o Brick montado para o lojista corrigir os dados.
      throw new Error('card-token-missing');
    }

    this.cardSubmitting.set(true);
    this.cardError.set(null);
    this.paymentSuccess.set(null);

    try {
      const response = await lastValueFrom(
        this.subscriptions.createChargePayment(chargeId, {
          paymentMethod: SubscriptionPaymentMethod.CreditCard,
          cardToken: token,
          paymentMethodId: cardFormData.payment_method_id ?? null,
          paymentTypeId: cardFormData.payment_type_id ?? null,
          installments: cardFormData.installments ?? null,
          issuerId: cardFormData.issuer_id ?? null,
          payerCpf: cardFormData.payer?.identification?.number ?? null,
        }),
      );
      this.applyPaymentResult(response);

      if (response.charge.status === SellerSubscriptionChargeStatus.Failed) {
        // Recusa de cartão chega como 200 com a cobrança em `Failed`. O Brick fica montado
        // para o lojista corrigir os dados, o motivo é o rótulo do servidor e a promessa é
        // rejeitada para o SDK não tratar a submissão como concluída.
        this.cardError.set(
          this.rejectionMessage(
            response.charge.statusLabel,
            'O cartão não foi aprovado. Revise os dados ou pague com PIX.',
          ),
        );
        throw new CardPaymentDeclinedError();
      }

      this.destroyBrick();
    } catch (error) {
      if (!(error instanceof CardPaymentDeclinedError)) {
        this.cardError.set(this.paymentErrorMessage(error));
      }
      throw error;
    } finally {
      this.cardSubmitting.set(false);
    }
  }

  private applyPaymentResult(response: CreateSubscriptionChargePaymentResponse): void {
    this.liveCharge.set(response.charge);
    // Um pagamento novo invalida o desfecho da verificação anterior e o do cancelamento.
    this.checkNotice.set(null);
    this.resetCancelPixState();

    if (response.charge.status === SellerSubscriptionChargeStatus.Paid) {
      this.paymentSuccess.set(
        `Pagamento de ${this.formatCurrency(response.charge.amount)} confirmado. Sua assinatura está em dia.`,
      );
      this.stopPolling();
      // Fechar antes de `load()` evita que o ponto de restauração de foco aponte para
      // um nó que o skeleton da recarga já removeu.
      this.destroyBrick();
      this.paymentDialog.set(null);
      this.load();
      return;
    }

    // Cartão enviado para análise: a cobrança deixa de aceitar novo pagamento e o
    // formulário precisa sair do ar para não permitir uma segunda submissão.
    if (this.paymentDialog() === 'card' && !response.charge.isPayable) {
      this.destroyBrick();
      this.paymentDialog.set(null);
    }

    if (response.charge.status === SellerSubscriptionChargeStatus.Pending) {
      this.startPolling(response.charge.chargeId);
    }
  }

  /**
   * Cobrança em aberto e pagável vem do servidor; o painel nunca decide sozinho
   * se um cartão vencido pode ser pago novamente.
   */
  private syncPaymentState(charge: CurrentSubscriptionCharge | null): void {
    const chargeId = charge?.chargeId ?? null;
    if (chargeId !== this.lastChargeId) {
      this.lastChargeId = chargeId;
      this.paymentDialog.set(null);
      this.checkError.set(null);
      this.checkNotice.set(null);
      this.pixError.set(null);
      this.cardError.set(null);
      this.brickError.set(null);
      this.copyFeedback.set(null);
    this.copyFeedbackPositive.set(false);
      this.resetCancelPixState();
      this.sandboxConfig.set(false);
      this.destroyBrick();
    }

    this.liveCharge.set(charge);
    this.stopPolling();

    // Cobrança paga ou ausente encerra a jornada de pagamento. Uma cobrança apenas
    // não pagável (PIX em aberto, pagamento em análise) mantém o diálogo PIX aberto
    // para o lojista ver o QR e o resultado da verificação.
    if (!charge || charge.status === SellerSubscriptionChargeStatus.Paid) {
      this.destroyBrick();
      this.paymentDialog.set(null);
    } else if (!charge.isPayable) {
      this.destroyBrick();
      if (this.paymentDialog() === 'card') this.paymentDialog.set(null);
    }

    if (charge && charge.status === SellerSubscriptionChargeStatus.Pending && !charge.isPayable) {
      this.startPolling(charge.chargeId);
    }
  }

  private startPolling(chargeId: string): void {
    this.stopPolling();

    this.pollSubscription = timer(0, CHARGE_POLL_INTERVAL_MS)
      .pipe(
        switchMap(() => this.subscriptions.getCharge(chargeId, { background: true })),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (charge) => {
          this.liveCharge.set(charge);
          if (charge.status === SellerSubscriptionChargeStatus.Paid) {
            this.stopPolling();
            this.paymentSuccess.set('Pagamento confirmado. Sua assinatura está em dia.');
            this.resetCancelPixState();
            this.destroyBrick();
            this.paymentDialog.set(null);
            this.load();
            return;
          }
          if (charge.status !== SellerSubscriptionChargeStatus.Pending || charge.isPayable) {
            this.stopPolling();
          }
        },
        error: () => this.stopPolling(),
      });
  }

  private stopPolling(): void {
    this.pollSubscription?.unsubscribe();
    this.pollSubscription = null;
  }

  private destroyBrick(): void {
    this.clearBrickTimer();
    // Invalida qualquer montagem em andamento: o controller que chegar depois será
    // desmontado por `mountCardForm` em vez de ficar preso ao container antigo.
    this.cardMountSession += 1;
    const controller = this.cardController;
    this.cardController = null;
    this.brickReady.set(false);
    this.brickLoading.set(false);
    if (!controller) return;
    try {
      void controller.unmount();
    } catch {
      // O Brick já saiu do DOM (fechamento do diálogo durante o unmount).
    }
  }

  private clearBrickTimer(): void {
    if (this.brickTimer === null) return;
    clearTimeout(this.brickTimer);
    this.brickTimer = null;
  }

  /** Abrir um diálogo recomeça a jornada: erros e avisos da tentativa anterior não valem mais. */
  private resetTransientPaymentState(): void {
    this.pixError.set(null);
    this.cardError.set(null);
    this.brickError.set(null);
    this.copyFeedback.set(null);
    this.copyFeedbackPositive.set(false);
    this.checkNotice.set(null);
    this.checkError.set(null);
    this.resetCancelPixState();
  }

  /** Zera a jornada de cancelamento do PIX: um novo pagamento/troca de aba a invalida. */
  private resetCancelPixState(): void {
    this.cancelPixConfirmVisible.set(false);
    this.cancelPixNotice.set(null);
    this.cancelPixNoticePositive.set(false);
    this.cancelPixError.set(null);
  }

  /**
   * Recusa síncrona: o servidor devolve 200 com a cobrança em `Failed` e o motivo no
   * `statusLabel`. O rótulo é texto final para o lojista; sem ele, usa o texto padrão.
   */
  private rejectionMessage(statusLabel: string | null | undefined, fallback: string): string {
    const label = typeof statusLabel === 'string' ? statusLabel.trim() : '';
    if (!label) return fallback;
    const sentence = label.endsWith('.') ? label.slice(0, -1) : label;
    return `${sentence}. ${fallback}`;
  }

  /**
   * O backend reescreve os corpos de erro como `application/problem+json`, onde a mensagem do
   * servidor fica em `detail`; `error` é o formato legado. `error.message` nunca é lido: em um
   * `HttpErrorResponse` ele é o texto técnico do Angular ("Http failure response for ...").
   */
  private serverErrorText(body: unknown): string | null {
    if (!body || typeof body !== 'object') return null;
    const record = body as { detail?: unknown; error?: unknown };
    for (const value of [record.detail, record.error]) {
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return null;
  }

  /** 400/409/502 vêm com a mensagem do servidor em `detail`; o texto dele é a melhor mensagem. */
  private paymentErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const body: unknown = error.error;
      if (typeof body === 'string' && body.trim()) return body.trim();
      const serverMessage = this.serverErrorText(body);
      if (serverMessage) return serverMessage;
      switch (error.status) {
        case 401:
        case 403:
          return 'Sua sessão expirou. Entre novamente para concluir o pagamento.';
        case 404:
          return 'Esta cobrança não está mais disponível. Atualize a página.';
        case 409:
          return 'Esta cobrança não aceita um novo pagamento. Atualize a página.';
        case 502:
          return 'O Mercado Pago não respondeu. Tente novamente em instantes.';
        default:
          return 'Não foi possível processar o pagamento agora. Tente novamente.';
      }
    }
    return 'Não foi possível processar o pagamento agora. Tente novamente.';
  }

  /**
   * A verificação manual só falha quando o servidor não respondeu: "ainda não pago" e
   * "não foi possível consultar o gateway" chegam como 200 com aviso, e o lojista não pode
   * ser levado a crer que perdeu o pagamento.
   */
  private verifyErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const serverMessage = this.serverErrorText(error.error);
      if (serverMessage) return serverMessage;
      switch (error.status) {
        case 401:
        case 403:
          return 'Sua sessão expirou. Entre novamente para verificar o pagamento.';
        case 404:
          return 'Esta cobrança não está mais disponível. Atualize a página.';
        case 502:
          return 'Não foi possível consultar o pagamento no Mercado Pago agora. Tente novamente em instantes.';
        default:
          return 'Não foi possível verificar o pagamento agora. Tente novamente em instantes.';
      }
    }
    return 'Não foi possível verificar o pagamento agora. Tente novamente em instantes.';
  }

  /**
   * O cancelamento só falha quando o servidor recusou: "já pago" e "ainda processando" chegam
   * como 200 com aviso. `409` traz o motivo final do servidor no corpo — sem ele o lojista não
   * sabe que o PIX continua vivo.
   */
  private cancelPixErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const serverMessage = this.serverErrorText(error.error);
      if (serverMessage) return serverMessage;
      switch (error.status) {
        case 401:
        case 403:
          return 'Sua sessão expirou. Entre novamente para cancelar o PIX.';
        case 404:
          return 'Esta cobrança não está mais disponível. Atualize a página.';
        case 409:
          return 'Não foi possível cancelar o PIX agora. Tente novamente em instantes.';
        case 502:
          return 'O Mercado Pago não respondeu. Tente novamente em instantes.';
        default:
          return 'Não foi possível cancelar o PIX agora. Tente novamente em instantes.';
      }
    }
    return 'Não foi possível cancelar o PIX agora. Tente novamente em instantes.';
  }

  private dueDaySuccessMessage(result: SellerSubscriptionDueDayUpdateResult): string {
    const day = `dia ${result.preferredDueDay}`;
    if (result.chargeMoved) {
      const from = this.formatDate(result.previousDueDateUtc);
      const to = this.formatDate(result.dueDateUtc);
      return `Vencimento atualizado para o ${day}. A cobrança em aberto passou de ${from} para ${to}.`;
    }
    return `Vencimento atualizado para o ${day}. As faturas já vencidas mantêm a data original; a próxima cobrança seguirá esse dia.`;
  }

  private dueDayErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      switch (error.status) {
        case 400:
          return 'Escolha um dia de vencimento entre 1 e 28.';
        case 401:
        case 403:
          return 'Sua sessão expirou. Entre novamente para alterar o vencimento.';
        case 404:
          return 'Não encontramos sua assinatura para alterar o vencimento. Atualize a página e tente novamente.';
        case 409:
          if (this.problemCode(error.error) === 'subscription_payment_in_progress') {
            return 'Existe um pagamento em andamento na cobrança em aberto. Conclua ou cancele o PIX antes de mudar o dia de vencimento.';
          }
          return 'A cobrança em aberto não pode ser movida agora. Atualize a página e tente novamente.';
        default:
          return 'Não foi possível alterar o dia de vencimento. Tente novamente em instantes.';
      }
    }
    return 'Não foi possível alterar o dia de vencimento. Tente novamente em instantes.';
  }

  private dueDayOutcomeMessage(outcome: SellerDueDayUpdateOutcome): string {
    switch (outcome) {
      case SellerDueDayUpdateOutcome.PaymentInProgress:
        return 'Existe um pagamento em andamento na cobrança em aberto. Conclua ou cancele o PIX antes de mudar o dia de vencimento.';
      case SellerDueDayUpdateOutcome.SubscriptionNotFound:
        return 'Não encontramos sua assinatura para alterar o vencimento. Atualize a página e tente novamente.';
      case SellerDueDayUpdateOutcome.InvalidDueDay:
        return 'Escolha um dia de vencimento entre 1 e 28.';
      default:
        return 'Não foi possível alterar o dia de vencimento. Tente novamente em instantes.';
    }
  }

  private contractErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      switch (error.status) {
        case 400:
          return 'A periodicidade escolhida não está disponível para este plano. Revalide a seleção.';
        case 403:
          return 'Você não tem permissão para alterar o plano desta loja.';
        case 404:
          return 'Não encontramos a loja ou o plano selecionado. Atualize a página e tente novamente.';
        case 409:
          if (this.problemCode(error.error) === 'subscription_payment_in_progress') {
            return 'Existe um pagamento em andamento do plano atual. Cancele o PIX em aberto ou, se o pagamento foi no cartão, aguarde a análise do Mercado Pago; depois refaça a troca.';
          }
          return 'A troca é somente para um plano de nível superior. Downgrade não é permitido.';
        default:
          return 'Não foi possível concluir a alteração agora. Tente novamente em instantes.';
      }
    }
    return 'Não foi possível concluir a alteração agora. Tente novamente em instantes.';
  }

  /** O `ProblemDetails` do contrato carrega um `code` estável para a tela distinguir os 409. */
  private problemCode(body: unknown): string | null {
    if (!body || typeof body !== 'object') return null;
    const record = body as { code?: unknown };
    return typeof record.code === 'string' ? record.code : null;
  }
}

/** Mantém o CPF visível no formato do documento enquanto o sinal guarda só dígitos. */
function formatCpfDigits(digits: string): string {
  const value = digits.replace(/\D/g, '').slice(0, 11);
  if (value.length <= 3) return value;
  if (value.length <= 6) return `${value.slice(0, 3)}.${value.slice(3)}`;
  if (value.length <= 9) return `${value.slice(0, 3)}.${value.slice(3, 6)}.${value.slice(6)}`;
  return `${value.slice(0, 3)}.${value.slice(3, 6)}.${value.slice(6, 9)}-${value.slice(9)}`;
}
