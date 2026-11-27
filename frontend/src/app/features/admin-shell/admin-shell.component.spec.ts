import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import { routes } from '../../app.routes';
import { AuthService } from '../../core/services/auth.service';
import { AdminStoreSessionService } from '../../core/services/admin-store-session.service';
import { AdminShellComponent } from './admin-shell.component';

@Component({ standalone: true, template: '' })
class StubRouteComponent {}

function stubLazyRoutes(routeList: Routes): Routes {
  return routeList.map((route) => {
    const stubbed: Routes[number] = { ...route };
    if (stubbed.loadComponent) {
      stubbed.component = StubRouteComponent;
      delete stubbed.loadComponent;
    }
    if (stubbed.children) {
      stubbed.children = stubLazyRoutes(stubbed.children);
    }
    return stubbed;
  });
}

describe('AdminShellComponent', () => {
  let fixture: ComponentFixture<AdminShellComponent>;
  let authMock: { getToken: jest.Mock; logout: jest.Mock };
  let adminSessionMock: { end: jest.Mock };
  let router: Router;

  beforeEach(async () => {
    const adminToken = `header.${btoa(
      JSON.stringify({ role: 'Admin', email: 'admin@urbeat.local' }),
    )}.signature`;
    authMock = {
      getToken: jest.fn(() => adminToken),
      logout: jest.fn(),
    };
    adminSessionMock = { end: jest.fn() };

    await TestBed.configureTestingModule({
      imports: [AdminShellComponent],
      providers: [
        provideRouter(stubLazyRoutes(routes)),
        { provide: AuthService, useValue: authMock },
        { provide: AdminStoreSessionService, useValue: adminSessionMock },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(AdminShellComponent);
    fixture.detectChanges();
  });

  it('renders the real urbeat logo at the top of the sidebar', () => {
    const images = Array.from(
      fixture.nativeElement.querySelectorAll('img'),
    ) as HTMLImageElement[];

    expect(images.length).toBeGreaterThan(0);
    expect(images.every((image) => image.getAttribute('src') === '/images/logo_urbeat.png')).toBe(
      true,
    );
    expect(images.every((image) => image.getAttribute('alt') === 'urbeat')).toBe(true);
  });

  it('renders the exclusive administrative navigation without the overview entry', () => {
    const text = fixture.nativeElement.textContent;

    expect(text).not.toContain('Visão geral');
    expect(text).toContain('Lojas');
    expect(text).toContain('Operações');
    expect(text).toContain('Planos');
    expect(text).toContain('Administradores');
    expect(text).toContain('Configurações');
    expect(text).toContain('Sair');
    expect(text).not.toContain('Pedidos');
    expect(text).not.toContain('Cardápio');

    expect(
      fixture.nativeElement.querySelector('a[href="/admin/visao-geral"]'),
    ).toBeNull();
    expect(
      fixture.nativeElement.querySelector('a[href="/admin/configuracoes"]'),
    ).not.toBeNull();

    const administratorsLink = fixture.nativeElement.querySelector(
      'a[href="/admin/administradores"]',
    ) as HTMLAnchorElement | null;
    expect(administratorsLink).not.toBeNull();
  });

  it('highlights the plans entry as the subscription hub', async () => {
    const plansLink = fixture.nativeElement.querySelector(
      'a[href="/admin/planos"]',
    ) as HTMLAnchorElement | null;

    expect(plansLink).not.toBeNull();
    expect(plansLink?.classList).toContain('is-featured');
    expect(plansLink?.querySelector('.admin-nav-tag')?.textContent?.trim()).toBe(
      'Assinaturas',
    );

    await router.navigateByUrl('/admin/planos');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const activePlansLink = fixture.nativeElement.querySelector(
      'a[href="/admin/planos"]',
    ) as HTMLAnchorElement | null;
    expect(activePlansLink?.classList).toContain('is-active');
    expect(activePlansLink?.classList).toContain('is-featured');
  });

  it('marks the administrators link as active on its route', async () => {
    await router.navigateByUrl('/admin/administradores');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const administratorsLink = fixture.nativeElement.querySelector(
      'a[href="/admin/administradores"]',
    ) as HTMLAnchorElement | null;

    expect(administratorsLink?.classList).toContain('is-active');
  });

  it('shows the signed-in administrator identity', () => {
    expect(fixture.nativeElement.textContent).toContain('admin@urbeat.local');
  });

  it('toggles the accessible mobile menu', () => {
    const menuButton = fixture.nativeElement.querySelector(
      '[aria-label="Abrir menu administrativo"]',
    ) as HTMLButtonElement;

    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    menuButton.click();
    fixture.detectChanges();

    expect(menuButton.getAttribute('aria-expanded')).toBe('true');
    expect(
      fixture.nativeElement
        .querySelector('.admin-mobile-sidebar')
        .classList.contains('is-open'),
    ).toBe(true);
  });

  it('logs out, clears a delegated context and returns to the admin login', () => {
    const navigate = jest.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

    fixture.componentInstance.logout();

    expect(adminSessionMock.end).toHaveBeenCalled();
    expect(authMock.logout).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/painel/login');
  });
});
