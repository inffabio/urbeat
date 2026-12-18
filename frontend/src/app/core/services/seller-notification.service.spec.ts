import { HttpContext, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SKIP_GLOBAL_ERROR_TOAST } from '../interceptors/server-access.context';
import {
  NotificationType,
  SellerNotificationSource,
} from '../../shared/models/seller-notification.model';
import { ApiService } from './api.service';
import { SellerNotificationService } from './seller-notification.service';

describe('SellerNotificationService', () => {
  let service: SellerNotificationService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [SellerNotificationService, ApiService, provideHttpClient(), provideHttpClientTesting()],
    });

    service = TestBed.inject(SellerNotificationService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should forward the HttpContext to the list request', () => {
    const context = new HttpContext().set(SKIP_GLOBAL_ERROR_TOAST, true);

    service.list(context).subscribe();

    const req = httpMock.expectOne('/api/seller/notifications');
    expect(req.request.context.get(SKIP_GLOBAL_ERROR_TOAST)).toBe(true);
    req.flush({ unreadCount: 0, items: [] });
  });

  it('should list seller notifications', () => {
    service.list().subscribe((res) => {
      expect(res.unreadCount).toBe(1);
      expect(res.items[0].type).toBe(NotificationType.NewOrder);
    });

    const req = httpMock.expectOne('/api/seller/notifications');
    expect(req.request.method).toBe('GET');
    req.flush({
      unreadCount: 1,
      items: [
        {
          id: 'n1',
          orderId: 'o1',
          type: 1,
          title: 'Novo pedido recebido',
          message: 'Pedido #123',
          isRead: false,
          createdAtUtc: '2026-07-29T10:00:00Z',
        },
      ],
    });
  });

  it('should expose the source and link of inbox items', () => {
    service.list().subscribe((res) => {
      expect(res.items[0].source).toBe(SellerNotificationSource.Announcement);
      expect(res.items[0].linkUrl).toBe('/app/mensalidade');
      expect(res.items[0].orderId).toBeNull();
      expect(res.items[0].type).toBeNull();
    });

    const req = httpMock.expectOne('/api/seller/notifications');
    req.flush({
      unreadCount: 2,
      items: [
        {
          id: 'inbox-1',
          orderId: null,
          source: 3,
          type: null,
          title: 'Comunicado da plataforma',
          message: 'Manutenção programada.',
          linkUrl: '/app/mensalidade',
          isRead: false,
          createdAtUtc: '2026-07-29T10:00:00Z',
        },
      ],
    });
  });

  it('should mark a single notification as read', () => {
    let completed = false;
    service.markAsRead('n1').subscribe({ complete: () => (completed = true) });

    const req = httpMock.expectOne('/api/seller/notifications/n1/read');
    expect(req.request.method).toBe('PATCH');
    req.flush(null);

    expect(completed).toBe(true);
  });

  it('should mark all notifications as read', () => {
    let completed = false;
    service.markAllAsRead().subscribe({ complete: () => (completed = true) });

    const req = httpMock.expectOne('/api/seller/notifications/read-all');
    expect(req.request.method).toBe('PATCH');
    req.flush(null);

    expect(completed).toBe(true);
  });
});
