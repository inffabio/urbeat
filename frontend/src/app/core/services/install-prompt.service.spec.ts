import { TestBed } from '@angular/core/testing';
import { InstallPromptService } from './install-prompt.service';
import { Router, provideRouter } from '@angular/router';
import { Component } from '@angular/core';

@Component({ standalone: true, template: '' })
class TestPageComponent {}

describe('InstallPromptService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  it('captures beforeinstallprompt and exposes install availability', () => {
    const service = TestBed.inject(InstallPromptService);
    const event = new Event('beforeinstallprompt') as any;
    event.preventDefault = jest.fn();
    event.prompt = jest.fn().mockResolvedValue(undefined);
    event.userChoice = Promise.resolve({ outcome: 'accepted' });

    window.dispatchEvent(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(service.canInstall()).toBe(true);
  });

  it('does not expose a prompt from a storefront after returning to the seller area', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter([
      { path: 'app/instalar', component: TestPageComponent },
      { path: ':storePath', component: TestPageComponent },
    ])] });
    const service = TestBed.inject(InstallPromptService);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/loja');
    await router.navigateByUrl('/app/instalar');
    window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true }));
    expect(service.canInstall()).toBe(false);
  });

  it('invalidates a panel prompt as soon as navigation to a store starts', async () => {
    TestBed.resetTestingModule();
    let finishGuard: ((allow: boolean) => void) | undefined;
    TestBed.configureTestingModule({ providers: [provideRouter([
      { path: 'app', component: TestPageComponent },
      { path: ':storePath', component: TestPageComponent, canActivate: [() => new Promise<boolean>((resolve) => { finishGuard = resolve; })] },
    ])] });
    const service = TestBed.inject(InstallPromptService);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/app');
    window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true }));
    expect(service.canInstall()).toBe(true);
    const navigation = router.navigateByUrl('/loja');
    await Promise.resolve();
    expect(service.canInstall()).toBe(false);
    finishGuard?.(true);
    await navigation;
  });

  it('keeps a panel prompt across navigation between panel routes', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter([
      { path: 'app', component: TestPageComponent },
      { path: 'app/instalar', component: TestPageComponent },
    ])] });
    const service = TestBed.inject(InstallPromptService);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/app');
    window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true }));
    await router.navigateByUrl('/app/instalar');
    expect(service.canInstall()).toBe(true);
  });

  it('selects the manifest from the recognized route and restores the panel manifest', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter([
      { path: 'app/instalar', component: TestPageComponent },
      { path: 'login-vendedor', component: TestPageComponent },
      { path: ':storePath', component: TestPageComponent, children: [
        { path: 'checkout/pagamento', component: TestPageComponent },
      ] },
    ])] });
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = '/manifest.webmanifest';
    document.head.appendChild(link);
    try {
      TestBed.inject(InstallPromptService);
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/loja-a');
      expect(link.getAttribute('href')).toBe('/api/public/stores/by-path/loja-a/manifest.webmanifest');
      await router.navigateByUrl('/loja-b');
      expect(link.getAttribute('href')).toBe('/api/public/stores/by-path/loja-b/manifest.webmanifest');
      await router.navigateByUrl('/loja-b/checkout/pagamento');
      expect(link.getAttribute('href')).toBe('/api/public/stores/by-path/loja-b/manifest.webmanifest');
      await router.navigateByUrl('/login-vendedor');
      expect(link.getAttribute('href')).toBe('/manifest.webmanifest');
      await router.navigateByUrl('/app/instalar');
      expect(link.getAttribute('href')).toBe('/manifest.webmanifest');
    } finally {
      link.remove();
    }
  });

  it('falls back when browser has no install prompt', () => {
    const service = TestBed.inject(InstallPromptService);

    expect(service.canInstall()).toBe(false);
    expect(service.fallbackMessage()).toContain('menu do navegador');
  });
});
