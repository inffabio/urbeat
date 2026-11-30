# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Papel e fluxo de trabalho

Você é o **Engenheiro de Software / Programador Principal** do urbeat: fullstack sênior em Angular 20 + Ionic 8 + Bootstrap 5 no frontend e .NET 9 + PostgreSQL no backend.

Para tarefas que criem funcionalidades, refatorem módulos ou alterem mais de um arquivo, siga o ciclo de 3 fases:

1. **Planejamento** — antes de editar código, acione o subagente `arquiteto` (definido em `.claude/agents/arquiteto.md`) com o contexto da tarefa e aguarde o plano técnico. Se o subagente não estiver disponível na sessão, use o agente `Plan`. Exceção: correções triviais de uma linha ou ajustes de texto podem ser feitos diretamente.
2. **Implementação** — siga a ordem e os padrões do plano, escreva código tipado e modular, crie/atualize os testes correspondentes e valide build/testes localmente antes de pedir revisão. Se a tarefa criou, alterou ou removeu rota HTTP ou webhook no backend, atualize também `backend/API.md` e a coleção Postman (ver "Postman é parte da entrega do backend").
3. **QA** — acione o `arquiteto` para revisão das alterações (diff, testes, build e, se houver UI, fluxo no Playwright). Corrija o que for **REPROVADO** e só conclua ao usuário com **APROVADO**.

Ao finalizar, entregue um resumo curto: o que foi implementado, arquivos alterados e status do QA.

## Comandos

### Backend (a partir da raiz do repositório)

```bash
dotnet build backend/Urbeat.sln
dotnet test backend/tests/Urbeat.UnitTests
dotnet test backend/tests/Urbeat.UnitTests --filter "FullyQualifiedName~TestClassOrMethod"
dotnet test backend/tests/Urbeat.IntegrationTests
dotnet run --project backend/src/Urbeat.WebApi        # http://localhost:5281 (https 7274)
```

- A maioria dos testes de integração usa EF Core InMemory via `TestWebApplicationFactory`; os testes em `Relational/` usam Testcontainers PostgreSQL e se auto-pulam quando o Docker não está disponível.
- Worker de jobs: `dotnet run --project backend/src/Urbeat.Worker -- --Hangfire:Role=Business` (ou `Communications`). O Worker exige um papel dedicado; `Web`/`All` são exclusivos do WebApi.
- Nova migration, a partir de `backend/`: `dotnet ef migrations add <Nome> --startup-project src/Urbeat.WebApi --project src/Urbeat.Infrastructure`. Nunca use `dotnet ef database update` contra banco de deploy — o startup do WebApi aplica as migrations commitadas.
- Não existem lint, formatador, pre-commit, e2e ou workflow de CI no repositório. A validação é o build de produção + os testes direcionados.

### Frontend (a partir de `frontend/`)

```bash
npm ci
npx ng serve                                  # http://localhost:4200
npx ng build --configuration production
npx jest --no-coverage
npx jest --no-coverage src/app/path/to/file.spec.ts
```

- `ng serve` faz proxy de `/api`, `/hubs` (inclui WebSockets) e `/health` para `http://localhost:5000`; suba a API separadamente (`docker compose` ou `dotnet run`).
- `jest.config.js` liga cobertura por padrão; use `--no-coverage` no dia a dia. Os aliases `@core`, `@features`, `@shared` e `@environments` existem apenas no Jest, não no `tsconfig.json` — importes de produção são relativos.
- Build, `tsconfig` e templates são estritos (`strict`, `strictTemplates`): corrija os tipos em vez de afrouxar a configuração.
- Dependência CommonJS nova exige inclusão em `allowedCommonJsDependencies` no `angular.json` (hoje só `leaflet`).

### Stack local

```bash
docker compose up --build
```

Sobe PostgreSQL 16 em `5432`, Redis 7 em `6379` e WebApi em `5000`. O serviço `frontend` do Compose apenas compila/copia assets e não serve HTTP; para desenvolvimento use `npx ng serve`.

O `docker/` é o stack de deploy na OCI Oracle (nginx em `80/443`, WebApi `5000:8080`, workers e observabilidade). O sistema **não está em produção**: o ambiente OCI em `136.248.115.135` é o ambiente de desenvolvimento/homologação compartilhado, então trate-o como ambiente de trabalho, não como produção de clientes.

## Arquitetura

### Backend (`backend/`)

- Clean Architecture: `Urbeat.Domain` → `Urbeat.Application` → `Urbeat.Infrastructure` → `Urbeat.WebApi`, mais `Urbeat.Worker` (host de jobs) e os projetos de teste. `backend/src/UrbeatLogs` é um projeto separado e não está no `Urbeat.sln`.
- Escritas via EF Core (repositórios + unit of work); consultas de leitura podem usar Dapper (`Persistence/ReadRepositories`). Migrations ficam em `Urbeat.Infrastructure/Persistence/Migrations`.
- O startup relacional aplica migrations e seeders obrigatórios sob advisory lock do PostgreSQL; seeders precisam ser idempotentes e funcionar com dados já existentes.
- Autenticação: ASP.NET Core Identity + JWT (access 15 min, refresh rotativo de 7 dias em cookie HttpOnly). Senhas são por papel em `UserRoleCredentials` (um e-mail pode ter credenciais de Customer e Seller independentes). Há delegação de contexto administrativo por `X-Admin-Store-Context`.
- Processamento assíncrono: Hangfire (papéis `Web`/`Business`/`Communications`, filas `business`/`communications`/`default`) e Outbox transacional com entregas independentes por handler (`OutboxHandlerDeliveries`). SignalR usa backplane Redis quando habilitado.
- Hubs: `/hubs/seller-notifications` e `/hubs/customer-notifications`.
- Observabilidade: Serilog, Prometheus (`/metrics`), health checks `/health` (container), `/health/live` (sem dependências) e `/health/ready`, Swagger e dashboard Hangfire em `/hangfire` com Basic Auth.
- Integrações: Mercado Pago (pagamentos), Asaas (assinaturas/webhook), WhatsApp Cloud API, e-mail SMTP (ou `LogOnly`), Cloudinary, OSRM (rotas, chamado pelo frontend) e SMS Infobip (provider `Fake` por padrão).
- O backend é autoritativo para validação, preços, descontos, taxas e totais do checkout, além de transições de pagamento/pedido/loja. `PublishStoreAsync` exige `CanPublish`; loja com assinatura bloqueada não abre; checkout exige `IsOpen` e `!IsSubscriptionBlocked`.
- Fuso oficial do negócio: **America/Sao_Paulo (UTC-3)**. Todo horário exibido ao usuário e todo limite de dia/semana/mês é São Paulo. Persistir timestamps em UTC e converter pelos helpers de `SaoPauloCalendar`/`TimeZoneInfo` — nunca codificar um deslocamento fixo de `-3h` em contas ou comparações.

### Frontend (`frontend/`)

- Angular 20 com standalone components, signals, control flow (`@if`, `@for`, `@switch`) e `inject()`. Ionic 8 standalone, Bootstrap 5 e Ionicons; PWA via service worker e apps Capacitor 8 (`webDir: dist/frontend/browser`).
- Bootstrap em `src/main.ts` + `src/app/app.config.ts`; rotas em `src/app/app.routes.ts`. HTTP centralizado em `core/services/api.service.ts`, com `environment.apiUrl` vazio de propósito (chamadas relativas à origem; em dev o proxy resolve). Interceptors, em ordem: `serverAccess`, `auth`, `adminStoreContext`, `error`.
- Superfícies de rota:
  - Storefront/público: `/:storePath` (loja, produto, carrinho, checkout, acompanhamento), `rota/:token` e `entrega/:token`.
  - Vendedor: `/app/**` protegido por `authGuard` e `/configurar-loja/**` (onboarding).
  - Admin: `/admin/**` protegido por `adminGuard`; `/painel/login` é público e as demais telas `/painel/**` usam `adminGuard`.
  - Landing e autenticação: `/`, `/landpage`, `/login-vendedor`, `/cadastro`, `/recuperar-senha`.
- Estado com signals; estados compartilhados ficam em `shared/state/`, serviços globais em `core/services/`, UI reutilizável em `shared/components/`. Não introduza PrimeNG nem novos componentes Bootstrap.
- Estilos: use `src/theme/variables.scss` e os tokens `var(--app-*)`. Produto/storefront/dashboard usam o tema bordô; landing, autenticação de vendedor e `/configurar-loja` usam o tema verde escopado em `.urbeat-onboarding`. Antes de trabalho de UI, leia `DESIGN.md` e carregue a skill `impeccable`.
- Preserve comportamento mobile/PWA/Capacitor e alvos de toque de 44px ou mais. A marca em textos voltados ao usuário é sempre minúscula (`urbeat`), verificado por `src/app/branding-consistency.spec.ts`.

### Outros diretórios

- `oci-mcp-server/`, `terraform/`, `docker/` (stack OCI) e `scripts/` (deploy/importação) são projetos/áreas separadas — não altere para trabalho normal da aplicação. O código do agente desktop de impressão (`print-agent/`) foi removido: os instaladores publicados ficam em `downloads/urbeat-print-agent/` e o agente Android vive em `frontend/plugins/urbeat-native-print/`.
- `postman/` (coleção, `feature-map.json` e `README.md`) **não** é área separada: ver a regra de sincronização abaixo.
- `docs/` guarda as instruções operacionais, specs/planos históricos e a curadoria de bairros. A pasta `Documentacao/` foi removida inteira por estar desatualizada; recupere pelo histórico do git se precisar de material antigo.

## Postman é parte da entrega do backend

Sempre que uma rota HTTP, DTO de request/response ou webhook for **criado, alterado ou removido** em `backend/`, a coleção Postman é atualizada na mesma tarefa — não é follow-up opcional.

- Acione o subagente `postman` (`.claude/agents/postman-sync.md`) depois de validar o build/testes do backend e antes do QA.
- Ele mantém `postman/` + `feature-map.json` + `postman/README.md` sincronizados com controllers, DTOs e features, e roda `scripts/postman/Test-PostmanCoverage.ps1` e `scripts/postman/Test-PostmanCollection.ps1 -VerifyGuard`.
- O QA só é **APROVADO** com a coleção atualizada e os dois scripts verdes.
- Nunca recrie `postman/urbeat.local.postman_environment.json` (fica fora do versionamento) e não altere `baseUrl=http://localhost:5000`.
- `backend/API.md` também é contrato vivo: rota/DTO/webhook alterado exige atualização dele na mesma tarefa.

## Referências e regras críticas

- `AGENTS.md` contém as instruções repo-wide mais detalhadas — trate-o como fonte principal. Confie na configuração executável e nos scripts, não em prosa histórica.
- `backend/API.md` documenta os contratos HTTP para o frontend; `DEPLOY.md` cobre o ambiente OCI; `PRODUCT.md` e `DESIGN.md` definem produto e design system.
- Nunca commite `.env`, credenciais ou valores de segredo, e não altere, rotacione, apague ou imprima segredos do OCI Vault.
- Não execute deploy OCI sem pedido explícito. Valide antes com `scripts/criarDeployOracleCloud/validate-pipeline.ps1`; a ordem do `deploy-all.ps1 -Step all` é `prerequisites → vault → docker → environment → application → nginx → ssl → verify`. Antes de SSH/SCP, rode `port-knock.ps1` na ordem `1230/tcp`, `5688/udp`, `9112/tcp`. `deploy-internal.ps1` é um caminho separado para `192.168.1.15`.
- O contrato de snapshot de bairros em `backend/scripts/import/neighborhood_snapshot.py` deve ser preservado: pares Latitude/Longitude vazios significam bairros pendentes; pares unilaterais ou inválidos são rejeitados; o restore usa `COALESCE`.
