import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SystemParameterService } from '../../core/services/system-parameter.service';
import { SystemParameter } from '../../shared/models/system-parameter.model';
import { extractApiErrorMessage } from '../../core/utils/api-error.helper';
import {
  SystemParameterControl,
  formatParameterHint,
  formatParameterUpdatedAt,
  groupSystemParameters,
  parameterControl,
  parameterControlId,
  parameterDisplayLabel,
  parameterInputStep,
  parameterRangeHint,
} from '../../core/utils/system-parameter-format';

interface FeedbackMessage {
  type: 'success' | 'error';
  message: string;
}

@Component({
  selector: 'app-admin-settings-page',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './admin-settings-page.component.html',
  styleUrl: './admin-settings-page.component.scss',
})
export class AdminSettingsPageComponent implements OnInit {
  private readonly service = inject(SystemParameterService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly parameters = signal<SystemParameter[]>([]);
  readonly drafts = signal<Record<string, string>>({});
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly savingKey = signal<string | null>(null);
  readonly bulkSaving = signal(false);
  readonly restrictedPromptKey = signal<string | null>(null);
  readonly feedback = signal<FeedbackMessage | null>(null);
  /**
   * Erros de serve/validação por chave. O 400 do parâmetro precisa aparecer na própria linha:
   * no mobile o grupo Pagamentos fica fora da viewport e o aviso no topo passava despercebido.
   */
  readonly parameterErrors = signal<Record<string, string>>({});

  readonly groups = computed(() => groupSystemParameters(this.parameters()));
  readonly totalCount = computed(() => this.parameters().length);
  readonly dirtyCount = computed(
    () => this.parameters().filter((parameter) => this.isDirty(parameter)).length,
  );

  ngOnInit(): void {
    // The administrators surface used to be a tab here. Old bookmarks still carry
    // `?secao=administradores`, so they must land on the dedicated page instead of a dead tab.
    if (this.route.snapshot.queryParamMap.get('secao') === 'administradores') {
      void this.router.navigateByUrl('/admin/administradores', { replaceUrl: true });
    }

    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.restrictedPromptKey.set(null);

    this.service.list().subscribe({
      next: (parameters) => {
        this.applyParameters(parameters);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loadError.set(
          extractApiErrorMessage(error, 'Não foi possível carregar os parâmetros da plataforma.'),
        );
        this.loading.set(false);
      },
    });
  }

  draftValue(parameter: SystemParameter): string {
    return this.drafts()[parameter.key] ?? parameter.value;
  }

  updateDraft(key: string, value: string): void {
    this.drafts.update((drafts) => ({ ...drafts, [key]: value }));
    this.clearParameterError(key);
  }

  isDirty(parameter: SystemParameter): boolean {
    return !parameter.isReadOnly && this.draftValue(parameter) !== parameter.value;
  }

  control(parameter: SystemParameter): SystemParameterControl {
    return parameterControl(parameter);
  }

  inputType(parameter: SystemParameter): 'text' | 'number' | 'url' | 'email' {
    switch (this.control(parameter)) {
      case 'number':
      case 'decimal':
        return 'number';
      case 'url':
        return 'url';
      case 'email':
        return 'email';
      default:
        return 'text';
    }
  }

  inputStep(parameter: SystemParameter): string | null {
    return parameterInputStep(parameter);
  }

  controlId(key: string): string {
    return parameterControlId(key);
  }

  displayLabel(parameter: SystemParameter): string {
    return parameterDisplayLabel(parameter);
  }

  hint(parameter: SystemParameter): string | null {
    return formatParameterHint(parameter, this.draftValue(parameter));
  }

  rangeHint(parameter: SystemParameter): string | null {
    return parameterRangeHint(parameter);
  }

  textMaxLength(parameter: SystemParameter): number | null {
    return parameter.type === 'String' || parameter.type === 'Json'
      ? parameter.maxLength
      : null;
  }

  hintId(parameter: SystemParameter): string | null {
    return this.hint(parameter) ? `hint-${this.controlId(parameter.key)}` : null;
  }

  errorFor(parameter: SystemParameter): string | null {
    return this.parameterErrors()[parameter.key] ?? null;
  }

  errorId(parameter: SystemParameter): string {
    return `error-${this.controlId(parameter.key)}`;
  }

  /** Hint and inline error share one `aria-describedby`, so the error never replaces the hint. */
  describedBy(parameter: SystemParameter): string | null {
    const ids = [this.hintId(parameter), this.errorFor(parameter) ? this.errorId(parameter) : null];
    const present = ids.filter((id): id is string => !!id);
    return present.length ? present.join(' ') : null;
  }

  updatedAt(parameter: SystemParameter): string {
    return formatParameterUpdatedAt(parameter);
  }

  onTextInput(parameter: SystemParameter, event: Event): void {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement | null;
    this.updateDraft(parameter.key, target?.value ?? '');
  }

  onBooleanInput(parameter: SystemParameter, event: Event): void {
    const target = event.target as HTMLInputElement | null;
    this.updateDraft(parameter.key, target?.checked ? 'true' : 'false');
  }

  async save(parameter: SystemParameter, confirmRestricted = false): Promise<void> {
    if (parameter.isReadOnly) return;

    if (!this.isDirty(parameter)) {
      this.feedback.set({
        type: 'error',
        message: `${parameter.key} não foi alterado.`,
      });
      return;
    }

    const value = this.draftValue(parameter);
    if (!value.trim()) {
      this.setParameterError(parameter.key, 'Informe um valor.');
      return;
    }

    if (parameter.requiresConfirmation && !confirmRestricted) {
      this.restrictedPromptKey.set(parameter.key);
      return;
    }

    this.savingKey.set(parameter.key);
    this.feedback.set(null);
    this.clearParameterError(parameter.key);

    try {
      const updated = await firstValueFrom(
        this.service.update(parameter.key, value, confirmRestricted),
      );
      this.applyUpdated(updated);
      this.restrictedPromptKey.set(null);
      this.clearParameterError(parameter.key);
      this.feedback.set({
        type: 'success',
        message: `${parameter.key} atualizado.`,
      });
    } catch (error) {
      this.setParameterError(
        parameter.key,
        this.inlineErrorMessage(
          parameter.key,
          error,
          `Não foi possível salvar ${parameter.key}.`,
        ),
      );
    } finally {
      this.savingKey.set(null);
    }
  }

  cancelRestricted(): void {
    this.restrictedPromptKey.set(null);
  }

  async saveAll(): Promise<void> {
    if (this.bulkSaving()) return;

    const dirty = this.parameters().filter((parameter) => this.isDirty(parameter));
    if (!dirty.length) return;

    const restricted = dirty.filter((parameter) => parameter.requiresConfirmation);
    if (restricted.length) {
      this.restrictedPromptKey.set(restricted[0].key);
      this.feedback.set({
        type: 'error',
        message:
          'Parâmetros de alto impacto exigem confirmação individual. Confirme o parâmetro indicado abaixo.',
      });
      return;
    }

    this.bulkSaving.set(true);
    this.feedback.set(null);
    this.parameterErrors.set({});

    let saved = 0;
    const failed: Record<string, string> = {};

    for (const parameter of dirty) {
      try {
        const updated = await firstValueFrom(
          this.service.update(parameter.key, this.draftValue(parameter)),
        );
        this.applyUpdated(updated);
        saved++;
      } catch (error) {
        failed[parameter.key] = this.inlineErrorMessage(
          parameter.key,
          error,
          'Falha ao salvar.',
        );
      }
    }

    this.bulkSaving.set(false);
    this.parameterErrors.set(failed);

    const failedKeys = Object.keys(failed);
    if (!failedKeys.length) {
      this.feedback.set({ type: 'success', message: `${saved} parâmetro(s) atualizado(s).` });
      return;
    }

    // The row carries the reason; the summary only points at which rows failed,
    // because the page is long and the failed rows may be out of view.
    this.feedback.set({
      type: 'error',
      message:
        saved > 0
          ? `${saved} parâmetro(s) atualizado(s), ${failedKeys.length} não puderam ser salvos: ${failedKeys.join(', ')}.`
          : `Nenhum parâmetro foi salvo: ${failedKeys.join(', ')}. Corrija os erros indicados em cada parâmetro.`,
    });
  }

  private applyParameters(parameters: SystemParameter[]): void {
    this.parameters.set(parameters);
    this.drafts.set(
      parameters.reduce<Record<string, string>>((drafts, parameter) => {
        drafts[parameter.key] = parameter.value;
        return drafts;
      }, {}),
    );
    this.feedback.set(null);
    this.parameterErrors.set({});
  }

  private setParameterError(key: string, message: string): void {
    this.parameterErrors.update((errors) => ({ ...errors, [key]: message }));
  }

  private clearParameterError(key: string): void {
    this.parameterErrors.update((errors) => {
      if (!(key in errors)) return errors;
      const next = { ...errors };
      delete next[key];
      return next;
    });
  }

  /**
   * The API prefixes validation failures with "<key>: ". Inside the row the key is already
   * the label, so the prefix is dropped for display only; the HTTP contract is unchanged.
   */
  private inlineErrorMessage(key: string, error: unknown, fallback: string): string {
    const message = extractApiErrorMessage(error, fallback);
    const prefix = `${key}: `;
    return message.startsWith(prefix) ? message.slice(prefix.length) : message;
  }

  private applyUpdated(updated: SystemParameter): void {
    this.parameters.update((parameters) =>
      parameters.map((parameter) => (parameter.key === updated.key ? updated : parameter)),
    );
    this.drafts.update((drafts) => ({ ...drafts, [updated.key]: updated.value }));
  }
}
