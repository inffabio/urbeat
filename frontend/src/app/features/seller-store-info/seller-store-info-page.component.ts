import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { IonIcon, IonSpinner } from '@ionic/angular/standalone';
import { StoreResponse } from '../../shared/models/store.model';
import { ConfigSubnavComponent } from '../seller-shell/config-subnav.component';
import { StoreConfigPageComponent } from '../store-config/store-config-page.component';

/** Word the seller must type before the irreversible deletion is sent. */
const DELETE_CONFIRMATION_WORD = 'excluir';

@Component({
  selector: 'app-seller-store-info-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    IonIcon,
    IonSpinner,
    ConfigSubnavComponent,
  ],
  templateUrl: './seller-store-info-page.component.html',
  styleUrls: [
    '../store-config/store-config-page.component.scss',
    './seller-store-info-page.component.scss',
  ],
})
export class SellerStoreInfoPageComponent extends StoreConfigPageComponent {
  readonly headerStatus = computed(() => {
    switch (this.saveStatus()) {
      case 'saving':
        return 'Salvando alteracoes';
      case 'saved':
        return 'Alteracoes salvas';
      case 'error':
        return 'Revisar alteracoes';
      default:
        return 'Dados publicos da loja';
    }
  });

  private readonly destroyRef = inject(DestroyRef);
  private readonly loadedStore = signal<StoreResponse | null>(null);
  readonly operationPending = this.sellerShell.storeOperationPending;
  readonly operationFeedback = signal<{ message: string; error?: boolean } | null>(null);
  readonly operationStore = computed(() => {
    const loaded = this.loadedStore();
    const current = this.sellerShell.store();
    return loaded && current?.id === loaded.id ? current : loaded;
  });
  readonly operationLabel = computed(() => {
    const store = this.operationStore();
    if (!store) return 'Status não confirmado';
    if (store.isSubscriptionBlocked) return 'Assinatura bloqueada';
    return store.isOpen ? 'Operação ativa' : 'Operação pausada';
  });
  readonly availabilityLabel = computed(() => {
    const store = this.operationStore();
    if (!store) return 'Não confirmada';
    if (store.isSubscriptionBlocked || !store.isOpen) return 'Não está recebendo pedidos';
    if (store.isOpenNow === true) return 'Recebendo pedidos';
    if (store.isOpenNow === false) return 'Fora do horário de atendimento';
    return 'Não confirmada';
  });
  readonly canChangeOperation = computed(() => {
    const store = this.operationStore();
    return !!store && !this.isAdminDelegated() && !this.loading() && !this.saving() &&
      !this.operationPending() && !this.deletePanelOpen() && !this.deleting() &&
      (store.isOpen || !store.isSubscriptionBlocked);
  });

  protected override readExistingStore() {
    return this.sellerShell.loadStoreForSettings().pipe(takeUntilDestroyed(this.destroyRef));
  }

  protected override populateFromExisting(store: StoreResponse): void {
    super.populateFromExisting(store);
    this.loadedStore.set(store);
  }

  override async submit(): Promise<boolean> {
    if (this.operationPending() || this.loading() || this.deleting()) return false;
    return super.submit();
  }

  changeOperation(): void {
    const store = this.operationStore();
    if (!store || !this.canChangeOperation()) return;

    this.operationFeedback.set(null);
    this.sellerShell.changeStoreOperation(store.id, !store.isOpen).subscribe({
      next: ({ confirmed, isOpen, availabilityConfirmed }) => {
        if (this.destroyRef.destroyed) return;
        this.loadedStore.set(confirmed);
        this.storeIsOpen.set(confirmed.isOpen);
        const message = isOpen ? 'Operação retomada.' : 'Operação pausada.';
        this.operationFeedback.set({ message: !availabilityConfirmed
          ? `${message} Recarregue a página para confirmar a disponibilidade.`
          : confirmed.isOpen !== isOpen ? 'A operação mudou novamente. Confira o estado atual acima.' : message });
      },
      error: (error: HttpErrorResponse) => {
        if (this.destroyRef.destroyed || error.status === 401) return;
        const message = error.status === 403 ? 'Você não tem permissão para alterar a operação desta loja.'
          : error.status === 404 ? 'Loja não encontrada. Recarregue a página.'
            : error.status === 409 ? 'Regularize a assinatura antes de retomar a operação.'
              : 'Não foi possível confirmar a alteração da operação. Tente novamente.';
        this.operationFeedback.set({ message, error: true });
      },
    });
  }

  // ─── Zona destrutiva ──────────────────────────────────────
  readonly deletePanelOpen = signal(false);
  readonly deleting = signal(false);
  readonly deleteConfirmation = signal('');
  readonly deleteError = signal<string | null>(null);
  /** The seller may delete only after typing the confirmation word. */
  readonly deleteConfirmed = computed(
    () => this.deleteConfirmation().trim().toLowerCase() === DELETE_CONFIRMATION_WORD,
  );
  readonly canSubmitDeletion = computed(() => this.deleteConfirmed() && !this.deleting() && !this.operationPending());

  openDeletePanel(): void {
    if (this.operationPending()) return;
    if (!this.existingStoreId()) {
      this.toast.showWarning('Nenhuma loja encontrada para excluir.');
      return;
    }
    this.deleteError.set(null);
    this.deleteConfirmation.set('');
    this.deletePanelOpen.set(true);
  }

  cancelDeletion(): void {
    if (this.deleting()) return;
    this.closeDeletePanel();
  }

  confirmDeletion(): void {
    const storeId = this.existingStoreId();
    if (!storeId || this.deleting() || this.operationPending()) return;

    if (!this.deleteConfirmed()) {
      this.deleteError.set('Digite "excluir" para confirmar a exclusão da loja.');
      return;
    }

    this.deleting.set(true);
    this.deleteError.set(null);

    this.storeService.deleteStore(storeId).subscribe({
      next: () => this.handleDeletedStore(),
      error: (error: HttpErrorResponse) => this.handleDeleteError(error),
    });
  }

  private handleDeletedStore(): void {
    this.deleting.set(false);
    this.closeDeletePanel();
    // The seller account keeps its token; only the store is gone, so the wizard
    // that creates a new store is the correct destination instead of the login.
    this.toast.showSuccess('Loja excluída. Crie uma nova loja quando quiser voltar a vender.');
    void this.router.navigate(['/configurar-loja']);
  }

  private handleDeleteError(error: HttpErrorResponse): void {
    this.deleting.set(false);
    const status = error?.status;

    if (status === 401) {
      this.closeDeletePanel();
      this.authService.logout();
      this.toast.showError('Sua sessão expirou. Entre novamente para continuar.');
      void this.router.navigate(['/login-vendedor']);
      return;
    }

    if (status === 403) {
      this.closeDeletePanel();
      this.toast.showError('Você não tem permissão para excluir esta loja.');
      return;
    }

    if (status === 404) {
      this.closeDeletePanel();
      this.toast.showInfo('Esta loja já não existe. Crie uma nova loja para voltar a vender.');
      void this.router.navigate(['/configurar-loja']);
      return;
    }

    const message = 'Não foi possível excluir a loja. Tente novamente.';
    this.deleteError.set(message);
    this.toast.showError(message);
  }

  private closeDeletePanel(): void {
    this.deletePanelOpen.set(false);
    this.deleteConfirmation.set('');
    this.deleteError.set(null);
  }

  protected override resolveAtendimentoDefaults(
    delivery: boolean | undefined,
    pickup: boolean | undefined,
  ): { delivery: boolean; pickup: boolean } {
    const resolved = super.resolveAtendimentoDefaults(delivery, pickup);
    if (!resolved.delivery && !resolved.pickup) {
      return { delivery: true, pickup: false };
    }
    return resolved;
  }
}
