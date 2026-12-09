import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { InstallPromptService } from '../../core/services/install-prompt.service';
import { SellerInstallPageComponent } from './seller-install-page.component';

describe('SellerInstallPageComponent', () => {
  let installPromptMock: { canInstall: jest.Mock; isInstalled: jest.Mock; fallbackMessage: jest.Mock; promptInstall: jest.Mock };

  beforeEach(async () => {
    installPromptMock = {
      canInstall: jest.fn(() => false),
      isInstalled: jest.fn(() => false),
      fallbackMessage: jest.fn(() => 'Use o menu do navegador para instalar o urbeat.'),
      promptInstall: jest.fn().mockResolvedValue(false),
    };

    await TestBed.configureTestingModule({
      imports: [SellerInstallPageComponent],
      providers: [provideRouter([]), { provide: InstallPromptService, useValue: installPromptMock }],
    }).compileComponents();
  });

  it('shows browser fallback when install prompt is unavailable', () => {
    const fixture = TestBed.createComponent(SellerInstallPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Instalar aplicativo');
    expect(fixture.nativeElement.textContent).toContain('Plataformas recomendadas');
    expect(fixture.nativeElement.textContent).toContain('Baixar agents locais');
    expect(fixture.nativeElement.textContent).toContain('Baixar agent para Windows');
    expect(fixture.nativeElement.textContent).toContain('Baixar ZIP alternativo (Windows)');
    expect(fixture.nativeElement.textContent).toContain('Baixar agent para Linux');
    expect(fixture.nativeElement.querySelector('a[href$="Urbeat.PrintAgent-x64.msi"]')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Driver Windows da POS-58');
    expect(fixture.nativeElement.textContent).toContain('Ordem ideal de instalação');
    expect(fixture.nativeElement.textContent).toContain('Plataformas recomendadas');
    expect(fixture.nativeElement.textContent).toContain('Use o botão de som na barra lateral do painel.');
    expect(fixture.nativeElement.textContent).not.toContain('Ative o som de pedidos no topo do painel.');
    expect(fixture.nativeElement.textContent).toContain('Use o menu do navegador para instalar o urbeat.');
  });

  it('prompts installation when browser supports it', () => {
    installPromptMock.canInstall.mockReturnValue(true);
    const fixture = TestBed.createComponent(SellerInstallPageComponent);
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.btn-instalar').click();

    expect(installPromptMock.promptInstall).toHaveBeenCalled();
  });

  it('offers the Android application APK along with desktop downloads', () => {
    const fixture = TestBed.createComponent(SellerInstallPageComponent);
    fixture.detectChanges();

    const link = fixture.nativeElement.querySelector(
      'a[href="/downloads/urbeat-print-agent/android/urbeat-print-agent.apk"]',
    ) as HTMLAnchorElement | null;

    expect(link).not.toBeNull();
    expect(link?.hasAttribute('download')).toBe(true);
    expect(link?.textContent).toContain('Baixar aplicativo Android');
    expect(fixture.nativeElement.textContent).toContain('não instala o agente nativo');
  });

  it('walks the seller through sideloading the APK without the Play Store', () => {
    const fixture = TestBed.createComponent(SellerInstallPageComponent);
    fixture.detectChanges();

    const steps = Array.from(
      fixture.nativeElement.querySelectorAll('.android-sideload-steps li') as NodeListOf<HTMLElement>,
    ).map((item) => item.textContent ?? '');

    expect(steps).toHaveLength(7);
    expect(steps[0]).toContain('Abra esta página no celular');
    expect(steps[2]).toContain('Instalar apps desconhecidos');
    expect(steps[3]).toContain('Confirme a instalação');
    expect(steps[4]).toContain('/app/impressao/celular');
    expect(steps[5]).toContain('notificações');
    expect(steps[5]).toContain('perto da bateria');
    expect(steps[6]).toContain('a impressão volta sozinha');
    expect(steps[6]).toContain('sem precisar abrir o app');
    expect(steps[6]).toContain('Voltar a imprimir');
    expect(steps[6]).not.toContain('abra o app uma vez');
    expect(fixture.nativeElement.textContent).toContain('não se atualiza sozinho');
  });

  it('walks the seller through printing from a Windows PC in numbered order', () => {
    const fixture = TestBed.createComponent(SellerInstallPageComponent);
    fixture.detectChanges();

    const steps = Array.from(
      fixture.nativeElement.querySelectorAll('.windows-install-steps li') as NodeListOf<HTMLElement>,
    ).map((item) => item.textContent ?? '');

    expect(steps).toHaveLength(4);
    expect(steps[0]).toContain('Instale o driver da POS-58');
    expect(steps[0]).toContain('todos os usuários');
    expect(steps[1]).toContain('Urbeat.PrintAgent-x64.msi');
    expect(steps[2]).toContain('Configurações > Impressão');
    expect(steps[2]).toContain('Local agent para desktop automatico');
    expect(steps[3]).toContain('Imprimir automaticamente ao aceitar o pedido');
    expect(fixture.nativeElement.textContent).toContain('Impressão no PC com Windows');

    const driverLink = fixture.nativeElement.querySelector(
      '.download-priority-actions a[href="/downloads/POSPrinterDriverSetup58mm.exe"]',
    ) as HTMLAnchorElement | null;
    const msiLink = fixture.nativeElement.querySelector(
      '.windows-install-block a[href$="Urbeat.PrintAgent-x64.msi"]',
    ) as HTMLAnchorElement | null;
    const settingsLink = fixture.nativeElement.querySelector(
      '.windows-install-block a[href="/app/configuracoes/impressao"]',
    ) as HTMLAnchorElement | null;

    const stepsList = fixture.nativeElement.querySelector(
      'ol.windows-install-steps',
    ) as HTMLOListElement | null;

    expect(driverLink).not.toBeNull();
    expect(driverLink?.hasAttribute('download')).toBe(true);
    expect(msiLink).not.toBeNull();
    expect(msiLink?.hasAttribute('download')).toBe(true);
    expect(settingsLink).not.toBeNull();
    expect(stepsList?.getAttribute('role')).toBe('list');
  });

  it('keeps a single MSI download link so the Windows steps do not duplicate the button', () => {
    const fixture = TestBed.createComponent(SellerInstallPageComponent);
    fixture.detectChanges();

    const msiLinks = fixture.nativeElement.querySelectorAll(
      'a[href="/downloads/urbeat-print-agent/windows/Urbeat.PrintAgent-x64.msi"]',
    );

    expect(msiLinks).toHaveLength(1);
    expect(fixture.nativeElement.textContent).toContain('Baixar ZIP alternativo (Windows)');
    expect(fixture.nativeElement.textContent).toContain('Baixar agent para Linux');
  });

  it('keeps a single APK download link so the sideload steps do not duplicate the button', () => {
    const fixture = TestBed.createComponent(SellerInstallPageComponent);
    fixture.detectChanges();

    const apkLinks = fixture.nativeElement.querySelectorAll(
      'a[href="/downloads/urbeat-print-agent/android/urbeat-print-agent.apk"]',
    );

    expect(apkLinks).toHaveLength(1);
  });
});
