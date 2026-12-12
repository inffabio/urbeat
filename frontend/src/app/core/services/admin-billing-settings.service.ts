import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService } from './api.service';
import {
  SubscriptionBillingSettings,
  UpdateSubscriptionBillingSettingsRequest,
} from '../../shared/models/subscription.model';

/**
 * Parâmetros globais da régua de cobrança (dias de aviso, carência e canal padrão).
 * Editados no cartão "Parâmetros de Cobrança e Tolerância" da tela de Planos e lidos pelo
 * diretório de lojas para derivar o selo de vencimento de cada restaurante.
 */
@Injectable({ providedIn: 'root' })
export class AdminBillingSettingsService {
  private readonly api = inject(ApiService);

  get(): Observable<SubscriptionBillingSettings> {
    return this.api.get<SubscriptionBillingSettings>('/api/admin/billing/settings');
  }

  update(request: UpdateSubscriptionBillingSettingsRequest): Observable<SubscriptionBillingSettings> {
    return this.api.put<SubscriptionBillingSettings>('/api/admin/billing/settings', request);
  }
}
