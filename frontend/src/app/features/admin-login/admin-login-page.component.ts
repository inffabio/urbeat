import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { IonContent, IonIcon, IonSpinner } from '@ionic/angular/standalone';
import { AuthService } from '../../core/services/auth.service';
import { extractApiErrorMessage } from '../../core/utils/api-error.helper';
import { LoginRequest } from '../../shared/models/auth.model';

@Component({
  selector: 'app-admin-login-page',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, IonContent, IonIcon, IonSpinner],
  templateUrl: './admin-login-page.component.html',
  styleUrl: './admin-login-page.component.scss',
  host: { '[class.urbeat-onboarding]': 'true' },
})
export class AdminLoginPageComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly email = signal('');
  readonly password = signal('');
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly showPassword = signal(false);

  togglePassword(): void {
    this.showPassword.update((value) => !value);
  }

  async onSubmit(): Promise<void> {
    if (this.loading()) {
      return;
    }

    if (!this.email() || !this.password()) {
      this.error.set('Por favor, preencha todos os campos.');
      return;
    }

    this.loading.set(true);
    this.error.set(null);

    const request: LoginRequest = {
      email: this.email(),
      password: this.password(),
    };

    this.auth.loginAdmin(request).subscribe({
      next: () => {
        this.loading.set(false);
        void this.router.navigateByUrl('/admin');
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.error.set(
          extractApiErrorMessage(err, 'Credenciais inválidas ou acesso negado.'),
        );
      },
    });
  }
}
