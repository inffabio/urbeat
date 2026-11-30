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
  `npx cap sync android`, `./gradlew assembleRelease`) e publicado por upload manual: não entra no
  repositório nem é gerado pelo deploy. Ele assina com o keystore de release configurado em
  `frontend/android/keystore.properties` (fora do Git) e só atualiza uma instalação anterior com a
  mesma assinatura.
- **APK publicado em 2026-11-30 é de debug** (assinado pela debug keystore, `com.urbeat.app`, versão
  1.0.163) para teste em aparelho de loja. Ele não atualiza uma instalação release e a Play/atualização
  oficial exige o build release com `keystore.properties`. Gerado com JDK 21: o AGP 8.13 falha no
  `jlink` do Java 26. O APK fica fora do Git (`*.apk` no `.gitignore`), mas é empacotado pelo passo
  `application` do deploy por já estar em `downloads/`.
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
