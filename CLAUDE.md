# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Fluxo

Atue como Engenheiro de Software / Programador Principal. Use `AGENTS.md` como referência principal. Para funcionalidades, refatorações ou mudanças em mais de um arquivo, siga `docs/operacoes/fluxo-de-trabalho.md` antes de editar.

Qualquer UI: leia `DESIGN.md`, carregue `impeccable` e preserve mobile, PWA e Capacitor. Para contexto de produto e operação, consulte `PRODUCT.md` e `docs/`.

## Contratos

- Backend autoritativo para validação, preços, descontos, taxas, totais e transições de pedido, pagamento e loja.
- Fuso `America/Sao_Paulo`: persista em UTC, converta com os helpers existentes e não use deslocamento fixo de `-3h`.
- Ao criar, alterar ou remover rota HTTP, DTO de request/response ou webhook, atualize `backend/API.md` e Postman na mesma tarefa. Após build/testes verdes, acione `.claude/agents/postman-sync.md`; QA só aprova com os dois validadores de `AGENTS.md` verdes.

## Deploy e segredos

OCI é homologação compartilhada, não produção. Faça deploy OCI só mediante pedido explícito. Antes de qualquer deploy, rode `scripts/criarDeployOracleCloud/validate-pipeline.ps1`; antes de SSH/SCP na OCI, rode `port-knock.ps1` na ordem `1230/tcp`, `5688/udp`, `9112/tcp`. O deploy interno é separado; consulte `AGENTS.md` e `DEPLOY.md`.

Não commite `.env` nem credenciais. Não imprima, altere, rotacione ou exclua segredos do OCI Vault. Não mude a ordem ou os parâmetros de deploy sem autorização explícita.
