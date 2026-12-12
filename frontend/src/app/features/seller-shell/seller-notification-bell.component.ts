import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  ViewChild,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ModalDialogComponent } from '../../shared/components/modal-dialog/modal-dialog.component';
import { SellerNotification } from '../../shared/models/seller-notification.model';
import { formatRelativeTime } from '../../shared/utils/relative-time.utils';
import { SellerShellFacade } from './seller-shell.facade';

const DESKTOP_MIN_WIDTH = 900;
const PANEL_GAP = 10;
const VIEWPORT_GUTTER = 12;
const PANEL_MAX_HEIGHT = 520;
/** Abaixo disso o painel já nasce espremido no rodapé; melhor abrir para cima. */
const MIN_SPACE_BELOW = 360;

/**
 * Sininho da central de notificações do lojista.
 *
 * Lê o estado da `SellerShellFacade`, então o contador e a lista se atualizam em tempo real:
 * um evento SignalR que chega com o painel aberto aparece na hora, e abrir uma notificação
 * dispara o `markAsRead` otimista da facade, que já decrementa o badge.
 *
 * A leitura é intencionalmente "abrir = ler": no desktop o painel desce ancorado ao botão;
 * no mobile ele vira bottom sheet. O detalhe completo usa o `app-modal-dialog`, que já resolve
 * foco, Tab e Escape; aqui só resta fechar o popover e devolver o foco ao botão.
 */
@Component({
  selector: 'app-seller-notification-bell',
  standalone: true,
  imports: [CommonModule, RouterLink, ModalDialogComponent],
  templateUrl: './seller-notification-bell.component.html',
  styleUrl: './seller-notification-bell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.is-dark]': "tone() === 'dark'", '[class.is-row]': 'row()' },
})
export class SellerNotificationBellComponent {
  readonly facade = inject(SellerShellFacade);

  /** `dark` para a sidebar azul do desktop; `light` para o topbar branco do mobile. */
  readonly tone = input<'light' | 'dark'>('light');

  /** Linha completa (ícone + rótulo + badge) no rodapé da sidebar; falso deixa só o botão de 44px. */
  readonly row = input(false);

  readonly open = signal(false);
  readonly selected = signal<SellerNotification | null>(null);
  readonly panelStyle = signal<Record<string, string> | null>(null);

  @ViewChild('trigger') private triggerRef?: ElementRef<HTMLButtonElement>;
  @ViewChild('panel') private panelRef?: ElementRef<HTMLElement>;

  readonly badgeLabel = computed(() => {
    const count = this.facade.unreadCount();
    return count > 99 ? '99+' : String(count);
  });

  readonly liveLabel = computed(() => {
    const count = this.facade.unreadCount();
    if (count === 0) return 'Nenhuma notificação não lida';
    return count === 1 ? '1 notificação não lida' : `${count} notificações não lidas`;
  });

  relative(item: SellerNotification): string {
    return formatRelativeTime(item.createdAtUtc);
  }

  toggle(): void {
    if (this.open()) {
      this.closePanel();
      return;
    }
    this.openPanel();
  }

  openPanel(): void {
    this.open.set(true);
    this.positionPanel();
    queueMicrotask(() => this.panelRef?.nativeElement.focus());
  }

  closePanel(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.panelStyle.set(null);
    this.triggerRef?.nativeElement.focus();
  }

  openDetail(item: SellerNotification): void {
    if (!item.isRead) this.facade.markAsRead(item.id);
    this.selected.set(item);
  }

  closeDetail(): void {
    this.selected.set(null);
  }

  markAllAsRead(): void {
    this.facade.markAllAsRead();
  }

  closeAll(): void {
    this.selected.set(null);
    this.open.set(false);
    this.panelStyle.set(null);
    const trigger = this.triggerRef?.nativeElement;
    // O app-modal-dialog devolve o foco ao elemento que o abriu num microtask; só depois disso
    // o sininho pode recuperar o foco sem ser sobrescrito.
    setTimeout(() => trigger?.focus());
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.selected() || this.open()) this.closeAll();
  }

  /**
   * O sininho do desktop mora no rodapé da sidebar, então o painel abre para o lado que tiver
   * mais espaço. Usa coordenadas da viewport (`position: fixed`) porque a sidebar recorta o
   * overflow: um painel absoluto seria cortado pelo `overflow: hidden` dela.
   */
  private positionPanel(): void {
    // jsdom has no matchMedia; browsers always do, so a missing one just means "mobile layout".
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      this.panelStyle.set(null);
      return;
    }
    if (!window.matchMedia(`(min-width: ${DESKTOP_MIN_WIDTH}px)`).matches) {
      this.panelStyle.set(null);
      return;
    }

    const trigger = this.triggerRef?.nativeElement;
    if (!trigger) {
      this.panelStyle.set(null);
      return;
    }

    const rect = trigger.getBoundingClientRect();
    const right = Math.max(window.innerWidth - rect.right, VIEWPORT_GUTTER);
    const panelTop = rect.bottom + PANEL_GAP;
    const spaceBelow = window.innerHeight - panelTop - VIEWPORT_GUTTER;
    const spaceAbove = rect.top - PANEL_GAP - VIEWPORT_GUTTER;

    if (spaceBelow < MIN_SPACE_BELOW && spaceAbove > spaceBelow) {
      // Só `bottom`: o Angular remove do estilo inline as chaves ausentes do mapa.
      this.panelStyle.set({
        bottom: `${window.innerHeight - rect.top + PANEL_GAP}px`,
        right: `${right}px`,
        left: 'auto',
        maxHeight: `${Math.min(PANEL_MAX_HEIGHT, Math.max(spaceAbove, MIN_SPACE_BELOW))}px`,
      });
      return;
    }

    this.panelStyle.set({
      top: `${panelTop}px`,
      right: `${right}px`,
      left: 'auto',
      maxHeight: `${Math.min(PANEL_MAX_HEIGHT, Math.max(spaceBelow, 0))}px`,
    });
  }
}
