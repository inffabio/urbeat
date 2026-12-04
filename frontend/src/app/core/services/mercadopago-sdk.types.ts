/**
 * Minimal, hand-written surface of the Mercado Pago JS SDK (v2) used by urbeat.
 *
 * Only the members the payment Brick actually calls are declared. Everything
 * else stays untyped instead of widening the project to `any`. The card data
 * returned by `onSubmit` is an *opaque* token produced by Mercado Pago in the
 * browser: it must be forwarded to `POST /api/subscriptions/charges/{id}/payments`
 * and never inspected or persisted.
 */

export interface MercadoPagoCardFormData {
  /** Single-use card token created by Mercado Pago in the browser. */
  readonly token?: string;
  readonly installments?: number;
  readonly issuer_id?: string;
  readonly payment_method_id?: string;
  readonly payment_type_id?: string;
  readonly transaction_amount?: number;
  readonly payer?: {
    readonly email?: string;
    readonly identification?: {
      readonly type?: string;
      readonly number?: string;
    };
  };
}

export interface MercadoPagoBrickError {
  readonly message?: string;
  readonly cause?: string;
}

/**
 * Envelope entregue ao `onSubmit` do **Payment** Brick (`bricks().create('payment', …)`).
 * O formulário de cartão dedicado (`bricks().create('cardPayment', …)`) entrega
 * `MercadoPagoCardFormData` direto, sem envelope — são contratos diferentes e a
 * tela usa o `cardPayment` quando quer o cartão de crédito já fixado.
 */
export interface MercadoPagoPaymentBrickSubmitData {
  /** Meio escolhido pelo lojista; a tela habilita apenas cartão de crédito. */
  readonly selectedPaymentMethod?: string;
  /** Payload do cartão; ausente quando o meio não é cartão ou a tokenização falhou. */
  readonly formData?: MercadoPagoCardFormData;
}

export interface MercadoPagoBrickCallbacks {
  readonly onReady?: () => void;
  /** Return a rejected promise to keep the Brick mounted after a failed payment. */
  readonly onSubmit?: (submission: MercadoPagoPaymentBrickSubmitData) => Promise<void> | void;
  readonly onError?: (error: MercadoPagoBrickError) => void;
  readonly onBinChange?: (bin: string) => void;
}

export interface MercadoPagoPaymentBrickInitialization {
  readonly amount: number;
  readonly payer?: { readonly email?: string };
}

export interface MercadoPagoPaymentBrickSettings {
  readonly initialization: MercadoPagoPaymentBrickInitialization;
  readonly customization?: Record<string, unknown>;
  readonly callbacks?: MercadoPagoBrickCallbacks;
  readonly locale?: string;
}

/**
 * Callbacks do **Card Payment** Brick. O `onSubmit` recebe o payload plano do
 * cartão (já tokenizado pelo SDK), sem o envelope `selectedPaymentMethod`/`formData`.
 */
export interface MercadoPagoCardPaymentBrickCallbacks {
  readonly onReady?: () => void;
  /** Return a rejected promise to keep the Brick mounted after a failed payment. */
  readonly onSubmit?: (card: MercadoPagoCardFormData) => Promise<void> | void;
  readonly onError?: (error: MercadoPagoBrickError) => void;
  readonly onBinChange?: (bin: string) => void;
}

export interface MercadoPagoCardPaymentBrickCustomization {
  readonly paymentMethods?: {
    readonly maxInstallments?: number;
    readonly types?: {
      readonly excluded?: readonly ('credit_card' | 'debit_card' | 'prepaid_card')[];
    };
  };
  readonly visual?: {
    /** Esconde o título nativo do Brick: a tela já tem o cabeçalho do diálogo. */
    readonly hideFormTitle?: boolean;
    readonly style?: { readonly theme?: 'default' | 'dark' | 'flat' };
  };
}

export interface MercadoPagoCardPaymentBrickSettings {
  readonly initialization: MercadoPagoPaymentBrickInitialization;
  readonly customization?: MercadoPagoCardPaymentBrickCustomization;
  readonly callbacks?: MercadoPagoCardPaymentBrickCallbacks;
  readonly locale?: string;
}

/** Handle returned by `bricks().create`; `unmount` removes the Brick from the DOM. */
export interface MercadoPagoBrickController {
  unmount(): Promise<void> | void;
}

export interface MercadoPagoBricksBuilder {
  create(
    brick: 'payment',
    containerId: string,
    settings: MercadoPagoPaymentBrickSettings,
  ): Promise<MercadoPagoBrickController>;
  create(
    brick: 'cardPayment',
    containerId: string,
    settings: MercadoPagoCardPaymentBrickSettings,
  ): Promise<MercadoPagoBrickController>;
}

export interface MercadoPagoInstance {
  bricks(): MercadoPagoBricksBuilder;
}

export interface MercadoPagoConstructorOptions {
  readonly locale?: string;
}

export type MercadoPagoConstructor = new (
  publicKey: string,
  options?: MercadoPagoConstructorOptions,
) => MercadoPagoInstance;

declare global {
  interface Window {
    /** Global class populated by the Mercado Pago JS SDK script. */
    MercadoPago?: MercadoPagoConstructor;
  }
}
