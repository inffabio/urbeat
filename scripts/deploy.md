# Histórico de Deploy — Cadastro de Loja do Vendedor

Registro da implementação das funcionalidades da **Tela de Cadastro da Loja do Vendedor** e da
infraestrutura de **Confirmação de E-mail**. É um documento **histórico**: descreve o que foi
entregue naquela Change, não o estado corrente do sistema. Para a infraestrutura atual, use
`DEPLOY.md`; para os scripts de deploy, a seção 4 abaixo (essa parte é operacional e está
atualizada).

## 1. O Que Foi Desenvolvido

### 1.1. Frontend (Angular)
- **`SellerRegisterPageComponent` (`/cadastro`):** Tela completa de cadastro contendo:
  - Layout em duas colunas (formulário e benefícios).
  - Máscara de WhatsApp automática (`(XX) XXXXX-XXXX`).
  - Validação de segurança de senha (mínimo 6 caracteres).
  - Confirmação de senha funcional com feedback de "Senha não confere".
  - Botões para exibir/ocultar senha (eye icon).
  - Validação de formato de E-mail.
- **`EmailConfirmationPageComponent` (`/confirmacao-email`):** Tela orientando o vendedor a checar a caixa de entrada, contendo opção funcional de "Reenviar e-mail".
- **`EmailConfirmPageComponent` (`/confirmar-email?userId=...&token=...`):** Tela encarregada de capturar o clique no link do email e confirmar o cadastro no Backend.
- **Atualização de Serviços e Rotas:**
  - `AuthService` com os métodos `registerSeller()`, `loginSeller()`, `confirmEmail()` e `resendConfirmation()`.

### 1.2. Backend (.NET)
- **Endpoints Utilizados:**
  - `POST /api/auth/register/seller`
  - `POST /api/auth/email/confirm` (token longo, `userId` + `token`)
  - `POST /api/auth/email/resend-confirmation`
- **Adaptação Estratégica:**
  - O fluxo foi configurado para que o Vendedor **não seja ativado automaticamente**:
    `AuthService` cria o usuário com `EmailConfirmed = false`
    (`backend/src/Urbeat.Infrastructure/Identity/AuthService.cs:1021`). O valor hoje é
    incondicional — todos os cadastros nascem não confirmados, não só o Seller.
  - Background Job em Hangfire ativo para disparo de emails transacionais aos vendedores recém-cadastrados.

## 2. Configuração de E-mail (`contato@urbeat.com.br`)

O remetente do sistema para comunicação com o vendedor e envio do token de confirmação é
**`contato@urbeat.com.br`**.

### Variáveis no `.env` do servidor (`/opt/urbeat/.env`)

O `.env` é gerado por `scripts/criarDeployOracleCloud/03-setup-environment.ps1` a partir do OCI
Vault e consumido pelo compose gerado em `/opt/urbeat/docker-compose.yml`:

```env
# Módulo de Envio (OCI Email Delivery)
SMTP_HOST=smtp.email.sa-saopaulo-1.oci.oraclecloud.com
SMTP_PORT=587
SMTP_USER=<oci-smtp-username>
SMTP_PASSWORD=<oci-smtp-password>
SMTP_SSL=true
SMTP_FROM=contato@urbeat.com.br
```

- O compose gerado encaminha `Email__LogOnly: "false"` fixo no anchor `x-backend-environment`;
  não existe mais a variável `EMAIL_LOGONLY` no `.env`.
- **`appsettings.json` do WebApi** consolida o remetente `contato@urbeat.com.br` como padrão do
  envio, e o link do frontend usa `https://urbeat.com.br`.

## 3. Estado da Implantação

O código desta Change está implantado no ambiente compartilhado de desenvolvimento/homologação em
`136.248.115.135` (usuário `dexter`, porta `2208`, com port knocking — ver `DEPLOY.md`). O sistema
**não está em produção**.

Na ocasião do deploy:

- A API foi recriada no par `backend` (`urbeat-backend`) e `backend-replica-2`
  (`urbeat-backend-2`), com a última versão do `AuthService` e as strings do `.env`.
- O frontend foi recompilado pelo serviço `frontend` (`urbeat-frontend-build`) e os assets do
  Angular ficaram em `/opt/urbeat/frontend-dist`, servidos pelo nginx do host.

**Rotas ativas (homologação):**
- Frontend: [https://urbeat.com.br/cadastro](https://urbeat.com.br/cadastro)
- API Auth: [https://api.urbeat.com.br/api/auth/register/seller](https://api.urbeat.com.br/api/auth/register/seller)

## 4. Uso seguro dos scripts de deploy (hardening)

Os scripts de deploy validam a origem antes de empacotar ou enviar qualquer arquivo.

- `scripts/criarDeployOracleCloud/04-deploy-application.ps1` e `scripts/deploy-internal.ps1`:
  - Resolvem `git HEAD`, branch e status do working tree antes de gerar/enviar pacotes.
  - **Bloqueiam por padrão** qualquer working tree sujo (tracked ou untracked).
  - `-AllowDirty` libera explicitamente o envio de um snapshot local sujo.
  - `-ExpectedCommit <sha>` exige que o `HEAD` corresponda (SHA completo ou prefixo com 7+ caracteres).
- Cada deploy gera um `deployment-manifest.json` com `commit`, `branch`, `dirty`, `generatedAtUtc`, `projectRoot` e os SHA256 dos arquivos enviados. O manifesto **não** contém conteúdo de arquivos nem segredos, e é enviado junto ao deploy (`/opt/urbeat/deployment-manifest.json` no OCI; raiz do deploy interno).
- `scripts/deploy-internal.ps1` **não** faz `git commit` nem `git push`; o Git não é alterado pelo deploy.

Exemplos (OCI, exigindo um commit específico):

```powershell
scripts/criarDeployOracleCloud/deploy-all.ps1 -Step application -ExpectedCommit <sha>
scripts/deploy-internal.ps1 -ExpectedCommit <sha>
```

Para um snapshot local sujo (uso consciente):

```powershell
scripts/criarDeployOracleCloud/deploy-all.ps1 -Step application -AllowDirty
scripts/deploy-internal.ps1 -AllowDirty
```

`deploy-all.ps1` expõe `-AllowDirty`/`-ExpectedCommit` e os repassa **apenas** ao passo `application`; os demais passos continuam recebendo somente os parâmetros de SSH. `04-deploy-application.ps1` também pode ser executado diretamente (defaults de SSH `dexter@136.248.115.135:2208`).

Valide as invariantes antes de qualquer deploy:

```powershell
scripts/criarDeployOracleCloud/validate-pipeline.ps1
Invoke-Pester scripts/criarDeployOracleCloud/tests
```
