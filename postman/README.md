# Coleção Postman do urbeat

Coleção de homologação manual da API REST do urbeat. Cobre as 227 ações expostas
pelos controllers da WebApi do urbeat, incluindo os 3 webhooks, organizadas em 14
features funcionais e 48 subpastas de fluxo.

## 1. Escopo e o que a coleção não é

- **É**: ferramenta de exploração, conferência de contrato e homologação manual
  em um ambiente controlado — API local criada por você ou leitura pública
  autorizada na OCI.
- **Não é**: cliente de produção, suíte de carga, teste E2E de navegador, teste de
  segurança ofensiva ou substituto dos testes automatizados de backend/frontend.
- Não cobre SignalR (`/hubs/...`), `/health`, `/swagger`, `/hangfire` nem `/metrics`.
- Nenhuma credencial, token, cookie, documento pessoal ou ID de produção é
  versionado. O único ambiente distribuído é o OCI e ele traz todas as variáveis
  sensíveis vazias.

## 2. Requisitos

- Postman desktop **10.15 ou superior** (necessário para
  `pm.execution.skipRequest()`).
- Opcional: Newman 6+ via `npx --yes newman` para smoke local.
- API local disponível para executar requisições (a importação não exige API).

## 3. Importação

1. Abra o Postman desktop.
2. Importe `postman/urbeat.postman_collection.json`.
3. Importe `postman/urbeat.oci.postman_environment.json`.
4. Selecione o ambiente **urbeat · oci**.

O pacote versionado distribui **um único ambiente**: `urbeat · oci`. Não existe
arquivo de ambiente local no repositório. Para executar contra a API na sua
máquina, duplique `urbeat · oci` dentro do Postman, renomeie a cópia na sessão e
ajuste `baseUrl` e `webBaseUrl` (seção 4); esse ambiente é pessoal e não deve ser
versionado — `postman/urbeat.local.postman_environment.json` está no `.gitignore`
justamente para isso.

Resultado esperado: 14 features, 48 subpastas e 227 requisições. Nenhuma pasta
recebe nome de controller; a origem técnica aparece na linha `Controller:` de cada
descrição.

Contagens de referência:

| Métrica | Valor |
| --- | ---: |
| Ações REST + webhooks | 227 |
| Anônimas (`No Auth`) | 51 |
| `sellerToken` (`SellerOnly` + `StoreAccess`) | 103 |
| `customerToken` (`CustomerOnly` + `[Authorize]`) | 20 |
| `printAgentToken` (`PrintAgentOnly`) | 3 |
| `adminToken` | 50 |
| `read` | 93 |
| `write` | 43 |
| `destructive` | 88 |
| `webhook` | 3 |

## 4. Ambiente (somente OCI)

| Ambiente | `baseUrl` | `webBaseUrl` | Uso |
| --- | --- | --- | --- |
| `urbeat · oci` | `https://api.urbeat.com.br` | `https://urbeat.com.br` | Único ambiente distribuído; apenas conferência de URL e leitura pública autorizada. |

Somente `baseUrl` e `webBaseUrl` têm URL preenchida. Nenhum valor sensível é
preenchido e nenhum outro ambiente é versionado.

Ambiente local (opcional, criado por você na sessão, nunca versionado):

- Duplique `urbeat · oci` no Postman e ajuste as duas URLs para a API que estiver
  rodando.
- Docker Compose do repositório: `baseUrl=http://localhost:5000` e
  `webBaseUrl=http://localhost:4200`.
- `dotnet run` (perfil HTTP): `baseUrl=http://localhost:5281`.
- `dotnet run` (perfil HTTPS): `baseUrl=https://localhost:7274`. Recomendado para
  testar `POST /api/auth/refresh`, porque o cookie é `Secure`.
- Frontend local: `webBaseUrl=http://localhost:4200`.

### Postman Vault `apibaseUrl`

`POST /api/auth/admin/recover-password` é a única requisição da coleção que não
resolve o host pelo ambiente: ela usa exatamente
`{{vault:apibaseUrl}}/api/auth/admin/recover-password`. Crie essa variável no
**Postman Vault** (mesmo nome, minúsculo depois de `api`) na sua máquina, com o
host da API que for usar — `https://api.urbeat.com.br` na OCI, ou o host local da
seção anterior. O valor fica criptografado no Vault local e nunca é versionado.

Sem a variável no Vault, o Postman envia a URL literal e a requisição falha; as
outras 219 requisições continuam funcionando somente com `baseUrl`.

A URL OCI da API é `https://api.urbeat.com.br`, host publicado pelo nginx da
infraestrutura (`scripts/criarDeployOracleCloud/05-configure-nginx.ps1` cria o vhost
do subdomínio e `DEPLOY.md` documenta `https://api.urbeat.com.br/health`). O
`docker/nginx` versionado cobre `urbeat.com.br`/`www.urbeat.com.br` e ainda não tem
vhost HTTPS dedicado ao subdomínio; por isso o host da API é o do deployment, não o
do frontend. `webBaseUrl` continua `https://urbeat.com.br` porque aponta para o site.

### Manifesto PWA por caminho da loja

`GET /api/public/stores/by-path/{{storePath}}/manifest.webmanifest` é uma leitura pública em `03 · Descoberta e vitrine > Lojas`. Preencha `storePath` com o slug; loja inexistente ou bloqueada responde `404`. A resposta `200` usa `application/manifest+json`, define `display=standalone`, e contém ETag e `Cache-Control: public, max-age=0, must-revalidate`; ao enviar `If-None-Match` correspondente, o servidor responde `304`. Derivados Cloudinary mantêm a imagem inteira dentro da safe circle dos ícones maskable. Sem a variável preenchida, o smoke verifica apenas que não houve `401/403/5xx`.

## 5. Contas de teste (API local)

- Contas só existem em uma API local que você mesmo sobe; a OCI é somente leitura.
- O admin local é criado pelo `AdminUserSeeder` a partir da configuração
  `AdminSeed`. A coleção não conhece nem grava esse e-mail/senha.
- Preencha `adminEmail`/`adminPassword` manualmente na sessão.
- Se a senha do admin for desconhecida, use `POST /api/auth/admin/recover-password`
  (única request da coleção que resolve a URL no Postman Vault `apibaseUrl`). A
  feature vem desligada por padrão e exige `AdminRecovery__Enabled=true` mais
  `AdminRecovery__Key` fornecida externamente no servidor. O alvo é exclusivamente o
  `AdminSeed:Email` configurado (obrigatório; sem ele toda chamada recebe `403`).
  Preencha `adminRecoveryKey`, `newAdminPassword` e `newAdminPasswordConfirm` apenas na
  sessão.
  A chave é de uso único; após o `204`, desabilite a feature e remova/rotacione a chave.
  Troca de secret, reinício e deploy são manuais. Nunca versione esses valores.
- Contas administrativas adicionais nascem por convite: `POST /api/admin/administrators`
  com `adminToken` responde `201` e dispara o e-mail; o link traz
  `adminAccountToken`, que alimenta `admin-account/invitation/validate` e
  `admin-account/invitation/accept` (essas duas são anônimas e recebem o token no
  corpo). O token viaja só no fragmento `#token=...` do link e nunca é devolvido pela
  API; com `Email:LogOnly=true` o log registra apenas tipo, destinatário e assunto, sem
  o link. Configure SMTP real (ou um catcher local como smtp4dev) para receber o
  convite. Sem `Email:Smtp:Host` e com `LogOnly=false`, o job falha fechado, o convite
  continua pendente e o Hangfire reexecuta.
- Cliente e vendedor podem vir de `POST /api/auth/register/*` (exigem confirmação
  de e-mail) ou de contas previamente confirmadas.
- O motoboy não possui conta, senha ou login. Cadastre-o pela loja (nome/telefone) e use os links públicos de rota/entrega.

## 6. Confirmação de e-mail e OTP

A confirmação de e-mail e o OTP do checkout **não são automatizáveis** pela
coleção:

- `POST /api/auth/register/*` retorna `userId`, `emailConfirmationPending` e, às
  vezes, `emailChangeChallenge`; não retorna token de acesso.
- Com `Email:LogOnly=true`, o envio é registrado como ignorado
  (`EMAIL_LOG_ONLY`, sem corpo nem link) e o link não aparece na resposta. Com SMTP
  vazio e `LogOnly=false`, o envio falha fechado (`EMAIL_SMTP_NOT_CONFIGURED`, o job
  lança `InvalidOperationException` e não marca a mensagem como enviada).
- O OTP do checkout usa provedor fake em Development e registra o código no log da
  API.

Alternativas: configurar SMTP local (o link do e-mail não é logado em nenhum modo),
ler o código do OTP fake no log da API ou usar contas já confirmadas. A coleção não
inventa códigos.

Diferença importante:

- `emailConfirmationCode` é o **short code** da rota
  `POST /api/auth/email/confirm/{code}`.
- `emailConfirmationToken` é o **token longo** do corpo de
  `POST /api/auth/email/confirm`.

## 7. `runMode` e `allowWebhooks`

O guard fica no evento `prerequest` de **coleção** e roda antes de qualquer
requisição — inclusive em um **Send manual**, não apenas no Runner.

Antes de decidir pelo `runMode`, o guard confere se o nome estável
(`MÉTODO /rota`) corresponde ao método e ao path efetivos de `pm.request`. Nome
malformado, método divergente, quantidade de segmentos diferente, literal de rota
diferente, `baseUrl` ausente ou host absoluto fora do ambiente bloqueiam a
requisição mesmo em `destructive`. Segmentos variáveis podem chegar resolvidos
(`/api/stores/<guid>/products`) ou como `{{storeId}}`; ambos são aceitos para não
quebrar rotas com parâmetros.

Limitações dessa validação:

- a query string não é comparada, apenas método e path;
- quando o shape literal é o mesmo, o guard não distingue nomes contextuais de
  variáveis (`{token}` de rota pública vs. convite), apenas a posição/literal;
- a comparação depende de `pm.request.url.getPath()`/`pm.request.url.path` do SDK
  do Postman; se a URL não expuser path verificável, o guard bloqueia;
- `baseUrl` é obrigatório no ambiente selecionado; sem ele, o guard bloqueia;
- exceção única: em `POST /api/auth/admin/recover-password` a URL vem do Postman
  Vault (`{{vault:apibaseUrl}}`), então o guard não exige `baseUrl` nem compara o
  host — apenas nome, método e path continuam validados.

| `runMode` | Executa |
| --- | --- |
| `read-only` (padrão) | GET/HEAD + allowlist de login/prévia. Bloqueia o restante. |
| `write` | `read-only` + criações/edições não destrutivas. Bloqueia destrutivas e webhooks. |
| `destructive` | Tudo, exceto webhooks. |
| valor ausente ou inválido | Tratado como `read-only` (fail closed). |

Allowlist de `read-only` (além de GET/HEAD):

- `POST /api/auth/login/customer`
- `POST /api/auth/login/seller`
- `POST /api/auth/login/admin`
- `POST /api/auth/token`
- `POST /api/auth/refresh`
- `POST /api/checkout/preview`

Webhooks exigem `runMode=destructive` **e** `allowWebhooks=true`, apenas local.

Como o guard se comporta:

- `pm.execution.skipRequest()` pula a requisição. No Runner ela aparece como
  **skipped**, o que não é falha.
- Em versões sem essa API, o fallback lança erro e interrompe a requisição; o
  Runner marca erro. Use Postman atualizado.
- O guard é **proteção operacional contra acidente**, não fronteira de segurança.
  Qualquer pessoa pode editar a coleção ou o ambiente. A regra de não escrever na
  OCI é humana.
- Para executar manualmente uma escrita bloqueada, eleve `runMode` de forma
  consciente. Não existe "modo manual" separado que ignore o guard.

## 8. Variáveis

Todas as variáveis são de **ambiente**, nunca de coleção. Catálogo:

| Grupo | Variáveis |
| --- | --- |
| Controle | `runMode`, `allowWebhooks`, `lastLoginRole` |
| URLs/dados públicos | `baseUrl`, `webBaseUrl`, `webhookPublicUrl`, `cep`, `neighborhood`, `cuisineType`, `storePath`, `storeSlug`, `landingSection`, `cityId`, `printerPresetId` |
| Credenciais (secret) | `customerEmail`, `newCustomerEmail`, `customerPassword`, `newCustomerPassword`, `sellerEmail`, `sellerPassword`, `adminEmail`, `adminPassword`, `adminRecoveryKey`, `newAdminPassword`, `newAdminPasswordConfirm`, `newAdminEmail` |
| Tokens (secret) | `customerToken`, `sellerToken`, `adminToken`, `printAgentToken` |
| IDs/valores | `storeId`, `cuisineTypeId`, `categoryId`, `productId`, `productImageUrl`, `uploadedImageUrl`, `additionalId`, `additionalGroupId`, `addressId`, `orderId`, `orderCode`, `paymentId`, `gatewayTransactionId`, `mercadoPagoRequestId`, `storeDriverId`, `deliveryDriverId`, `routeId`, `customerUserId`, `sellerUserId`, `administratorId`, `planId`, `chargeId`, `systemParameterKey`, `landingContentId`, `outboxEventId`, `customerNotificationId`, `sellerNotificationId`, `verificationId`, `stopSequence`, `cursor` |
| Segredos/links/códigos (secret) | `deliveryRouteToken`, `individualDeliveryToken`, `verificationCode`, `deliveryPin`, `emailConfirmationCode`, `emailConfirmationToken`, `passwordResetToken`, `emailChangeChallenge`, `customerDocument`, `sellerDocument`, `storeDocument`, `storePixKey`, `whatsappVerifyToken`, `asaasWebhookToken`, `mercadoPagoWebhookSignature`, `paymentGatewayAccessToken`, `adminAccountToken`, `rolePromotionToken`, `storeContextToken`, `printerBase64Data`, `printAgentPairingCode`, `claimToken` |

Notas de captura:

- `lastLoginRole` registra o último login (`customer`, `seller`, `admin`). `POST /api/auth/refresh` grava o novo access token na variável desse
  papel, pois o refresh não informa qual conta renovou.
- `POST /api/auth/logout` limpa `lastLoginRole`; faça login novamente para renovar
  um papel específico.
- Notificações e outbox capturam `items[0].id` (não `[0].id`). Em
  `/api/seller/notifications` essa captura grava `sellerNotificationId`, que é a
  variável de path de `PATCH /api/seller/notifications/{notificationId}/read`.
- `administratorId` alimenta as ações de `12 · Administração > Contas administrativas`; `newAdminEmail` é o e-mail do convite e `newAdminPassword` a senha definida em `admin-account/invitation/accept` ou `admin-account/password-reset/confirm`.
- `adminAccountToken` e `rolePromotionToken` são tokens de link, não de sessão: não substituem `adminToken` como bearer. `/api/auth/admin-account/*` e `POST /api/auth/role-promotion/confirm` são anônimas e recebem o token no corpo, por isso aparecem como `No Auth`.
- `chargeId` é capturado por `GET /api/subscriptions/my` a partir de
  `currentCharge.chargeId` quando ainda está vazio (ou preencha à mão com um id do
  histórico) e alimenta `GET /api/subscriptions/payment-brick`,
  `POST /api/subscriptions/charges/{chargeId}/payments`,
  `GET /api/subscriptions/charges/{chargeId}`,
  `POST /api/subscriptions/charges/{chargeId}/verify` e
  `POST /api/subscriptions/charges/{chargeId}/pix/cancel`.
- `mercadoPagoWebhookSignature` guarda o valor completo do header `x-signature`
  (`ts=<epoch em segundos ou milissegundos>,v1=<HMAC hex>`) e `mercadoPagoRequestId` o `x-request-id`;
  a coleção não calcula o HMAC, então preencha os dois na sessão.
- `storeContextToken` alimenta o header `X-Admin-Store-Context` do contexto
  administrativo delegado. `POST /api/admin/stores/{storeId}/access-context` com
  `adminToken` devolve o token uma única vez e o script grava em
  `storeContextToken`; `GET` e `DELETE .../access-context` enviam o header a partir
  dessa variável. Nenhuma outra requisição usa o header — as demais ações
  `StoreAccess` da coleção rodam com `sellerToken` (seção 16).
- `deliveryRouteToken` e `individualDeliveryToken` são credenciais bearer dos links
  públicos, embora a especificação original os listasse entre IDs. O motoboy não
  possui bearer de sessão.
- `printerBase64Data` fica vazio e marcado como secret: o conteúdo depende do
  modelo físico da impressora.
- `printAgentPairingCode` recebe o `code` de
  `POST /api/seller/printing/agent/pairing-code` (seis caracteres, uso único, 10
  minutos).
- `printAgentToken` recebe o `token` de `POST /api/print-agent/pair`; é um token
  opaco de aparelho, devolvido uma única vez, não um JWT de sessão.
- `cursor` e `claimToken` são capturados por `POST /api/print-agent/jobs/next`;
  `cursor` é o id do job na rota de ack e `claimToken` prova o lease. Os dois só
  são gravados quando a resposta é `200`; com fila vazia (`204`) os valores
  anteriores permanecem.
- **Limpeza**: exportar um ambiente preenchido grava tokens/senhas em texto claro.
  Antes de exportar ou compartilhar, use `Environment → Clear values` e reimporte o
  arquivo original. Prefira Postman Vault (`{{vault:chave}}`) quando disponível.
- `apibaseUrl` **não** é variável de ambiente: é uma entrada do Postman Vault usada
  somente pelo host de `POST /api/auth/admin/recover-password` (seção 4). Nenhum
  valor dela é versionado.
- Tokens JWT, cookies, `asaas-access-token` e access tokens de gateway nunca devem
  ser colados em issues, chats, logs ou capturas de tela.

### Agente Android de impressão

- O pareamento tem duas metades: o vendedor gera um código de seis caracteres em
  `POST /api/seller/printing/agent/pairing-code` e o app troca o código pelo token
  do aparelho em `POST /api/print-agent/pair`. A rota de pareamento é anônima de
  propósito — o código é a credencial — e devolve o token uma única vez. Cada
  código é de uso único, dura 10 minutos e um código novo invalida o anterior
  ainda não usado.
- A resposta do pareamento traz `connectionType` com o transporte da impressora
  da loja (`wifi`, `android-bluetooth`, …), ou `null` se a loja ainda não tem
  impressora. O app usa esse campo para pedir a permissão `BLUETOOTH_CONNECT` do
  Android 12+ na hora do pareamento, com a tela aberta — quando o agente imprime,
  o painel está fechado e ninguém responderia ao diálogo.
- `printAgentToken` é um token opaco de aparelho, não um JWT de sessão: use
  `Authorization: Bearer {{printAgentToken}}` nas rotas `/api/print-agent/*`. Ele
  não substitui `sellerToken` nem abre rotas de vendedor.
- `POST /api/print-agent/jobs/next` reserva o próximo job do canal do agente por 3
  minutos e captura `cursor`/`claimToken` quando a resposta é `200`; fila vazia
  responde `204` e não altera as variáveis. O `targetSnapshotJson` diz onde o
  cupom sai: `wifi` usa `wifiIpAddress`/`wifiPort` por TCP 9100 e
  `android-bluetooth` usa `macAddress` pelo Serial Port Profile. Para o agente
  imprimir de fato, o `PUT /api/printer-config/store` precisa de
  `deliveryMode = server-agent` com um desses dois transportes; os demais são
  aceitos na configuração, mas o aparelho responde `failed` e o cupom cai na
  lista de pendências do painel.
- `POST /api/print-agent/jobs/{cursor}/ack` envia `completed`, `failed` ou
  `ambiguous`. `404` significa job de outra loja/canal e `409` significa reserva
  perdida ou já confirmada; `409` é definitivo para aquela claim, então não
  reenvie o mesmo `claimToken`. Nenhum dos dois devolve o corpo de
  `PrintAgentAckResult`: o `ProblemDetailsMiddleware` os reescreve como
  `application/problem+json`.
- `DELETE /api/seller/printing/agent` despareia: revoga o token (as rotas do
  agente passam a responder `401`) e devolve à fila os jobs que o aparelho
  segurava. Parear outro celular rotaciona o token e invalida o anterior.
- `GET /api/seller/printing/agent/status` mostra `paired` e `isOnline`; o
  aparelho conta como online enquanto pairou, buscou job ou enviou
  `POST /api/print-agent/heartbeat` nos últimos 2 minutos.
- Quando o aparelho fica 10 minutos sem contato e a loja usa `autoPrint` com
  `deliveryMode = server-agent`, o job recorrente `print-agent-offline-watch`
  (a cada 5 min, fila `business`) grava uma notificação de vendedor `type: 11`
  (`PrintAgentOffline`, título `Impressão automática parou`, `orderId` zerado) em
  `GET /api/seller/notifications` e a publica no hub. É uma por queda: quando o
  aparelho volta a responder, a próxima queda gera outra. O indicador `isOnline`
  acima continua usando 2 minutos e não dispara notificação.
- `GET /api/seller/printing/agent/jobs` lista os jobs do canal `server-agent` que
  o aparelho reportou como `failed` ou `ambiguous`, do mais recente para o mais
  antigo (no máximo 50). O aparelho não os repete sozinho; a decisão de reimprimir
  é do vendedor. Uma reimpressão confirmada como `completed` tira o pedido da
  lista, porque o cupom já chegou ao papel e reimprimir de novo seria duplicata.
  `404` quando a conta não tem loja.
- `POST /api/seller/printing/agent/jobs/{cursor}/reprint` enfileira uma nova cópia
  `Pending` do pedido para o aparelho pareado, renderizada com a configuração de
  impressora atual e marcada como reimpressão; a resposta traz o `cursor` do novo
  job. É idempotente por pedido enquanto houver cópia pendente. `404` quando o job
  não existe, é de outra loja ou não está `failed|ambiguous`; `409` quando a loja
  não tem impressora configurada. É `destructive` na coleção porque dispara
  impressão física — o `{{cursor}}` vem do item da lista de atenção (a captura
  automática de `cursor`/`claimToken` pertence ao fluxo de `jobs/next` + `ack`,
  então não sobrescreva essas variáveis no meio desse fluxo).
- `POST /api/print-agent/pair` tem limite de tentativas por IP; estouro responde
  `429`. Código inválido, expirado ou já usado responde `400` com a mesma
  mensagem, de propósito, para não servir de oráculo.
- As cinco rotas de vendedor (`pairing-code`, `status`, `jobs`, o `reprint` e o
  `DELETE`) não enviam `storeId`: a loja vem da conta autenticada.

## 9. Fluxo local mínimo

O repositório distribui apenas o ambiente OCI; crie um ambiente local na sessão
(seção 4) antes de seguir o fluxo abaixo. Pré-requisitos:
`docker compose up --build`, banco local descartável e contas
confirmadas/SMTP/log disponíveis.

1. Login seller → captura `sellerToken`.
2. Upload do logo com o fixture (`type=logo`) → captura `uploadedImageUrl`. Esse
   endpoint aceita upload antes de existir loja e grava em
   `stores/_pending/{userId}/logo`.
3. Criar loja usando `{{uploadedImageUrl}}` em logo/banner → captura `storeId` e
   `storeSlug`.
4. Opcional: subir banner/produto com `storeId` já preenchido.
5. Criar categoria e produto → captura `categoryId` e `productId`.
6. Login customer (conta confirmada) ou `customer-session` local e destrutivo →
   captura `customerToken`.
7. Criar endereço → captura `addressId`.
8. `POST /api/checkout/preview` → conferir totais recalculados pelo servidor.
9. `POST /api/checkout/confirm` com Pix online → captura `orderId`/`orderCode`.
10. `POST /api/payments/order` → captura `paymentId`/`gatewayTransactionId`.

Novos códigos de pedido são sequenciais por loja, no formato `000001A` até
`999999Z` (seis dígitos e uma letra). Códigos históricos permanecem inalterados;
a sequência inicial da loja considera o maior código histórico que já corresponda
a esse formato.
11. Webhook Mercado Pago local com o `gatewayTransactionId` → conferir transição
    (somente com `allowWebhooks=true`).
12. Criar motoboy/rota e confirmar entrega pelo link público com PIN conhecido.
13. Ao final, limpe as variáveis e recrie o banco local.

Reexecutar criações gera duplicatas ou `409`. Para recomeçar do zero, recrie o
banco local com `docker compose down -v` em vez de "limpar" registros à mão.

### Assinatura da loja paga pelo Mercado Pago

Fluxo em `05 · Publicação e assinatura > Assinatura` (não é o pagamento do
pedido, que fica em `09`):

1. `POST /api/subscriptions/contract` (destrutivo) contrata o plano e cria a
   cobrança do primeiro ciclo localmente (`awaitingGateway=true`, sem preapproval).
2. `GET /api/subscriptions/my` devolve `currentCharge` e o script captura
   `chargeId` quando a variável está vazia.
3. `GET /api/subscriptions/payment-brick?chargeId={{chargeId}}` devolve a chave
   pública e o pagador para montar o Payment Brick no navegador. `isSandbox`
   informa se o Brick aponta para o ambiente de teste; com
   `MercadoPago:SandboxEnabled=true` e `SandboxAccessToken`/`SandboxPublicKey`/
   `SandboxPayerEmail` incompletos a rota falha fechada com `404`.
4. `POST /api/subscriptions/charges/{{chargeId}}/payments` cria o PIX ou o cartão
   no Mercado Pago pela **Orders API** (`POST /v1/orders`); o valor é sempre o
   `amount` persistido no servidor. O `paymentId` da resposta e o
   `charge.gatewayPaymentId` são o id da order (`ORD…`, alfanumérico). O `issuerId`
   do corpo é aceito por compatibilidade com o Payment Brick, mas não é
   encaminhado ao gateway. `isSandbox` (na resposta e em `charge`) indica o
   ambiente de teste; com o sandbox ligado e configuração incompleta a rota
   responde `400` em problem+json com
   `detail: Pagamento indisponível: configuração de sandbox incompleta.`
5. `GET /api/subscriptions/charges/{{chargeId}}` é o polling do estado da cobrança
   (o mesmo `CurrentSubscriptionChargeDto`, com `isSandbox`) e
   `GET /api/subscriptions/my/charges` o histórico deduplicado.
6. `POST /api/subscriptions/charges/{{chargeId}}/verify` ("já paguei, verificar
   agora") consulta o Mercado Pago pela order da cobrança e aplica o estado
   devolvido antes de responder; sem corpo, só a própria cobrança pode mudar.
   `gatewayChecked=false` com `notice` significa que o gateway não foi lido —
   não que o pagamento não exista.
7. `POST /api/subscriptions/charges/{{chargeId}}/pix/cancel` ("cancelar PIX e
   pagar com cartão") cancela no Mercado Pago o PIX em aberto da cobrança pela
   Orders API e devolve a cobrança a `AwaitingGateway`, liberando a aba de cartão
   sem esperar a expiração do QR Code. É `destructive` (chama o gateway) e usa o
   mesmo lock de `POST …/payments`; repetir a chamada é seguro. `409` cobre cartão
   em análise, id numérico da API legada e recusa do gateway; `502` cobre falha de
   transporte ou credencial recusada. A cobrança nunca é descartada: se o PIX já
   estava pago, a resposta traz `paymentConfirmed=true`.
8. A confirmação chega por `POST /api/webhooks/mercadopago` (feature `13`), que
   procura a cobrança por `GatewayPaymentId` (o id da order) e, sem vínculo, pelo
   `external_reference`; com o id da order em `data.id` ele lê
   `GET /v1/orders/{id}`, e só ids numéricos seguem para a API legada de payments.

Ajuste do vencimento: `PUT /api/subscriptions/my/due-day` grava o dia preferencial (1–28) e, quando existe
uma cobrança em aberto com vencimento hoje ou no futuro, desloca essa cobrança para o novo dia; uma
cobrança já vencida não se move, só o dia preferencial muda. É `destructive` porque altera o vencimento
de uma cobrança e grava `AuditLog` (`SellerSubscriptionDueDayUpdated`). Responde `400` fora de 1–28, `404`
para lojista sem assinatura e `409` com `code=subscription_payment_in_progress` quando a cobrança em
aberto tem pagamento iniciado no gateway (PIX gerado ou cartão em análise). O corpo do exemplo usa o dia
literal `15`; não há variável de ambiente para ele.

Passos 1, 4 e 7 são `destructive` e cobram de verdade fora de
`MercadoPago:AllowSimulation=true`; nunca execute na OCI.

### Central de notificações e comunicados

- `GET /api/seller/notifications` (feature `06`) lê duas fontes: `Notifications`
  (pedidos e avisos do agente de impressão, `source = 1`) e `SellerInboxItems`
  (régua de cobrança `source = 2`, comunicados `source = 3`). Nos itens da caixa,
  `type` e `orderId` podem vir nulos. `unreadCount` é a soma das não lidas das
  duas fontes; a UI esconde o badge quando o valor é `0`.
- `PATCH /api/seller/notifications/{notificationId}/read` marca um item como lido,
  procurando primeiro em `Notifications` e depois em `SellerInboxItems`, e responde
  `204`; `404` quando o id não existe ou é de outro lojista. É `write`.
- `PATCH /api/seller/notifications/read-all` zera as não lidas das duas fontes e
  responde `204` mesmo sem nada a atualizar. É `destructive` na coleção porque
  altera o estado de vários registros de uma vez.
- `GET /api/admin/announcements` lista o histórico de comunicados (feature `12`) e
  `POST /api/admin/announcements` cria a campanha: `channel` (`InApp`, `Email` ou
  `Both`), `audience` (`AllSellers` ou `SpecificSeller`, que exige
  `targetSellerUserId`) e o par `title`/`message`. `404 seller_not_found` quando o
  lojista específico não existe. O envio é `destructive` na coleção porque
  entrega o comunicado ao sininho e/ou dispara e-mails de verdade.

`PUT /api/admin/plans/{planId}` (feature `12`, também `destructive`) não é só
edição de cadastro: aplica o novo nome/preço mensal/desconto anual aos contratos
vigentes do plano e reajusta as cobranças abertas ainda sem objeto no gateway,
mantendo o mesmo `chargeId`. No fluxo acima, editar o plano muda o valor de uma
cobrança `AwaitingGateway`; a operação grava `AuditLog` com
`event = PlanPriceUpdated`. Use um plano de teste local.

## 10. Uploads e fixtures

| Requisição | Campo | Query | Fixture |
| --- | --- | --- | --- |
| `POST /api/stores/upload-image` | `file` | `type=logo` (padrão do exemplo) | `frontend/src/assets/images/urbeat-logo.jpg` (logo, 42.769 B) |
| `POST /api/stores/upload-image` | `file` | `type=banner` | `frontend/src/assets/images/logo_urbeat.png` (79.958 B) |
| `POST /api/stores/upload-image` | `file` | `type=products` | `frontend/src/assets/images/favicon.png` (1.522 B) |
| `POST /api/stores/upload-image` | `file` | `type=store-media` | `docs/BoxSuaSacolaCarrinho.jpeg` (82.812 B) |
| `POST /api/stores/{storeId}/products/{productId}/images` | `file` | — | `docs/BoxSuaSacolaCarrinho.jpeg` (82.812 B) |

Limites: 1 MiB para todas as categorias (`StoreMediaUploadValidator.MaxBytes`,
usado por logo, banner, produto e store-media); o limite de 50 MB do request
inteiro (nginx `client_max_body_size` e `[RequestSizeLimit]` nas ações de upload)
não substitui o limite por arquivo. Formatos: `.avif`, `.jpg`, `.jpeg`, `.png`,
`.svg`, `.webp`. O backend valida extensão, MIME declarado, tamanho e conteúdo real.

O Postman **não incorpora os bytes** no JSON da coleção. Ao importar em outra
máquina, selecione o arquivo novamente no campo `file`. No Newman, use
`--working-dir` na raiz do repositório e um `src` relativo. Caminhos absolutos do
Windows não são portáveis.

Não use `frontend/public/images/loja.svg` nem `moto.svg`: eles contêm `DOCTYPE`
com DTD externo e são rejeitados pelo validador (`DtdProcessing.Prohibit`). Para
testar SVG, forneça um arquivo sem DTD e sem referências externas, fora do
repositório.

## 11. Webhooks

### Mercado Pago

- `POST /api/webhooks/mercadopago` exige a assinatura `x-signature` no formato
  `ts=<epoch>,v1=<HMAC hex>` e o `x-request-id` do Mercado Pago. O manifesto é
  `id:[data.id];request-id:[x-request-id];ts:[ts];`, calculado com
  `MercadoPago:WebhooksSecret` ou, para entregas do ambiente de teste, com
  `MercadoPago:SandboxWebhooksSecret`; os dois segredos são testados em
  sequência (produção primeiro, sandbox depois) porque a assinatura não diz de
  qual ambiente veio. O `data.id` vem da query string. O `ts` é aceito
  em segundos ou milissegundos — a magnitude não entra no manifesto, só precisa
  ser lida corretamente. Assinatura ausente, malformada, divergente ou fora da
  janela de 5 minutos responde `401`.
- O `data.id` da query é o **único id coberto pela assinatura** e por isso é a
  fonte da verdade do pagamento processado. O id do corpo (`data.id` ou `id`)
  continua aceito como fallback quando a query não traz id (notificações por
  tópico); se os dois divergirem, a query prevalece e a divergência é registrada
  no log.
- A coleção envia `?data.id={{gatewayTransactionId}}` e os headers
  `x-signature={{mercadoPagoWebhookSignature}}` e
  `x-request-id={{mercadoPagoRequestId}}`; preencha as duas variáveis na sessão
  com valores coerentes, porque a coleção não tem como calcular o HMAC. Sem
  `MercadoPago:WebhooksSecret` nem `MercadoPago:SandboxWebhooksSecret`
  configurados a rota falha fechada: só aceita em
  `Development` (com aviso no log); em qualquer outro ambiente responde `401` e
  registra erro. Isso evita que uma requisição forjada aprove um pagamento.
  Quando o Vault só tem as credenciais já cadastradas, o deploy reusa
  `MercadoPago__AccessToken` como token de teste e `MercadoPago__WebhooksSecret`
  como `SandboxWebhooksSecret`, então não é preciso duplicar segredo. A
  `SandboxPublicKey` também pode vir de `MercadoPago__PublicKey`, mas só quando o
  token também foi reaproveitado — token e chave ficam sempre da mesma aplicação;
  com um `SandboxAccessToken` dedicado, a chave precisa ser a dedicada.
- O roteamento para o gateway é DB-first: primeiro a cobrança de assinatura por
  `GatewayPaymentId`, depois o pedido por `Payments.GatewayTransactionId`. Quando
  nenhum dos dois é dono do id, o formato decide: id alfanumérico (`ORD…`) é lido
  pela Orders API (`GET /v1/orders/{id}`) e id só de dígitos pela API legada
  (`GET /v1/payments/{id}`). A order sem vínculo é lida primeiro no **ambiente de
  teste** quando `MercadoPago:SandboxEnabled` e `SandboxAccessToken` estão
  configurados, e relida em produção quando o teste responde `404` — cada
  ambiente do Mercado Pago não conhece o id do outro, e é assim que a order de
  teste cuja resposta de criação se perdeu ainda é encontrada. Sem o token de
  teste essa leitura no sandbox é pulada: é apenas leitura, e transformá-la em
  erro faria o Mercado Pago reenviar a mesma entrega para sempre. A falha de
  leitura depende do caminho: order
  desconhecida (`404`) sem vínculo com cobrança é registrada em
  `PaymentWebhookEvents` e em `AuditLog` (`event =
  MercadoPagoWebhookPaymentNotFound`) e respondida com `200`, para o Mercado Pago
  parar de reentregar, enquanto `401/403/5xx` da Orders API continuam
  propagando. Se a order já está vinculada a uma cobrança
  (`gatewayPaymentId = ORD…`), o `404` propaga (500, reentrega) para não
  descartar a confirmação de um pagamento que o gateway ainda não replica. No
  payment legado, `401/403` são terminais — a aplicação está registrada para a
  Orders API e o endpoint legado recusa ids numéricos, então o evento é gravado
  com `EventKey = {id}:unreadable`, auditado como
  `MercadoPagoWebhookPaymentUnreadable` e respondido com `200` (idempotente em
  replay); `404`, `5xx` e falha de rede continuam propagando.
- Em local com `MercadoPago:AllowSimulation=true`, o adaptador devolve `approved`.
  Para pagamento de pedido, o `data.id` da query deve ser igual ao
  `gatewayTransactionId` capturado em `POST /api/payments/order`; para cobrança de
  assinatura, use o `paymentId`/`gatewayPaymentId` devolvido por
  `POST /api/subscriptions/charges/{{chargeId}}/payments` (order `ORDSIM…`). O id
  do corpo é ignorado quando a query informa outro valor.
- Fora da simulação, a chamada consulta a API real e pode alterar pagamento.
- Replay público não é seguro; execute apenas em banco local descartável.

### Asaas

- Exige o header `asaas-access-token` idêntico a `AsaasWebhook:Token` (comparação
  ordinal). Sem token configurado ou divergente: `401`.
- O `appsettings.json` versiona um valor placeholder de token; **não copie** esse
  valor. Configure um token local e preencha `asaasWebhookToken` na sessão.
- Para testar o `401`, use um valor divergente.

### WhatsApp

- `GET /api/webhooks/whatsapp` é o handshake de verificação do WhatsApp Cloud API:
  exige `hub.mode=subscribe`, `hub.challenge` e `hub.verify_token` idêntico a
  `WhatsApp:WebhookVerifyToken`; o controller devolve o próprio challenge em texto
  puro e responde `403` quando modo, challenge ou token divergem. Preencha
  `whatsappVerifyToken` na sessão com o mesmo valor do servidor. É a única das
  quatro rotas de webhook classificada como `read`, então roda em `read-only` — mas
  continua sendo handshake de produção e não deve ser executada contra a OCI.
- `POST /api/webhooks/whatsapp` valida `X-Hub-Signature-256` (HMAC-SHA256 do corpo
  com o `AppSecret`). O corpo e o cabeçalho precisam combinar, então a coleção não
  consegue montar a assinatura sozinha: o exemplo envia um envelope vazio
  (`entry: []`) sem assinatura e serve para conferir a recusa (`401`) até você
  preencher manualmente assinatura e corpo coerentes. Corpo válido sem `entry`
  tratável responde `400`.
- Sem `AppSecret` configurado no servidor, a validação falha fechada e todo `POST`
  recebe `401`. Não desative a verificação para "facilitar" o teste.

Webhooks nunca participam de Runner padrão. Só executam com
`runMode=destructive` **e** `allowWebhooks=true`, e nunca na OCI.

`webhookPublicUrl` existe para o campo `notificationUrl` do gateway da loja quando
houver um túnel público local apontando para `/api/webhooks/mercadopago`. Nunca
preencha esse campo com uma URL de produção no ambiente OCI.

## 12. Refresh e sessão

- O login devolve `{ accessToken, expiresAtUtc }`. O refresh token vai apenas no
  cookie `urbeat.refresh_token` (`HttpOnly`, `Secure`, `SameSite=Strict`,
  `Path=/`).
- `POST /api/auth/refresh` depende exclusivamente desse cookie.
- Em `http://localhost:5000` o cookie `Secure` pode não ser enviado; para testar
  refresh use `https://localhost:7274` ou refaça o login.
- O cookie não isola portas: `localhost:5000` e `localhost:5281` compartilham o
  mesmo domínio. Faça logout antes de trocar de conta/papel.
- Login sucessivo em papéis diferentes sobrescreve o cookie de refresh; os access
  tokens anteriores continuam válidos até expirarem.

## 13. OCI (homologação compartilhada)

- O ambiente OCI é o único distribuído e serve para conferir URLs, importação e
  leitura pública. O host OCI é ambiente compartilhado de desenvolvimento; o
  sistema ainda não está em produção para clientes.
- O `baseUrl` OCI padrão é `https://api.urbeat.com.br`, o host da API publicado
  pelo deployment (`DEPLOY.md` e `scripts/criarDeployOracleCloud/05-configure-nginx.ps1`).
  O `docker/nginx` versionado ainda declara HTTPS apenas para
  `urbeat.com.br`/`www.urbeat.com.br`, mas `webBaseUrl` segue `https://urbeat.com.br`
  por apontar para o frontend. Não troque `baseUrl` para o host do site: requisições
  de API precisam alcançar a WebApi.
- **Nunca** execute escrita, operação destrutiva ou webhook na OCI.
- Leitura autenticada também expõe PII e só pode ocorrer com conta de teste
  dedicada e aprovação explícita.
- O guard não é fronteira de segurança: qualquer pessoa pode editar a coleção ou o
  ambiente. A proibição é operacional e humana.
- Nenhum relatório, print ou histórico com dados da OCI deve ser versionado.
- `customer-session` cria conta sem OTP e só pode rodar localmente.

## 14. Verificação

Da raiz do repositório:

```powershell
# Cobertura: controllers -> mapa -> coleção (227 ações, 14 features, 48 subpastas)
powershell -NoProfile -File scripts/postman/Test-PostmanCoverage.ps1

# Estrutura, segredos, ambiente OCI e matriz determinística do guard
powershell -NoProfile -File scripts/postman/Test-PostmanCollection.ps1 -VerifyGuard

# JSON válido
Get-Content postman/urbeat.postman_collection.json -Raw | ConvertFrom-Json | Out-Null
Get-Content postman/urbeat.oci.postman_environment.json -Raw | ConvertFrom-Json | Out-Null
Get-Content postman/feature-map.json -Raw | ConvertFrom-Json | Out-Null
```

Os scripts retornam `0` em sucesso e `1` em divergência. `Test-PostmanCoverage.ps1`
compara método e cada segmento da rota com o controller, incluindo a variável
esperada em cada parâmetro de path, além de auth, classe, query obrigatória e
chaves de DTO. Ele aceita `-MapOnly` (antes da coleção existir) e `-Feature 08`
(recorte por feature).
`Test-PostmanCollection.ps1 -VerifyGuard` executa a matriz de decisão do guard para
as 227 requisições em `read-only`, `write`, `destructive`,
`destructive+allowWebhooks` e `runMode` inválido, além de casos sintéticos de
divergência entre nome, método, path, host e `baseUrl`.

Smoke público local (opcional; nunca OCI). Exporte o seu ambiente local (seção 4)
para fora do repositório e aponte `-e` para ele:

```powershell
$env:SmokeEnvironment = Join-Path $env:USERPROFILE '.postman\urbeat.local.postman_environment.json'

npx --yes newman run postman/urbeat.postman_collection.json `
  -e $env:SmokeEnvironment `
  --folder "03 · Descoberta e vitrine" --reporters cli

npx --yes newman run postman/urbeat.postman_collection.json `
  -e $env:SmokeEnvironment `
  --folder "14 · Utilidades" --reporters cli
```

Asserts dos GETs públicos:

- Listas sem parâmetro (`GET /api/public/stores`, `GET /api/stores/cuisine-types`
  e `GET /api/LandingPageContent`) exigem `200` e corpo array.
- `GET /api/LandingPageContent/section/{section}` só exige `200` e array quando
  `landingSection` está preenchido; sem a variável, valida apenas ausência de
  `401/403/5xx`.
- Endpoints com variável de path/query só exigem status de contrato quando a
  variável está preenchida (`200/404`, `200/404/410`). Com variável vazia, o teste
  verifica apenas ausência de `401/403/5xx`; não trata `400/404` como sucesso.
- `validate-reset-token` sem token exige `400`; com token exige `200` e objeto com
  `valid`.
- CEP com 8 dígitos aceita `200/404`; CEP inválido aceita `400/404` como falha de
  validação, nunca como sucesso. A consulta depende do ViaCep: falha de rede deve
  ser reportada, não mascarada.
- Nenhum smoke alega sucesso em `401`; endpoints públicos não devem retornar
  `401/403`, e isso é verificado explicitamente.
- O smoke cobre contrato público e ausência de autenticação/5xx; ele não prova
  regras de negócio nem substitui os testes de backend/frontend.

## 15. Limitações reais

1. Multipart não embute o arquivo; selecione manualmente ou use `--working-dir`.
2. Ambientes exportados são texto claro.
3. `pm.execution.skipRequest()` depende da versão; o fallback por `throw` aparece
   como erro no Runner.
4. O cookie de refresh pode não funcionar em HTTP local.
5. O cookie não isola portas.
6. O Swagger não tem definição de segurança nem exemplos; a fonte de verdade é o
   código.
7. O Swagger pode ficar desatualizado se a API não estiver rodando.
8. Enums são numéricos; enviar `"PixOnline"` ou `"Delivery"` falha.
9. Não existe flag nativa "manual only"; o bloqueio é script.
10. Requisições puladas no Runner não são falhas.
11. Caminhos absolutos de imagem não são portáveis.
12. SVG com `DOCTYPE` é rejeitado pelo backend.
13. Não há idempotência de criação; reexecutar gera duplicatas/`409`.
14. A coleção não substitui testes automatizados.
15. Alguns endpoints retornam `200` com flags (`notFound`, `forbidden`) em vez de
    `404/403`; siga o controller.
16. Listas vazias são respostas válidas.
17. O guard valida método e path do nome contra `pm.request`, mas não valida query
    string nem distingue nomes contextuais de variáveis no mesmo shape literal; a
    comparação depende de `pm.request.url.getPath()`/`path` do SDK do Postman.
18. `baseUrl` é obrigatório no ambiente; sem ele o guard bloqueia por fail closed.
19. Variável de path vazia pode reduzir o path efetivo e fazer o guard bloquear por
    divergência de segmentos; preencha a variável antes de executar.
20. Só o ambiente OCI é distribuído; um ambiente local precisa ser criado/exportado
    por você e não é versionado (`postman/urbeat.local.postman_environment.json`
    está no `.gitignore`).

## 16. Manutenção

- Qualquer rota, DTO ou webhook criado, alterado ou removido no backend atualiza
  esta coleção, o mapa e este README na mesma tarefa; não é follow-up opcional.
- O mapa autoritativo é `postman/feature-map.json` (1:1 entre as 227 ações e
  feature/subpasta).
- IDs de requisição são estáveis; nunca regenere a coleção inteira. Crie IDs apenas
  para requisições novas.
- Novas ações são classificadas pela árvore de decisão da especificação antes de
  entrar na coleção; webhooks ficam exclusivamente em `13 · Webhooks` e
  `POST /api/orders` em `08 · Checkout e pedidos`.
- Variável nova entra apenas no ambiente OCI, com valor vazio quando for segredo ou
  ID. Não recrie um ambiente local versionado; `Test-PostmanCollection.ps1` valida
  só o OCI.
- O agente `postman-sync` (`.claude/agents/postman-sync.md` e
  `.opencode/agents/postman-sync.md`) mantém a coleção, roda os dois verificadores e
  reporta adições/remoções/movimentações. Ele não executa OCI, não executa
  destrutivas/webhooks e não commita. O README entra no escopo dele: contagens e
  tabelas desatualizadas são divergência como qualquer outra.
- `AuthorizationPolicies.StoreAccess` não é `[Authorize]` puro: sem contexto
  delegado a policy exige papel `Seller`, e o admin só passa com
  `X-Admin-Store-Context` válido. Por isso as 52 ações com essa policy usam
  `sellerToken` — rotulá-las `customerToken` faz a coleção devolver `403` em toda a
  operação de loja. `Test-PostmanCoverage.ps1` reconhece a policy explicitamente;
  não deixe cair no fallback `authenticated`.
- O fluxo delegado de admin é exercitado apenas em
  `12 · Administração > Lojas e contexto`: `POST .../access-context` com
  `adminToken` devolve `201` com o `token` de contexto e o script grava em
  `storeContextToken`; `GET` e `DELETE` reenviam esse valor em
  `X-Admin-Store-Context`. O token é opaco, expira e não reaparece em resposta
  alguma, então uma nova execução do `POST` é o que o repõe.
- As 52 ações com policy `StoreAccess` (fora as três `access-context`, que são
  `AdminOnly`) não enviam o header de propósito: sem header a policy cai no papel
  `Seller` e o `sellerToken` passa; com `storeContextToken` preenchido o middleware
  passaria a validar o contexto e a sessão `sellerToken` seria recusada. Para
  exercer a delegação numa rota de loja, troque o bearer para `adminToken` e deixe o
  `storeContextToken` capturado — o middleware só age em `/api/stores/`,
  `/api/orders/`, `/api/neighborhoods/` e `/api/subscriptions/`.
- Divergências encontradas na implementação, conferidas contra o código:
  - `GET /api/stores/delivery-times` exige o query `storeId`; o plano não o listava.
  - `GET`/`DELETE /api/stores/{storeId}/payment-gateway` aceitam `gateway`
    opcional; `DELETE /api/stores/{storeId}/categories/{categoryId}` aceita
    `reassignCategoryId`; `POST /api/admin/import-neighborhoods-google` aceita
    `uf`. Todos entram desabilitados quando opcionais.
  - `POST /api/stores/{storeId}/additionals`, `PUT .../additionals/{additionalId}`
    e `PATCH .../status`, além de `PUT/PATCH /api/orders/store/customers/...`, usam
    corpo implícito (`ApiController`), não `[FromBody]` explícito.
  - Correções D1–D11 do plano aplicadas: `lastLoginRole` para o refresh;
    `items[0].id` em notificações/outbox; `weightConfig` no produto; B13a/B13b
    separados; `emailConfirmationToken` separado do short code; normalização
    fail-closed de `runMode`; token Asaas não versionado; verificação determinística
    do guard; permissão de delegação do `arquiteto`; `cuisine-types` sem `PUT`.
  - Os três booleanos de vitrine (`isFeatured`, `isBestSeller`, `isNew`) viraram um
    enum único `specialClassification` (`Offers`/`BestSeller`/`New`, serializado
    pelo nome via `JsonStringEnumConverter`), opcional e substituível por `null` no
    update. Produtos antigos com mais de um sinalizador precisam de escolha manual.
  - `POST /api/admin/administrators` responde `201` com o convite, não `200`;
    convite, reenvio, reset de senha, bloqueio e remoção vivem em
    `AdminAccountsController` (`/api/admin/administrators`) e não em `AdminController`.
  - As quatro ações de plano (listar, criar, editar, mudar status) saíram de
    `AdminController` para `AdminPlansController` (`/api/admin/plans`), que também
    expõe `{planId}/gateway-configuration` (GET/PUT); `GET /api/public/plans` é a
    leitura pública.
  - `PUT /api/admin/system-parameters/business/{key}` separa parâmetro somente
    leitura (sempre `400`) de parâmetro restrito: restrito sem
    `confirmRestrictedChange=true` responde `400` com `requiresConfirmation=true` e
    não aplica nada.
  - `POST /api/admin/cloudinary/orphan-images/cleanup` exige `confirm=true` no
    corpo; sem a flag responde `400` com `requiresConfirmation=true`. O `GET`
    irmão é apenas diagnóstico e nunca apaga nada.
  - `GET /api/address-lookup/streets` é `[FromQuery]` e exige `cityId` ou `uf`;
    sem os dois a resposta é `400`.
  - `POST /api/auth/change-password` usa `newCustomerPassword` e exige a senha
    atual; o token de sessão continua sendo `customerToken`.
  - `POST /api/auth/role-promotion/confirm` e as quatro rotas de
    `/api/auth/admin-account/*` usam tokens de link (`rolePromotionToken`,
    `adminAccountToken`), não bearer de sessão.
  - `POST /api/printer-config/wifi-print` é o único endpoint com exemplos de
    resposta salvos hoje (`200` e os cinco `400` reais). O controller responde
    `{ ok = false, message }`, mas o `ProblemDetailsMiddleware` reescreve todo 4xx
    para `application/problem+json` e move o texto para `detail` — exemplos e
    descrição seguem o contrato real, não o shape do controller. `port` é validado
    antes de abrir o socket (`< 0` ou `> 65535` → `"Porta invalida."`; `0` ou
    ausente → `9100`) e base64 malformado responde `400`, não `500`.
  - `PUT /api/printer-config/store` ganhou `deliveryMode` (`browser` ou
    `server-agent`, padrão `browser`) para escolher quem consome o job da venda:
    o dashboard aberto ou o aparelho Android pareado. O DTO marca o campo como
    `[Required]`; envie o valor explicitamente.
  - `POST /api/print-agent/jobs/{cursor}/ack` devolve `PrintAgentAckResult` com
    `outcome` serializado numericamente (`0` = aceito) no `200`, porque a WebApi
    não registra `JsonStringEnumConverter` global; o corpo da requisição continua
    sendo string (`completed`, `failed`, `ambiguous`). `404` e `409` são reescritos
    pelo `ProblemDetailsMiddleware` e não entregam esse corpo. A coleção não salva
    exemplo de resposta de ack para não fixar um shape divergente do contrato
    documentado.

## 17. Segurança

- A marca é `urbeat`, minúscula.
- Nenhum segredo, cookie, JWT, CPF/CNPJ real ou e-mail real é versionado.
- Documentos de teste devem ser CPF/CNPJ sintéticos válidos, gerados pelo testador;
  a coleção não fixa números.
- Links públicos de entrega são bearer e dão acesso a nome, telefone e endereço do
  cliente. Limpe o histórico e as variáveis depois do teste.
- Não desative a validação de upload para "facilitar" o teste.
- CORS não se aplica ao Postman; uma chamada bem-sucedida aqui não prova que o
  navegador funciona.
