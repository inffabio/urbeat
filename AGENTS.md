# Urbeat agent instructions

Repository-wide instructions. Trust executable configuration and scripts over stale prose.

OpenCode config lives in `.opencode/opencode.json` (`default_agent: arquiteto`); the `arquiteto` primary agent delegates code changes to the `programador` subagent (`.opencode/agents/`). There are no nested `AGENTS.md` scopes.

## Boundaries and entrypoints

- `backend/Urbeat.sln` is the .NET 9 application (`Domain -> Application -> Infrastructure -> WebApi`) and includes unit/integration test projects.
- `backend/src/UrbeatLogs/` is a separate logs database project; it is not in `backend/Urbeat.sln`.
- `frontend/` is Angular 20 standalone + Ionic 8 + Capacitor 8; bootstrap is `frontend/src/main.ts`, routes are `frontend/src/app/app.routes.ts`, CLI config is `frontend/angular.json`, and Capacitor `webDir` is `dist/frontend/browser`.
- `oci-mcp-server/`, `terraform/` and `docker/` are separate projects; do not change them for normal Urbeat application work. The desktop print agent source (`print-agent/`) was removed — its published installers live in `downloads/urbeat-print-agent/` and the Android agent source is `frontend/plugins/urbeat-native-print/`.
- Capacitor Android/iOS resources under `frontend/` are separate from Angular routes and web assets.
- `docker/` holds a self-hosted reference Compose/nginx stack (13 services, container names with underscores, API on `8080` published as `5001`/`5002`); root `docker-compose.yml` is for local development. Neither is what the OCI pipeline deploys — `scripts/criarDeployOracleCloud/04-deploy-application.ps1` generates the 9-service compose it uploads to `/opt/urbeat/docker-compose.yml`.

## Commands

- Backend from the repository root: `dotnet build backend/Urbeat.sln`.
- Backend tests: `dotnet test backend/tests/Urbeat.UnitTests`; focus with `--filter "FullyQualifiedName~TestClassOrMethod"`; integration suite: `dotnet test backend/tests/Urbeat.IntegrationTests`.
- Frontend from `frontend/`: `npm ci` for a clean install, `npx ng build --configuration production`, `npx ng serve`, and `npx jest --no-coverage`.
- Run one frontend spec with `npx jest --no-coverage src/app/path/to/file.spec.ts`; Jest aliases are in `frontend/jest.config.js`, not `tsconfig.json`, and coverage is enabled by default.
- `ng serve` proxies `/api`, `/hubs` (including WebSockets), and `/health` to `http://localhost:5000`; run the API separately.
- Most integration tests use EF Core InMemory through `TestWebApplicationFactory`; `Relational/*` tests use Testcontainers PostgreSQL. Docker is not available locally in this development environment: do not depend on or attempt local Docker for builds or tests. Run Docker-dependent validation on an explicitly authorized remote host with disposable isolated resources; never infer that a skipped or failed local test passed.
- No repository lint, formatter, pre-commit hook, e2e suite, or CI workflow exists. Validate with the production build and targeted tests instead.

## Backend rules

- The backend is authoritative for validation, prices, checkout totals, and payment/order/store transitions; client values are inputs only.
- EF Core handles writes; Infrastructure read-side repositories may use Dapper.
- Relational WebApi startup runs `Database.MigrateAsync()` and seeders; the InMemory test harness skips both and seeds its own data. Add migrations from `backend/` with `dotnet ef migrations add <Name> --startup-project src/Urbeat.WebApi --project src/Urbeat.Infrastructure`.
- Never use `dotnet ef database update` against a deployment database; startup applies committed migrations. Seeder changes must work with existing rows.
- `PublishStoreAsync` requires `CanPublish`; publishing does not gate opening or checkout. Opening is blocked for subscription-blocked stores, and checkout requires `IsOpen` and `!IsSubscriptionBlocked`. Blocking never clears `IsOpen`; when the subscription is regularized (payment reconciliation or the daily job) the store resumes operation on its own (`IsOpen = true`) and the business hours decide availability — the seller does not have to resume it manually. Recompute prices, discounts, fees, and totals server-side.
- Preserve the neighborhood snapshot contract in `backend/scripts/import/neighborhood_snapshot.py`: empty Latitude/Longitude pairs mean pending neighborhoods; one-sided or invalid pairs are rejected; restore uses `COALESCE`, so existing coordinates are kept and empty fields stay empty.
- Business timezone is always America/Sao_Paulo (UTC-3): every user-facing time and every calendar boundary is São Paulo. Store timestamps in UTC and convert through the existing São Paulo helpers (`SaoPauloCalendar`, `TimeZoneInfo`) — never hard-code a `-3h` offset in arithmetic or comparisons.

## Frontend rules

- Keep TypeScript and Angular template strictness enabled; fix types instead of weakening `tsconfig`.
- Production API and SignalR URLs are intentionally relative to the current origin.
- Use `frontend/src/theme/variables.scss` and existing `var(--app-*)` tokens. Product/storefront/dashboard surfaces use bordeaux; landing, seller auth, and `/configurar-loja` use the scoped `.urbeat-onboarding` green theme. Read `DESIGN.md` and load the `impeccable` skill for UI work.
- Put reusable Angular UI in `frontend/src/app/shared/components/`; preserve mobile/PWA/Capacitor behavior and 44px-plus touch targets. Do not introduce PrimeNG or new Bootstrap components.
- If a dependency is CommonJS, add it to `allowedCommonJsDependencies` in `frontend/angular.json`.
- User-facing brand copy is lowercase `urbeat`; `frontend/src/app/branding-consistency.spec.ts` enforces this and covers Capacitor/PWA files too.

## Postman and HTTP contract sync

- Any create, change, or removal of an HTTP route, request/response DTO, or webhook in `backend/` must update `postman/` (collection, `postman/feature-map.json`, `postman/README.md`) and `backend/API.md` in the same task. This is part of the change, not a follow-up.
- Delegate to the `postman-sync` agent (`.claude/agents/postman-sync.md` / `.opencode/agents/postman-sync.md`) after the backend build and tests pass, and before QA sign-off.
- Validate with `scripts/postman/Test-PostmanCoverage.ps1` and `scripts/postman/Test-PostmanCollection.ps1 -VerifyGuard`; a task touching the HTTP surface is not done while either fails.
- Never recreate `postman/urbeat.local.postman_environment.json` (ignored, not versioned) and keep `baseUrl=http://localhost:5000`.

## Local stack and deployment

- The OCI host (`136.248.115.135`) is the shared development/homologation environment. The system is not in production yet; do not treat it as a customer-facing deployment.
- `docker compose up --build` from the repository root starts PostgreSQL 16 on `5432`, Redis 7 on `6379`, and WebApi on host `5000`. Its `frontend` service only builds/copies assets and runs no HTTP server; use `npx ng serve` for `4200`.
- The OCI deployment is 9 services under `/opt/urbeat/` (`backend`/`urbeat-backend` and `backend-replica-2`/`urbeat-backend-2` on `127.0.0.1:5001`/`:5002` → `5000`, `worker-business`, `worker-communications`, `frontend` run-once build, `postgres`, `redis`, `prometheus`, `grafana`). nginx is **not** containerized there: it runs on the host with upstream `urbeat_api` → `127.0.0.1:5001`/`:5002`, TLS via `certbot --nginx` and `certbot.timer`. Full topology is in `DEPLOY.md`.
- The WebApi Docker image defaults to container port `8080`; root Compose sets `ASPNETCORE_URLS=http://+:5000`. Standalone `dotnet run` uses `http://localhost:5281` and `https://localhost:7274`.
- Do not run an OCI deployment unless the user explicitly requests it. Validate first with the local, non-destructive `scripts/criarDeployOracleCloud/validate-pipeline.ps1`; the `deploy-all.ps1 -Step all` order is `prerequisites -> vault -> docker -> environment -> application -> nginx -> ssl -> verify`. Do not reorder it or use `01-cleanup-secrets.ps1` for normal deploys (it schedules Vault secrets for deletion).
- Before OCI SSH/SCP, run `scripts/criarDeployOracleCloud/port-knock.ps1` in order: `1230/tcp`, `5688/udp`, `9112/tcp`. Defaults are SSH user `dexter`, port `2208`; use `-ExpectedCommit` to pin the deployed commit. Dirty sources are blocked unless `-AllowDirty` is explicit; `deploy-all.ps1` forwards both only to the `application` step.
- `scripts/deploy-internal.ps1` is a separate path targeting `192.168.1.15`; it validates the source before any remote command and does not commit or push.
- Never commit `.env`, credentials, or secret values. Do not change, rotate, delete, or print existing OCI Vault secrets; use `scripts/criarDeployOracleCloud/configs/secrets-map.json` for mappings.
