# Urbeat Print Agent Downloads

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
- **APK publicado em 2026-11-30 é de release** (`com.urbeat.app`, versionCode 2, versão 1.0.164),
  assinado com `CN=urbeat, OU=Print Agent, O=urbeat, C=BR`. O keystore PKCS12 fica fora do Git em
  `~/.urbeat-keys/print-agent-release/urbeat-release.jks` e a senha em
  `frontend/android/keystore.properties` (gitignored). **Os dois precisam de backup**: sem essa chave
  não há atualização in-place dos aparelhos já instalados. O APK fica fora do Git (`*.apk` no
  `.gitignore`), mas é empacotado pelo passo `application` do deploy por já estar em `downloads/`.
  Gerado com JDK 21: o AGP 8.13 falha no `jlink` do Java 26. Para publicar, suba `versionCode` e
  `versionName` juntos em `frontend/android/app/build.gradle` e rode `./gradlew assembleRelease`
  com `JAVA_HOME` apontando para um JDK 21 **fora do repositório**: o passo `application` do deploy
  aborta com a árvore suja se um JDK portátil for extraído dentro do projeto.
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
- Para publicar uma nova versão do agente, substitua os artefatos aqui e rode o passo
  `application`; não copie arquivos direto para `/opt/urbeat/downloads/`, porque o deploy
  substitui o diretório inteiro.
