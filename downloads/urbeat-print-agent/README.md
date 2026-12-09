# urbeat Print Agent Downloads

Este diretório é o conteúdo servido em `/downloads/`, pelo mesmo domínio do dashboard.
`04-deploy-application.ps1` empacota a pasta, envia por SCP e a extrai em
`/opt/urbeat/downloads/` a cada deploy; nginx do host publica esse caminho via
`location /downloads/`.

## URLs esperadas

- `/downloads/urbeat-print-agent/android/urbeat-print-agent.apk` (app Android do agente)
- `/downloads/urbeat-print-agent/windows/Urbeat.PrintAgent-x64.msi` (principal)
- `/downloads/urbeat-print-agent/windows/Urbeat.PrintAgent-win-x64.zip` (fallback técnico)
- `/downloads/urbeat-print-agent/windows/install-local-agent.ps1`
- `/downloads/urbeat-print-agent/windows/urbeat-print-agent-startup.bat`
- `/downloads/urbeat-print-agent/windows/README.md`
- `/downloads/urbeat-print-agent/linux/Urbeat.PrintAgent-linux-x64.tar.gz`
- `/downloads/urbeat-print-agent/linux/install-local-agent.sh`
- `/downloads/urbeat-print-agent/linux/urbeat-print-agent.service`
- `/downloads/urbeat-print-agent/linux/README.md`
- `/downloads/POSPrinterDriverSetup58mm.exe`

## Observações

- O APK Android é gerado a partir de `frontend/` (`npx ng build --configuration production`,
  `npx cap sync android`, `./gradlew assembleRelease`) e publicado copiando o artefato para cá; não
  entra no repositório. Ele assina com o keystore de release configurado em
  `frontend/android/keystore.properties` (fora do Git) e só atualiza uma instalação anterior com a
  mesma assinatura. O build de release falha de propósito se `keystore.properties` não existir.
- **APK de release preparado em 2026-12-08** (`com.urbeat.app`, versionCode 7, versão 1.0.169),
  SHA-256 `e2a9232cb23d00cbe9d2c7c4e7b54d3ea90753464643532681688891ce0a6225`, assinado com
  `CN=urbeat, OU=Print Agent, O=urbeat, C=BR`. O keystore PKCS12 fica fora do Git em
  `~/.urbeat-keys/print-agent-release/urbeat-release.jks` e a senha em
  `frontend/android/keystore.properties` (gitignored). **Os dois precisam de backup**: sem essa chave
  não há atualização in-place dos aparelhos já instalados. O APK fica fora do Git (`*.apk` no
  `.gitignore`), mas é empacotado pelo passo `application` do deploy por já estar em `downloads/`.
  Gerado com JDK 21: o AGP 8.13 falha no `jlink` do Java 26. Para publicar, suba `versionCode` e
  `versionName` juntos em `frontend/android/app/build.gradle` e rode `./gradlew assembleRelease`
  com `JAVA_HOME` apontando para um JDK 21 **fora do repositório**: o passo `application` do deploy
  aborta com a árvore suja se um JDK portátil for extraído dentro do projeto.
- A 1.0.169 traz o novo visual dos botões de **Dispositivos Bluetooth** (pílulas com hierarquia
  primária/secundária, empilhadas em telas de celular) e o cupom 58 mm com o endereço completo em
  várias linhas. A 1.0.168 havia sido empacotada antes dessas mudanças, por isso sua data é anterior.
- A 1.0.167 abre direto na tela **Impressão no celular** (a lista "Impressões deste celular"), em
  vez da página de marketing do site; nada mudou na assinatura, então atualiza por cima. A 1.0.166
  trouxe o watchdog e a isenção de bateria; a 1.0.165 substituída tinha SHA-256
  `ded64892421efc09cf0180df242ee9976b79b0a454f50b3371a6b64ee1cf8a08` (versionCode 3).
- Um APK de debug anterior (versão 1.0.163, assinado pela debug keystore) foi distribuído apenas para
  teste; ele **não** atualiza para este release. Aparelhos com aquele build precisam desinstalar o
  app antes de instalar o APK de release.
- **Backup da chave no OCI Vault**, no cofre `urbeat` (o conteúdo é o valor em base64, a mesma
  convenção dos demais segredos do cofre):
  - `PRINT_AGENT_KEYSTORE_BASE64` — `ocid1.vaultsecret.oc1.sa-saopaulo-1.amaaaaaa56khtpaa6domfaepkznaup3mb3cxsmkf4emm2i5xbwucs5bixbba`
    (o `.jks` completo; decodificar o valor para recuperar o arquivo)
  - `PRINT_AGENT_KEYSTORE_PASSWORD` — `ocid1.vaultsecret.oc1.sa-saopaulo-1.amaaaaaa56khtpaa5emprodclodotssnijcxvwmm4uatlx5s4l6vchy2tuta`
  - Fingerprint do certificado de assinatura (SHA-256):
    `eec03cec00d3818e10233022eb524f5dd35481e810646f6f931bbc297bdb7a5d`
  - Esses dois segredos **não** estão em `configs/secrets-map.json`: eles são backup, não configuração
    da aplicação, e o deploy não precisa materializá-los no host. Para restaurar, crie
    `keystore.properties` apontando `storeFile` para o `.jks` recuperado e `storePassword` para a senha.
- O MSI Windows é self-contained, instala o agente como serviço de inicialização automática e não
  exige runtime .NET separado.
- O ZIP Windows permanece como fallback framework-dependent e contém o executável, configuração e
  script PowerShell.
- O pacote Windows deve ser acompanhado por script de instalação e opção de inicialização automática.
- O pacote Linux deve conter o binário publicado, `appsettings.json` e a documentação de instalação.
- O arquivo `POSPrinterDriverSetup58mm.exe` é servido no mesmo root de `/downloads/`.
- **Comportamento do app Android** (a partir da versão 1.0.165):
  - Depois de pareado, o agente sobe sozinho após um reboot ou quando o APK é atualizado por cima —
    `PrintAgentBootReceiver` escuta `BOOT_COMPLETED` e `MY_PACKAGE_REPLACED` e inicia o mesmo
    `PrintAgentService` (`specialUse`, que o Android 15 permite iniciar a partir de um receiver de
    boot). Nada sobe se o aparelho não estiver pareado.
  - O receiver **não** é direct-boot: antes do primeiro desbloqueio a chave do AndroidKeyStore não é
    legível, e `PrintAgentTokenStore.load()` apaga a sessão que não consegue decifrar. O agente espera
    o `BOOT_COMPLETED` normal, que só chega depois do desbloqueio.
  - "Parar impressão" é pausa até alguém tocar em "Voltar a imprimir"; ela **não** sobrevive a um
    reboot, de propósito, para um toque acidental na notificação não deixar a loja sem imprimir por
    dias. O desligamento persistente é "Desconectar celular".
  - Com a impressão ativa o Android mantém uma notificação fixa (canal `IMPORTANCE_LOW`, silenciosa)
    que é o que põe o ícone da impressora na barra do topo, perto da bateria; tocar nele abre o app.
    Sem `POST_NOTIFICATIONS` liberado não há ícone.
  - **Watchdog (a partir da 1.0.166):** um `AlarmManager.setAndAllowWhileIdle` a cada 15 minutos
    (`PrintAgentWatchdog` + `PrintAgentWatchdogReceiver`) verifica se o serviço ainda está de pé e o
    ressuscita quando o fabricante o derrubou sem passar pelo `onDestroy`. É inexato de propósito:
    não exige `SCHEDULE_EXACT_ALARM` e ainda assim dispara no Doze. "Parar impressão" e
    "Desconectar celular" desarmam o alarme; um serviço morto pelo sistema o mantém.
  - **Isenção de bateria (a partir da 1.0.166):** depois de parear, a tela oferece o diálogo
    `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`; sem essa isenção o Doze corta a rede de um
    serviço em segundo plano e o Android 12+ recusa reiniciá-lo pelo watchdog. A isenção não é
    obrigatória nem silenciosa: se o lojista recusar (ou o fabricante remover o diálogo), a tela
    mantém um aviso com o botão "Liberar bateria" e a impressão continua enquanto o app está aberto.
  - **Limite de fabricante:** gerenciadores de inicialização automática (MIUI, EMUI, Samsung, etc.)
    podem barrar o auto-start depois que o app é fechado ou o aparelho reinicia. O app não tem API
    para se autorizar nesses sistemas; se o ícone desaparecer, abra o app e toque em "Voltar a
    imprimir".
  - **Ícone:** o launcher, o ícone adaptativo e a splash usam o emblema do urbeat (balão + garfo)
    sobre fundo branco, gerados em `frontend/android/app/src/main/res/` (não são os do template do
    Capacitor). No ícone temático do Android 13+ o sistema ignora o fundo branco e tinge a silhueta
    do emblema com a cor do tema, a partir do canal alpha do `<monochrome>`.
- Para publicar uma nova versão do agente, substitua os artefatos aqui e rode o passo
  `application`; não copie arquivos direto para `/opt/urbeat/downloads/`, porque o deploy
  substitui o diretório inteiro.
