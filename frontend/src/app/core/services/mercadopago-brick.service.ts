import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { MercadoPagoBrickLoader } from './mercadopago-brick.loader';
import type {
  MercadoPagoBrickCallbacks,
  MercadoPagoBrickController,
  MercadoPagoCardPaymentBrickCallbacks,
  MercadoPagoConstructor,
} from './mercadopago-sdk.types';

interface CreateBrickOptionsBase {
  /** Public key de plataforma devolvida pelo backend em `/api/subscriptions/payment-brick`. */
  readonly publicKey: string;
  /** Id de um elemento já presente no DOM — o Brick é montado dentro dele. */
  readonly containerId: string;
  readonly amount: number;
  readonly payerEmail?: string;
  readonly maxInstallments?: number;
}

export interface CreatePaymentBrickOptions extends CreateBrickOptionsBase {
  readonly brick: 'payment';
  readonly callbacks?: MercadoPagoBrickCallbacks;
}

export interface CreateCardPaymentBrickOptions extends CreateBrickOptionsBase {
  readonly brick: 'cardPayment';
  readonly callbacks?: MercadoPagoCardPaymentBrickCallbacks;
}

export type CreateBrickOptions = CreatePaymentBrickOptions | CreateCardPaymentBrickOptions;

/**
 * Monta o Brick do Mercado Pago na tela de mensalidade.
 *
 * O SDK é carregado sob demanda e tokeniza o cartão no navegador; o token
 * resultante vai para o backend, que é quem cria o pagamento com a access token
 * de plataforma. Nada secreto — nem o token do cartão — é persistido aqui.
 *
 * Dois Bricks são usados: o `cardPayment` fixa o cartão de crédito (sem seletor de
 * meio) e entrega o payload plano ao `onSubmit`; o `payment` genérico entrega o
 * envelope `selectedPaymentMethod`/`formData`.
 *
 * Toda falha de carregamento ou de montagem resolve `null` em vez de rejeitar:
 * a tela então oferece o fallback (PIX / tentar novamente) sem quebrar o fluxo.
 */
@Injectable({ providedIn: 'root' })
export class MercadoPagoBrickService {
  private readonly loader = new MercadoPagoBrickLoader(inject(DOCUMENT));

  /** Carrega (ou reaproveita) o SDK; `null` quando bloqueado, lento ou indisponível. */
  load(): Promise<MercadoPagoConstructor | null> {
    return this.loader.load();
  }

  /**
   * Cria o Brick dentro de `containerId`. O chamador é dono do controller e deve
   * chamar `unmount()` ao fechar o diálogo ou destruir o componente.
   */
  async createPaymentBrick(
    options: CreateBrickOptions,
  ): Promise<MercadoPagoBrickController | null> {
    const publicKey = options.publicKey?.trim() ?? '';
    const containerId = options.containerId?.trim() ?? '';
    if (!publicKey || !containerId) return null;

    let ctor: MercadoPagoConstructor | null;
    try {
      ctor = await this.load();
    } catch {
      return null;
    }
    if (!ctor) return null;

    try {
      const instance = new ctor(publicKey, { locale: 'pt-BR' });
      const initialization = {
        amount: options.amount,
        ...(options.payerEmail ? { payer: { email: options.payerEmail } } : {}),
      };

      if (options.brick === 'cardPayment') {
        return await instance.bricks().create('cardPayment', containerId, {
          initialization,
          customization: {
            // O Brick dedicado aceita exclusion explícita e mantém só o crédito.
            paymentMethods: {
              maxInstallments: options.maxInstallments ?? 12,
              types: { excluded: ['debit_card', 'prepaid_card'] },
            },
            visual: {
              // A tela já desenha o título do diálogo e as bandeiras: repetir no Brick
              // desperdiça espaço e duplica a informação.
              hideFormTitle: true,
              style: { theme: 'default' },
            },
          },
          locale: 'pt-BR',
          callbacks: options.callbacks,
        });
      }

      return await instance.bricks().create('payment', containerId, {
        initialization,
        customization: {
          // No Payment Brick, excluir um meio de pagamento é omitir a chave: 'none' é inválido
          // e o SDK responde "Payment Method (debit_card): [none] is invalid". Só o cartão de
          // crédito fica habilitado porque o backend só aceita `SubscriptionPaymentMethod.CreditCard`.
          paymentMethods: { creditCard: 'all' },
          visual: {
            style: { theme: 'default' },
          },
        },
        locale: 'pt-BR',
        callbacks: options.callbacks,
      });
    } catch {
      return null;
    }
  }
}
