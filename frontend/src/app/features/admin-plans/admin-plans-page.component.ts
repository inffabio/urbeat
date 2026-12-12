import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, debounceTime } from 'rxjs';
import { AdminAnnouncementsService } from '../../core/services/admin-announcements.service';
import { AdminBillingSettingsService } from '../../core/services/admin-billing-settings.service';
import { AdminPlansService } from '../../core/services/admin-plans.service';
import { AdminStoresService } from '../../core/services/admin-stores.service';
import { ToastService } from '../../core/services/toast.service';
import { ModalDialogComponent } from '../../shared/components/modal-dialog/modal-dialog.component';
import {
  ANNOUNCEMENT_AUDIENCE_OPTIONS,
  ANNOUNCEMENT_CHANNEL_OPTIONS,
  AnnouncementAudience,
  AnnouncementChannel,
  CreatePlatformAnnouncementRequest,
} from '../../shared/models/platform-announcement.model';
import {
  AdminPlan,
  CreatePlanRequest,
  GatewayConfiguration,
  SUBSCRIPTION_BILLING_CHANNEL_LABELS,
  SubscriptionBillingChannel,
  SubscriptionBillingSettings,
  UpdateGatewayConfigurationRequest,
  UpdatePlanRequest,
} from '../../shared/models/subscription.model';

interface PlanFormState {
  name: string;
  description: string;
  monthlyAmount: string;
  trialDays: string;
  monthlyEnabled: boolean;
  annualEnabled: boolean;
  annualDiscountPercent: string;
  level: string;
  isActive: boolean;
  benefitsText: string;
}

interface GatewayFormState {
  provider: string;
  environment: string;
  apiBaseUrl: string;
  webhookUrl: string;
  apiKeySecretReference: string;
  webhookSecretReference: string;
  isEnabled: boolean;
}

interface BillingFormState {
  warningDays: number[];
  graceDays: string;
  defaultChannel: SubscriptionBillingChannel;
}

interface AnnouncementFormState {
  audience: AnnouncementAudience;
  channel: AnnouncementChannel;
  targetSellerUserId: string | null;
  title: string;
  message: string;
}

interface AnnouncementStoreOption {
  userId: string;
  label: string;
  email: string | null;
}

/** Mirrors `CreatePlatformAnnouncementRequestValidator`: the server rejects anything outside this. */
const ANNOUNCEMENT_TITLE_MAX = 120;
const ANNOUNCEMENT_MESSAGE_MAX = 2000;

/** The seller picker loads once the operator pauses typing. */
const ANNOUNCEMENT_SEARCH_DEBOUNCE_MS = 300;
const ANNOUNCEMENT_SELLER_PAGE_SIZE = 20;

/** The régua warns on these fixed milestones; the admin turns each one on or off. */
const BILLING_WARNING_DAY_OPTIONS: ReadonlyArray<number> = [10, 5, 2, 1];

/** Mirrors `SubscriptionBillingSettingsDtoValidator`: the server rejects anything outside this. */
const BILLING_MAX_GRACE_DAYS = 30;

const BILLING_CHANNEL_OPTIONS: ReadonlyArray<{ value: SubscriptionBillingChannel; label: string }> = (
  ['InApp', 'Email', 'Both'] as const
).map((value) => ({ value, label: SUBSCRIPTION_BILLING_CHANNEL_LABELS[value] }));

function emptyPlanForm(): PlanFormState {
  return {
    name: '',
    description: '',
    monthlyAmount: '',
    trialDays: '15',
    monthlyEnabled: true,
    annualEnabled: false,
    annualDiscountPercent: '0',
    level: '0',
    isActive: true,
    benefitsText: '',
  };
}

@Component({
  selector: 'app-admin-plans-page',
  standalone: true,
  imports: [CommonModule, FormsModule, ModalDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin-plans-page.component.html',
  styleUrl: './admin-plans-page.component.scss',
})
export class AdminPlansPageComponent implements OnInit {
  private readonly plansService = inject(AdminPlansService);
  private readonly billingService = inject(AdminBillingSettingsService);
  private readonly announcementsService = inject(AdminAnnouncementsService);
  private readonly storesService = inject(AdminStoresService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly plans = signal<AdminPlan[]>([]);
  readonly page = signal(1);
  readonly pageSize = signal(10);
  readonly totalItems = signal(0);
  readonly totalPages = signal(0);
  readonly loading = signal(true);
  readonly error = signal(false);
  readonly saving = signal(false);
  readonly formVisible = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly formError = signal<string | null>(null);
  readonly form = signal<PlanFormState>(emptyPlanForm());

  readonly gateway = signal<GatewayConfiguration | null>(null);
  readonly gatewayPlanId = signal<string | null>(null);
  readonly gatewayPlanName = signal<string>('');
  readonly gatewayLoading = signal(false);
  readonly gatewaySaving = signal(false);
  readonly gatewayError = signal<string | null>(null);
  readonly gatewaySuccess = signal<string | null>(null);
  readonly gatewayForm = signal<GatewayFormState>({
    provider: 'Asaas',
    environment: 'Sandbox',
    apiBaseUrl: '',
    webhookUrl: '',
    apiKeySecretReference: '',
    webhookSecretReference: '',
    isEnabled: false,
  });

  readonly billingWarningDayOptions = BILLING_WARNING_DAY_OPTIONS;
  readonly billingChannelOptions = BILLING_CHANNEL_OPTIONS;
  readonly billingLoading = signal(false);
  readonly billingLoadError = signal(false);
  readonly billingSaving = signal(false);
  readonly billingFormError = signal<string | null>(null);
  readonly billingSuccess = signal<string | null>(null);
  readonly billingForm = signal<BillingFormState>({
    warningDays: [...BILLING_WARNING_DAY_OPTIONS],
    graceDays: '5',
    defaultChannel: 'Both',
  });

  readonly announcementChannelOptions = ANNOUNCEMENT_CHANNEL_OPTIONS;
  readonly announcementAudienceOptions = ANNOUNCEMENT_AUDIENCE_OPTIONS;
  readonly announcementVisible = signal(false);
  readonly announcementConfirming = signal(false);
  readonly announcementSending = signal(false);
  readonly announcementFormError = signal<string | null>(null);
  readonly announcementStores = signal<AnnouncementStoreOption[]>([]);
  readonly announcementSellerSearch = signal('');
  readonly announcementForm = signal<AnnouncementFormState>({
    audience: AnnouncementAudience.AllSellers,
    channel: AnnouncementChannel.Both,
    targetSellerUserId: null,
    title: '',
    message: '',
  });

  private readonly announcementSearch$ = new Subject<string>();

  constructor() {
    this.announcementSearch$
      .pipe(debounceTime(ANNOUNCEMENT_SEARCH_DEBOUNCE_MS), takeUntilDestroyed())
      .subscribe((term) => this.loadAnnouncementStores(term));
  }

  readonly hasPrevious = computed(() => this.page() > 1);
  readonly hasNext = computed(() => this.page() < this.totalPages());
  readonly pages = computed(() => {
    const total = this.totalPages();
    if (total <= 0) return [];
    if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);

    const start = Math.max(1, Math.min(this.page() - 3, total - 6));
    return Array.from({ length: 7 }, (_, index) => start + index);
  });
  readonly formTitle = computed(() => (this.editingId() ? 'Editar plano' : 'Novo plano'));
  readonly announcementNeedsSeller = computed(
    () => this.announcementForm().audience === AnnouncementAudience.SpecificSeller,
  );
  readonly annualPreview = computed(() => {
    const state = this.form();
    const monthly = Number(state.monthlyAmount);
    const discount = Number(state.annualDiscountPercent);
    if (!Number.isFinite(monthly) || monthly <= 0) return null;
    const safeDiscount = Number.isFinite(discount) ? Math.min(100, Math.max(0, discount)) : 0;
    return Math.round(monthly * 12 * (100 - safeDiscount)) / 100;
  });

  ngOnInit(): void {
    this.readUrlState();
    this.load();
    this.loadBillingSettings();
  }

  loadBillingSettings(): void {
    this.billingLoading.set(true);
    this.billingLoadError.set(false);
    this.billingService.get().subscribe({
      next: (settings) => {
        this.billingForm.set({
          warningDays: [...settings.warningDays].sort((left, right) => right - left),
          graceDays: String(settings.graceDays),
          defaultChannel: settings.defaultChannel,
        });
        this.billingLoading.set(false);
      },
      error: () => {
        this.billingLoadError.set(true);
        this.billingLoading.set(false);
      },
    });
  }

  toggleWarningDay(day: number, checked: boolean): void {
    this.billingForm.update((state) => {
      const days = new Set(state.warningDays);
      if (checked) days.add(day);
      else days.delete(day);
      return { ...state, warningDays: [...days].sort((left, right) => right - left) };
    });
  }

  updateBillingForm(patch: Partial<BillingFormState>): void {
    this.billingForm.update((state) => ({ ...state, ...patch }));
  }

  saveBillingSettings(): void {
    if (this.billingSaving()) return;

    const state = this.billingForm();
    const warningDays = [...state.warningDays].sort((left, right) => right - left);
    if (warningDays.length === 0) {
      this.billingFormError.set('Informe ao menos um dia de aviso.');
      return;
    }
    if (
      warningDays.some(
        (day) => !Number.isInteger(day) || day < 1 || day > 365,
      ) ||
      new Set(warningDays).size !== warningDays.length
    ) {
      this.billingFormError.set('Os dias de aviso devem estar entre 1 e 365 e sem repetição.');
      return;
    }

    const graceDays = Number(state.graceDays);
    if (!Number.isInteger(graceDays) || graceDays < 0 || graceDays > BILLING_MAX_GRACE_DAYS) {
      this.billingFormError.set(`A carência deve estar entre 0 e ${BILLING_MAX_GRACE_DAYS} dias.`);
      return;
    }

    this.billingSaving.set(true);
    this.billingFormError.set(null);
    this.billingSuccess.set(null);
    this.billingService
      .update({ warningDays, graceDays, defaultChannel: state.defaultChannel })
      .subscribe({
        next: (settings) => {
          this.billingForm.set({
            warningDays: [...settings.warningDays].sort((left, right) => right - left),
            graceDays: String(settings.graceDays),
            defaultChannel: settings.defaultChannel,
          });
          this.billingSaving.set(false);
          this.billingSuccess.set('Os parâmetros valem para todas as lojas a partir do próximo ciclo.');
          this.toast.showSuccess('Parâmetros de cobrança atualizados.');
        },
        error: (error: unknown) => {
          this.billingSaving.set(false);
          this.billingFormError.set(
            this.errorMessage(error, 'Não foi possível salvar os parâmetros de cobrança.', {
              badRequest: 'Revise os dias de aviso e a carência e tente novamente.',
            }),
          );
        },
      });
  }

  openAnnouncement(): void {
    this.announcementForm.set({
      audience: AnnouncementAudience.AllSellers,
      channel: this.defaultAnnouncementChannel(),
      targetSellerUserId: null,
      title: '',
      message: '',
    });
    this.announcementSellerSearch.set('');
    this.announcementStores.set([]);
    this.announcementFormError.set(null);
    this.announcementConfirming.set(false);
    this.announcementSending.set(false);
    this.announcementVisible.set(true);
  }

  closeAnnouncement(): void {
    if (this.announcementSending()) return;
    this.announcementVisible.set(false);
    this.announcementConfirming.set(false);
    this.announcementFormError.set(null);
  }

  updateAnnouncementForm(patch: Partial<AnnouncementFormState>): void {
    const previousAudience = this.announcementForm().audience;
    this.announcementForm.update((state) => ({ ...state, ...patch }));
    this.announcementFormError.set(null);

    // Switching to a single seller needs the picker; the first load lists the newest stores.
    if (
      previousAudience !== AnnouncementAudience.SpecificSeller &&
      this.announcementForm().audience === AnnouncementAudience.SpecificSeller
    ) {
      this.searchAnnouncementStores('');
    }
  }

  searchAnnouncementStores(term: string): void {
    this.announcementSellerSearch.set(term);
    this.announcementSearch$.next(term);
  }

  selectAnnouncementSeller(option: AnnouncementStoreOption): void {
    this.announcementForm.update((state) => ({ ...state, targetSellerUserId: option.userId }));
    this.announcementFormError.set(null);
  }

  announcementChannelLabel(): string {
    const channel = this.announcementForm().channel;
    return ANNOUNCEMENT_CHANNEL_OPTIONS.find((option) => option.value === channel)?.label ?? '';
  }

  announcementAudienceLabel(): string {
    const form = this.announcementForm();
    if (form.audience !== AnnouncementAudience.SpecificSeller) return 'Todos os lojistas';
    const seller = this.announcementStores().find(
      (option) => option.userId === form.targetSellerUserId,
    );
    return seller ? `${seller.label} (${seller.email ?? 'sem e-mail'})` : 'Um lojista específico';
  }

  requestSendAnnouncement(): void {
    if (this.announcementSending()) return;

    const state = this.announcementForm();
    const title = state.title.trim();
    const message = state.message.trim();

    if (!title) {
      this.announcementFormError.set('Informe o título do comunicado.');
      return;
    }
    if (title.length > ANNOUNCEMENT_TITLE_MAX) {
      this.announcementFormError.set(
        `O título deve ter no máximo ${ANNOUNCEMENT_TITLE_MAX} caracteres.`,
      );
      return;
    }
    if (!message) {
      this.announcementFormError.set('Informe a mensagem do comunicado.');
      return;
    }
    if (message.length > ANNOUNCEMENT_MESSAGE_MAX) {
      this.announcementFormError.set(
        `A mensagem deve ter no máximo ${ANNOUNCEMENT_MESSAGE_MAX} caracteres.`,
      );
      return;
    }
    if (
      state.audience === AnnouncementAudience.SpecificSeller &&
      !state.targetSellerUserId
    ) {
      this.announcementFormError.set('Selecione o lojista que receberá o comunicado.');
      return;
    }

    this.announcementFormError.set(null);
    this.announcementConfirming.set(true);
  }

  cancelAnnouncementConfirmation(): void {
    this.announcementConfirming.set(false);
  }

  confirmSendAnnouncement(): void {
    if (this.announcementSending() || !this.announcementConfirming()) return;

    const state = this.announcementForm();
    const request: CreatePlatformAnnouncementRequest = {
      title: state.title.trim(),
      message: state.message.trim(),
      channel: state.channel,
      audience: state.audience,
    };
    // Only attach the seller id when the audience actually needs one: the server rejects a
    // target on the broadcast path.
    if (state.audience === AnnouncementAudience.SpecificSeller && state.targetSellerUserId) {
      request.targetSellerUserId = state.targetSellerUserId;
    }

    this.announcementSending.set(true);
    this.announcementFormError.set(null);
    this.announcementsService.create(request).subscribe({
      next: (announcement) => {
        this.announcementSending.set(false);
        this.announcementConfirming.set(false);
        this.announcementVisible.set(false);
        this.toast.showSuccess(
          `Comunicado enviado para ${announcement.recipientCount} lojista(s).`,
        );
      },
      error: (error: unknown) => {
        this.announcementSending.set(false);
        this.announcementConfirming.set(false);
        this.announcementFormError.set(
          this.errorMessage(error, 'Não foi possível enviar o comunicado.', {
            badRequest: 'Revise o título, a mensagem e o destinatário.',
          }),
        );
      },
    });
  }

  private defaultAnnouncementChannel(): AnnouncementChannel {
    switch (this.billingForm().defaultChannel) {
      case 'InApp':
        return AnnouncementChannel.InApp;
      case 'Email':
        return AnnouncementChannel.Email;
      default:
        return AnnouncementChannel.Both;
    }
  }

  private loadAnnouncementStores(term: string): void {
    this.storesService
      .list({ search: term, pageSize: ANNOUNCEMENT_SELLER_PAGE_SIZE })
      .subscribe({
        next: (response) => {
          this.announcementStores.set(
            response.items.map((store) => ({
              userId: store.owner.userId,
              label: store.name,
              email: store.owner.email,
            })),
          );
        },
        error: () => {
          this.announcementStores.set([]);
          this.announcementFormError.set('Não foi possível carregar os lojistas.');
        },
      });
  }

  load(): void {
    this.loading.set(true);
    this.error.set(false);
    this.plansService.list({ page: this.page(), pageSize: this.pageSize() }).subscribe({
      next: (response) => {
        const lastValidPage = Math.max(response.totalPages, 1);

        // The catalog can shrink when another administrator changes it. Never keep the operator
        // on a page that no longer exists.
        if (this.page() > lastValidPage) {
          this.page.set(lastValidPage);
          this.syncUrl();
          this.load();
          return;
        }

        this.plans.set(this.sortPlans(response.items));
        this.totalItems.set(response.totalItems);
        this.totalPages.set(response.totalPages);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(true);
        this.loading.set(false);
      },
    });
  }

  goToPage(page: number): void {
    if (page < 1 || page > Math.max(this.totalPages(), 1) || page === this.page()) return;

    this.page.set(page);
    this.syncUrl();
    this.load();
  }

  previousPage(): void {
    if (this.hasPrevious()) this.goToPage(this.page() - 1);
  }

  nextPage(): void {
    if (this.hasNext()) this.goToPage(this.page() + 1);
  }

  openGateway(plan: AdminPlan): void {
    this.gatewayPlanId.set(plan.id);
    this.gatewayPlanName.set(plan.name);
    this.gateway.set(null);
    this.gatewayError.set(null);
    this.gatewaySuccess.set(null);
    this.loadGateway(plan.id);
  }

  closeGateway(): void {
    if (this.gatewaySaving()) return;
    this.gatewayPlanId.set(null);
    this.gatewayPlanName.set('');
    this.gateway.set(null);
    this.gatewayError.set(null);
    this.gatewaySuccess.set(null);
  }

  loadGateway(planId: string): void {
    this.gatewayLoading.set(true);
    this.gatewayError.set(null);
    this.plansService.getGatewayConfiguration(planId).subscribe({
      next: (configuration) => {
        this.gateway.set(configuration);
        this.gatewayForm.set({
          provider: configuration.provider || 'Asaas',
          environment: configuration.environment || 'Sandbox',
          apiBaseUrl: configuration.apiBaseUrl ?? '',
          webhookUrl: configuration.webhookUrl ?? '',
          apiKeySecretReference: '',
          webhookSecretReference: '',
          isEnabled: configuration.isEnabled,
        });
        this.gatewayLoading.set(false);
      },
      error: () => {
        this.gatewayError.set(
          'Não foi possível carregar a configuração de gateway deste plano.',
        );
        this.gatewayLoading.set(false);
      },
    });
  }

  startCreate(): void {
    this.editingId.set(null);
    this.form.set(emptyPlanForm());
    this.formError.set(null);
    this.formVisible.set(true);
  }

  startEdit(plan: AdminPlan): void {
    this.editingId.set(plan.id);
    this.form.set({
      name: plan.name,
      description: plan.description,
      monthlyAmount: String(plan.monthlyAmount),
      trialDays: String(plan.trialDays),
      monthlyEnabled: plan.monthlyEnabled,
      annualEnabled: plan.annualEnabled,
      annualDiscountPercent: String(plan.annualDiscountPercent),
      level: String(plan.level),
      isActive: plan.isActive,
      benefitsText: plan.benefits.join('\n'),
    });
    this.formError.set(null);
    this.formVisible.set(true);
  }

  cancelForm(): void {
    if (this.saving()) return;
    this.formVisible.set(false);
    this.formError.set(null);
  }

  save(): void {
    if (this.saving()) return;

    const state = this.form();
    const monthlyAmount = Number(state.monthlyAmount);
    if (!state.name.trim()) {
      this.formError.set('Informe o nome do plano.');
      return;
    }
    if (!Number.isFinite(monthlyAmount) || monthlyAmount <= 0) {
      this.formError.set('Informe um valor mensal maior que zero.');
      return;
    }
    if (!state.monthlyEnabled && !state.annualEnabled) {
      this.formError.set('Habilite a cobrança mensal, a anual ou ambas.');
      return;
    }

    const benefits = this.parseBenefits(state.benefitsText);
    const annualDiscountPercent = this.parseInteger(state.annualDiscountPercent, 0);
    if (annualDiscountPercent < 0 || annualDiscountPercent > 100) {
      this.formError.set('O desconto anual deve estar entre 0 e 100%.');
      return;
    }

    const level = this.parseInteger(state.level, 0);
    if (level < 0) {
      this.formError.set('O nível do plano não pode ser negativo.');
      return;
    }

    const editingId = this.editingId();
    this.saving.set(true);
    this.formError.set(null);

    if (editingId) {
      const request: UpdatePlanRequest = {
        name: state.name.trim(),
        monthlyAmount,
        description: state.description.trim(),
        trialDays: this.parseInteger(state.trialDays, 0),
        benefits,
        monthlyEnabled: state.monthlyEnabled,
        annualEnabled: state.annualEnabled,
        annualDiscountPercent,
        level,
      };
      this.plansService.update(editingId, request).subscribe({
        next: (plan) => this.handleSaved(plan, 'Plano atualizado.'),
        error: (error: unknown) => this.handleSaveError(error),
      });
      return;
    }

    const request: CreatePlanRequest = {
      name: state.name.trim(),
      monthlyAmount,
      description: state.description.trim(),
      isActive: state.isActive,
      trialDays: this.parseInteger(state.trialDays, 0),
      benefits,
      monthlyEnabled: state.monthlyEnabled,
      annualEnabled: state.annualEnabled,
      annualDiscountPercent,
      level,
    };
    this.plansService.create(request).subscribe({
      next: (plan) => this.handleSaved(plan, 'Plano criado.'),
      error: (error: unknown) => this.handleSaveError(error),
    });
  }

  toggleStatus(plan: AdminPlan): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.plansService.updateStatus(plan.id, !plan.isActive).subscribe({
      next: (updated) => {
        this.saving.set(false);
        this.plans.update((plans) =>
          this.sortPlans(plans.map((item) => (item.id === updated.id ? updated : item))),
        );
        this.toast.showSuccess(updated.isActive ? 'Plano ativado.' : 'Plano desativado.');
      },
      error: () => {
        this.saving.set(false);
        this.toast.showError('Não foi possível alterar o status do plano.');
      },
    });
  }

  saveGateway(): void {
    const planId = this.gatewayPlanId();
    if (!planId || this.gatewaySaving()) return;

    const state = this.gatewayForm();
    const request: UpdateGatewayConfigurationRequest = {
      provider: state.provider.trim() || 'Asaas',
      environment: state.environment,
      apiBaseUrl: state.apiBaseUrl.trim(),
      webhookUrl: state.webhookUrl.trim(),
      isEnabled: state.isEnabled,
      ...(state.apiKeySecretReference.trim()
        ? { apiKeySecretReference: state.apiKeySecretReference.trim() }
        : {}),
      ...(state.webhookSecretReference.trim()
        ? { webhookSecretReference: state.webhookSecretReference.trim() }
        : {}),
    };

    this.gatewaySaving.set(true);
    this.gatewayError.set(null);
    this.gatewaySuccess.set(null);
    this.plansService.updateGatewayConfiguration(planId, request).subscribe({
      next: (configuration) => {
        this.gateway.set(configuration);
        this.gatewayForm.update((form) => ({
          ...form,
          apiKeySecretReference: '',
          webhookSecretReference: '',
        }));
        this.gatewaySaving.set(false);
        this.gatewaySuccess.set(
          'Configuração salva. Nenhuma cobrança real é gerada nesta versão.',
        );
        this.toast.showSuccess('Configuração de gateway do plano atualizada.');
      },
      error: (error: unknown) => {
        this.gatewaySaving.set(false);
        this.gatewayError.set(this.errorMessage(error, 'Não foi possível salvar a configuração de gateway.'));
      },
    });
  }

  gatewayStateLabel(hasSecret: boolean): string {
    return hasSecret ? 'Configurado' : 'Não configurado';
  }

  formatCurrency(value: number): string {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  }

  updateForm(patch: Partial<PlanFormState>): void {
    this.form.update((state) => ({ ...state, ...patch }));
  }

  updateGatewayForm(patch: Partial<GatewayFormState>): void {
    this.gatewayForm.update((state) => ({ ...state, ...patch }));
  }

  planPriceLabel(plan: AdminPlan): string {
    if (plan.monthlyEnabled && plan.annualEnabled) {
      return `${this.formatCurrency(plan.monthlyAmount)}/mês ou ${this.formatCurrency(plan.annualAmount)}/ano`;
    }
    if (plan.annualEnabled) {
      return `${this.formatCurrency(plan.annualAmount)}/ano`;
    }
    return `${this.formatCurrency(plan.monthlyAmount)}/mês`;
  }

  private handleSaved(_plan: AdminPlan, message: string): void {
    this.saving.set(false);
    this.formVisible.set(false);
    this.editingId.set(null);
    this.formError.set(null);
    // The server owns ordering and pagination: reload so a new plan lands on its real page.
    this.load();
    this.toast.showSuccess(message);
  }

  private handleSaveError(error: unknown): void {
    this.saving.set(false);
    this.formError.set(this.errorMessage(error, 'Não foi possível salvar o plano.'));
  }

  private errorMessage(
    error: unknown,
    fallback: string,
    statusMessages: { badRequest?: string; conflict?: string } = {
      badRequest: 'Revise os dados do plano e tente novamente.',
      conflict: 'Já existe um plano com este nome.',
    },
  ): string {
    if (error instanceof HttpErrorResponse || (typeof error === 'object' && error !== null && 'status' in error)) {
      const httpError = error as HttpErrorResponse;
      const body = httpError.error as { error?: string; errors?: Record<string, string[]> } | null;
      if (body?.error) return body.error;
      if (body?.errors) {
        const messages = Object.values(body.errors).flat().filter(Boolean);
        if (messages.length > 0) return messages.join(' ');
      }
      if (httpError.status === 409 && statusMessages.conflict) return statusMessages.conflict;
      if (httpError.status === 400 && statusMessages.badRequest) return statusMessages.badRequest;
    }
    return fallback;
  }

  private parseBenefits(value: string): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const line of value.split('\n')) {
      const benefit = line.trim();
      if (benefit && !seen.has(benefit)) {
        seen.add(benefit);
        result.push(benefit);
      }
    }
    return result;
  }

  private parseInteger(value: string, fallback: number): number {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private sortPlans(plans: AdminPlan[]): AdminPlan[] {
    return [...plans].sort(
      (left, right) => left.level - right.level || left.name.localeCompare(right.name, 'pt-BR'),
    );
  }

  private syncUrl(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: { page: this.page() > 1 ? this.page() : null },
    });
  }

  private readUrlState(): void {
    const page = Number(this.route.snapshot.queryParamMap.get('page'));
    this.page.set(Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1);
  }
}
