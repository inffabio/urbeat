# Subscription PIX Test Webhook Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aprovar pelo Postman um PIX de mensalidade simulado pelo urbeat em banco local descartável.

**Architecture:** Um controller opt-in e administrativo restringe ambiente, conexão e loja. Um serviço aplica a reconciliação de assinatura ao pagamento local persistido, sob o mesmo lock da criação/cancelamento de PIX.

**Tech Stack:** .NET 9, ASP.NET Core MVC, EF Core/PostgreSQL, xUnit, Postman e PowerShell.

**Spec:** `docs/superpowers/specs/2026-12-02-subscription-pix-test-webhook-design.md`

## Global Constraints

Sem alterações na rota oficial, no gateway, em migrations, na interface ou no deploy. UTC persistido e cálculo de ciclo delegado ao reconciler. Não fazer commit sem pedido explícito.

## Review Focus

- Produção, flag ausente ou loja inválida não publicam a rota.
- Um ID real, de sandbox ou de cartão nunca é aprovado, mesmo se já estiver pago.
- A cobrança de outra loja não revela seu estado.
- Uma corrida ou replay não cria novo ciclo, histórico ou auditoria em duplicidade.
- Uma URL não local ou modo Postman sem consentimento não envia a requisição.

### Task 1: Rota e reconciliação local

**Files:** `backend/tests/Urbeat.IntegrationTests/Api/SellerSubscriptionPaymentFlowTests.cs`, `backend/tests/Urbeat.IntegrationTests/Relational/SubscriptionConcurrencyRelationalTests.cs`, `backend/src/Urbeat.WebApi/Controllers/TestWebhooksController.cs`, `backend/src/Urbeat.WebApi/Infrastructure/TestWebhooksAvailabilityConvention.cs`, `backend/src/Urbeat.WebApi/DependencyInjection/WebApiServiceCollectionExtensions.cs`, `backend/src/Urbeat.Application/Interfaces/ISubscriptionPixApprovalSimulator.cs`, `backend/src/Urbeat.Infrastructure/Services/Payments/SubscriptionPixApprovalSimulator.cs` e `backend/src/Urbeat.Infrastructure/DependencyInjection/InfrastructureServiceCollectionExtensions.cs`.

**Interfaces:** `ApproveAsync(Guid chargeId, Guid storeId, Guid adminUserId, string? ipAddress, CancellationToken cancellationToken)` retorna `Task<SubscriptionPixApprovalResult>` com desfecho (`NotFound`, `Conflict`, `Applied`, `AlreadyPaid`) e `PaidAtUtc`. O controller traduz para o contrato HTTP.

- [ ] Adicionar testes de HTTP: `404` com rota desabilitada, ambiente não Development e outro store; `401`/`403` para JWT ausente/lojista; `409` para IDs e estados inelegíveis; `200` com `simulated = true`, `alreadyPaid = false` e depois `alreadyPaid = true`, sem mudanças duplicadas. Bloquear também origem não loopback e `Host` não local. O teste relacional deve observar duas aprovações concorrentes com somente uma gravação.
- [ ] Rodar o filtro `--filter "FullyQualifiedName~TestPixApproval"` no projeto de integração e confirmar ausência da rota no cenário positivo.
- [ ] Implementar o controller e a convenção MVC que remove a rota quando a configuração não permite. No serviço, bloquear pelo mesmo `subscription-charge:{chargeId}`, validar o PIX local antes de chamar `ISubscriptionPaymentReconciler.ApplyAsync` e persistir aprovação e auditoria na mesma transação. Reler e recertificar os guardas após conflito EF reconhecido.
- [ ] Rodar `dotnet build backend/Urbeat.sln` e as suítes unitária e de integração. Confirmar se Docker executou o teste relacional.

### Task 2: Contrato e operação Postman

**Files:** `backend/API.md`, `postman/urbeat.postman_collection.json`, `postman/feature-map.json`, `postman/README.md` e `scripts/postman/Test-PostmanCollection.ps1`.

- [ ] Após o build/testes de backend, acionar o agente postman-sync para validar o contrato e indicar os pontos de sincronização.
- [ ] Adicionar cobertura do guard para `read-only`, `write`, flag ausente e host remoto; permitir somente `destructive` com as duas flags e destino local. Rodar `Test-PostmanCollection.ps1 -VerifyGuard` com os casos novos e confirmar a falha antes da mudança de guard.
- [ ] Adicionar a rota à feature 13, autenticação administrativa, sem corpo, descrição operacional e opt-in específico para simulação local. Documentar que não se usa o runner para essa chamada.
- [ ] Rodar `Test-PostmanCoverage.ps1`, `Test-PostmanCollection.ps1 -VerifyGuard` e `git diff --check`; pedir QA ao arquiteto e corrigir achados antes de entregar.
