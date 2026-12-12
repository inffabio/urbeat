import { Injectable, inject } from '@angular/core';
import { HttpContext, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  CancelSubscriptionChargePixResponse,
  ContractSellerSubscriptionRequest,
  ContractSellerSubscriptionResponse,
  CreateSubscriptionChargePaymentRequest,
  CreateSubscriptionChargePaymentResponse,
  CurrentSubscriptionCharge,
  SellerSubscriptionChargeHistoryItem,
  SellerSubscriptionDueDayUpdateResult,
  SellerSubscriptionMyResponse,
  SellerSubscriptionPlan,
  SubscriptionPaymentBrickConfiguration,
  VerifySubscriptionChargeResponse,
} from '../../shared/models/subscription.model';
import {
  SKIP_GLOBAL_ERROR_TOAST,
  SKIP_SERVER_ACCESS_OVERLAY,
} from '../interceptors/server-access.context';
import { ApiService } from './api.service';

@Injectable({ providedIn: 'root' })
export class SubscriptionService {
  private readonly api = inject(ApiService);

  getMySubscription(): Observable<SellerSubscriptionMyResponse> {
    return this.api.get<SellerSubscriptionMyResponse>('/api/subscriptions/my');
  }

  listMyCharges(): Observable<SellerSubscriptionChargeHistoryItem[]> {
    return this.api.get<SellerSubscriptionChargeHistoryItem[]>('/api/subscriptions/my/charges');
  }

  /** Planos ativos disponíveis para contratação. O backend filtra por `IsActive`. */
  listPlans(): Observable<SellerSubscriptionPlan[]> {
    return this.api.get<SellerSubscriptionPlan[]>('/api/subscriptions/plans');
  }

  /**
   * Contrata um plano para a própria loja. Apenas `storeId` e `planId` são
   * enviados: o servidor valida o ownership, o plano ativo, o preço e o trial.
   */
  contract(
    request: ContractSellerSubscriptionRequest,
  ): Observable<ContractSellerSubscriptionResponse> {
    return this.api.post<ContractSellerSubscriptionResponse>('/api/subscriptions/contract', request);
  }

  /**
   * Public key de plataforma e dados da cobrança para montar o Payment Brick.
   * O servidor responde 404 quando a cobrança não está mais pagável.
   */
  getPaymentBrickConfiguration(
    chargeId: string,
  ): Observable<SubscriptionPaymentBrickConfiguration> {
    const params = new HttpParams().set('chargeId', chargeId);
    return this.api.get<SubscriptionPaymentBrickConfiguration>(
      '/api/subscriptions/payment-brick',
      params,
    );
  }

  /** Cria o pagamento no Mercado Pago. Validação, valor e chave de idempotência são do servidor. */
  createChargePayment(
    chargeId: string,
    request: CreateSubscriptionChargePaymentRequest,
  ): Observable<CreateSubscriptionChargePaymentResponse> {
    return this.api.post<CreateSubscriptionChargePaymentResponse>(
      `/api/subscriptions/charges/${chargeId}/payments`,
      request,
    );
  }

  /**
   * "Já paguei, verificar agora": pede ao servidor que consulte o Mercado Pago e aplique o
   * estado devolvido. Sem corpo — o id da cobrança é a única entrada. Sem isso o botão só
   * releria o banco e nunca confirmaria nada.
   */
  verifyCharge(chargeId: string): Observable<VerifySubscriptionChargeResponse> {
    return this.api.post<VerifySubscriptionChargeResponse>(
      `/api/subscriptions/charges/${chargeId}/verify`,
      {},
    );
  }

  /**
   * "Cancelar PIX e pagar com cartão": pede ao servidor que cancele no Mercado Pago o PIX em
   * aberto e devolva a cobrança liberada para um novo pagamento. Sem corpo — o id da cobrança é
   * a única entrada. A resposta é sempre o estado persistido: o desfecho vai em
   * `cancelled`/`paymentConfirmed`.
   */
  cancelChargePix(chargeId: string): Observable<CancelSubscriptionChargePixResponse> {
    return this.api.post<CancelSubscriptionChargePixResponse>(
      `/api/subscriptions/charges/${chargeId}/pix/cancel`,
      {},
    );
  }

  /**
   * Estado atual da cobrança, usado no polling do PIX. Em segundo plano a
   * falha transitória não pode virar toast nem overlay de erro.
   */
  getCharge(chargeId: string, options?: { background?: boolean }): Observable<CurrentSubscriptionCharge> {    const context = options?.background
      ? new HttpContext()
          .set(SKIP_SERVER_ACCESS_OVERLAY, true)
          .set(SKIP_GLOBAL_ERROR_TOAST, true)
      : undefined;
    return this.api.get<CurrentSubscriptionCharge>(
      `/api/subscriptions/charges/${chargeId}`,
      undefined,
      context,
    );
  }

  /**
   * Define o dia de vencimento preferencial (1 a 28). O servidor decide o efeito:
   * uma cobrança futura em aberto acompanha o novo dia, uma já vencida não se move,
   * e um pagamento em andamento responde 409 com `subscription_payment_in_progress`.
   */
  updateDueDay(preferredDueDay: number): Observable<SellerSubscriptionDueDayUpdateResult> {
    return this.api.put<SellerSubscriptionDueDayUpdateResult>('/api/subscriptions/my/due-day', {
      preferredDueDay,
    });
  }
}
