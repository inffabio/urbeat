import {
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnDestroy,
  OnInit,
  Output,
  ViewChild,
  inject,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'iframe',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Casca de diálogo modal usada no dashboard do lojista.
 *
 * Concentra o que todo modal precisa acertar: semântica `role="dialog"`, foco
 * inicial, armadilha de foco com Tab, fechamento por Escape/backdrop, bloqueio
 * do scroll do documento e devolução do foco ao elemento que abriu o diálogo.
 * O corpo vem por projeção; o consumidor controla `busy`/`dismissible` e decide
 * no evento `dismiss` se realmente fecha.
 */
@Component({
  selector: 'app-modal-dialog',
  standalone: true,
  template: `
    <div class="urbeat-modal-backdrop" role="presentation" (click)="requestDismiss()">
      <section
        #dialog
        class="urbeat-modal"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        [attr.aria-labelledby]="labelledBy"
        [attr.aria-describedby]="describedBy"
        [attr.aria-busy]="busy ? 'true' : null"
        (click)="$event.stopPropagation()"
      >
        <button
          type="button"
          class="urbeat-modal-close"
          aria-label="Fechar"
          [disabled]="busy || !dismissible"
          (click)="requestDismiss()"
        >
          <i class="bi bi-x-lg" aria-hidden="true"></i>
        </button>
        <ng-content />
      </section>
    </div>
  `,
  styles: [`
    .urbeat-modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 120;
      display: grid;
      place-items: center;
      padding: 16px;
      background: rgba(22, 22, 22, .48);
    }
    .urbeat-modal {
      position: relative;
      width: min(560px, 100%);
      max-height: min(92dvh, 760px);
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 28px 24px 24px;
      border-radius: 18px;
      background: var(--dash-surface);
      color: var(--dash-text);
      box-shadow: 0 30px 90px rgba(0, 0, 0, .18);
    }
    .urbeat-modal:focus-visible { outline: 2px solid var(--dash-primary); outline-offset: 2px; }
    .urbeat-modal-close {
      position: absolute;
      top: 12px;
      right: 12px;
      display: grid;
      place-items: center;
      width: 44px;
      height: 44px;
      border: 1px solid var(--dash-line);
      border-radius: 999px;
      background: var(--dash-surface);
      color: var(--dash-muted);
      font-size: 16px;
      cursor: pointer;
    }
    .urbeat-modal-close:hover:not(:disabled) { color: var(--dash-text); }
    .urbeat-modal-close:focus-visible {
      outline: none;
      box-shadow: 0 0 0 3px rgba(109, 93, 242, .35);
    }
    .urbeat-modal-close:disabled { opacity: .45; cursor: default; }
    @media (max-width: 640px) {
      .urbeat-modal-backdrop { place-items: end center; padding: 0; }
      .urbeat-modal {
        width: 100%;
        max-height: 92dvh;
        padding: 26px 18px calc(20px + env(safe-area-inset-bottom));
        border-radius: 26px 26px 0 0;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .urbeat-modal, .urbeat-modal-close { transition: none; }
    }
  `],
})
export class ModalDialogComponent implements OnInit, OnDestroy {
  private readonly document = inject(DOCUMENT);
  private readonly host = inject(ElementRef<HTMLElement>);

  @ViewChild('dialog', { static: true }) private dialogRef!: ElementRef<HTMLElement>;

  @Input({ required: true }) labelledBy!: string;
  @Input() describedBy: string | null = null;
  @Input() dismissible = true;
  @Input() busy = false;
  @Output() readonly dismiss = new EventEmitter<void>();

  private restoreFocusTarget: HTMLElement | null = null;
  private previousBodyOverflow = '';

  ngOnInit(): void {
    this.restoreFocusTarget =
      this.document.activeElement instanceof HTMLElement ? this.document.activeElement : null;
    this.previousBodyOverflow = this.document.body.style.overflow;
    this.document.body.style.overflow = 'hidden';

    const dialog = this.dialogElement();
    queueMicrotask(() => {
      if (dialog.isConnected) dialog.focus();
    });
  }

  ngOnDestroy(): void {
    this.document.body.style.overflow = this.previousBodyOverflow;
    const target = this.restoreFocusTarget;
    queueMicrotask(() => {
      if (target?.isConnected) target.focus();
    });
  }

  requestDismiss(): void {
    if (this.busy || !this.dismissible) return;
    this.dismiss.emit();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.requestDismiss();
  }

  /**
   * `keydown.tab` do Angular só casa quando o evento não tem modificadores, então
   * Shift+Tab nunca chegaria aqui. O listener recebe todo keydown e filtra a tecla.
   */
  @HostListener('document:keydown', ['$event'])
  onTab(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Tab') return;
    const dialog = this.dialogElement();
    const focusables = this.focusableElements(dialog);
    if (!focusables.length) {
      event.preventDefault();
      dialog.focus();
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = this.document.activeElement;
    const inside = dialog.contains(active);

    if (!event.shiftKey) {
      if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
      return;
    }

    if (!inside || active === first) {
      event.preventDefault();
      last.focus();
    }
  }

  private dialogElement(): HTMLElement {
    return this.dialogRef?.nativeElement ?? (this.host.nativeElement as HTMLElement);
  }

  private focusableElements(root: HTMLElement): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
      if (element.hasAttribute('hidden')) return false;
      return element.getAttribute('aria-hidden') !== 'true';
    });
  }
}
