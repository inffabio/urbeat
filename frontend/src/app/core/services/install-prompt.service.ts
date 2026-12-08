import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

@Injectable({ providedIn: 'root' })
export class InstallPromptService {
  private readonly deferredPrompt = signal<BeforeInstallPromptEvent | null>(null);

  readonly canInstall = signal(false);
  readonly isInstalled = signal(window.matchMedia?.('(display-mode: standalone)').matches ?? false);

  constructor() {
    const router = inject(Router);
    const destroyRef = inject(DestroyRef);
    // The browser does not identify which manifest produced an event. Once a storefront
    // has been visited, no later event in this document can safely be attributed to the panel.
    let storefrontVisited = false;
    let navigating = false;
    let suspendedPrompt: BeforeInstallPromptEvent | null = null;
    const updateManifest = (): void => {
      const storeRoute = router.routerState.snapshot.root.children.find(
        (route) => route.routeConfig?.path === ':storePath',
      );
      const storePath = storeRoute?.paramMap.get('storePath');
      if (storePath) {
        storefrontVisited = true;
        this.deferredPrompt.set(null);
        this.canInstall.set(false);
      }
      const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
      link?.setAttribute('href', storePath && !Capacitor.isNativePlatform()
        ? `/api/public/stores/by-path/${encodeURIComponent(storePath)}/manifest.webmanifest`
        : '/manifest.webmanifest');
    };
    router.events.pipe(takeUntilDestroyed(destroyRef)).subscribe((event) => {
      if (event instanceof NavigationStart) {
        if (!navigating) suspendedPrompt = this.deferredPrompt();
        navigating = true;
        this.deferredPrompt.set(null);
        this.canInstall.set(false);
        if (!Capacitor.isNativePlatform()) {
          document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.removeAttribute('href');
        }
      } else if (event instanceof NavigationEnd || event instanceof NavigationCancel || event instanceof NavigationError) {
        navigating = false;
        updateManifest();
        if (!storefrontVisited && suspendedPrompt) {
          this.deferredPrompt.set(suspendedPrompt);
          this.canInstall.set(true);
        }
        suspendedPrompt = null;
      }
    });

    const onPrompt = (event: Event): void => {
      event.preventDefault();
      if (storefrontVisited || navigating) return;
      this.deferredPrompt.set(event as BeforeInstallPromptEvent);
      this.canInstall.set(true);
    };
    const onInstalled = (): void => {
      suspendedPrompt = null;
      this.deferredPrompt.set(null);
      this.canInstall.set(false);
      this.isInstalled.set(true);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    destroyRef.onDestroy(() => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    });
  }

  fallbackMessage(): string {
    return 'Use o menu do navegador para instalar o urbeat na tela inicial quando esta opcao estiver disponivel.';
  }

  async promptInstall(): Promise<boolean> {
    const prompt = this.deferredPrompt();
    if (!prompt) return false;

    await prompt.prompt();
    const choice = await prompt.userChoice;
    this.deferredPrompt.set(null);
    this.canInstall.set(false);
    return choice.outcome === 'accepted';
  }
}
