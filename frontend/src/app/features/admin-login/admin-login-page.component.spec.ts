import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { AuthTokenResponse } from '../../shared/models/auth.model';
import { AdminLoginPageComponent } from './admin-login-page.component';

describe('AdminLoginPageComponent', () => {
  let fixture: ComponentFixture<AdminLoginPageComponent>;
  let component: AdminLoginPageComponent;
  let authMock: { loginAdmin: jest.Mock; loginSeller: jest.Mock };
  let navigateByUrl: jest.SpyInstance;

  const token: AuthTokenResponse = { accessToken: 'admin-token', expiresAtUtc: '' };

  beforeEach(async () => {
    authMock = {
      loginAdmin: jest.fn(),
      loginSeller: jest.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [AdminLoginPageComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authMock },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    navigateByUrl = jest.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

    fixture = TestBed.createComponent(AdminLoginPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  function fill(email = 'admin@urbeat.com.br', password = 'admin-secret'): void {
    component.email.set(email);
    component.password.set(password);
    fixture.detectChanges();
  }

  function submitButton(): HTMLButtonElement {
    return fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement;
  }

  it('renders the administrative title exactly as requested', () => {
    const title = fixture.nativeElement.querySelector('#admin-login-title') as HTMLElement;

    expect(title).not.toBeNull();
    expect(title.tagName.toLowerCase()).toBe('h1');
    expect(title.textContent?.trim()).toBe('Área administrativa');
  });

  it('uses the same onboarding visual scope as the seller login', () => {
    expect(fixture.nativeElement.classList.contains('urbeat-onboarding')).toBe(true);
    expect(fixture.nativeElement.querySelector('.login-shell')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.form-wrapper')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('img.login-logo')?.getAttribute('alt')).toBe('urbeat');
  });

  it('renders labelled fields with icons and an administrative submit label', () => {
    const email = fixture.nativeElement.querySelector('#email') as HTMLInputElement;
    const password = fixture.nativeElement.querySelector('#password') as HTMLInputElement;

    expect(email).not.toBeNull();
    expect(password).not.toBeNull();
    expect(email.type).toBe('email');
    expect(password.type).toBe('password');
    expect(fixture.nativeElement.querySelectorAll('.input-icon').length).toBe(2);
    expect(fixture.nativeElement.textContent).toContain('E-mail');
    expect(fixture.nativeElement.textContent).toContain('Senha');
    expect(submitButton().textContent?.trim()).toBe('Entrar no painel');
  });

  it('authenticates through loginAdmin only and navigates to the admin area', () => {
    authMock.loginAdmin.mockReturnValue(of(token));

    fill();
    component.onSubmit();

    expect(authMock.loginAdmin).toHaveBeenCalledWith({
      email: 'admin@urbeat.com.br',
      password: 'admin-secret',
    });
    expect(authMock.loginSeller).not.toHaveBeenCalled();
    expect(navigateByUrl).toHaveBeenCalledWith('/admin');
    expect(component.loading()).toBe(false);
  });

  it('keeps the original behaviour of rejecting an empty password before calling the API', () => {
    fill('admin@urbeat.com.br', '');

    component.onSubmit();

    expect(component.error()).toBe('Por favor, preencha todos os campos.');
    expect(authMock.loginAdmin).not.toHaveBeenCalled();
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('shows the loading state and disables the submit button while authenticating', () => {
    const pending = new Subject<AuthTokenResponse>();
    authMock.loginAdmin.mockReturnValue(pending.asObservable());

    fill();
    component.onSubmit();
    fixture.detectChanges();

    expect(component.loading()).toBe(true);
    expect(submitButton().disabled).toBe(true);
    expect(submitButton().textContent).toContain('Acessando...');

    pending.next(token);
    pending.complete();
  });

  it('renders the API error inline and restores the form', () => {
    authMock.loginAdmin.mockReturnValue(
      throwError(() => ({ status: 401, error: { detail: 'Acesso negado pelo servidor.' } })),
    );

    fill();
    component.onSubmit();
    fixture.detectChanges();

    expect(component.loading()).toBe(false);
    expect(component.error()).toBe('Acesso negado pelo servidor.');
    const alert = fixture.nativeElement.querySelector('[role="alert"]') as HTMLElement;
    expect(alert).not.toBeNull();
    expect(alert.textContent).toContain('Acesso negado pelo servidor.');
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('falls back to the administrative credentials message for unknown errors', () => {
    authMock.loginAdmin.mockReturnValue(throwError(() => ({})));

    fill();
    component.onSubmit();

    expect(component.error()).toBe('Credenciais inválidas ou acesso negado.');
  });

  it('toggles password visibility with an accessible 44px button', () => {
    const toggle = fixture.nativeElement.querySelector('.password-toggle') as HTMLButtonElement;

    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute('aria-label')).toBe('Mostrar senha');
    expect((fixture.nativeElement.querySelector('#password') as HTMLInputElement).type).toBe('password');

    toggle.click();
    fixture.detectChanges();

    expect(component.showPassword()).toBe(true);
    expect((fixture.nativeElement.querySelector('#password') as HTMLInputElement).type).toBe('text');
    expect(toggle.getAttribute('aria-label')).toBe('Ocultar senha');
  });

  it('offers a way back to the public site', () => {
    const backLink = fixture.nativeElement.querySelector('.signup-call a') as HTMLAnchorElement;

    expect(backLink).not.toBeNull();
    expect(backLink.getAttribute('href')).toBe('/');
    expect(backLink.textContent).toContain('Voltar para a página inicial');
  });
});
