import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { AdminAnnouncementsService } from '../../core/services/admin-announcements.service';
import { AdminBillingSettingsService } from '../../core/services/admin-billing-settings.service';
import { AdminPlansService } from '../../core/services/admin-plans.service';
import { AdminStoresService } from '../../core/services/admin-stores.service';
import { ToastService } from '../../core/services/toast.service';
import {
  AdminStoreSummary,
  PagedAdminStoreSummary,
} from '../../shared/models/admin-store.model';
import {
  AnnouncementAudience,
  AnnouncementChannel,
  PlatformAnnouncement,
} from '../../shared/models/platform-announcement.model';
import {
  AdminPlan,
  GatewayConfiguration,
  PagedAdminPlans,
  SubscriptionBillingSettings,
} from '../../shared/models/subscription.model';
import { AdminPlansPageComponent } from './admin-plans-page.component';

const PLAN: AdminPlan = {
  id: 'plan-1',
  name: 'Crescer',
  amount: 39.9,
  monthlyAmount: 39.9,
  annualAmount: 407.0,
  annualDiscountPercent: 15,
  monthlyEnabled: true,
  annualEnabled: true,
  description: 'Para negócios em crescimento.',
  isActive: true,
  trialDays: 15,
  benefits: ['Relatórios de vendas'],
  level: 1,
};

const GATEWAY: GatewayConfiguration = {
  id: 'gateway-1',
  planId: 'plan-1',
  provider: 'Asaas',
  environment: 'Sandbox',
  apiBaseUrl: 'https://sandbox.asaas.com',
  webhookUrl: '',
  hasApiKey: true,
  hasWebhookSecret: false,
  isEnabled: false,
  updatedAtUtc: '2026-11-18T00:00:00Z',
};

const BILLING: SubscriptionBillingSettings = {
  warningDays: [10, 5, 2, 1],
  graceDays: 5,
  defaultChannel: 'Both',
};

const ANNOUNCEMENT: PlatformAnnouncement = {
  id: 'announcement-1',
  title: 'Manutenção programada',
  message: 'Voltamos às 23h.',
  channel: AnnouncementChannel.Both,
  audience: AnnouncementAudience.AllSellers,
  recipientCount: 12,
  createdAtUtc: '2026-12-10T12:00:00Z',
};

function pagedPlans(
  items: AdminPlan[],
  overrides: Partial<PagedAdminPlans> = {},
): PagedAdminPlans {
  return {
    page: 1,
    pageSize: 10,
    totalItems: items.length,
    totalPages: items.length > 0 ? 1 : 0,
    items,
    ...overrides,
  };
}

const STORE: AdminStoreSummary = {
  id: 'store-1',
  name: 'Cantina do Zé',
  slug: 'cantina-do-ze',
  logoUrl: null,
  owner: { userId: 'user-1', email: 'ze@example.com', name: 'Zé da Cantina' },
  status: 'Active',
  isPublished: true,
  isOpen: true,
  isSubscriptionBlocked: false,
  subscription: { status: 'Active', planName: 'Crescer', nextDueDateUtc: '2026-12-20T00:00:00Z' },
  createdAtUtc: '2026-01-05T12:00:00Z',
  updatedAtUtc: '2026-11-05T12:00:00Z',
};

function pagedStores(items: AdminStoreSummary[]): PagedAdminStoreSummary {
  return {
    page: 1,
    pageSize: 20,
    totalItems: items.length,
    totalPages: items.length > 0 ? 1 : 0,
    items,
  };
}

describe('AdminPlansPageComponent', () => {
  let fixture: ComponentFixture<AdminPlansPageComponent>;
  let component: AdminPlansPageComponent;
  let serviceMock: {
    list: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    updateStatus: jest.Mock;
    getGatewayConfiguration: jest.Mock;
    updateGatewayConfiguration: jest.Mock;
  };
  let toastMock: { showSuccess: jest.Mock; showError: jest.Mock };
  let settingsMock: { get: jest.Mock; update: jest.Mock };
  let announcementsMock: { list: jest.Mock; create: jest.Mock };
  let storesMock: { list: jest.Mock };
  let router: { navigate: jest.Mock };
  let queryParams: Record<string, string>;

  beforeEach(async () => {
    queryParams = {};
    router = { navigate: jest.fn(() => Promise.resolve(true)) };
    serviceMock = {
      list: jest.fn().mockReturnValue(of(pagedPlans([PLAN]))),
      create: jest.fn(),
      update: jest.fn(),
      updateStatus: jest.fn(),
      getGatewayConfiguration: jest.fn().mockReturnValue(of(GATEWAY)),
      updateGatewayConfiguration: jest.fn(),
    };
    settingsMock = {
      get: jest.fn().mockReturnValue(of(BILLING)),
      update: jest.fn(),
    };
    announcementsMock = {
      list: jest.fn().mockReturnValue(of([ANNOUNCEMENT])),
      create: jest.fn(),
    };
    storesMock = { list: jest.fn().mockReturnValue(of(pagedStores([STORE]))) };
    toastMock = { showSuccess: jest.fn(), showError: jest.fn() };

    await TestBed.configureTestingModule({
      imports: [AdminPlansPageComponent],
      providers: [
        { provide: AdminPlansService, useValue: serviceMock },
        { provide: AdminBillingSettingsService, useValue: settingsMock },
        { provide: AdminAnnouncementsService, useValue: announcementsMock },
        { provide: AdminStoresService, useValue: storesMock },
        { provide: ToastService, useValue: toastMock },
        { provide: Router, useValue: router },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              get queryParamMap() {
                return convertToParamMap(queryParams);
              },
            },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminPlansPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('lists plans with monthly/annual pricing, level and status', () => {
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('Crescer');
    expect(text).toContain('Nível 1');
    expect(text).toContain('39,90');
    expect(text).toContain('407,00');
    expect(text).toContain('Ativo');
  });

  it('creates a plan carrying the server-authoritative pricing configuration', () => {
    const created = { ...PLAN, id: 'plan-new', name: 'Novo Plano' };
    serviceMock.create.mockReturnValue(of(created));
    serviceMock.list.mockReturnValue(of(pagedPlans([PLAN, created], { totalItems: 2 })));

    component.startCreate();
    component.updateForm({
      name: 'Novo Plano',
      description: 'Descrição',
      monthlyAmount: '49.90',
      trialDays: '10',
      annualEnabled: true,
      annualDiscountPercent: '20',
      level: '3',
      benefitsText: 'Benefício A\nBenefício B\nBenefício A',
    });
    component.save();

    expect(serviceMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Novo Plano',
        monthlyAmount: 49.9,
        trialDays: 10,
        monthlyEnabled: true,
        annualEnabled: true,
        annualDiscountPercent: 20,
        level: 3,
        benefits: ['Benefício A', 'Benefício B'],
      }),
    );
    expect(component.plans().some((plan) => plan.id === 'plan-new')).toBe(true);
  });

  it('edits a plan and preserves its identity when saving', () => {
    serviceMock.update.mockReturnValue(of({ ...PLAN, level: 4, annualDiscountPercent: 25 }));

    component.startEdit(PLAN);
    expect(component.form().name).toBe('Crescer');
    expect(component.form().benefitsText).toBe('Relatórios de vendas');

    component.updateForm({ level: '4', annualDiscountPercent: '25' });
    component.save();

    expect(serviceMock.update).toHaveBeenCalledWith(
      'plan-1',
      expect.objectContaining({ name: 'Crescer', level: 4, annualDiscountPercent: 25 }),
    );
  });

  it('deactivates a plan without deleting existing data', () => {
    serviceMock.updateStatus.mockReturnValue(of({ ...PLAN, isActive: false }));

    component.toggleStatus(PLAN);

    expect(serviceMock.updateStatus).toHaveBeenCalledWith('plan-1', false);
    expect(component.plans()[0].isActive).toBe(false);
  });

  it('opens the gateway configuration for a specific plan and masks secrets', () => {
    component.openGateway(PLAN);
    fixture.detectChanges();

    expect(serviceMock.getGatewayConfiguration).toHaveBeenCalledWith('plan-1');
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Gateway do plano Crescer');
    expect(text).toContain('Referência da chave de API:');
    expect(text).toContain('Configurado');
    expect(text).toContain('Referência do segredo do webhook:');
    expect(text).toContain('Não configurado');
    expect(fixture.nativeElement.querySelector('input[name="apiKeySecretReference"]').value).toBe('');
    expect(fixture.nativeElement.querySelector('input[name="webhookSecretReference"]').value).toBe('');
  });

  it('saves gateway references scoped to the selected plan only', () => {
    serviceMock.updateGatewayConfiguration.mockReturnValue(of({ ...GATEWAY, hasWebhookSecret: true }));

    component.openGateway(PLAN);
    component.updateGatewayForm({
      isEnabled: true,
      apiKeySecretReference: 'vault://urbeat/asaas/plan-1/api-key',
      webhookSecretReference: 'vault://urbeat/asaas/plan-1/webhook',
    });
    component.saveGateway();

    expect(serviceMock.updateGatewayConfiguration).toHaveBeenCalledWith(
      'plan-1',
      expect.objectContaining({
        isEnabled: true,
        apiKeySecretReference: 'vault://urbeat/asaas/plan-1/api-key',
        webhookSecretReference: 'vault://urbeat/asaas/plan-1/webhook',
      }),
    );
  });

  it('does not resend secret references when the gateway fields stay blank', () => {
    serviceMock.updateGatewayConfiguration.mockReturnValue(of(GATEWAY));

    component.openGateway(PLAN);
    component.updateGatewayForm({ isEnabled: true });
    component.saveGateway();

    const [planId, payload] = serviceMock.updateGatewayConfiguration.mock.calls[0];
    expect(planId).toBe('plan-1');
    expect(payload).not.toHaveProperty('apiKeySecretReference');
    expect(payload).not.toHaveProperty('webhookSecretReference');
    expect(payload.isEnabled).toBe(true);
  });

  it('renders the billing parameters card with the current global settings', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Parâmetros de cobrança e tolerância');

    const day10 = fixture.nativeElement.querySelector('#warning-day-10') as HTMLInputElement;
    const day5 = fixture.nativeElement.querySelector('#warning-day-5') as HTMLInputElement;
    const day2 = fixture.nativeElement.querySelector('#warning-day-2') as HTMLInputElement;
    const day1 = fixture.nativeElement.querySelector('#warning-day-1') as HTMLInputElement;
    expect([day10, day5, day2, day1].map((input) => input.checked)).toEqual([
      true,
      true,
      true,
      true,
    ]);

    const grace = fixture.nativeElement.querySelector(
      'input[name="graceDays"]',
    ) as HTMLInputElement;
    expect(grace.value).toBe('5');

    const channel = fixture.nativeElement.querySelector(
      'select[name="defaultChannel"]',
    ) as HTMLSelectElement;
    expect(channel.value).toBe('Both');
  });

  it('saves the billing rule with the warning days in descending order', () => {
    settingsMock.update.mockReturnValue(
      of<SubscriptionBillingSettings>({ warningDays: [10, 1], graceDays: 7, defaultChannel: 'Email' }),
    );

    component.toggleWarningDay(5, false);
    component.toggleWarningDay(2, false);
    component.updateBillingForm({ graceDays: '7', defaultChannel: 'Email' });
    component.saveBillingSettings();

    expect(settingsMock.update).toHaveBeenCalledWith({
      warningDays: [10, 1],
      graceDays: 7,
      defaultChannel: 'Email',
    });
    expect(toastMock.showSuccess).toHaveBeenCalledWith('Parâmetros de cobrança atualizados.');
  });

  it('refuses to save a billing rule without any warning day', () => {
    component.updateBillingForm({ warningDays: [] });
    component.saveBillingSettings();

    expect(component.billingFormError()).toContain('ao menos um dia');
    expect(settingsMock.update).not.toHaveBeenCalled();
  });

  it('refuses a grace period outside the server range', () => {
    component.updateBillingForm({ graceDays: '31' });
    component.saveBillingSettings();

    expect(component.billingFormError()).toContain('entre 0 e 30');
    expect(settingsMock.update).not.toHaveBeenCalled();
  });

  it('shows the billing card error and retries the request', () => {
    settingsMock.get.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })));

    const errored = TestBed.createComponent(AdminPlansPageComponent);
    errored.detectChanges();

    expect(errored.nativeElement.querySelector('.billing-card.is-error')).not.toBeNull();
    expect(errored.nativeElement.textContent).toContain(
      'Não foi possível carregar os parâmetros de cobrança.',
    );

    settingsMock.get.mockReturnValue(of(BILLING));
    const retry = Array.from(errored.nativeElement.querySelectorAll('button')).find((button) =>
      (button as HTMLButtonElement).textContent?.includes('Tentar novamente'),
    ) as HTMLButtonElement | undefined;
    retry?.click();
    errored.detectChanges();

    expect(errored.nativeElement.querySelector('input[name="graceDays"]')).not.toBeNull();
  });

  it('keeps the billing form open and shows the server message when saving fails', () => {
    settingsMock.update.mockReturnValue(
      throwError(() => ({
        status: 400,
        error: { error: 'Os dias de aviso devem estar entre 1 e 365.' },
      })),
    );

    component.saveBillingSettings();

    expect(component.billingFormError()).toContain('entre 1 e 365');
    expect(toastMock.showSuccess).not.toHaveBeenCalled();
  });

  it('rejects invalid form combinations before calling the server', () => {
    component.startCreate();
    component.updateForm({ name: 'Sem período', monthlyAmount: '10', monthlyEnabled: false, annualEnabled: false });
    component.save();

    expect(component.formError()).toContain('mensal');
    expect(serviceMock.create).not.toHaveBeenCalled();
  });

  it('surfaces server validation errors without closing the form', () => {
    serviceMock.create.mockReturnValue(
      throwError(() => ({ status: 400, error: { error: 'Já existe um plano com este nome.' } })),
    );

    component.startCreate();
    component.updateForm({ name: 'Crescer', monthlyAmount: '39.90' });
    component.save();

    expect(component.formError()).toContain('Já existe um plano');
    expect(component.formVisible()).toBe(true);
  });

  it('paginates the catalog and keeps the page shareable in the query string', () => {
    serviceMock.list.mockReturnValue(
      of(pagedPlans([PLAN], { totalItems: 25, totalPages: 3 })),
    );
    fixture = TestBed.createComponent(AdminPlansPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    serviceMock.list.mockClear();

    expect(component.pageSize()).toBe(10);
    expect(fixture.nativeElement.querySelectorAll('.page-button').length).toBeGreaterThan(2);

    component.goToPage(2);
    fixture.detectChanges();

    expect(serviceMock.list).toHaveBeenCalledWith({ page: 2, pageSize: 10 });
    expect(router.navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({
        replaceUrl: true,
        queryParams: expect.objectContaining({ page: 2 }),
      }),
    );
  });

  it('restores the page from the query string', () => {
    queryParams = { page: '2' };
    serviceMock.list.mockReturnValue(
      of(pagedPlans([PLAN], { page: 2, totalItems: 15, totalPages: 2 })),
    );

    fixture = TestBed.createComponent(AdminPlansPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    expect(component.page()).toBe(2);
    expect(serviceMock.list).toHaveBeenCalledWith({ page: 2, pageSize: 10 });
  });

  it('returns to the last valid page when the requested page no longer exists', () => {
    queryParams = { page: '3' };
    serviceMock.list
      .mockReturnValueOnce(
        of(pagedPlans([PLAN], { page: 3, totalItems: 21, totalPages: 2, items: [] })),
      )
      .mockReturnValueOnce(
        of(pagedPlans([PLAN], { page: 2, totalItems: 21, totalPages: 2 })),
      );

    fixture = TestBed.createComponent(AdminPlansPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    expect(component.page()).toBe(2);
    expect(serviceMock.list).toHaveBeenLastCalledWith({ page: 2, pageSize: 10 });
  });

  describe('comunicado', () => {
    it('opens the composer prefilled with the platform default channel', () => {
      settingsMock.get.mockReturnValue(
        of<SubscriptionBillingSettings>({ ...BILLING, defaultChannel: 'Email' }),
      );
      fixture = TestBed.createComponent(AdminPlansPageComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();

      component.openAnnouncement();
      fixture.detectChanges();

      expect(component.announcementVisible()).toBe(true);
      expect(component.announcementForm()).toEqual({
        audience: AnnouncementAudience.AllSellers,
        channel: AnnouncementChannel.Email,
        targetSellerUserId: null,
        title: '',
        message: '',
      });
      expect(fixture.nativeElement.textContent).toContain('Enviar comunicado');
    });

    it('finds the seller when the announcement targets a single store', fakeAsync(() => {
      component.openAnnouncement();
      component.updateAnnouncementForm({ audience: AnnouncementAudience.SpecificSeller });
      tick(300);
      fixture.detectChanges();

      expect(storesMock.list).toHaveBeenCalledWith({ search: '', pageSize: 20 });
      expect(component.announcementStores()).toEqual([
        { userId: 'user-1', label: 'Cantina do Zé', email: 'ze@example.com' },
      ]);
      expect(fixture.nativeElement.textContent).toContain('Cantina do Zé');
      expect(fixture.nativeElement.textContent).toContain('ze@example.com');
    }));

    it('debounces the seller search and keeps only the last term', fakeAsync(() => {
      component.openAnnouncement();
      component.searchAnnouncementStores('cant');
      component.searchAnnouncementStores('cantina');

      tick(299);
      expect(storesMock.list).not.toHaveBeenCalled();

      tick(1);
      expect(storesMock.list).toHaveBeenCalledTimes(1);
      expect(storesMock.list).toHaveBeenCalledWith({ search: 'cantina', pageSize: 20 });
    }));

    it('requires a seller when the audience is a single store', () => {
      component.openAnnouncement();
      component.updateAnnouncementForm({
        audience: AnnouncementAudience.SpecificSeller,
        title: 'Aviso',
        message: 'Tudo certo?',
      });

      component.requestSendAnnouncement();

      expect(component.announcementFormError()).toContain('Selecione o lojista');
      expect(component.announcementConfirming()).toBe(false);
      expect(announcementsMock.create).not.toHaveBeenCalled();
    });

    it('rejects a title outside the server limit', () => {
      component.openAnnouncement();
      component.updateAnnouncementForm({ title: 'x'.repeat(121), message: 'Tudo certo?' });

      component.requestSendAnnouncement();

      expect(component.announcementFormError()).toContain('120');
      expect(announcementsMock.create).not.toHaveBeenCalled();
    });

    it('rejects an empty title and an empty message', () => {
      component.openAnnouncement();
      component.updateAnnouncementForm({ title: '   ', message: 'Tudo certo?' });
      component.requestSendAnnouncement();
      expect(component.announcementFormError()).toContain('Informe o título');

      component.updateAnnouncementForm({ title: 'Aviso', message: '   ' });
      component.requestSendAnnouncement();
      expect(component.announcementFormError()).toContain('Informe a mensagem');

      expect(announcementsMock.create).not.toHaveBeenCalled();
    });

    it('rejects a message outside the server limit', () => {
      component.openAnnouncement();
      component.updateAnnouncementForm({ title: 'Aviso', message: 'x'.repeat(2001) });

      component.requestSendAnnouncement();

      expect(component.announcementFormError()).toContain('2000');
      expect(announcementsMock.create).not.toHaveBeenCalled();
    });

    it('asks for confirmation before handing the announcement to the server', () => {
      component.openAnnouncement();
      component.updateAnnouncementForm({ title: 'Manutenção', message: 'Voltamos às 23h.' });

      component.requestSendAnnouncement();
      fixture.detectChanges();

      expect(component.announcementConfirming()).toBe(true);
      expect(announcementsMock.create).not.toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).toContain('Confirmar envio');

      component.cancelAnnouncementConfirmation();
      expect(component.announcementConfirming()).toBe(false);
    });

    it('sends numeric channel and audience enums with the selected seller', () => {
      announcementsMock.create.mockReturnValue(of({ ...ANNOUNCEMENT, recipientCount: 12 }));
      component.openAnnouncement();
      component.updateAnnouncementForm({
        audience: AnnouncementAudience.SpecificSeller,
        channel: AnnouncementChannel.Both,
        targetSellerUserId: 'user-1',
        title: 'Manutenção programada',
        message: 'Voltamos às 23h.',
      });

      component.requestSendAnnouncement();
      component.confirmSendAnnouncement();

      expect(announcementsMock.create).toHaveBeenCalledWith({
        title: 'Manutenção programada',
        message: 'Voltamos às 23h.',
        channel: AnnouncementChannel.Both,
        audience: AnnouncementAudience.SpecificSeller,
        targetSellerUserId: 'user-1',
      });
      expect(toastMock.showSuccess).toHaveBeenCalledWith(
        expect.stringContaining('12'),
      );
      expect(component.announcementVisible()).toBe(false);
      expect(component.announcementConfirming()).toBe(false);
    });

    it('does not leak a seller id when the announcement targets every store', () => {
      announcementsMock.create.mockReturnValue(of(ANNOUNCEMENT));
      component.openAnnouncement();
      component.updateAnnouncementForm({
        audience: AnnouncementAudience.AllSellers,
        channel: AnnouncementChannel.InApp,
        title: 'Novo horário',
        message: 'Atendemos até 23h.',
      });

      component.requestSendAnnouncement();
      component.confirmSendAnnouncement();

      const [request] = announcementsMock.create.mock.calls[0];
      expect(request.audience).toBe(AnnouncementAudience.AllSellers);
      expect(request.channel).toBe(AnnouncementChannel.InApp);
      expect(request).not.toHaveProperty('targetSellerUserId');
    });

    it('keeps the composer open with the server message when the seller is unknown', () => {
      announcementsMock.create.mockReturnValue(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 404,
              error: { error: 'Lojista não encontrado.', code: 'seller_not_found' },
            }),
        ),
      );
      component.openAnnouncement();
      component.updateAnnouncementForm({
        audience: AnnouncementAudience.SpecificSeller,
        targetSellerUserId: 'user-x',
        title: 'Aviso',
        message: 'Tudo certo?',
      });

      component.requestSendAnnouncement();
      component.confirmSendAnnouncement();

      expect(component.announcementFormError()).toContain('Lojista não encontrado');
      expect(component.announcementVisible()).toBe(true);
      expect(component.announcementConfirming()).toBe(false);
      expect(toastMock.showSuccess).not.toHaveBeenCalled();
    });

    it('blocks the composer while the announcement is in flight', () => {
      const pending = new Subject<PlatformAnnouncement>();
      announcementsMock.create.mockReturnValue(pending.asObservable());
      component.openAnnouncement();
      component.updateAnnouncementForm({ title: 'Aviso', message: 'Tudo certo?' });

      component.requestSendAnnouncement();
      component.confirmSendAnnouncement();

      expect(component.announcementSending()).toBe(true);
      component.confirmSendAnnouncement();
      component.closeAnnouncement();
      expect(announcementsMock.create).toHaveBeenCalledTimes(1);
      expect(component.announcementVisible()).toBe(true);

      pending.next(ANNOUNCEMENT);
      pending.complete();

      expect(component.announcementSending()).toBe(false);
      expect(component.announcementVisible()).toBe(false);
    });
  });
});
