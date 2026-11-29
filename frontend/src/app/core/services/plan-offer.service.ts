import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { resolveApiBaseUrl } from '../utils/api-base-url';
import { PublicPlanOffer } from '../../shared/models/plan-offer.model';

@Injectable({
  providedIn: 'root',
})
export class PlanOfferService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = resolveApiBaseUrl();

  getOffer(): Observable<PublicPlanOffer> {
    return this.http.get<PublicPlanOffer>(`${this.apiUrl}/api/public/plans`);
  }
}
