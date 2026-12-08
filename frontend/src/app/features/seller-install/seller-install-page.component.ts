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

interface AndroidInstallStep {
  number: string;
  title: string;
  /** Sentence that precedes the highlighted path, when the step names one. */
  detail: string;
  /** Route or Android/Chrome menu path rendered as <code>. */
  path?: string;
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
      label: 'Baixar aplicativo Android',
      platform: 'Android',
      format: '.apk',
      href: '/downloads/urbeat-print-agent/android/urbeat-print-agent.apk',
      description: 'Aplicativo com painel e agente de impressão para o celular Android da loja.',
      badges: ['Android', 'Painel e impressão'],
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
  readonly androidInstallSteps: AndroidInstallStep[] = [
    {
      number: '01',
      title: 'Abra esta página no celular',
      detail:
        'Use o Chrome no celular Android que vai ficar perto da impressora, com a conta da loja já conectada, e acesse',
      path: '/app/instalar',
    },
    {
      number: '02',
      title: 'Baixe o APK',
      detail:
        'No início desta página, toque em Baixar aplicativo Android e confirme o download. Depois toque em Abrir na mensagem ou notificação do Chrome. Se ela não aparecer, abra o menu do Chrome > Downloads e toque no APK. Se estiver em outro app, escolha Abrir no Chrome.',
    },
    {
      number: '03',
      title: 'Autorize a instalação, se solicitado',
      detail:
        'Se o Android pedir autorização para instalar apps desconhecidos, acesse as configurações indicadas, ative Permitir desta fonte e volte à instalação. Se precisar encontrar essa opção manualmente, o caminho varia por fabricante e pode ser',
      path: 'Configurações > Apps (em versões antigas, Apps e notificações) > Acesso especial > Instalar apps desconhecidos > Chrome',
    },
    {
      number: '04',
      title: 'Confirme a instalação',
      detail:
        'Toque em Instalar. Se o Play Protect exibir um aviso, confira as informações e siga as opções apresentadas para continuar. Ao terminar, abra o aplicativo para fazer o pareamento.',
    },
    {
      number: '05',
      title: 'Gere o código de pareamento no painel',
      detail:
        'No painel da loja, abra Configurações > Impressão e, no cartão Agente Android, gere o código de 6 caracteres e toque em Estou com o celular Android em maos. No app, a tela de pareamento fica em',
      path: '/app/impressao/celular',
    },
    {
      number: '06',
      title: 'Autorize os avisos e o Bluetooth quando o app pedir',
      detail:
        'Digite o código e toque em Parear celular. O Android pode pedir para mostrar notificações: aceite, porque é a notificação fixa que mostra, na barra do topo perto da bateria, que a impressão está ativa. Se a impressora for Bluetooth, ele também pede Dispositivos por perto, que é o acesso à impressora.',
    },
    {
      number: '07',
      title: 'Deixe o celular ligado e no Wi-Fi da loja',
      detail:
        'Com o pareamento ativo, o celular imprime os pedidos aceitos mesmo com o painel fechado. Se o aparelho reiniciar, a impressão volta sozinha, sem precisar abrir o app: basta manter o celular ligado e no Wi-Fi da loja. Se o ícone da impressora desaparecer da barra do topo depois de reiniciar, o gerenciador de inicialização do fabricante barrou essa volta: abra o app e toque em Voltar a imprimir.',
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
