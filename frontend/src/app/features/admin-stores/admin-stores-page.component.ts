import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  EMPTY,
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  map,
  of,
  switchMap,
  tap,
} from 'rxjs';
import { AdminBillingSettingsService } from '../../core/services/admin-billing-settings.service';
import { AdminStoresService } from '../../core/services/admin-stores.service';
import { AdminStoreSessionService } from '../../core/services/admin-store-session.service';
import { ToastService } from '../../core/services/toast.service';
import { saoPauloFormatter } from '../../core/utils/sao-paulo-date.helper';
import { StoreLogoAvatarComponent } from '../../shared/components/store-logo-avatar/store-logo-avatar.component';
import {
  AdminStoreSummary,
  AdminStoresOpenStateFilter,
  AdminStoresPublicationFilter,
  AdminStoresQuery,
  AdminStoresStatusFilter,
  AdminStoresSubscriptionFilter,
} from '../../shared/models/admin-store.model';
import { StoreBillingBadge, StoreBillingRules, deriveStoreBillingBadge } from './billing-badge.utils';

/**
 * Régua usada até a resposta dos parâmetros globais chegar (e também se ela falhar): os mesmos
 * 10/5/2/1 dias e 5 de carência que a régua diária assume por padrão. O selo é operacional, então
 * atrasar um instante o ajuste fino é melhor do que pintar todo restaurante de "Sem assinatura".
 */
const DEFAULT_BILLING_RULES: StoreBillingRules = { warningDays: [10, 5, 2, 1], graceDays: 5 };

const STATUS_FILTERS: ReadonlyArray<{ value: AdminStoresStatusFilter; label: string }> = [
  { value: 'all', label: 'Todos os status' },
  { value: 'onboarding', label: 'Onboarding' },
  { value: 'active', label: 'Ativas' },
  { value: 'suspended', label: 'Suspensas' },
];

const PUBLICATION_FILTERS: ReadonlyArray<{ value: AdminStoresPublicationFilter; label: string }> = [
  { value: 'all', label: 'Publicação: todas' },
  { value: 'published', label: 'Publicadas' },
  { value: 'draft', label: 'Rascunho' },
];

const OPEN_STATE_FILTERS: ReadonlyArray<{ value: AdminStoresOpenStateFilter; label: string }> = [
  { value: 'all', label: 'Abertura: todas' },
  { value: 'open', label: 'Abertas' },
  { value: 'closed', label: 'Fechadas' },
];

const SUBSCRIPTION_FILTERS: ReadonlyArray<{ value: AdminStoresSubscriptionFilter; label: string }> = [
  { value: 'all', label: 'Assinatura: todas' },
  { value: 'active', label: 'Ativa' },
  { value: 'overdue', label: 'Vencida' },
  { value: 'blocked', label: 'Bloqueada' },
  { value: 'none', label: 'Sem assinatura' },
];

/**
 * Administrative store directory, always ordered alphabetically by store name (the backend is the
 * authority for the ordering). Every action is backed by an AdminOnly server endpoint; opening a
 * store creates a short-lived server-side context and reuses the existing seller dashboard. The
 * store is opened only through the explicit `Abrir loja` button, never by clicking the row.
 */
@Component({
  selector: 'app-admin-stores-page',
  standalone: true,
  imports: [CommonModule, FormsModule, StoreLogoAvatarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin-stores-page.component.html',
  styleUrl: './admin-stores-page.component.scss',
})
export class AdminStoresPageComponent implements OnInit {
  private readonly service = inject(AdminStoresService);
  private readonly billingSettings = inject(AdminBillingSettingsService);
  private readonly session = inject(AdminStoreSessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly statusFilters = STATUS_FILTERS;
  readonly publicationFilters = PUBLICATION_FILTERS;
  readonly openStateFilters = OPEN_STATE_FILTERS;
  readonly subscriptionFilters = SUBSCRIPTION_FILTERS;

  readonly items = signal<AdminStoreSummary[]>([]);
  readonly page = signal(1);
  readonly pageSize = signal(20);
  readonly totalItems = signal(0);
  readonly totalPages = signal(0);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly permissionDenied = signal(false);
  readonly openingStoreId = signal<string | null>(null);

  readonly search = signal('');
  readonly status = signal<AdminStoresStatusFilter>('all');
  readonly publication = signal<AdminStoresPublicationFilter>('all');
  readonly openState = signal<AdminStoresOpenStateFilter>('all');
  readonly subscription = signal<AdminStoresSubscriptionFilter>('all');
  readonly billingRules = signal<StoreBillingRules>(DEFAULT_BILLING_RULES);

  readonly hasPrevious = computed(() => this.page() > 1);
  readonly hasNext = computed(() => this.page() < this.totalPages());
  readonly pages = computed(() => {
    const total = this.totalPages();
    if (total <= 0) return [];
    if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);

    const start = Math.max(1, Math.min(this.page() - 3, total - 6));
    return Array.from({ length: 7 }, (_, index) => start + index);
  });
  readonly announcement = computed(() => {
    if (this.loading()) return 'Carregando lojas';
    if (this.totalItems() === 0) return 'Nenhuma loja encontrada';

    const totalPages = Math.max(this.totalPages(), 1);
    const total = this.totalItems();
    const stores = total === 1 ? 'loja encontrada' : 'lojas encontradas';
    return `${total} ${stores}, em ordem alfabética, página ${this.page()} de ${totalPages}`;
  });

  private readonly searchInput$ = new Subject<string>();
  private readonly requests$ = new Subject<void>();

  constructor() {
    this.searchInput$
      .pipe(debounceTime(300), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((value) => {
        this.search.set(value);
        this.page.set(1);
        this.syncUrl();
        this.load();
      });

    this.requests$
      .pipe(
        tap(() => {
          this.loading.set(true);
          this.error.set(null);
          this.permissionDenied.set(false);
        }),
        switchMap(() =>
          this.service.list(this.buildQuery()).pipe(
            map((response) => ({ response, failure: null as HttpErrorResponse | null })),
            catchError((failure: HttpErrorResponse) => of({ response: null, failure })),
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ response, failure }) => {
        if (failure || !response) {
          this.loading.set(false);
          this.handleLoadError(failure);
          return;
        }

        const lastPage = Math.max(response.totalPages, 1);
        if (this.page() > lastPage) {
          this.page.set(lastPage);
          this.syncUrl();
          this.load();
          return;
        }

        this.items.set(response.items);
        this.totalItems.set(response.totalItems);
        this.totalPages.set(response.totalPages);
        this.loading.set(false);
      });
  }

  ngOnInit(): void {
    this.readUrlState();
    this.syncUrl();
    this.loadBillingRules();
    this.load();
  }

  retry(): void {
    this.load();
  }

  goToAdminHome(): void {
    void this.router.navigateByUrl('/admin');
  }

  onSearchInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    this.searchInput$.next(target?.value ?? '');
  }

  onStatusChange(event: Event): void {
    this.status.set(readFilter(event, STATUS_FILTERS.map((option) => option.value), 'all'));
    this.applyFilterChange();
  }

  onPublicationChange(event: Event): void {
    this.publication.set(
      readFilter(event, PUBLICATION_FILTERS.map((option) => option.value), 'all'),
    );
    this.applyFilterChange();
  }

  onOpenStateChange(event: Event): void {
    this.openState.set(readFilter(event, OPEN_STATE_FILTERS.map((option) => option.value), 'all'));
    this.applyFilterChange();
  }

  onSubscriptionChange(event: Event): void {
    this.subscription.set(
      readFilter(event, SUBSCRIPTION_FILTERS.map((option) => option.value), 'all'),
    );
    this.applyFilterChange();
  }

  clearFilters(): void {
    this.search.set('');
    this.status.set('all');
    this.publication.set('all');
    this.openState.set('all');
    this.subscription.set('all');
    this.page.set(1);
    this.syncUrl();
    this.load();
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

  openStore(item: AdminStoreSummary): void {
    if (this.openingStoreId()) return;

    this.openingStoreId.set(item.id);
    const returnUrl = this.router.url;

    this.service
      .openContext(item.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (context) => {
          this.session.start(context, returnUrl);
          this.openingStoreId.set(null);
          void this.router.navigateByUrl('/app/dashboard');
        },
        error: (failure: HttpErrorResponse) => {
          this.openingStoreId.set(null);
          this.handleOpenError(item, failure);
        },
      });
  }

  viewPublicStore(item: AdminStoreSummary): void {
    if (!item.isPublished) return;

    window.open(`/${item.slug}`, '_blank', 'noopener,noreferrer');
  }

  statusLabel(status: AdminStoreSummary['status']): string {
    switch (status) {
      case 'Active':
        return 'Ativa';
      case 'Suspended':
        return 'Suspensa';
      default:
        return 'Onboarding';
    }
  }

  statusClass(status: AdminStoreSummary['status']): string {
    switch (status) {
      case 'Active':
        return 'badge is-success';
      case 'Suspended':
        return 'badge is-danger';
      default:
        return 'badge is-neutral';
    }
  }

  publicationLabel(item: AdminStoreSummary): string {
    return item.isPublished ? 'Publicada' : 'Rascunho';
  }

  openLabel(item: AdminStoreSummary): string {
    return item.isOpen ? 'Aberta' : 'Fechada';
  }

  subscriptionLabel(item: AdminStoreSummary): string {
    switch (item.subscription.status) {
      case 'Active':
        return 'Ativa';
      case 'Overdue':
        return 'Vencida';
      case 'Blocked':
        return 'Bloqueada';
      default:
        return 'Sem assinatura';
    }
  }

  subscriptionClass(item: AdminStoreSummary): string {
    switch (item.subscription.status) {
      case 'Active':
        return 'badge is-success';
      case 'Overdue':
        return 'badge is-warning';
      case 'Blocked':
        return 'badge is-danger';
      default:
        return 'badge is-neutral';
    }
  }

  formatDate(value: string | null): string {
    if (!value) return '—';

    // "Atualizada" is a São Paulo date: an admin working after 21:00 local time must not see the
    // next day, which is what formatting in the browser zone does today.
    return saoPauloFormatter({ dateStyle: 'short' }).format(new Date(value));
  }

  /**
   * Selo operacional do vencimento: os quatro estados da cobrança saem do status persistido
   * somado à régua global, então o mesmo `Active` aparece "Em Dia" ou "Próximo ao Vencimento"
   * conforme a data. Chamado do template uma vez por linha — é aritmética pura, sem I/O.
   */
  billingBadge(item: AdminStoreSummary): StoreBillingBadge {
    return deriveStoreBillingBadge(
      {
        status: item.subscription.status,
        nextDueDateUtc: item.subscription.nextDueDateUtc,
      },
      this.billingRules(),
    );
  }

  dueDayLabel(item: AdminStoreSummary): string {
    return this.formatDate(item.subscription.nextDueDateUtc);
  }

  private applyFilterChange(): void {
    this.page.set(1);
    this.syncUrl();
    this.load();
  }

  private load(): void {
    this.requests$.next();
  }

  /**
   * A régua é só um refinamento do selo: se este GET falhar (ou expirar), o diretório continua
   * listando com `DEFAULT_BILLING_RULES` em vez de trocar a tabela por um erro.
   */
  private loadBillingRules(): void {
    this.billingSettings
      .get()
      .pipe(
        map((settings): StoreBillingRules => ({
          warningDays: settings.warningDays ?? DEFAULT_BILLING_RULES.warningDays,
          graceDays: settings.graceDays,
        })),
        catchError(() => EMPTY),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((rules) => this.billingRules.set(rules));
  }

  private buildQuery(): AdminStoresQuery {
    return {
      search: this.search(),
      status: this.status(),
      publication: this.publication(),
      openState: this.openState(),
      subscription: this.subscription(),
      sort: 'name',
      page: this.page(),
      pageSize: this.pageSize(),
    };
  }

  private syncUrl(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: {
        page: this.page() > 1 ? this.page() : null,
        search: this.search().trim() || null,
        status: this.status() !== 'all' ? this.status() : null,
        publication: this.publication() !== 'all' ? this.publication() : null,
        openState: this.openState() !== 'all' ? this.openState() : null,
        subscription: this.subscription() !== 'all' ? this.subscription() : null,
        sort: 'name',
      },
    });
  }

  private readUrlState(): void {
    const params = this.route.snapshot.queryParamMap;

    const page = Number(params.get('page'));
    this.page.set(Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1);
    this.search.set((params.get('search') ?? '').slice(0, 120));
    this.status.set(
      readQuery(params.get('status'), STATUS_FILTERS.map((option) => option.value), 'all'),
    );
    this.publication.set(
      readQuery(params.get('publication'), PUBLICATION_FILTERS.map((option) => option.value), 'all'),
    );
    this.openState.set(
      readQuery(params.get('openState'), OPEN_STATE_FILTERS.map((option) => option.value), 'all'),
    );
    this.subscription.set(
      readQuery(params.get('subscription'), SUBSCRIPTION_FILTERS.map((option) => option.value), 'all'),
    );
  }

  private handleLoadError(failure: HttpErrorResponse | null): void {
    if (failure && (failure.status === 401 || failure.status === 403)) {
      this.permissionDenied.set(true);
      this.error.set(null);
      return;
    }

    this.error.set('Não foi possível carregar as lojas.');
  }

  private handleOpenError(item: AdminStoreSummary, failure: HttpErrorResponse): void {
    switch (failure.status) {
      case 404:
        void this.toast.showError('Loja não encontrada. Atualize a lista.');
        this.load();
        return;
      case 409:
        void this.toast.showError('Loja sem proprietário resolvível.');
        return;
      case 403:
        void this.toast.showError('Seu acesso administrativo expirou.');
        return;
      case 429:
        void this.toast.showWarning('Muitas tentativas. Aguarde alguns segundos e tente novamente.');
        return;
      default:
        void this.toast.showError(`Não foi possível abrir a loja ${item.name}. Tente novamente.`);
    }
  }
}

function readFilter<T extends string>(event: Event, allowed: readonly T[], fallback: T): T {
  const target = event.target as HTMLSelectElement | null;
  return readQuery(target?.value, allowed, fallback);
}

function readQuery<T extends string>(value: string | null | undefined, allowed: readonly T[], fallback: T): T {
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}
