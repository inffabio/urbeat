/**
 * Os valores numéricos espelham o enum `SellerSubscriptionBillingStatus` do
 * backend. O servidor emite atualmente Active=1, Overdue=2 e Blocked=3;
 * DueSoon e Cancelled ficam reservados para estados futuros do servidor.
 */
export enum SellerSubscriptionBillingStatus {
  Active = 1,
  Overdue = 2,
  Blocked = 3,
  DueSoon = 4,
  Cancelled = 5,
}

/** Espelha `SubscriptionBillingPeriod` no backend. */
export enum SubscriptionBillingPeriod {
  Monthly = 1,
  Annual = 2,
}

/** Espelha `SellerSubscriptionChargeStatus` no backend. */
export enum SellerSubscriptionChargeStatus {
  AwaitingGateway = 1,
  Pending = 2,
  Paid = 3,
  Failed = 4,
  Cancelled = 5,
}

/** Espelha `SubscriptionPaymentMethod` no backend; vai no corpo como número. */
export enum SubscriptionPaymentMethod {
  Pix = 1,
  CreditCard = 2,
}

/** Espelha `SellerDueDayUpdateOutcome` no backend. */
export enum SellerDueDayUpdateOutcome {
  Updated = 1,
  SubscriptionNotFound = 2,
  PaymentInProgress = 3,
  InvalidDueDay = 4,
}

/** Faixa aceita pelo servidor: 29 a 31 não existem em todo mês. */
export const MIN_PREFERRED_DUE_DAY = 1;
export const MAX_PREFERRED_DUE_DAY = 28;

export type BillingPeriodQuery = 'monthly' | 'annual';

export const BILLING_PERIOD_LABELS: Record<SubscriptionBillingPeriod, string> = {
  [SubscriptionBillingPeriod.Monthly]: 'Mensal',
  [SubscriptionBillingPeriod.Annual]: 'Anual',
};

export function billingPeriodToQuery(period: SubscriptionBillingPeriod): BillingPeriodQuery {
  return period === SubscriptionBillingPeriod.Annual ? 'annual' : 'monthly';
}

export function queryToBillingPeriod(value: string | null | undefined): SubscriptionBillingPeriod | null {
  if (value === 'annual') return SubscriptionBillingPeriod.Annual;
  if (value === 'monthly') return SubscriptionBillingPeriod.Monthly;
  return null;
}

export interface BillingPeriodOption {
  period: SubscriptionBillingPeriod;
  amount: number;
  label: string;
  discountPercent?: number;
}

/** Opções de periodicidade habilitadas no plano retornado pelo servidor. */
export function subscriptionPlanPeriodOptions(plan: SellerSubscriptionPlan): BillingPeriodOption[] {
  const options: BillingPeriodOption[] = [];
  if (plan.monthlyEnabled) {
    options.push({
      period: SubscriptionBillingPeriod.Monthly,
      amount: plan.monthlyAmount,
      label: 'Mensal',
    });
  }
  if (plan.annualEnabled) {
    options.push({
      period: SubscriptionBillingPeriod.Annual,
      amount: plan.annualAmount,
      label: 'Anual',
      discountPercent: plan.annualDiscountPercent,
    });
  }
  return options;
}

/**
 * Cobrança aberta do ciclo devolvida em `currentCharge`. Os campos de gateway só
 * vêm preenchidos depois que o lojista inicia um pagamento (PIX pendente ou
 * cartão em análise). `status` e `billingPeriod` são numéricos no fio.
 */
export interface CurrentSubscriptionCharge {
  chargeId: string;
  planName: string;
  amount: number;
  billingPeriod: SubscriptionBillingPeriod;
  status: SellerSubscriptionChargeStatus;
  statusLabel: string;
  dueDateUtc: string;
  dueDateLabel: string;
  billingPeriodStartUtc?: string | null;
  billingPeriodEndUtc?: string | null;
  /** O servidor decide quando a cobrança aceita um novo pagamento. */
  isPayable: boolean;
  gatewayPaymentId?: string | null;
  gatewayPaymentMethodId?: string | null;
  gatewayPaymentTypeId?: string | null;
  gatewayStatus?: string | null;
  gatewayStatusDetail?: string | null;
  qrCode?: string | null;
  qrCodeBase64?: string | null;
  ticketUrl?: string | null;
  paymentExpiresAtUtc?: string | null;
  paidAtUtc?: string | null;
  /** Cobrança enviada ao ambiente de teste do Mercado Pago: nenhum dinheiro real. */
  isSandbox: boolean;
}

export interface SellerSubscriptionMyResponse {
  hasSubscription: boolean;
  storeId?: string | null;
  planId?: string | null;
  planName?: string | null;
  planDescription?: string | null;
  planAmount?: number | null;
  billingPeriod?: SubscriptionBillingPeriod | null;
  billingPeriodLabel?: string | null;
  planLevel?: number | null;
  nextChargeAmount?: number | null;
  trialDays?: number | null;
  trialEndsAtUtc?: string | null;
  isTrialActive?: boolean;
  isTrialExpired?: boolean;
  trialDaysRemaining?: number | null;
  /** Janela de lembrete (`Subscription.DueSoonDays`, padrão 5) calculada no servidor. */
  isDueSoon?: boolean;
  hasGatewaySubscription?: boolean;
  hasPendingGatewayCharge?: boolean;
  pendingChargeAmount?: number | null;
  pendingChargeDueDateUtc?: string | null;
  currentCharge?: CurrentSubscriptionCharge | null;
  billingStatus?: SellerSubscriptionBillingStatus | null;
  nextDueDateUtc?: string | null;
  /** Dia de vencimento preferencial (1 a 28) escolhido pelo lojista; nulo quando não definido. */
  preferredDueDay?: number | null;
  lastChargeStatus: string;
  storeBlocked: boolean;
  regularizationMessage: string;
}

/** Corpo de `PUT /api/subscriptions/my/due-day`. */
export interface UpdateSellerSubscriptionDueDayRequest {
  preferredDueDay: number;
}

/**
 * Efeito da troca do dia de vencimento: uma cobrança futura em aberto acompanha o
 * novo dia; uma cobrança já vencida permanece onde está.
 */
export interface SellerSubscriptionDueDayUpdateResult {
  outcome: SellerDueDayUpdateOutcome;
  preferredDueDay: number;
  /** Cobrança em aberto deslocada para o novo dia, quando houve deslocamento. */
  movedChargeId?: string | null;
  previousDueDateUtc?: string | null;
  /** Vencimento vigente após a troca (o mesmo da cobrança quando ela não se move). */
  dueDateUtc?: string | null;
  chargeMoved: boolean;
}

export interface SellerSubscriptionChargeHistoryItem {
  gatewayChargeId: string;
  gatewayStatus: string;
  billingStatus: SellerSubscriptionBillingStatus;
  dueDateUtc: string;
  billingPeriodStartUtc?: string | null;
  billingPeriodEndUtc?: string | null;
  paidAtUtc?: string | null;
  amount?: number | null;
  externalReference?: string | null;
  isGatewayPending?: boolean;
  createdAtUtc?: string;
}

/**
 * Plano ativo devolvido por `GET /api/subscriptions/plans`. Preço, trial e
 * benefícios são definidos pelo servidor; o cliente nunca os envia de volta.
 * `amount` é o alias legado do preço mensal.
 */
export interface SellerSubscriptionPlan {
  id: string;
  name: string;
  amount: number;
  monthlyAmount: number;
  annualAmount: number;
  annualDiscountPercent: number;
  monthlyEnabled: boolean;
  annualEnabled: boolean;
  description: string;
  isActive: boolean;
  trialDays: number;
  benefits: string[];
  level: number;
}

/**
 * Contrato mínimo aceito por `POST /api/subscriptions/contract`. Preço,
 * duração do trial e datas são calculados no servidor. A troca é somente
 * upgrade para um plano de nível superior.
 */
export interface ContractSellerSubscriptionRequest {
  storeId: string;
  planId: string;
  billingPeriod?: SubscriptionBillingPeriod;
}

export interface ContractSellerSubscriptionResponse {
  subscriptionId: string;
  storeId: string;
  sellerUserId: string;
  planName: string;
  planDescription: string;
  planAmount: number;
  billingPeriod: SubscriptionBillingPeriod;
  status: SellerSubscriptionBillingStatus;
  startDateUtc: string;
  trialEndsAtUtc?: string | null;
  nextBillingDateUtc: string;
  awaitingGateway?: boolean;
}

/**
 * Configuração devolvida por `GET /api/subscriptions/payment-brick`. A public key
 * é a de plataforma; valor e e-mail vêm do servidor para o Brick não depender de
 * dados editáveis no cliente.
 */
export interface SubscriptionPaymentBrickConfiguration {
  publicKey: string;
  chargeId: string;
  planName: string;
  amount: number;
  amountInCents: number;
  payerEmail: string;
  /** O backend ainda não preenche nome/sobrenome; sempre `null` hoje. */
  payerFirstName: string | null;
  payerLastName: string | null;
  maxInstallments: number;
  /** A tela exibe o aviso de ambiente de teste para que o lojista não ache que foi cobrado. */
  isSandbox: boolean;
}

/** Corpo de `POST /api/subscriptions/charges/{chargeId}/payments`. */
export interface CreateSubscriptionChargePaymentRequest {
  paymentMethod: SubscriptionPaymentMethod;
  cardToken?: string | null;
  paymentMethodId?: string | null;
  paymentTypeId?: string | null;
  installments?: number | null;
  issuerId?: string | null;
  payerCpf?: string | null;
}

export interface CreateSubscriptionChargePaymentResponse {
  charge: CurrentSubscriptionCharge;
  paymentId: string;
  status: string;
  statusDetail?: string | null;
  isSimulated: boolean;
  /** Verdadeiro quando o pagamento foi criado no sandbox: nenhuma cobrança real. */
  isSandbox: boolean;
}

/**
 * Resposta de `POST /api/subscriptions/charges/{chargeId}/verify` ("Já paguei, verificar
 * agora"). O estado da cobrança é o persistido; `gatewayChecked` distingue "o Mercado Pago
 * respondeu e nada mudou" de "não foi possível consultar", e a `notice` é informativa —
 * nunca erro de formulário.
 */
export interface VerifySubscriptionChargeResponse {
  charge: CurrentSubscriptionCharge;
  gatewayChecked: boolean;
  paymentConfirmed: boolean;
  unverifiable: boolean;
  notice?: string | null;
}

/**
 * Resposta de `POST /api/subscriptions/charges/{chargeId}/pix/cancel` ("Cancelar PIX e pagar
 * com cartão"). `cancelled` indica que o PIX foi cancelado nesta requisição e a cobrança voltou
 * a aceitar pagamento; `paymentConfirmed` indica que ele já havia sido pago — a cobrança paga
 * nunca é descartada. O desfecho informativo vem em `notice` como no `verify`.
 */
export interface CancelSubscriptionChargePixResponse {
  charge: CurrentSubscriptionCharge;
  gatewayChecked: boolean;
  cancelled: boolean;
  paymentConfirmed: boolean;
  notice?: string | null;
}

export interface AdminPlan {
  id: string;
  name: string;
  amount: number;
  monthlyAmount: number;
  annualAmount: number;
  annualDiscountPercent: number;
  monthlyEnabled: boolean;
  annualEnabled: boolean;
  description: string;
  isActive: boolean;
  trialDays: number;
  benefits: string[];
  level: number;
}

export interface AdminPlansQuery {
  page?: number;
  pageSize?: number;
}

export interface PagedAdminPlans {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  items: AdminPlan[];
}

export interface CreatePlanRequest {
  name: string;
  monthlyAmount: number;
  description: string;
  isActive: boolean;
  trialDays?: number;
  benefits?: string[];
  monthlyEnabled?: boolean;
  annualEnabled?: boolean;
  annualDiscountPercent?: number;
  level?: number;
}

export interface UpdatePlanRequest {
  name: string;
  monthlyAmount?: number;
  description: string;
  trialDays?: number;
  benefits?: string[];
  monthlyEnabled?: boolean;
  annualEnabled?: boolean;
  annualDiscountPercent?: number;
  level?: number;
}

export interface GatewayConfiguration {
  id: string;
  planId: string;
  provider: string;
  environment: string;
  apiBaseUrl: string;
  webhookUrl: string;
  hasApiKey: boolean;
  hasWebhookSecret: boolean;
  isEnabled: boolean;
  updatedAtUtc?: string | null;
}

export interface UpdateGatewayConfigurationRequest {
  provider: string;
  environment: string;
  apiBaseUrl: string;
  webhookUrl: string;
  apiKeySecretReference?: string | null;
  webhookSecretReference?: string | null;
  isEnabled: boolean;
}

/**
 * Canal padrão da régua de cobrança. O DTO do backend carrega
 * `[JsonConverter(typeof(JsonStringEnumConverter))]`, então este contrato trafega como
 * nome ("InApp" | "Email" | "Both") — diferente dos enums de comunicado, que vão como número.
 */
export type SubscriptionBillingChannel = 'InApp' | 'Email' | 'Both';

export const SUBSCRIPTION_BILLING_CHANNEL_LABELS: Record<SubscriptionBillingChannel, string> = {
  InApp: 'Sininho',
  Email: 'E-mail',
  Both: 'Sininho e e-mail',
};

/** Parâmetros globais de cobrança e tolerância, editáveis na tela de Planos. */
export interface SubscriptionBillingSettings {
  /** Dias antes do vencimento em que a régua avisa, em ordem decrescente. */
  warningDays: number[];
  /** Dias de carência após o vencimento antes de bloquear a loja. */
  graceDays: number;
  defaultChannel: SubscriptionBillingChannel;
}

export type UpdateSubscriptionBillingSettingsRequest = SubscriptionBillingSettings;
