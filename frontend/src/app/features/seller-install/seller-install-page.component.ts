import { CommonModule } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { InstallPromptService } from '../../core/services/install-prompt.service';

interface AgentDownloadOption {
  label: string;
  platform: string;
  format: string;
  href: string;
  description: string;
  badges: string[];
}

interface InstallStep {
  number: string;
  title: string;
  description: string;
  emphasis?: string;
}

interface PlatformGuide {
  title: string;
  recommendation: string;
  detail: string;
  tone: 'neutral' | 'recommended' | 'warning';
}

@Component({
  selector: 'app-seller-install-page',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './seller-install-page.component.html',
  styleUrl: './seller-install-page.component.scss',
})
export class SellerInstallPageComponent {
  readonly installPrompt = inject(InstallPromptService);
  readonly installing = signal(false);
  readonly installSteps: InstallStep[] = [
    {
      number: '01',
      title: 'Instale o painel',
      description: 'Fixe o urbeat na tela inicial do dispositivo para deixar o dashboard sempre pronto durante o expediente.',
      emphasis: 'PWA seller',
    },
    {
      number: '02',
      title: 'Prepare a impressora',
      description: 'No Windows, instale primeiro o driver da POS-58. Depois baixe o local-agent da plataforma da loja.',
      emphasis: 'POS-58 primeiro',
    },
    {
      number: '03',
      title: 'Finalize no dashboard',
      description: 'Abra Configurar impressão, selecione a impressora da loja e deixe o aceite do pedido imprimir automaticamente.',
      emphasis: 'Sem popup no aceite',
    },
  ];
  readonly platformGuides: PlatformGuide[] = [
    {
      title: 'Android',
      recommendation: 'Agente pareado + impressora Wi-Fi',
      detail: 'O celular Android imprime os pedidos aceitos mesmo com o painel fechado. Bluetooth continua disponivel para imprimir pelo proprio painel.',
      tone: 'recommended',
    },
    {
      title: 'Windows',
      recommendation: 'Driver POS-58 + local-agent',
      detail: 'Fluxo mais automático e robusto para computador fixo da loja.',
      tone: 'recommended',
    },
    {
      title: 'Linux',
      recommendation: 'CUPS + local-agent',
      detail: 'Padrão oficial do urbeat para mini PC e terminais Linux.',
      tone: 'neutral',
    },
    {
      title: 'Navegador',
      recommendation: 'Fallback manual',
      detail: 'Use só como contingência. Automático de verdade apenas em kiosk/silent print.',
      tone: 'warning',
    },
  ];
  readonly agentDownloads: AgentDownloadOption[] = [
    {
      label: 'Baixar app Android (agente de impressao)',
      platform: 'Android',
      format: '.apk',
      href: '/downloads/urbeat-print-agent/android/urbeat-print-agent.apk',
      description: 'Instale no celular Android da loja: ele fica pareado e imprime os pedidos aceitos com o painel fechado.',
      badges: ['Android', 'Imprime em segundo plano', 'Aparelho separado'],
    },
    {
      label: 'Baixar agent para Windows',
      platform: 'Windows',
      format: '.msi (instala o serviço automaticamente)',
      href: '/downloads/urbeat-print-agent/windows/Urbeat.PrintAgent-x64.msi',
      description: 'Recomendado para balcão com PC fixo: self-contained, instala o serviço e a impressão automática sem popup.',
      badges: ['Recomendado', 'Windows Service', 'Automático'],
    },
    {
      label: 'Baixar ZIP alternativo (Windows)',
      platform: 'Windows (fallback)',
      format: '.zip + PowerShell',
      href: '/downloads/urbeat-print-agent/windows/Urbeat.PrintAgent-win-x64.zip',
      description: 'Fallback técnico de recuperação caso o MSI não possa ser usado.',
      badges: ['Alternativo', 'Fallback'],
    },
    {
      label: 'Baixar agent para Linux',
      platform: 'Linux',
      format: '.tar.gz',
      href: '/downloads/urbeat-print-agent/linux/Urbeat.PrintAgent-linux-x64.tar.gz',
      description: 'Use em mini PC ou terminal Linux com impressão local automática.',
      badges: ['Linux', 'CUPS', 'Automático'],
    },
  ];
  readonly agentGuideHref = '/downloads/urbeat-print-agent/README.md';
  readonly pos58DriverHref = '/downloads/POSPrinterDriverSetup58mm.exe';
  readonly linuxCupsGuideHref = '/downloads/urbeat-print-agent/linux/README.md';

  async install(): Promise<void> {
    if (!this.installPrompt.canInstall() || this.installing()) return;

    this.installing.set(true);
    try {
      await this.installPrompt.promptInstall();
    } finally {
      this.installing.set(false);
    }
  }
}
