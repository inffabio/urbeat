import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AdminBillingSettingsService } from './admin-billing-settings.service';

describe('AdminBillingSettingsService', () => {
  let service: AdminBillingSettingsService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AdminBillingSettingsService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('reads the global subscription billing settings', () => {
    const response = {
      warningDays: [10, 5, 2, 1],
      graceDays: 5,
      defaultChannel: 'Both',
    };
    service.get().subscribe((settings) => expect(settings).toEqual(response));

    const request = httpMock.expectOne('/api/admin/billing/settings');
    expect(request.request.method).toBe('GET');
    request.flush(response);
  });

  it('saves the settings with the channel as a name, which is how the backend DTO serializes it', () => {
    const payload = {
      warningDays: [10, 5, 2, 1],
      graceDays: 7,
      defaultChannel: 'Email' as const,
    };
    service.update(payload).subscribe((settings) => expect(settings.graceDays).toBe(7));

    const request = httpMock.expectOne('/api/admin/billing/settings');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual(payload);
    expect(request.request.body.defaultChannel).toBe('Email');
    request.flush({ ...payload });
  });
});
