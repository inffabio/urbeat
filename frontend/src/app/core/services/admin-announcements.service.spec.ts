import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AdminAnnouncementsService } from './admin-announcements.service';
import {
  AnnouncementAudience,
  AnnouncementChannel,
} from '../../shared/models/platform-announcement.model';

describe('AdminAnnouncementsService', () => {
  let service: AdminAnnouncementsService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AdminAnnouncementsService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('lists the announcements sent through the admin endpoint', () => {
    service.list().subscribe((items) => expect(items).toEqual([]));

    const request = httpMock.expectOne('/api/admin/announcements');
    expect(request.request.method).toBe('GET');
    request.flush([]);
  });

  it('sends an announcement to every seller through in-app and e-mail as numeric enums', () => {
    const payload = {
      title: 'Manutenção programada',
      message: 'O painel ficará indisponível das 2h às 4h.',
      channel: AnnouncementChannel.Both,
      audience: AnnouncementAudience.AllSellers,
      targetSellerUserId: null,
    };

    service.create(payload).subscribe((created) => expect(created.recipientCount).toBe(120));

    const request = httpMock.expectOne('/api/admin/announcements');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      title: 'Manutenção programada',
      message: 'O painel ficará indisponível das 2h às 4h.',
      channel: 3,
      audience: 1,
      targetSellerUserId: null,
    });
    request.flush({ ...payload, id: 'a1', recipientCount: 120, createdAtUtc: '2026-12-10T12:00:00Z' });
  });

  it('targets a single seller when the audience is specific', () => {
    service
      .create({
        title: 'Contato',
        message: 'Precisamos falar sobre sua conta.',
        channel: AnnouncementChannel.InApp,
        audience: AnnouncementAudience.SpecificSeller,
        targetSellerUserId: 'seller-1',
      })
      .subscribe();

    const request = httpMock.expectOne('/api/admin/announcements');
    expect(request.request.body.audience).toBe(2);
    expect(request.request.body.targetSellerUserId).toBe('seller-1');
    request.flush({});
  });
});
