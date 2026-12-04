# Fluxo de trabalho de desenvolvimento

Use este ciclo para tarefas que criem funcionalidades, refatorem módulos ou alterem mais de um arquivo. Correções triviais de uma linha e ajustes de texto podem ser feitos diretamente.

## 1. Planejamento

Antes de editar, acione o subagente `arquiteto` (`.claude/agents/arquiteto.md`) com o contexto e aguarde o plano técnico. Se ele não estiver disponível, use o agente `Plan`. O plano deve identificar impactos, dependências, casos de borda, arquivos envolvidos e validações necessárias.

## 2. Implementação

Siga a ordem e os padrões do plano. Mantenha o código tipado e modular e crie ou atualize os testes correspondentes. Valide build e testes direcionados antes da revisão. Para qualquer rota HTTP, DTO de request/response ou webhook criado, alterado ou removido no backend, atualize também `backend/API.md` e a coleção Postman na mesma tarefa, conforme `AGENTS.md`.

## 3. UX/UI (quando aplicável)

Antes de implementar UI, leia `DESIGN.md` e use a skill `impeccable`. Acione o `arquiteto` para planejar layout e refinamentos visuais, preservando os padrões da superfície, acessibilidade, mobile, PWA e Capacitor.

## 4. QA

Acione o `arquiteto` para revisar o diff, os testes e o build; se houver interface ou fluxo de usuário, valide-o no Playwright. Corrija tudo que for **REPROVADO** e repita a revisão. Só conclua a tarefa com veredito **APROVADO**. Para alterações da superfície HTTP, QA exige também a coleção Postman sincronizada e os dois scripts de validação aprovados.

## Entrega

Ao concluir, informe brevemente o que foi feito, os arquivos alterados e o status do QA. Não faça commit ou deploy sem pedido explícito.
