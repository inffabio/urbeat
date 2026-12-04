# Webhook local para simular o pagamento de mensalidade via PIX

## Objetivo

Permitir que um administrador teste pelo Postman a baixa de um PIX de mensalidade criado pelo simulador local do urbeat, inclusive a abertura do ciclo seguinte. Não simula PIX de pedido, não consulta o Mercado Pago e não altera o webhook oficial.

## Abordagem

Um mock do Postman devolveria uma resposta, mas não mudaria a mensalidade no urbeat. Injetar um evento na rota oficial misturaria a simulação com a confirmação assinada do Mercado Pago. A rota separada reaproveita somente a reconciliação interna e registra a aprovação simulada.

## Contrato e limites

- `POST /api/test/webhooks/subscriptions/pix/{chargeId}/approve`, sem corpo. Sucesso: `{ chargeId, simulated: true, alreadyPaid, paidAtUtc }`.
- A rota só existe em `Development`, com `Testing__SubscriptionPixApproval__Enabled=true` e `Testing__SubscriptionPixApproval__StoreId` igual ao UUID de uma loja de teste em banco local descartável. Requer JWT administrativo e localhost em conexão loopback; não exponha a instância por proxy ou túnel. Nenhum cliente HTTP se autentica por ser o Postman.
- Apenas o PIX atual da loja configurada, com ID `ORDSIM` no formato gerado localmente, meio `pix`, tipo `bank_transfer` e sem marca de sandbox. Aprova `Pending` com expiração futura; retorna sucesso sem escrita para `Paid` elegível. Usa valor, referência e ID persistidos, nunca dados do cliente.
- `404` quando a rota não existe, a conexão não é local ou a cobrança não pertence à loja configurada; `401`/`403` quando falta JWT administrativo; `409` para o estado ou pagamento incompatível. A transição, o ciclo seguinte e o registro de auditoria com o administrador são persistidos atomicamente; as repetições não duplicam efeitos.
- Postman: feature 13, classe `destructive`, `allowWebhooks=true`, confirmação explícita de uso local e proteção do destino loopback. Sem mudanças na interface ou deploy.
