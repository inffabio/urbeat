import { Component, inject } from '@angular/core';
import { IonApp, IonRouterOutlet } from '@ionic/angular/standalone';
import { registerIcons } from './core/icons';
import { AppUpdateService } from './core/services/app-update.service';
import { InstallPromptService } from './core/services/install-prompt.service';
import { ServerAccessService } from './core/services/server-access.service';
import { ServerAccessOverlayComponent } from './shared/components/server-access-overlay/server-access-overlay.component';

registerIcons();

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [IonApp, IonRouterOutlet, ServerAccessOverlayComponent],
  template: `
    <ion-app>
      <ion-router-outlet
        [attr.inert]="serverAccess.isLoading() ? '' : null"
        [attr.aria-busy]="serverAccess.isLoading() ? 'true' : null"
      />
      @if (appUpdate.notice(); as notice) {
        <section class="update-notice" role="status" aria-live="polite">
          @if (notice === 'check-error') {
            <p>Não foi possível verificar atualizações.</p>
          } @else {
            <p>{{ notice === 'version' ? 'Uma atualização está disponível.' : 'Não foi possível carregar esta tela.' }} Salve suas alterações antes de recarregar. Alterações não salvas serão perdidas.</p>
          }
          @if (appUpdate.actionError()) {
            <p>Não foi possível recarregar. Tente novamente.</p>
          }
          <button type="button" [disabled]="appUpdate.busy()" (click)="appUpdate.applyNotice()">
            {{ notice === 'check-error' ? 'Tentar novamente' : 'Recarregar agora' }}
          </button>
        </section>
      }
      @if (serverAccess.isLoading()) {
        <app-server-access-overlay />
      }
    </ion-app>
  `,
  styles: [`
    .update-notice {
      position: fixed;
      z-index: 1000;
      top: calc(env(safe-area-inset-top) + 16px);
      left: 16px;
      right: 16px;
      max-width: 620px;
      margin-inline: auto;
      padding: 16px;
      border: 1px solid var(--app-border-medium);
      border-radius: 14px;
      background: var(--app-surface);
      color: var(--app-text-primary);
      box-shadow: var(--shadow-md);
      font-family: 'Plus Jakarta Sans', sans-serif;
    }
    .update-notice p { margin: 0 0 12px; font-size: 14px; line-height: 1.5; }
    .update-notice button {
      min-height: 44px;
      padding: 8px 16px;
      border: 1px solid currentColor;
      border-radius: 10px;
      background: var(--app-surface);
      color: var(--app-text-primary);
      font: inherit;
      font-weight: 700;
      cursor: pointer;
    }
    .update-notice button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    .update-notice button:disabled { opacity: .6; cursor: wait; }
  `],
})
export class AppComponent {
  readonly appUpdate = inject(AppUpdateService);
  readonly serverAccess = inject(ServerAccessService);

  constructor() {
    inject(InstallPromptService);
    this.appUpdate.init();
  }
}
