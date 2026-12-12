import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService } from './api.service';
import {
  CreatePlatformAnnouncementRequest,
  PlatformAnnouncement,
} from '../../shared/models/platform-announcement.model';

/**
 * Cliente do comunicado de plataforma enviado pelo admin ("Enviar Comunicado / Suporte").
 * A entrega é feita pelo servidor: o 201 confirma que o comunicado foi criado e despachado.
 */
@Injectable({ providedIn: 'root' })
export class AdminAnnouncementsService {
  private readonly api = inject(ApiService);

  list(): Observable<PlatformAnnouncement[]> {
    return this.api.get<PlatformAnnouncement[]>('/api/admin/announcements');
  }

  create(request: CreatePlatformAnnouncementRequest): Observable<PlatformAnnouncement> {
    return this.api.post<PlatformAnnouncement>('/api/admin/announcements', request);
  }
}
