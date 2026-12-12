# API Urbeat — Documentação para Frontend

Base URL: `https://api.urbeat.com.br`

Autenticação via JWT Bearer Token no header `Authorization: Bearer <token>`.

---

## Índice

- [Autenticação (Auth)](#1-autenticacao)
- [Lojas (Stores - Vendedor)](#2-lojas-vendedor)
- [Produtos (Store Products - Vendedor)](#3-produtos-vendedor)
- [Categorias (Store Categories - Vendedor)](#4-categorias-vendedor)
- [Checkout (Público / Cliente)](#5-checkout)
- [Pedidos (Orders)](#6-pedidos)
- [Pagamentos (Payments)](#7-pagamentos)
- [Webhooks](#8-webhooks)
- [Administração (Admin)](#9-administracao)
- [Cliente (Customer)](#10-cliente)
- [Endereços do Cliente](#11-enderecos-do-cliente)
- [Notificações do Cliente](#12-notificacoes-do-cliente)
- [Vendedor (Seller)](#13-vendedor)
- [Notificações do Vendedor](#14-notificacoes-do-vendedor)
- [Busca de CEP e Logradouros (Address Lookup)](#15-busca-de-cep-e-logradouros)
- [Lojas Públicas (Public Stores)](#16-lojas-publicas)
- [Catálogo Público (Public Catalog)](#17-catalogo-publico)
- [Avaliações (Reviews)](#18-avaliacoes)
- [Assinaturas (Subscriptions)](#19-assinaturas)
- [Entregas (Motoboys e Rotas)](#20-entregas-motoboys-e-rotas)
- [Adicionais (Vendedor)](#21-adicionais-vendedor)
- [Impressão (Vendedor e Agente)](#22-impressao-vendedor-e-agente)
- [Bairros e Cidades](#23-bairros-e-cidades)
- [Landing Page (Conteúdo)](#24-landing-page-conteudo)
- [Operações e Manutenção (Admin)](#25-operacoes-e-manutencao-admin)

---

## 1. Autenticação

As rotas de registro, login e recuperação de senha são públicas (`AllowAnonymous`). Duas rotas
exigem autenticação: `POST /api/auth/change-password` (`[Authorize]`) e a recuperação
break-glass do administrador, que exige o header de chave externa.

### Identidade única, senhas por papel

Cada e-mail continua tendo **um único** registro em `AspNetUsers`. As senhas de Customer e
Seller são independentes e armazenadas em `UserRoleCredentials` (uma linha por `UserId` +
`Role`). A senha enviada em `password` é sempre a **nova senha do papel sendo registrado**;
ela não altera a senha do outro papel. O login `admin` continua usando o fluxo legado e não
consulta essa tabela.

Ao cadastrar um papel para um e-mail que já existe, a API exige prova de posse da conta:

- o chamador autenticado como o próprio usuário (Bearer token); ou
- `currentPassword` com a senha de **qualquer credencial já existente** da conta (ou a senha
  legada durante a janela de migração).

A senha nova (`password`) nunca é usada como prova da conta antiga. Sem prova, a resposta é o
mesmo `409` genérico de e-mail existente, sem revelar qual papel já existe.

### POST `/api/auth/register/customer`
Registrar novo cliente consumidor, ou adicionar o acesso Customer a uma conta existente.

**Request:**
```json
{
  "fullName": "João Silva",
  "email": "joao@email.com",
  "password": "Senha@123",
  "phoneNumber": "(11) 99999-8888",
  "document": "12345678909",
  "currentPassword": "SenhaDoSeller@123"
}
```

`document` e `currentPassword` são opcionais. Envie `currentPassword` apenas ao adicionar um
papel a uma conta existente sem Bearer token.

**Response 201:**
```json
{
  "userId": "a1b2c3d4-...",
  "emailConfirmationPending": true,
  "emailChangeChallenge": null,
  "roleAddedToExistingAccount": false,
  "rolePromotionPending": false,
  "message": "Cadastro realizado. Verifique seu e-mail para ativar sua conta."
}
```

Quando o papel é adicionado a uma conta existente, `roleAddedToExistingAccount` é `true` e a
mensagem informa que a senha do outro papel foi preservada.

Quando a conta já existe mas ainda não provou a posse dela, a resposta é `201` com
`rolePromotionPending = true`, `userId = null` e a mensagem "Se este e-mail já pertence a uma
conta urbeat, enviamos um link para confirmar o novo acesso de cliente." — o mesmo corpo para
e-mail inexistente e para e-mail de terceiros, o que evita enumeração.
`document` já cadastrado retorna `409` (ver `## Códigos de Erro Comuns`).

### POST `/api/auth/register/seller`
Registrar novo vendedor (lojista), ou adicionar o acesso Seller a uma conta existente. Após
registrar, deve criar a loja via `POST /api/stores`.

**Request:** `RegisterUserRequestDto`
```json
{
  "fullName": "Maria Loja",
  "email": "maria@loja.com",
  "password": "NovaSenhaLojista@123",
  "phoneNumber": "(11) 98888-7777",
  "currentPassword": "SenhaCliente@123"
}
```

**Response 201:** igual ao de customer, com `roleAddedToExistingAccount` indicando promoção.

### POST `/api/auth/role-promotion/confirm`
Fecha a promoção de papel pendente (ver `rolePromotionPending` no registro). Recebe o token do
e-mail; **não** altera a senha do papel que já existia.

**Request:**
```json
{ "token": "CfDJ8N2..." }
```

**Response 200:**
```json
{
  "succeeded": true,
  "alreadyApplied": false,
  "role": "Seller",
  "emailConfirmationPending": false,
  "message": "Acesso de lojista confirmado. Sua senha atual não foi alterada."
}
```

`400` com mensagem genérica cobre token expirado, reutilizado, de finalidade errada ou
desconhecido — indistinguíveis de propósito.

### POST `/api/auth/login/customer`
Login como cliente. Valida **somente** a credencial Customer e emite um JWT com apenas a role
`Customer`, mesmo que o e-mail também tenha acesso Seller.

**Request:**
```json
{
  "email": "joao@email.com",
  "password": "Senha@123"
}
```

**Response 200:** `AuthTokenResponseDto` — o refresh token **não** vai no corpo.
```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIs...",
  "expiresAtUtc": "2026-05-28T12:00:00Z"
}
```

O refresh token (7 dias, rotativo) vai em cookie `Set-Cookie: urbeat.refresh_token=...;
HttpOnly; Secure; SameSite=Strict; Path=/`. O frontend não deve lê-lo nem guardá-lo.

### POST `/api/auth/login/seller`
Login como vendedor. Valida **somente** a credencial Seller e emite um JWT com apenas a role
`Seller`. Falhas e bloqueio (`423`) são contados por `UserId` + `Role`, então um bloqueio de
Customer não afeta o Seller. Mesmo formato de `LoginRequestDto`.

### POST `/api/auth/login/admin`
Login como administrador. Mesmo formato. Continua usando a senha legada de `AspNetUsers` e não
consulta `UserRoleCredentials`.

### POST `/api/auth/token`
Gera token genérico (sempre como Customer). Mesmo formato.

### POST `/api/auth/refresh`
Renova o token usando refresh token enviado via cookie `urbeat.refresh_token`.

**Response 200:** `AuthTokenResponseDto`

### POST `/api/auth/logout`
Revoga o refresh token do cookie e o apaga (`ClearRefreshCookie`). Não exige Bearer.

**Response 204** sem corpo.

### POST `/api/auth/email/confirm/{code}`
Confirma e-mail pelo código curto do link. `404` quando o usuário não existe, `400` quando o
código é inválido/expirado.

**Response 200:**
```json
{ "Succeeded": true, "AlreadyConfirmed": false }
```

### POST `/api/auth/email/confirm`
Confirma e-mail com token recebido por e-mail.

**Request:**
```json
{
  "userId": "a1b2c3d4-...",
  "token": "CfDJ8N2..."
}
```

**Response 200:**
```json
{
  "succeeded": true,
  "alreadyConfirmed": false,
  "message": "E-mail confirmado com sucesso."
}
```

### POST `/api/auth/email/resend-confirmation`
Reenvia e-mail de confirmação.

**Request:**
```json
{
  "email": "joao@email.com"
}
```

**Response 200:**
```json
{
  "succeeded": true,
  "resendAvailableAtUtc": "2026-05-28T12:05:00Z",
  "message": "Se o e-mail estiver cadastrado, um link de confirmação foi enviado."
}
```

A resposta é genérica de propósito: `alreadyConfirmed` nunca é exposto, para não permitir
enumeração de contas. `resendAvailableAtUtc` indica quando um novo reenvio será aceito
(cooldown).

### POST `/api/auth/forgot-password`
Solicita recuperação de senha para um contexto específico. `role` deve ser `Customer` ou
`Seller`. Um pedido Seller nunca invalida nem altera a credencial Customer (e vice-versa).

**Request:**
```json
{
  "email": "joao@email.com",
  "role": "Customer"
}
```

**Response 200:** uniforme, exista ou não a conta/papel, para evitar enumeração.

### GET `/api/auth/validate-reset-token?token=...&role=Seller`
Valida o token dentro do contexto informado. Tokens legados sem role são rejeitados.

**Response 200:**
```json
{ "valid": true, "role": "Seller" }
```

### POST `/api/auth/reset-password`
Redefine somente a credencial do role vinculado ao token. A senha legada de `AspNetUsers` não
é alterada e a sessão do outro papel continua ativa.

**Request:**
```json
{
  "token": "abc123...",
  "newPassword": "NovaSenha@123",
  "confirmPassword": "NovaSenha@123",
  "role": "Seller"
}
```

`role` é opcional, mas quando enviado precisa coincidir com o role gravado no token; tokens
antigos sem contexto são rejeitados.

### POST `/api/auth/change-password`
Autenticado. Altera somente a credencial do papel informado. O JWT precisa carregar aquele
contexto (um token Seller não altera Customer).

**Request:**
```json
{
  "role": "Seller",
  "currentPassword": "SenhaAtual@123",
  "newPassword": "NovaSenha@123",
  "confirmPassword": "NovaSenha@123"
}
```

**Response 200:**
```json
{ "message": "Senha alterada com sucesso." }
```

### POST `/api/auth/update-email`
Aplica a troca de e-mail a partir de `emailChangeChallenge` (o que o registro devolve quando o
novo e-mail já está em uso). Público.

**Request:**
```json
{ "newEmail": "novo@email.com", "emailChangeChallenge": "..." }
```

**Response 200:** `{ "message": "E-mail atualizado. Um novo link de confirmação foi enviado." }`

### POST `/api/auth/admin/recover-password`
Break-glass para o administrador semeado. Desligado por padrão (`AdminRecovery__Enabled`) e
disponível apenas quando configurado — caso contrário a rota responde `404`, como se não
existisse.

A chave vai **exclusivamente** no header `X-Admin-Recovery-Key` (header duplicado é rejeitado,
não escolhido). É one-shot: um uso bem-sucedido queima a chave.

| Status | Situação |
|---|---|
| `204` | senha do administrador redefinida |
| `400` | corpo inválido ou senha rejeitada |
| `401` | header ausente, duplicado ou chave inválida |
| `403` | conta administrativa não autorizada para recuperação |
| `404` | recurso desligado ou não configurado |
| `409` | `{ "message": "Esta chave de recuperação já foi utilizada." }` |
| `429` | rate limit `admin-recovery` |

---

## 2. Lojas (Vendedor)

A classe exige a policy `StoreAccess` (Seller **ou** Admin com o header `X-Admin-Store-Context`).
Exceções: `GET /api/stores/cuisine-types` é `AllowAnonymous`, e as escritas estruturais exigem
`SellerOnly` — `POST /api/stores`, `DELETE /{storeId}`, `PATCH /{storeId}/status` e
`POST /delivery-neighborhoods`.

### GET `/api/stores/cuisine-types`
Lista tipos de culinária ativos. Público.

**Response 200:**
```json
[
  { "id": "guid-1", "name": "Lanches" },
  { "id": "guid-2", "name": "Pizza" },
  { "id": "guid-3", "name": "Japonesa" }
]
```

### POST `/api/stores`
Cria a loja para o vendedor autenticado.

**Request:** `CreateStoreRequestDto`
```json
{
  "name": "Burguer do Rafa",
  "slug": "burguer-do-rafa",
  "phoneNumber": "(11) 99999-0001",
  "document": "12345678000199",
  "pixKey": "rafa@pix.com",
  "websiteUrl": "https://burguerdorefa.com.br",
  "cuisineType": "Lanches",
  "bannerUrl": "https://images.com/banner.jpg",
  "logoUrl": "https://images.com/logo.jpg",
  "supportsDelivery": true,
  "supportsPickup": false,
  "initialMinute": 660,
  "finalMinute": 1380,
  "maxDeliveryRadiusKm": 8
}
```

`name`, `slug`, `phoneNumber` e `cuisineType` são obrigatórios; o resto é opcional.

`slug` é **canônico e explícito** — validado por `CreateStoreRequestDtoValidator` com
`^[a-z0-9]+(?:-[a-z0-9]+)*$`, 3 a 120 caracteres. Ele é o identificador público da loja
(`https://www.urbeat.com.br/{slug}`) e **não** é derivado do `name`; alterar o `name` não o
recalcula.

**Response 201:** `StoreResponseDto`
```json
{
  "id": "guid...",
  "ownerUserId": "guid...",
  "name": "Burguer do Rafa",
  "slug": "burguer-do-rafa",
  "phoneNumber": "(11) 99999-0001",
  "document": "12345678000199",
  "pixKey": "rafa@pix.com",
  "websiteUrl": "https://burguerdorefa.com.br",
  "cuisineType": "Lanches",
  "bannerUrl": "https://images.com/banner.jpg",
  "logoUrl": "https://images.com/logo.jpg",
  "isOpen": false,
  "isPublished": false,
  "isOpenNow": false,
  "nextStatusChangeAt": null,
  "isSubscriptionBlocked": false,
  "supportsDelivery": true,
  "supportsPickup": false,
  "initialMinute": 660,
  "finalMinute": 1380,
  "deliveryFee": 0,
  "minimumOrderValue": 0,
  "freeShippingThreshold": null,
  "freeShippingToday": false,
  "deliveryAreas": [],
  "averageRating": 0,
  "totalReviews": 0,
  "maxDeliveryRadiusKm": 8,
  "lastImportedRadiusKm": null
}
```

`deliveryAreas[]` é uma lista de `StoreDeliveryAreaDto`:
`{ id, neighborhood, neighborhoodId, deliveryFee, isActive, notes, distanceKm, distanceMethod }`.

### GET `/api/stores/my-store`
Retorna a loja do vendedor autenticado.

**Response 200:** `StoreResponseDto` (exemplo acima)

### PUT `/api/stores/{storeId}`
Atualiza dados da loja. O `slug` só muda se for enviado explicitamente.

**Request:** mesmos campos de criação (`UpdateStoreRequestDto`)
**Response 200:** `StoreResponseDto`

### GET `/api/stores/{storeId}/address`
Obtém endereço da loja.

**Response 200:**
```json
{
  "storeId": "guid...",
  "street": "Rua Augusta",
  "number": "1500",
  "neighborhood": "Consolação",
  "city": "São Paulo",
  "state": "SP",
  "zipCode": "01304-001",
  "reference": "Próximo ao metrô",
  "latitude": -23.5505,
  "longitude": -46.6333
}
```

### PUT `/api/stores/{storeId}/address`
Cria ou atualiza endereço da loja.

**Request:** `UpdateStoreAddressRequestDto` (mesmos campos do response acima)
**Response 200:** `StoreAddressResponseDto`

### GET `/api/stores/{storeId}/business-hours`
Obtém horários de funcionamento.

**Response 200:** `StoreBusinessHoursResponseDto`
```json
{
  "storeId": "guid...",
  "items": [
    {
      "dayOfWeek": 0,
      "isOpen": true,
      "shifts": [
        { "id": null, "startTime": "11:00", "endTime": "15:00" },
        { "id": null, "startTime": "18:00", "endTime": "23:00" }
      ]
    },
    { "dayOfWeek": 1, "isOpen": false, "shifts": [] }
  ]
}
```

`dayOfWeek` segue `System.DayOfWeek` (0 = domingo). Cada dia tem um ou mais turnos; `isOpen:
false` com `shifts: []` significa fechado. `id` vem nulo em turnos novos e é preservado nos
turnos existentes.

### PUT `/api/stores/{storeId}/business-hours`
Cria ou substitui os horários.

**Request:** mesmo shape (`UpsertStoreBusinessHoursRequestDto`)
```json
{
  "items": [
    {
      "dayOfWeek": 0,
      "isOpen": true,
      "shifts": [
        { "id": null, "startTime": "11:00", "endTime": "15:00" },
        { "id": null, "startTime": "18:00", "endTime": "23:00" }
      ]
    },
    { "dayOfWeek": 1, "isOpen": false, "shifts": [] }
  ]
}
```
**Response 200:** `StoreBusinessHoursResponseDto`

### PATCH `/api/stores/{storeId}/status`
Altera status aberto/fechado.

**Request:**
```json
{ "isOpen": true }
```
**Response 200:** `StoreResponseDto`

### PATCH `/api/stores/{storeId}/delivery-config`
Atualiza taxa de entrega, valor mínimo, frete grátis, raio e bairros atendidos.

**Request:** `UpdateStoreDeliveryConfigRequestDto`
```json
{
  "deliveryFee": 5.90,
  "minimumOrderValue": 15.00,
  "freeShippingThreshold": 40.00,
  "freeShippingToday": false,
  "maxDeliveryRadiusKm": 8,
  "deliveryAreas": null
}
```

`deliveryAreas` nulo mantém os bairros atuais; uma lista substitui o conjunto. Quando a operação
altera bairros, o endpoint publica o evento SignalR `DeliveryAreaUpdated` para o hub de
notificações do cliente.

**Response 200:** `StoreResponseDto`

### GET `/api/stores/{storeId}/payment-gateway`
Obtém a configuração do gateway de pagamento da loja. Retorna **`404`** quando a loja ainda não
tem essa configuração — não há defaults implícitos.

**Response 200:**
```json
{
  "storeId": "guid...",
  "gateway": 1,
  "hasAccessToken": true,
  "hasNotificationUrl": true,
  "environment": "Sandbox",
  "isActive": true
}
```

> `hasAccessToken` / `hasNotificationUrl` indicam se os dados estão cadastrados (valores nunca são expostos).
> `gateway`: 1 = MercadoPago

**Response 200 (sem configuração):** `{ "storeId": "guid...", "gateway": 1, "hasAccessToken": false, "hasNotificationUrl": false, "environment": "Sandbox", "isActive": false }`

### PUT `/api/stores/{storeId}/payment-gateway`
Cria ou atualiza a configuração do gateway de pagamento da loja.

**Request:**
```json
{
  "gateway": 1,
  "accessToken": "APP_USR-123456789...",
  "notificationUrl": "https://api.urbeat.com.br/api/webhooks/mercadopago",
  "environment": "Sandbox",
  "isActive": true
}
```

> `accessToken` é armazenado criptografado (AES-256). `environment`: `"Sandbox"` ou `"Production"`.

**Response 200:**
```json
{
  "storeId": "guid...",
  "gateway": 1,
  "hasAccessToken": true,
  "hasNotificationUrl": true,
  "environment": "Sandbox",
  "isActive": true
}
```

**Status:** `200` | `400` | `403` | `404`

### DELETE `/api/stores/{storeId}/payment-gateway`
Remove a configuração do gateway de pagamento da loja. `404` se não existir; `204` quando apaga.

### DELETE `/api/stores/{storeId}`
Exclui a loja. Exige `SellerOnly`.

**Response:** 204 No Content

### GET `/api/stores/{storeId}/cuisine-types`
Lista os tipos de culinária vinculados à loja.

### POST `/api/stores/{storeId}/cuisine-types`
Vincula um tipo de culinária à loja. **Response 201.**

### DELETE `/api/stores/{storeId}/cuisine-types/{cuisineTypeId}`
Remove o vínculo. **Response 204.**

### GET `/api/stores/delivery-times?storeId=`
Lista as faixas de tempo de entrega ativas da loja (`DeliveryTimeResponseDto[]`).

### POST `/api/stores/delivery-times`
Cria uma faixa.

**Request:** `CreateDeliveryTimeRequestDto`
```json
{ "storeId": "guid...", "minTimeMinutes": 30, "maxTimeMinutes": 45 }
```
`400` para faixa inválida, `404` loja inexistente, `409` faixa duplicada. **Response 201:**
`DeliveryTimeResponseDto`.

### GET `/api/stores/delivery-neighborhoods?city=`
Lista bairros de entrega ativos da cidade.

### GET `/api/stores/delivery-neighborhoods-by-store?storeId=&radiusKm=`
Lista os bairros cobertos pela loja, opcionalmente filtrados por raio (km). `radiusKm` precisa
ser finito e maior que zero.

### POST `/api/stores/delivery-neighborhoods`
Cadastra um bairro para a loja do vendedor autenticado. Exige `SellerOnly`.

**Request:** `CreateDeliveryNeighborhoodRequestDto`
```json
{ "neighborhood": "Pinheiros", "city": "São Paulo" }
```
`400` quando a loja não tem cidade no endereço; `409` quando já existe bairro com esse nome na
cidade; `404` loja inexistente. **Response 201:** `DeliveryNeighborhoodResponseDto`.

### POST `/api/stores/upload-image?type=`
Upload de imagem da loja (multipart/form-data, campo `file`, limite de 50 MB — igual ao
`client_max_body_size` do Nginx). `type` aceita `store-media` (padrão) e os demais tipos de
mídia suportados; valor explícito em branco é rejeitado.

**Response 200:** `{ ...StoreResponseDto }`

### GET `/api/stores/{storeId}/publish/summary`
Resumo dos requisitos de publicação da loja. Exige `StoreAccess`.

**Response 200:** `StorePublishSummaryDto`

### POST `/api/stores/{storeId}/publish`
Publica a loja. Exige `StoreAccess` **e** que o serviço confirme `CanPublish`.

`400 { "message": "Store does not meet requirements to be published yet" }` quando a loja ainda
não cumpre os requisitos. **Response 200** sem corpo em caso de sucesso.

---

## 3. Produtos (Vendedor)

Todas as rotas exigem a policy `StoreAccess` (Seller ou Admin com `X-Admin-Store-Context`).

### GET `/api/stores/{storeId}/products`
Lista produtos da loja (incluindo inativos/indisponíveis).

**Response 200:**
```json
[
  {
    "id": "guid...",
    "storeId": "guid...",
    "categoryId": "guid...",
    "categoryName": "Hambúrgueres",
    "name": "Smash Burguer",
    "description": "Pão brioche, smash de 120g...",
    "price": 28.90,
    "promotionalPrice": null,
    "imageUrl": "https://placehold.co/400x400",
    "isAvailable": true,
    "specialClassification": "BestSeller",
    "displayOrder": 1,
    "stockEnabled": false,
    "stockQuantity": 0,
    "tagPriority": "",
    "saleMode": "single",
    "createdAtUtc": "2026-05-27T10:00:00Z",
    "additionals": [],
    "choiceOptions": [],
    "variations": [],
    "optionGroups": [],
    "weightConfig": null
  }
]
```

`specialClassification` é opcional e único — `"Offers"`, `"BestSeller"` ou `"New"` (enum
serializado como string), ou `null`. Não existe `isFeatured` em produto; `isFeatured` continua
existindo apenas em **categoria**.

### POST `/api/stores/{storeId}/products`
Cria um produto.

**Request:** `CreateProductRequestDto`
```json
{
  "categoryId": "guid...",
  "name": "Smash Burguer",
  "description": "Pão brioche, smash de 120g...",
  "price": 28.90,
  "promotionalPrice": null,
  "imageUrl": "https://placehold.co/400x400",
  "isAvailable": true,
  "specialClassification": "BestSeller",
  "displayOrder": 1,
  "stockEnabled": false,
  "stockQuantity": 0,
  "tagPriority": "",
  "saleMode": "single",
  "weightConfig": null,
  "additionals": [],
  "choiceOptions": [],
  "variations": [],
  "optionGroups": []
}
```
**Response 201:** `ProductResponseDto`

`additionals`/`choiceOptions`/`variations`/`optionGroups` são gravados junto com o produto, e
`additionalIds` (lista de GUIDs) vincula adicionais já existentes da loja.

### PUT `/api/stores/{storeId}/products/{productId}`
Atualiza produto.

**Request:** `UpdateProductRequestDto` (adiciona `isAvailable`)
**Response 200:** `ProductResponseDto`

### PATCH `/api/stores/{storeId}/products/{productId}/availability`
Altera disponibilidade.

**Request:**
```json
{ "isAvailable": false }
```
**Response 200:** `ProductResponseDto`

### DELETE `/api/stores/{storeId}/products/{productId}`
Exclui produto. **Response:** 204 No Content

### POST `/api/stores/{storeId}/products/{productId}/images`
Upload de imagem do produto (multipart/form-data, max 1MB; AVIF, PNG, SVG, WEBP, JPG/JPEG).

**Request:** `IFormFile` (campo: `file`)
**Response 200:** `ProductResponseDto`

### GET `/api/stores/{storeId}/products/option-groups`
Lista os templates de grupos de opções já usados pela loja, para reutilização no editor de produto.

**Response 200:** `IReadOnlyCollection<ProductOptionGroupTemplateDto>`

### POST `/api/stores/{storeId}/products/batch`
**Substitui o catálogo inteiro da loja.** É destrutivo por definição.

**Request:** `BatchUpsertProductsRequestDto`
```json
{
  "items": [
    {
      "id": "guid...",
      "categoryId": "guid...",
      "name": "Smash Burguer",
      "description": "Pão brioche, smash de 120g",
      "price": 28.90,
      "imageUrl": "https://res.cloudinary.com/...",
      "isAvailable": true,
      "displayOrder": 1,
      "specialClassification": "BestSeller"
    }
  ]
}
```

| Regra | Detalhe |
|---|---|
| `items` | obrigatório; ausente ou `null` é rejeitado com `400` antes de qualquer escrita |
| `items: []` | válido e **limpa** o catálogo |
| `id` | ausente cria produto novo; presente atualiza o existente |
| `specialClassification` | enviar o valor atual para preservá-lo; `null` remove |

**Response 201:** `IReadOnlyCollection<ProductResponseDto>` · **400** validação · **403** loja de
outro vendedor · **404** loja inexistente.

---

## 4. Categorias (Vendedor)

Todas as rotas exigem a policy `StoreAccess` (Seller ou Admin com `X-Admin-Store-Context`).

### GET `/api/stores/{storeId}/categories`
Lista categorias da loja.

**Response 200:**
```json
[
  {
    "id": "guid...",
    "storeId": "guid...",
    "name": "Hambúrgueres",
    "displayOrder": 1,
    "isActive": true,
    "isFeatured": false
  }
]
```

### POST `/api/stores/{storeId}/categories`
Cria categoria.

**Request:**
```json
{
  "name": "Hambúrgueres",
  "displayOrder": 1,
  "isFeatured": false
}
```
**Response 201:** `ProductCategoryResponseDto`

### PUT `/api/stores/{storeId}/categories/{categoryId}`
Atualiza categoria.

**Request:**
```json
{
  "name": "Hambúrgueres",
  "displayOrder": 1,
  "isActive": true,
  "isFeatured": false
}
```
**Response 200:** `ProductCategoryResponseDto`

### PUT `/api/stores/{storeId}/categories/reorder`
Reordena as categorias da loja em lote.

**Request:** `ReorderStoreCategoriesRequestDto` — a lista completa, cada categoria uma única vez,
com posições consecutivas:
```json
[ { "categoryId": "guid-1", "displayOrder": 1 }, { "categoryId": "guid-2", "displayOrder": 2 } ]
```

`400` para lista vazia ou fora do contrato. **Response 204.**

### DELETE `/api/stores/{storeId}/categories/{categoryId}?reassignCategoryId=`
Exclui categoria. Quando ela tem produtos, é obrigatório informar `reassignCategoryId` para
movê-los, senão a resposta é `409 { "detail": "A categoria possui produtos associados." }`.

**Response:** 204 No Content

---

## 5. Checkout

O servidor é autoritativo: **nenhum preço vem do cliente**. Os itens são identificados por
`productId` (mais variação/adicionais/grupos de opção/peso) e o backend recalcula subtotal,
desconto, taxa de entrega e total.

### POST `/api/checkout/customer-verification/start`
**Pública** (`AllowAnonymous`). Inicia a verificação do telefone do cliente por código antes do
checkout, criando conta e endereço se necessário.

**Request:** `StartCustomerVerificationRequestDto`
```json
{
  "storeId": "guid...",
  "customer": { "fullName": "João Silva", "email": "joao@email.com", "phoneNumber": "(11) 99999-8888" },
  "address": {
    "cep": "01304-001", "street": "Rua Augusta", "number": "1500",
    "neighborhood": "Consolação", "city": "São Paulo", "state": "SP",
    "reference": "Próximo ao metrô", "latitude": -23.5505, "longitude": -46.6333
  }
}
```

**Response 200:** `StartCustomerVerificationResponseDto`
```json
{
  "verificationId": "guid...",
  "expiresAtUtc": "2026-11-27T12:10:00Z",
  "resendAvailableAtUtc": "2026-11-27T12:01:00Z",
  "maskedPhone": "(11) *****-8888"
}
```
`400` quando o envio não pode ser feito (mensagem em `error`).

### POST `/api/checkout/customer-verification/confirm`
**Pública**. Confirma o código e devolve um token de cliente. Também define o cookie de refresh.

**Request:** `ConfirmCustomerVerificationRequestDto`
```json
{ "verificationId": "guid...", "code": "123456" }
```

**Response 200:** `ConfirmCustomerVerificationResponseDto`
```json
{
  "succeeded": true,
  "errorCode": null,
  "error": null,
  "accessToken": "eyJhbGciOiJIUzI1NiIs...",
  "expiresAtUtc": "2026-11-27T12:15:00Z",
  "customerAddressId": "guid..."
}
```
Falha de código retorna `400` com o mesmo shape e `succeeded: false`.

### POST `/api/checkout/customer-verification/resend`
**Pública**. Reenvia o código.

**Request:** `{ "verificationId": "guid..." }`

**Response 200:** `ResendCustomerVerificationResponseDto`
`{ succeeded, errorCode, error, expiresAtUtc, resendAvailableAtUtc }`; `400` quando o reenvio não
é permitido (cooldown ou verificação expirada).

### POST `/api/checkout/customer-session`
**Pública**. Atalho que cria sessão de cliente sem OTP — para clientes já verificados. Mesmo
`StartCustomerVerificationRequestDto` e a mesma resposta de `customer-verification/confirm`,
também definindo o cookie de refresh.

### POST `/api/checkout/preview`
**Pública** (`AllowAnonymous`). Calcula resumo do pedido sem criar nada no banco.

**Request:** `CheckoutRequestDto`
```json
{
  "storeId": "guid...",
  "fulfillmentType": 1,
  "customerAddressId": "guid...",
  "neighborhoodId": "guid...",
  "paymentMethod": 3,
  "expectedTotal": 69.60,
  "cashWithoutChange": true,
  "items": [
    {
      "productId": "guid...",
      "quantity": 2,
      "notes": "Sem cebola",
      "variationId": null,
      "choiceOptionId": null,
      "weightGrams": null,
      "additionalIds": ["guid..."],
      "optionGroups": [ { "groupId": "guid...", "itemIds": ["guid..."] } ]
    }
  ]
}
```

| Campo | Regra |
|---|---|
| `fulfillmentType` | `1` = Delivery, `2` = Retirada (PickUp) |
| `customerAddressId` | obrigatório apenas para Delivery |
| `neighborhoodId` | bairro canônico escolhido; validado contra as áreas ativas da loja. Ausente → o backend usa o bairro do endereço (compatibilidade) |
| `paymentMethod` | ver enum `PaymentMethod`; só as formas pay-on-delivery são aceitas em pedido novo |
| `expectedTotal` | total mostrado no preview que o cliente aceitou. Divergência → `409` |
| `cashWithoutChange` | obrigatório quando `paymentMethod` é dinheiro, e `null` nas demais. `false` exige `cashChangeForAmount` |

**Response 200:** `CheckoutSummaryResponseDto`
```json
{
  "storeId": "guid...",
  "fulfillmentType": 1,
  "customerAddressId": "guid...",
  "paymentMethod": 3,
  "subtotal": 63.70,
  "deliveryFee": 5.90,
  "minimumOrderValue": 15.00,
  "freeShippingThreshold": 80.00,
  "freeShippingApplied": false,
  "total": 69.60,
  "cashWithoutChange": true,
  "cashChangeForAmount": null,
  "storeIsOpen": true
}
```

> Para retirada, `deliveryFee` = 0 e `minimumOrderValue` = 0.

### POST `/api/checkout/confirm`
**Autenticado** (`[CustomerOnly]`). Confirma o checkout e cria o pedido. **Request:** mesmo
`CheckoutRequestDto`.

**Response 201:** `CheckoutConfirmResponseDto`
```json
{
  "orderId": "guid...",
  "code": "000001A",
  "fulfillmentType": 1,
  "status": 3,
  "subtotal": 63.70,
  "deliveryFee": 5.90,
  "total": 69.60
}
```

> `code` de novos pedidos usa sequência por loja no formato `000001A` a `999999A`, seguindo
> `000001B` até `999999Z`. O código é único dentro da loja; pedidos históricos preservam o código
> existente e não são renumerados.
>
> Todo pedido novo entra sempre como `status: 3` (`Received`). Formas online são recusadas na
> criação do pedido — só Pix/dinheiro/cartão **na entrega** são aceitos.

### Erros do checkout (preview e confirm)

| Status | Corpo | Situação |
|---|---|---|
| `409` | `{ error, total, summary }` | o total mudou depois do preview — mostre `total` e o `summary` atualizados |
| `404` | `{ error: "Store not found." }` | loja inexistente |
| `404` | `{ error }` de `PickupStoreAddressMissing` | retirada sem endereço da loja |
| `404` | `{ error: "Endereço de entrega não informado." }` | entrega sem endereço |
| `409` | `{ error: "Store is closed." }` | loja fechada |
| `409` | `{ error: "Store is blocked due to subscription delinquency." }` | assinatura bloqueada |
| `400` | `{ error: "Ainda nao entregamos no seu bairro." }` | bairro fora da área de entrega |
| `400` | `{ error }` | itens inválidos (`ItemError`) |
| `400` | `{ error }` | forma de pagamento não permitida ou troco inválido |
| `400` | `{ error: "", summary }` | abaixo do valor mínimo — mostre o `summary` |

---

## 6. Pedidos

Todas as rotas de loja exigem `StoreAccess` (Seller ou Admin delegado). As rotas de cliente
exigem `CustomerOnly`. Exceção: `store/customers*` e `store/deliveries` exigem `SellerOnly`.

### GET `/api/orders/store/report`
**`StoreAccess`** — Relatório simples de pedidos.

**Query params:** `startDateUtc`, `endDateUtc`

### GET `/api/orders/store/analytics`
**`StoreAccess`** — Métricas agregadas de pedidos da loja.

**Query params:** `startDateUtc`, `endDateUtc`

### GET `/api/orders/store/sales`
**`StoreAccess`** — Série de vendas da loja.

**Query params:** `startDateUtc`, `endDateUtc`

### POST `/api/orders`
**`[CustomerOnly]`** — Cria pedido (mesmo que `checkout/confirm`).

**Request:** `CheckoutRequestDto`
**Response 201:** `CheckoutConfirmResponseDto`

### GET `/api/orders/my`
**`[CustomerOnly]`** — Lista pedidos do cliente.

**Response 200:** lista de `OrderSummaryResponseDto`
```json
[
  {
    "id": "guid...",
    "code": "000001A",
    "storeId": "guid...",
    "customerName": "João Silva",
    "customerPhoneNumber": "(11) 99999-8888",
    "fulfillmentType": 1,
    "status": 4,
    "paymentMethod": 3,
    "addressSummary": "Rua Augusta, 1500 - Consolação",
    "itemsSummary": "2x Smash Burguer, 1x Coca-Cola Lata",
    "subtotal": 63.70,
    "deliveryFee": 5.90,
    "total": 69.60,
    "cashWithoutChange": true,
    "cashChangeForAmount": null,
    "cashReceivedAmount": null,
    "cashChangeAmount": null,
    "paymentConfirmedAtUtc": "2026-05-27T12:01:00Z",
    "createdAtUtc": "2026-05-27T12:00:00Z",
    "deliveryConfirmedAtUtc": null,
    "sellerCompletedAtUtc": null,
    "deliveryDriverId": null,
    "deliveryDriverName": null,
    "deliveryStartedAtUtc": null,
    "deliveryPinConfirmedAtUtc": null,
    "deliveryRouteId": null,
    "deliveryRouteStatus": null
  }
]
```

### GET `/api/orders/{orderId}`
**`[CustomerOnly]`** — Detalhes de um pedido.

**Response 200:**
```json
{
  "id": "guid...",
  "code": "000001A",
  "customerUserId": "guid...",
  "storeId": "guid...",
  "fulfillmentType": 1,
  "status": 3,
  "paymentMethod": 3,
  "subtotal": 63.70,
  "deliveryFee": 5.90,
  "total": 69.60,
  "createdAtUtc": "2026-05-27T12:00:00Z",
  "addressCep": "01304001",
  "addressStreet": "Rua Augusta",
  "addressNumber": "1500",
  "addressNeighborhood": "Consolação",
  "addressCity": "São Paulo",
  "addressState": "SP",
  "addressComplement": "Apto 42",
  "addressReference": null,
  "notes": "Sem cebola",
  "items": [
    {
      "productName": "Smash Burguer",
      "quantity": 2,
      "unitPrice": 28.90,
      "totalPrice": 57.80
    }
  ],
  "history": [
    {
      "createdAtUtc": "2026-05-27T12:00:00Z",
      "previousStatus": 1,
      "newStatus": 3,
      "changedByUserId": "guid...",
      "notes": "Initial order status"
    }
  ]
}
```

> Campos `address*` serão `null` para pedidos de retirada (`fulfillmentType = 2`).

### GET `/api/orders/store`
**`StoreAccess`** — Lista pedidos da loja (paginado).

**Query params:** `page`, `pageSize`, `startDateUtc`, `endDateUtc`, `status`

**Response 200:**
```json
{
  "page": 1,
  "pageSize": 20,
  "totalItems": 5,
  "totalPages": 1,
  "items": [ ... ]
}
```

### GET `/api/orders/store/{orderId}`
**`StoreAccess`** — Detalhe de um pedido da loja. Response: `OrderDetailsResponseDto`

### GET `/api/orders/store/customers`
**`[SellerOnly]`** — Lista os clientes que já compraram na loja.

### PUT `/api/orders/store/customers/{customerUserId}`
**`[SellerOnly]`** — Atualiza os dados de contato do cliente no cadastro da loja.

### PATCH `/api/orders/store/customers/{customerUserId}/status`
**`[SellerOnly]`** — Habilita/bloqueia o cliente na loja.

### GET `/api/orders/store/deliveries`
**`[SellerOnly]`** — Lista as entregas da loja.

### PUT `/api/orders/store/{orderId}/delivery-driver`
**`StoreAccess`** — Vincula um entregador da loja a um pedido.

**Request:** `{ "deliveryDriverId": "guid..." }` (`StoreDeliveryDriver.Id`)

### DELETE `/api/orders/store/{orderId}/delivery-driver`
**`StoreAccess`** — Remove o vínculo do entregador com o pedido.

### POST `/api/orders/store/{orderId}/delivery-link`
**`StoreAccess`** — Gera o link de acompanhamento de entrega para o cliente.

### POST `/api/orders/{orderId}/cancel`
**`StoreAccess`** — Cancelamento pelo vendedor. É o **único** caminho para `Cancelled`.

**Request:** `CancelOrderRequestDto`
```json
{ "reason": "Produto esgotado" }
```

O motivo é obrigatório, de 5 a 500 caracteres. Só pedidos em `Received` (3) ou `Preparing` (4)
podem ser cancelados; fora disso, `409`. **Response 200:** `OrderDetailsResponseDto`.

### PATCH `/api/orders/{orderId}/status`
**`StoreAccess`** — Atualiza status do pedido. Não aceita `Cancelled` — use
`POST /api/orders/{orderId}/cancel`.

**Request:** `UpdateOrderStatusRequestDto`
```json
{
  "newStatus": 4,
  "notes": "Iniciando preparo",
  "deliveryDriverId": null
}
```

`deliveryDriverId` é obrigatório quando `newStatus` é `OnDelivery` (6) e ignorado nos demais
casos.

**Transições válidas:**
| Status Atual | Próximos Status |
|---|---|
| Created (1) | Received |
| PendingPayment (2) | Received |
| Received (3) | Preparing |
| Preparing (4) | Ready |
| Ready (5) | OnDelivery, Delivered |
| OnDelivery (6) | Delivered |
| Delivered (7) | — |
| Cancelled (8) | — |

**Response 200:** `OrderDetailsResponseDto`

### POST `/api/orders/{orderId}/delivery-confirmation`
**`[CustomerOnly]`** — Cliente confirma o recebimento da entrega no storefront. Não há PIN: o
motoboy não usa app, então a confirmação é um aceite do próprio cliente na tela de acompanhamento.

Preenche `deliveryConfirmedAtUtc`, registra o histórico `OrderDeliveryConfirmed` e publica um
`OrderStatusChanged` com `source = "Customer"` (o status não muda) para atualizar a tela do cliente
e o board do vendedor em tempo real. Idempotente: um pedido já confirmado devolve o mesmo corpo.

**Response 200:** `OrderDetailsResponseDto`

**Erros:**

| Situação | Status | Body |
|---|---|---|
| Pedido não encontrado para o cliente | 404 | — |
| Pedido de outro cliente | 403 | — |
| Pedido que não é entrega ou ainda não está `Delivered` | 409 | `{ "error": "Delivery confirmation is only available for delivered delivery orders." }` |

### POST `/api/orders/{orderId}/complete`
**`StoreAccess`** — Vendedor conclui o pedido pelo board. Para pedidos de entrega exige `Delivered`
(sem esperar a confirmação do cliente: se o cliente não confirmar, o vendedor finaliza e o
storefront volta ao cardápio); para retirada exige `Ready`.

Preenche `sellerCompletedAtUtc`, registra o histórico `OrderSellerCompleted` e publica um
`OrderStatusChanged` com `source = "Seller"` (o status não muda). Idempotente.

**Response 200:** `OrderDetailsResponseDto`

**Erros:**

| Situação | Status | Body |
|---|---|---|
| Pedido não encontrado na loja | 404 | — |
| Pedido de outra loja | 403 | — |
| Status fora do permitido para conclusão | 409 | `{ "error": "Order can only be completed once delivered." }` |

---

## 7. Pagamentos

Todas as rotas exigem `[CustomerOnly]`.

### POST `/api/payments/order`
Inicia pagamento no gateway (Mercado Pago). Válido apenas para pedidos com status `PendingPayment`.

**Request:**
```json
{
  "orderId": "guid..."
}
```

**Response 200 (pagamento criado):**
```json
{
  "paymentId": "guid...",
  "orderId": "guid...",
  "gateway": 1,
  "gatewayTransactionId": "txn_abc123",
  "gatewayCheckoutUrl": "https://mercadopago.com/checkout?pref_id=123",
  "method": 1,
  "status": 1,
  "amount": 69.60,
  "createdAtUtc": "2026-05-27T12:00:00Z",
  "updatedAtUtc": null,
  "expiresAtUtc": "2026-05-27T12:30:00Z",
  "history": []
}
```

> `status: 1` = Pending\
> `gateway: 1` = MercadoPago\
> `expiresAtUtc` só vem preenchido no Pix mock (`PaymentGateway:Mock`): é o prazo do pagamento
> pendente. No Mercado Pago real o campo é `null`.

**Erros:**

| Situação | Status | Body |
|---|---|---|
| Pedido não encontrado para o cliente | 404 | — |
| Método sem checkout online | 400 | `{ "error": "Payment method does not require online checkout." }` |
| Pedido fora de `PendingPayment` | 409 | `{ "error": "Order is not in pending payment state." }` |

Só `PixOnline` (1) e `CardOnline` (2) têm estratégia de gateway. Os cinco métodos de pagamento na
entrega (`CashOnDelivery`, `CardOnDelivery`, `PixOnDelivery`, `DebitOnDelivery`,
`CreditOnDelivery`) caem no `400` acima.

### GET `/api/payments/order/{orderId}`
Dados do pagamento. Response: `OrderPaymentResponseDto`

### GET `/api/payments/order/{orderId}/history`
Histórico de status do pagamento.

**Response 200:**
```json
[
  {
    "createdAtUtc": "2026-05-27T12:00:00Z",
    "previousStatus": null,
    "newStatus": 1,
    "source": "Checkout",
    "notes": "Initial payment status"
  }
]
```

---

## 8. Webhooks

Todas as rotas `[AllowAnonymous]`.

### POST `/api/webhooks/mercadopago`
Recebe notificações de pagamento do Mercado Pago (pagamentos de pedido **e** cobranças da
assinatura da loja).

**Request:** raw JSON body + query `data.id`, header `x-signature`, header `x-request-id`
**Response 200:** `{ "received": true }` — também para reentregas duplicadas
**Response 401:** assinatura ausente/inválida, ou janela de tempo expirada
**Response 500:** falha persistente ao aplicar o pagamento da assinatura (o Mercado Pago reenvia)

Assinatura (quando `MercadoPago:WebhooksSecret` **ou** `MercadoPago:SandboxWebhooksSecret` está
configurado): manifest `id:[data.id];request-id:[x-request-id];ts:[ts];`, HMAC-SHA256 em hex com o
segredo dedicado, comparação em tempo constante e janela de 5 minutos. Os dois segredos são
testados em sequência — produção primeiro, sandbox depois — porque o ambiente de teste do Mercado
Pago assina as notificações com um segredo próprio; qualquer um dos dois que validar aceita a
entrega, e nenhum é revelado na resposta. O `ts` é aceito tanto em segundos quanto em
milissegundos — a magnitude não entra no manifesto, só precisa ser lida corretamente. Com o segredo
configurado, requisição sem `data.id`, sem `x-request-id` ou sem `x-signature` é recusada. Sem o
segredo, a rota só aceita a requisição **em Development** (registra aviso explícito); com qualquer
outro ambiente ela responde 401 e registra erro, porque sem o segredo qualquer origem poderia
forjar um pagamento aprovado.

O `data.id` da query é o **único id coberto pela assinatura** e por isso é a fonte da verdade do
pagamento processado. O id do corpo continua aceito como fallback quando a query não trouxer id
(notificações por tópico); se os dois divergirem, a query prevalece e a divergência é registrada em
log.

| Chave | Variável de ambiente | Origem esperada |
|---|---|---|
| `AccessToken` | `MercadoPago__AccessToken` | Vault `MercadoPago__AccessToken` — credencial **de plataforma**, nunca por loja |
| `PublicKey` | `MercadoPago__PublicKey` | Vault `MercadoPago__PublicKey` (chave pública do Payment Brick; não é segredo) |
| `WebhooksSecret` | `MercadoPago__WebhooksSecret` | Vault `MercadoPago__WebhooksSecret` |
| `SandboxEnabled` | `MercadoPago__SandboxEnabled` | `true` envia as cobranças de assinatura ao ambiente de teste; padrão `false` |
| `SandboxAccessToken` / `SandboxPublicKey` / `SandboxWebhooksSecret` | `MercadoPago__Sandbox*` | Vault, credenciais do ambiente **Teste** da aplicação (Access Token e Public Key começam com `APP_USR`, como as de produção). Ver a regra de reuso abaixo |
| `SandboxPayerEmail` / `SandboxPayerFirstName` / `SandboxPayerLastName` / `SandboxPayerCpf` | `MercadoPago__Sandbox*` | conta **compradora de teste** usada como payer; o Mercado Pago recusa misturar parte real e parte de teste |
| `BaseUrl` | `MercadoPago__BaseUrl` | `https://api.mercadopago.com` |
| `NotificationUrl` | `MercadoPago__NotificationUrl` | derivada de `URBEAT_API_URL` no deploy (`…/api/webhooks/mercadopago`) |
| `AllowSimulation` | `MercadoPago__AllowSimulation` | fixado em `false` pelo deploy; só existe no Compose local |
| `PixExpirationMinutes` | `MercadoPago__PixExpirationMinutes` | Apenas o **valor inicial** semeado em `Payment.MercadoPagoPixExpirationMinutes`; depois disso o dashboard prevalece |

**Reuso de credencial no sandbox:** os nomes `MercadoPago__Sandbox*` são os preferidos no Vault.
Quando eles não existem, `03-setup-environment.ps1` reaproveita a credencial já cadastrada —
`MercadoPago__AccessToken` para `SandboxAccessToken` e `MercadoPago__WebhooksSecret` para
`SandboxWebhooksSecret` — com aviso no log do deploy e sem imprimir o valor. Isso atende ambientes
em que os segredos cadastrados já são os do sandbox. A `SandboxPublicKey` também pode ser
reaproveitada (`MercadoPago__PublicKey`), mas **somente quando o Access Token também foi
reaproveitado**: nesse caso token e chave são da mesma aplicação por construção. Com um
`SandboxAccessToken` dedicado, a chave precisa ser a dedicada, porque o Payment Brick no navegador
precisa da chave do mesmo ambiente do token e o prefixo `APP_USR` não distingue teste de produção;
sem ela o deploy para e pede `MercadoPago__SandboxPublicKey`. O backend continua fail-closed: nunca
cai no token de produção quando `SandboxEnabled` está ligado.

A validade do PIX da assinatura é o parâmetro de negócio
`Payment.MercadoPagoPixExpirationMinutes` (dashboard → Configurações → Pagamentos), editável sem
deploy: `0` = não envia (o gateway mantém o padrão de 24 h); entre `30` e `43200` (30 dias). O
adapter lê o parâmetro **a cada cobrança** e usa `MercadoPago:PixExpirationMinutes` apenas como
fallback quando a leitura falha. O seeder cria a linha em bancos existentes a partir da variável de
ambiente, sem nunca sobrescrever um valor já ajustado no dashboard. O cache de parâmetros é por
processo e revalidado a cada 60 s, então um PUT no dashboard vale nos dois containers de API em até
um minuto.

O valor resolvido vai em `transactions.payments[].expiration_time` como duração ISO 8601
(`PT30M`, `PT1H30M`, `PT24H`) e o **mesmo** valor vira o fallback local de `ExpiresAtUtc` quando o
gateway não devolve `date_of_expiration`. A faixa aceita pela Orders API é de 30 minutos a 30 dias:
valores fora dela são limitados à borda mais próxima com aviso no log, jamais recusados — uma
configuração mal digitada não pode impedir o pagamento. A validação do PUT recusa 1–29 com a
mensagem "Use 0 para o padrão do gateway (24 h) ou um valor entre 30 e 43200 minutos."

Sem `AccessToken` o adapter **não simula**: com `AllowSimulation=false` a cobrança falha de forma
explícita em vez de devolver um pagamento falso. O webhook nunca devolve valores de configuração.

O corpo é encaminhado a `ProcessMercadoPagoWebhookCommand` → `PaymentWebhookService`, que tenta
primeiro a cobrança da assinatura: localiza a carga por `GatewayPaymentId` e, quando o pagamento
ainda não está vinculado, pelo `external_reference` (o id da cobrança), reconciliando via
`SubscriptionPaymentReconciler`. Sem carga correspondente, segue o caminho de pagamento de pedido.

**Orders × Payments:** a assinatura da loja é criada e consultada pela **Orders API**
(`POST/GET /v1/orders`), cujos ids são alfanuméricos (`ORD…`); pagamentos de pedido continuam na API
legada (`GET /v1/payments/{id}`), com ids numéricos. O roteamento é DB-first — `GatewayPaymentId`
da carga, depois `Payments.GatewayTransactionId` — e só cai no formato do id (só dígitos = legado)
quando nenhum dos dois encontra um dono. Assim, um id que não pertence a pedido nenhum mas é
alfanumérico é lido como order.

Uma order **sem vínculo** é lida primeiro no **ambiente de teste** (quando `SandboxEnabled` e
`SandboxAccessToken` estão configurados) e cai no de produção quando o teste responde `404`: cada
ambiente do Mercado Pago não conhece o id do outro, e é assim que a order de teste cuja resposta de
criação se perdeu ainda é encontrada. Sem o token de teste a tentativa é pulada — é apenas leitura,
e transformá-la em erro faria o Mercado Pago reenviar a mesma entrega para sempre.

A falha de leitura é classificada por caminho, para que a entrega não vire reentrega infinita:

- **Order** (`GET /v1/orders/{id}`): `404` é registrado em `PaymentWebhookEvents` + auditoria
  (`MercadoPagoWebhookPaymentNotFound`) e respondido com **200**; `401/403/5xx` propagam. O evento
  também cobre a order existente e legível que não casa com pedido nem cobrança de assinatura.
  Exceção: quando a order já está vinculada a uma cobrança (`GatewayPaymentId = ORD…`), o `404`
  **propaga** (500, reentrega) para não descartar a confirmação de um pagamento real que o gateway
  ainda não replica — só o caminho sem vínculo encerra o `404` como terminal.
- **Payment legado** (`GET /v1/payments/{id}`): a aplicação do Mercado Pago do urbeat é registrada
  para a Orders API, então o endpoint legado recusa os ids numéricos com `401/403`
  (`Unauthorized use of live credentials`) de forma determinística. Esses dois status são
  tratados como terminais: o evento é gravado com a chave `{id}:unreadable` e a auditoria
  `MercadoPagoWebhookPaymentUnreadable`, e a entrega responde **200** (idempotente em replay).
  `404`, `5xx` e falha de rede continuam propagando, porque são transitórios.
  Cobranças legadas pendentes nesse estado não têm reconciliação posterior: confira o PIX/payment
  no painel do Mercado Pago antes de orientar o lojista a pagar de novo.
Eventos de assinatura são deduplicados por `mp-sub:{paymentId}:{status}:{statusDetail}`; uma
divergência de valor usa a chave própria `mp-sub:{paymentId}:{status}:{statusDetail}:amount_mismatch`,
de modo que ela nunca consome o evento de status legítimo do mesmo pagamento.

Um pagamento que chega para uma cobrança **cancelada** (ciclo substituído por um upgrade) é
consumido e registrado em auditoria (`SubscriptionCancelledChargePaymentIgnored`), mas nunca reabre a
cobrança: o ciclo novo já cobra o plano superior e quitar o antigo faria o lojista pagar o ciclo em
duplicidade. Quando o pagamento está **aprovado**, além da auditoria o evento gera um log de
**erro** com `paymentId`, id da cobrança, loja e valor — é dinheiro recebido sem quitação e exige
estorno manual no painel do Mercado Pago. A cobrança permanece `Cancelled`;
`POST …/charges/{chargeId}/verify` e `pix/cancel` não a movem.

**Concorrência:** se outra execução (webhook irmão, resposta síncrona ou polling) alterar a cobrança
entre a leitura e a gravação, a entrega é repetida uma vez com o estado relido. Se a repetição também
perder a corrida, a rota responde **500** de propósito em vez de 200: o Mercado Pago só reentrega em
falha, e não há job que reconculie a cobrança — responder 200 descartaria a confirmação do pagamento
e o PIX vencido liberaria uma nova cobrança. Replay concorrente do mesmo evento (violação de
unicidade em `EventKey`/`GatewayPaymentId`/`IdempotencyKey`/`GatewayChargeId`) continua 200 idempotente.


### POST `/api/webhooks/asaas`
Recebe notificações de assinatura do Asaas. Valida o header `asaas-access-token` contra o token
configurado **antes** de ler o corpo.

**Request:** raw JSON body + header `asaas-access-token: <token>`
**Response 200:** `{ "received": true }`
**Response 401:** header ausente ou diferente do token configurado, ou integração sem token
configurado (`AsaasWebhookOptions.Token` vazio) — nesse caso todos os POSTs são recusados.

### GET `/api/webhooks/whatsapp`
Verifica a assinatura do webhook da Meta. Exige `hub.mode=subscribe`, `hub.verify_token`
igual ao token configurado e `hub.challenge` não vazio.

**Response 200:** o valor de `hub.challenge`, em `text/plain`.
**Response 403:** token, modo ou challenge inválidos. A resposta não revela o token esperado.

### POST `/api/webhooks/whatsapp`
Recebe eventos da WhatsApp Cloud API. O corpo bruto é validado com
`X-Hub-Signature-256` (HMAC-SHA256 usando o App Secret da Meta) antes de qualquer
desserialização. Eventos de mensagem e de status são persistidos de forma idempotente por
`(Provider, EventKey)` (`meta:message:{id}` e `meta:status:{id}:{status}`).

**Request:** raw JSON body + header `X-Hub-Signature-256: sha256=<hex>`
**Response 200:** `{ "received": true }` — também para reentregas duplicadas
**Response 400:** JSON inválido
**Response 401:** assinatura ausente/inválida ou integração sem App Secret configurado

Configuração (seção `WhatsApp`, via variáveis de ambiente `WhatsApp__*`):

| Chave | Variável de ambiente | Origem esperada |
|---|---|---|
| `WebhookEnabled` | `WhatsApp__WebhookEnabled` | `true` somente quando os quatro segredos do Vault estiverem resolvidos (padrão `false`) |
| `WebhookVerifyToken` | `WhatsApp__WebhookVerifyToken` | Vault `WhatsAppWebhooksToken` |
| `AppSecret` | `WhatsApp__AppSecret` | Vault `MetaChaveApp` |
| `WabaId` | `WhatsApp__WabaId` | Vault `MetaWhatsappWABA` |
| `AccessToken` | `WhatsApp__AccessToken` | Vault `MetaTokenWhatsapp` |
| `MetaAppId` | `WhatsApp__MetaAppId` | App ID público da Meta (não é segredo) |
| `ProfilePictureUrl` | `WhatsApp__ProfilePictureUrl` | URL HTTPS pública da logo institucional (padrão `https://urbeat.com.br/assets/images/urbeat-logo.jpg`) |
| `PhoneNumberId` | `WhatsApp__PhoneNumberId` | Phone Number ID da Cloud API |
| `GraphApiVersion` | `WhatsApp__GraphApiVersion` | versão da Graph API; padrão centralizado em `WhatsAppOptions.DefaultGraphApiVersion` (`v26.0`, versão suportada pela Meta) |

Os segredos só são obrigatórios quando `WhatsApp__WebhookEnabled=true`. Sem eles a API sobe
normalmente e os endpoints do webhook permanecem fechados: `GET` responde `403` e `POST` responde
`401`; o envio de mensagens responde `not_configured`. O script de deploy só grava valores que
resolveu do Vault, resolve os quatro nomes por display name quando `configs/secrets-map.json` não
tem OCID e marca `WhatsApp__WebhookEnabled=false` (com aviso) quando algum segredo falta — nunca
gera chaves vazias. Com `PhoneNumberId` configurado, eventos cujo `metadata.phone_number_id` é de
outro número são reconhecidos (`200`) e ignorados, sem persistência.

O envio de mensagens usa `IWhatsAppMessageSender` internamente e não existe endpoint público de
envio nesta etapa. Nenhum token é devolvido por DTOs, health checks ou logs.

#### Mensagens com logo da loja

`IWhatsAppMessageSender.SendImageMessageAsync` envia uma mensagem `type=image` com `image.link`
(URL HTTPS pública) e `image.caption` opcional. A URL é validada no servidor (HTTPS absoluto, sem
credenciais, sem localhost/loopback/rede privada) e nunca é registrada em log. O compositor
`IWhatsAppStoreMessageComposer.SendStoreLogoMessageAsync(storeLogoUrl, recipient, caption?)` é
**interno e ainda não está roteado por nenhum fluxo de negócio**: o webhook atual não resolve loja
nem responde automaticamente. Ele existe apenas como ponto reutilizável para quando um fluxo
(por exemplo, atendimento por loja) já tiver resolvido a loja e o destinatário; chamar o compositor
é responsabilidade desse fluxo futuro.

#### Foto do perfil do número

A foto do perfil é **global para o Phone Number ID** (não é por loja). `MetaAppId` é público e
necessário apenas para atualizar a foto; sem ele a operação responde `not_configured` e o startup
permanece válido. A operação é manual, idempotente e documentada na seção 9 (Administração), usando
a logo institucional configurada em `ProfilePictureUrl`.

O serviço `IWhatsAppBusinessProfileService` executa o fluxo Resumable Upload da Meta conforme a
documentação oficial: `POST /{AppId}/uploads` com `file_name`, `file_length`, `file_type` e o token
no parâmetro `access_token`; `POST /upload:{sessão}` com `Authorization: OAuth` e `file_offset: 0`;
e `POST /{PhoneNumberId}/whatsapp_business_profile` com `Authorization: Bearer`. O cliente HTTP do
fluxo tem o log de requests desativado para que a URL da sessão (que contém o token) nunca seja
registrada. A logo é baixada apenas de URL HTTPS pública configurada, com timeout, limite de 5 MB e
tipos `image/jpeg`/`image/png`. Não há execução automática em startup, webhook ou request, e
handle/token não são armazenados.

---

## 9. Administração

Todas as rotas exigem `[AdminOnly]`.

### GET `/api/admin/dashboard`
Ping de verificação.

**Response 200:**
```json
{ "area": "admin", "message": "Admin authorized." }
```

### POST `/api/admin/whatsapp/profile-picture`
Aplica a logo institucional configurada em `WhatsApp__ProfilePictureUrl` à foto do perfil do
Phone Number ID. Exige `WhatsApp__MetaAppId` (App ID público da Meta) e as credenciais de envio;
sem eles responde `not_configured`. A operação é idempotente, não roda em startup/webhook e não
armazena token nem handle.

**Request:** sem corpo
**Response 200:** `{ "success": true }`
**Response 503:** `{ "success": false, "errorCode": "not_configured" }`
**Response 502:** `{ "success": false, "errorCode": "<código-sanitizado>" }`

### GET `/api/admin/plans`
Lista paginada dos planos de assinatura. `page` começa em 1 e `pageSize` é limitado a 100
(padrão 20). A oferta pública (`GET /api/public/plans`) não usa esta resposta.

**Query:** `?page=1&pageSize=20`

**Response 200:** `PagedPlanResponseDto`
```json
{
  "page": 1,
  "pageSize": 20,
  "totalItems": 1,
  "totalPages": 1,
  "items": [
    {
      "id": "guid...",
      "name": "Plano Básico",
      "amount": 49.90,
      "monthlyAmount": 49.90,
      "annualAmount": 539.00,
      "annualDiscountPercent": 10,
      "monthlyEnabled": true,
      "annualEnabled": true,
      "description": "Ideal para pequenos negócios.",
      "isActive": true,
      "trialDays": 15,
      "benefits": ["Cardápio digital", "Pedidos no WhatsApp"],
      "level": 1
    }
  ]
}
```

### POST `/api/admin/plans`
Cria plano. **Request:** `CreatePlanRequestDto`

```json
{
  "name": "Plano Premium",
  "monthlyAmount": 99.90,
  "amount": 99.90,
  "description": "Taxa zero por pedido.",
  "isActive": true,
  "trialDays": 15,
  "benefits": ["Relatórios de vendas", "Usuários e permissões"],
  "monthlyEnabled": true,
  "annualEnabled": true,
  "annualDiscountPercent": 10,
  "level": 2
}
```

| Campo | Regra |
|---|---|
| `monthlyAmount` | preço mensal autoritativo; prevalece sobre `amount` |
| `amount` | campo legado (preço mensal); nunca sobrepõe `monthlyAmount` |
| `monthlyEnabled` | ausente assume `true` |
| `annualEnabled` | ausente assume `false` |
| `annualDiscountPercent` | ausente assume `0`; o valor anual é calculado pelo servidor |
| `trialDays` | ausente usa o padrão do sistema |
| `benefits` | ausente cria sem benefícios |
| `level` | nível administrativo; ausente assume `0` (maior = superior) |

**Response 201:** `PlanResponseDto`

### PUT `/api/admin/plans/{planId}`
Atualiza plano. **Request:** `UpdatePlanRequestDto`

Mesmos campos de `CreatePlanRequestDto`, com semântica de preservação: campo omitido mantém o
valor atual (`monthlyAmount`, `trialDays`, `benefits`, `monthlyEnabled`, `annualEnabled`,
`annualDiscountPercent`, `level`); lista `benefits` vazia remove os benefícios.
**Response 200:** `PlanResponseDto`

**Reprecificação dos contratos.** O preço do plano é a autoridade: a mesma requisição aplica o
novo `monthlyAmount`, `annualDiscountPercent` e `name` a todos os contratos vigentes do plano
(`SellerSubscription.EndDateUtc == null`), para cima ou para baixo. O contrato passa a valer o
valor calculado pelo servidor para a periodicidade dele — mensal ou o total anual recalculado
(`monthlyAmount × 12 × (100 − annualDiscountPercent) / 100`) — e as cobranças abertas do ciclo
(`SellerSubscriptionCharge.Status == AwaitingGateway` e `GatewayPaymentId == null`) também são
reajustadas, mantendo o mesmo `chargeId`. Cada contrato reajustado gera um registro em
`SellerSubscriptionChanges` com `reason = "PlanPriceUpdate"` quando há ator autenticado.

Não são tocados:

- cobranças com objeto no gateway (`GatewayPaymentId` preenchido, em qualquer status) ou já
  encerradas (`Pending` com pagamento, `Paid`, `Failed`, `Cancelled`) — reajustá-las faria a
  confirmação do webhook divergir do valor cobrado;
- o histórico `SellerSubscriptionChargeHistories`;
- contratos encerrados (`EndDateUtc` preenchido) e assinaturas sem vínculo com o plano;
- contratos de uma periodicidade que a edição desabilitou: eles mantêm o valor anterior e são
  contabilizados como ignorados na descrição da auditoria (a edição não falha por isso).

Toda edição grava `AuditLog` com `event = "PlanPriceUpdated"`, `entity = "Plan"` e uma descrição
pt-BR com os valores mensal/anual anterior e novo e as contagens de contratos e cobranças
reajustados e ignorados. Duas edições concorrentes do mesmo plano são serializadas por advisory
lock (`plan-pricing:{planId}`); se um webhook mudar uma cobrança entre a leitura e a gravação, a
transação é refeita uma única vez com o estado relido.

### PATCH `/api/admin/plans/{planId}/status`
Ativa/desativa plano.

**Request:**
```json
{ "isActive": false }
```
**Response 200:** `PlanResponseDto` · **404** se o plano não existir.

### GET `/api/admin/plans/{planId}/gateway-configuration`
Configuração de gateway de cobrança do plano. **Nunca** retorna segredos: apenas indica se um
segredo já está configurado.

**Response 200:** `GatewayConfigurationResponseDto`
```json
{
  "id": "guid...",
  "planId": "guid...",
  "provider": "Asaas",
  "environment": "Sandbox",
  "apiBaseUrl": "https://sandbox.asaas.com/api/v3",
  "webhookUrl": "https://api.urbeat.com.br/api/webhooks/asaas",
  "hasApiKey": true,
  "hasWebhookSecret": true,
  "isEnabled": false,
  "updatedAtUtc": "2026-05-27T12:00:00Z"
}
```

### PUT `/api/admin/plans/{planId}/gateway-configuration`
**Request:** `UpdateGatewayConfigurationRequestDto`

```json
{
  "provider": "Asaas",
  "environment": "Sandbox",
  "apiBaseUrl": "https://sandbox.asaas.com/api/v3",
  "webhookUrl": "https://api.urbeat.com.br/api/webhooks/asaas",
  "apiKeySecretReference": "urbeat/asaas/api-key",
  "webhookSecretReference": "urbeat/asaas/webhook-secret",
  "isEnabled": false
}
```
`apiKeySecretReference` e `webhookSecretReference` são referências ao segredo no Vault, não o
segredo. Ausente preserva a referência atual; string vazia remove. **Response 200:**
`GatewayConfigurationResponseDto`; **400** validação; **404** plano inexistente.

### GET `/api/admin/billing/settings`
Lê, em uma única chamada, os três parâmetros globais da régua de cobrança da assinatura usados
pelo cartão **Parâmetros de Cobrança e Tolerância** da tela de Planos. A tela não precisa mais
consultar chave por chave.

**Response 200:** `SubscriptionBillingSettingsDto`
```json
{
  "warningDays": [10, 5, 2, 1],
  "graceDays": 5,
  "defaultChannel": "Both"
}
```

- `warningDays`: dias antes do vencimento em que o lojista é avisado (`1..365`), distintos e em ordem decrescente. Vem de `Subscription.WarningDays`.
- `graceDays`: dias de tolerância após o vencimento antes do bloqueio (`0..30`). Vem de `Subscription.GraceDays`.
- `defaultChannel`: `InApp`, `Email` ou `Both`, serializado pelo nome. Vem de `Subscription.DefaultChannel`.

Sem configuração persistida, a resposta cai nos padrões do produto (`[10,5,2,1]`, `5`, `Both`).

### PUT `/api/admin/billing/settings`
Grava os três parâmetros de uma vez. O servidor normaliza antes de persistir: `warningDays` vira
CSV decrescente e distinto (valores fora de `1..365` são descartados; lista vazia volta ao padrão
`[10,5,2,1]`), `graceDays` é limitado a `0..30` e um canal desconhecido volta a `Both`. A resposta
ecoa o valor canônico gravado.

**Request:**
```json
{
  "warningDays": [10, 5, 2, 1],
  "graceDays": 5,
  "defaultChannel": "Both"
}
```

- **400** quando `warningDays` está vazio, fora de `1..365`, repetido, ou `graceDays` está fora de
  `0..30`, ou `defaultChannel` não é `InApp`/`Email`/`Both`.
- **200** com `SubscriptionBillingSettingsDto` canônico; o cache de `SystemParameterService` é
  recarregado na mesma requisição.
- A alteração é registrada em `AuditLogs` (`SubscriptionBillingSettingsUpdated`, sem copiar valores
  secretos) com usuário e IP do administrador.

### GET `/api/admin/announcements`
Histórico das campanhas de comunicado enviadas pelo botão **Enviar Comunicado / Suporte**. Policy
`AdminOnly`. Ordenado do mais recente para o mais antigo.

**Response 200:** `PlatformAnnouncementResponseDto[]`
```json
[
  {
    "id": "0199c0de-...",
    "title": "Manutenção programada",
    "message": "No domingo, entre 2h e 4h, o painel ficará fora do ar para atualização.",
    "channel": 3,
    "audience": 1,
    "targetSellerUserId": null,
    "createdByUserId": "0199b0a1-...",
    "recipientCount": 42,
    "createdAtUtc": "2026-12-10T11:00:00Z"
  }
]
```

### POST `/api/admin/announcements`
Cria e **entrega na mesma requisição** um comunicado aos lojistas. Policy `AdminOnly`.

**Request:** `CreatePlatformAnnouncementRequest`
```json
{
  "title": "Manutenção programada",
  "message": "No domingo, entre 2h e 4h, o painel ficará fora do ar para atualização.",
  "channel": 3,
  "audience": 1,
  "targetSellerUserId": null
}
```

- `channel` (`NotificationChannel`): **número** — `1` (`InApp`) só grava no sininho, `2` (`Email`)
  só enfileira e-mail, `3` (`Both`) faz as duas coisas. Padrão `3`. O `WebApi` não registra
  conversor global de enums, então string aqui resulta em **400**.
- `audience` (`AnnouncementAudience`): **número** — `1` (`AllSellers`) alcança o dono de cada loja
  cadastrada (`Stores.OwnerUserId`, sem repetição); `2` (`SpecificSeller`) exige
  `targetSellerUserId`.
- `targetSellerUserId` é obrigatório quando `audience` é `2`. É o **id do usuário
  lojista** (o mesmo `sub` do JWT), não o id da loja.

Cada destinatário do canal `InApp`/`Both` recebe uma linha em `SellerInboxItems` com
`OccurrenceKey = "announcement:{announcementId}:{recipientUserId}"` — a reentrega não duplica — e um
push ao vivo pelo hub `/hubs/seller-notifications` no evento **`ReceiveSellerInboxItem`**
(`{ id, kind, channel, title, message, linkUrl, isRead, createdAtUtc }`). O e-mail sai por job do
Hangfire na fila `communications`; o carimbo `EmailSentAtUtc` fica no item do sininho, então
campanha só-e-mail não reescreve histórico no sininho.

**Response 201:** `PlatformAnnouncementResponseDto` da campanha criada, em `Location` apontando para
`GET /api/admin/announcements`.

**Erros:**
- **400** quando `title` está vazio ou passa de 120 caracteres, `message` está vazio ou passa de
  2000, `channel`/`audience` fora do enum, ou `audience = 2` sem
  `targetSellerUserId`. Corpo no formato `ValidationProblemDetails`.
- **404** com `{ "error": "Lojista não encontrado.", "code": "seller_not_found" }` quando o
  `targetSellerUserId` não é dono de nenhuma loja — nada é entregue.
- **401** sem sessão; **403** para usuário sem papel Admin.

A criação é auditada em `AuditLogs` (`PlatformAnnouncementCreated`) com público, canal e contagem de
destinatários; a falha de auditoria é registrada em log e não desfaz uma campanha já entregue.

### POST `/api/admin/subscriptions/status`
Insere/atualiza status de assinatura manualmente.

### POST `/api/admin/subscriptions/notifications/process`
Processa notificações de assinatura em lote.

### GET `/api/admin/system-parameters/business`
Lista **somente** os parâmetros de negócio editáveis na tela Configurações da plataforma.

O catálogo é fechado no servidor (`BusinessSystemParameterCatalog`) e contém apenas:

`Customer.MaxAddresses`, `Order.DefaultPageSize`, `Order.MaxPageSize`, `Notification.MaxReturned`,
`Store.DefaultDeliveryFee`, `Store.DefaultMinimumOrderValue`, `Subscription.DueSoonDays`,
`Subscription.DefaultBillingCycleDays`, `Subscription.BillingType`, `Subscription.Cycle`,
`Subscription.Description`, `Subscription.WarningDays`, `Subscription.GraceDays`,
`Subscription.DefaultChannel`, `Payment.MercadoPagoPixExpirationMinutes`.

Os três parâmetros da régua (`Subscription.WarningDays`, `Subscription.GraceDays`,
`Subscription.DefaultChannel`) são os mesmos expostos pelo cartão **Parâmetros de Cobrança e
Tolerância**; edite-os por `GET`/`PUT /api/admin/billing/settings`, que normaliza os valores de uma
vez. Valores aceitos: `WarningDays` em CSV de dias `1..365` (ex.: `10,5,2,1`), `GraceDays` inteiro
`0..30` e `DefaultChannel` em `InApp`, `Email` ou `Both`.

Os parâmetros legados `Order.CodePrefix`, `Order.CodeLength`, `Order.CodeChars` e
`Order.CodeMaxAttempts` permanecem no banco por compatibilidade, mas não são editáveis nem usados
para gerar os novos códigos sequenciais por loja.

Parâmetros técnicos, de infraestrutura, segurança ou integração (`Security`/`Jwt`, SMTP/e-mail,
`Url`, `Http`, `Upload`, `Payment`/gateways, `Hangfire`, `Cors`, `Cookie`) **não** são retornados
por esta rota. Eles permanecem no banco e disponíveis ao `SystemParameterService` interno.

`Payment.MercadoPagoPixExpirationMinutes` é a **exceção deliberada** à regra de Payment: é uma
regra operacional do negócio (quanto tempo o lojista tem para pagar o PIX da assinatura) e precisa
ser ajustável sem deploy. `display: integer`, `unit: min`, faixa `0..43200`. Aceita `0` (não
enviar) ou `30..43200`; `1..29` é recusado com mensagem específica porque o gateway rejeitaria o
pagamento inteiro abaixo de 30 minutos.

**Response 200:**
```json
[
  {
    "id": "guid...",
    "key": "Store.DefaultDeliveryFee",
    "value": "19.90",
    "type": "Decimal",
    "group": "Business",
    "description": "Taxa de entrega padrão",
    "createdAtUtc": "2026-01-01T00:00:00Z",
    "updatedAtUtc": null,
    "maxLength": 18,
    "display": "currency",
    "unit": null,
    "minValue": 0,
    "maxValue": 1000000,
    "isReadOnly": false,
    "requiresConfirmation": false,
    "isSecret": false
  }
]
```

Valores de `display`: `text`, `multiline`, `integer`, `decimal`, `currency`, `percentage`, `url`, `email`, `cron`, `boolean`, `json`, `secret`.

### GET `/api/admin/system-parameters/business/{key}`
Obtém um parâmetro de negócio por chave (mesmo shape acima). **404** quando a chave não existe
**ou** não pertence ao catálogo de negócio.

### PUT `/api/admin/system-parameters/business/{key}`
Atualiza o valor canônico de um parâmetro de negócio. A chave não pode ser alterada nem criada
por esta rota.

**Request:**
```json
{ "value": "19.90", "confirmRestrictedChange": false }
```

- Chave fora do catálogo de negócio retorna **404** (`Parameter '<key>' is not available in the business settings.`) e não altera o banco, mesmo que a chave exista como parâmetro técnico.
- Decimais usam ponto como separador (`19.90`); valores como `R$ 19,90` retornam **400**.
- Booleanos aceitam `true`/`false`/`1`/`0` e são persistidos como `true`/`false`.
- `maxLength`, `minValue`, `maxValue`, URL/e-mail e padrões são validados no servidor.
- Parâmetros `requiresConfirmation` exigem `confirmRestrictedChange: true`; sem isso retornam **400** com a extensão `requiresConfirmation`.
- Parâmetros `isReadOnly`/segredos retornam **400**.
- `Payment.MercadoPagoPixExpirationMinutes` aceita `0` ou `30..43200`; `1..29` retorna **400** com "Use 0 para o padrão do gateway (24 h) ou um valor entre 30 e 43200 minutos.".
- Após salvar, o cache de `SystemParameterService` é atualizado no processo que atendeu o PUT e revalidado nos demais em até 60 s; a alteração é registrada em `AuditLogs` (`SystemParameterUpdated`, sem copiar o valor).

### Rotas internas de parâmetros do sistema (fora da tela de negócio)

Estas rotas existem para operação interna e não são consumidas pela tela Configurações:

- `GET /api/admin/system-parameters` — lista todos os parâmetros, incluindo técnicos.
- `GET /api/admin/system-parameters/{key}` — obtém qualquer parâmetro; **404** quando não existe.
- `PUT /api/admin/system-parameters/{key}` — atualiza qualquer parâmetro com as mesmas validações.
- `DELETE /api/admin/system-parameters/{key}` — exclui parâmetro; **204**.
- `POST /api/admin/system-parameters/reload` — recarrega o cache do banco; **204**.

---

### Administradores da plataforma

Todas as rotas de gestão exigem role `Admin` (política `AdminOnly`). `404` significa id inexistente
ou identidade sem a role `Admin`; `409` devolve `{ "code", "message" }` com código estável. Nenhuma
resposta contém token, hash, senha ou `securityStamp`.

#### GET `/api/admin/administrators`
Listagem paginada e filtrável. `status`: `all` (padrão), `active`, `blocked`, `invited`;
`search` (até 120 caracteres, case-insensitive em e-mail); `page` 1-based e `pageSize` (padrão 20,
máximo 100), normalizados quando fora da faixa.

**Response 200:**
```json
{
  "page": 1,
  "pageSize": 20,
  "totalItems": 2,
  "totalPages": 1,
  "items": [
    {
      "id": "guid...",
      "email": "admin@urbeat.local",
      "status": "Active",
      "isEmailConfirmed": true,
      "isBlocked": false,
      "isCurrentUser": true,
      "isLastActiveAdmin": true,
      "createdAtUtc": "2026-01-10T12:00:00Z",
      "invitation": null
    },
    {
      "id": "guid...",
      "email": "novo.admin@exemplo.com",
      "status": "Invited",
      "isEmailConfirmed": false,
      "isBlocked": false,
      "isCurrentUser": false,
      "isLastActiveAdmin": false,
      "createdAtUtc": "2026-11-13T14:20:00Z",
      "invitation": {
        "id": "guid...",
        "purpose": "AccountInvitation",
        "state": "Pending",
        "expiresAtUtc": "2026-11-14T14:20:00Z",
        "emailSentAtUtc": null,
        "createdAtUtc": "2026-11-13T14:20:00Z"
      }
    }
  ]
}
```
`status`: `Active`, `Blocked`, `Invited`. `invitation.state`: `Pending`, `Sending`, `Expired`,
`Accepted`, `Revoked`, `Superseded`. `isCurrentUser` e `isLastActiveAdmin` são apenas dicas de UI.

#### POST `/api/admin/administrators`
Cria a identidade **sem senha**, atribui a role `Admin` e envia um convite de uso único (24 h).
Rate limit: bucket `email-resend`.

**Request:**
```json
{ "email": "novo.admin@exemplo.com" }
```

**Response 201:**
```json
{
  "administratorId": "guid...",
  "email": "novo.admin@exemplo.com",
  "status": "Invited",
  "invitation": {
    "id": "guid...",
    "purpose": "AccountInvitation",
    "state": "Pending",
    "expiresAtUtc": "2026-11-14T14:20:00Z",
    "emailSentAtUtc": null,
    "createdAtUtc": "2026-11-13T14:20:00Z"
  },
  "emailQueued": true,
  "emailDeliveryPending": true
}
```
`emailQueued` diz se o job de envio foi aceito pela fila; `emailDeliveryPending` é `true` enquanto
`invitation.emailSentAtUtc` for `null`. O convite é durável mesmo com o enqueue falhando: a
invitação fica pendente e pode ser reenviada — a UI deve avisar, não afirmar que o e-mail saiu.

Erros: `400` e-mail inválido, `409 EMAIL_ALREADY_IN_USE`, `429`.

#### PUT `/api/admin/administrators/{id}/email`
Altera o e-mail. Endereço igual ao atual é idempotente. Para conta `Invited`, reemite o convite; para
`Active`/`Blocked`, aplica imediatamente, revoga todas as sessões e rotaciona o security stamp.

**Request:** `{ "email": "novo.endereco@exemplo.com" }` · **Response 200:** item da listagem.

Erros: `400`, `404 ADMIN_NOT_FOUND`, `409 EMAIL_ALREADY_IN_USE`, `429`.

#### POST `/api/admin/administrators/{id}/invitation/resend`
Reenvia o convite sem invalidar um link pendente já entregue; um link expirado é substituído por um
novo. **202 Accepted**:
```json
{ "invitationId": "guid...", "expiresAtUtc": "2026-11-14T14:20:00Z", "emailDeliveryPending": true, "emailQueued": true }
```
Erros: `404`, `409 INVITATION_NOT_PENDING`, `429`.

#### DELETE `/api/admin/administrators/{id}/invitation`
`204`. Revoga o link e, se a conta nunca foi ativada, exclui a identidade pendente.
Erros: `404`, `409 ADMIN_NOT_ACTIVE` (conta ativada) ou `409 INVITATION_NOT_PENDING`.

#### POST `/api/admin/administrators/{id}/password-reset`
Emite um link de redefinição (60 min), reutiliza um pedido pendente e revoga todas as sessões do
alvo. **202** com o mesmo shape do reenvio. Erros: `404`, `409 ADMIN_NOT_ACTIVE` (convite pendente).

#### POST `/api/admin/administrators/{id}/block`
**Request opcional:** `{ "reason": "Desligamento do colaborador" }` (máx. 200, usado só na auditoria).
**200** com o item (`isBlocked: true`). Erros: `400 SELF_ACTION_NOT_ALLOWED`,
`404 ADMIN_NOT_FOUND`, `409 LAST_ACTIVE_ADMIN`, `409 ADMIN_ALREADY_BLOCKED`,
`409 ADMIN_NOT_ACTIVE`.

#### POST `/api/admin/administrators/{id}/unblock`
**200** com o item. Limpa também o lockout automático do Identity e não restaura sessões.
Erros: `404`, `409 ADMIN_NOT_BLOCKED`.

#### DELETE `/api/admin/administrators/{id}?reason=...`
`204`. Conta pendente é excluída; conta ativada perde apenas a role `Admin` (identidade, roles de
lojista/cliente e dados são preservados) e tem as sessões revogadas.
Erros: `400 SELF_ACTION_NOT_ALLOWED`, `404`, `409 LAST_ACTIVE_ADMIN`.

#### POST `/api/auth/admin-account/invitation/validate`
Rota pública, rate limit `password-recovery`. Token sempre no corpo, nunca em path/query. Resposta
é sempre `200` para não se tornar oráculo de existência.
```json
{ "token": "<token-opaco>" }
```
```json
{ "valid": true, "purpose": "AccountInvitation", "emailMasked": "n***@exemplo.com", "expiresAtUtc": "2026-11-14T14:20:00Z" }
```
Inválido/expirado/consumido/revogado/substituído: `{ "valid": false, "message": "..." }`.

#### POST `/api/auth/admin-account/invitation/accept`
```json
{ "token": "<token-opaco>", "newPassword": "...", "confirmPassword": "..." }
```
**200:** `{ "succeeded": true, "purpose": "AccountInvitation", "message": "Conta ativada. Entre com sua nova senha." }`.
Define a senha, confirma o e-mail, limpa o lockout e consome o link.
Erros: `400 WEAK_PASSWORD`, `400 INVALID_OR_EXPIRED_TOKEN`, `409 TOKEN_ALREADY_USED`, `429`.

#### POST `/api/auth/admin-account/password-reset/validate`
Mesmo shape de `invitation/validate`, com `purpose = "PasswordReset"`.

#### POST `/api/auth/admin-account/password-reset/confirm`
Mesmo shape de `invitation/accept`. Aplica a senha, revoga sessões e **não** desbloqueia uma conta
bloqueada. Mensagem de sucesso: `"Senha atualizada. Entre com a nova senha."`.

Login de administrador bloqueado responde **423 Locked** com `code = "ADMIN_BLOCKED"`.

### Lojas administrativas e contexto de acesso

Feature exclusiva do dashboard administrativo (`AdminOnly`). O contexto é uma delegação explícita
por loja: o ator continua sendo o administrador (claim preservado), o token opaco só existe em
memória/`sessionStorage` da aba e nunca é emitido um token de lojista.

Respostas usam `Cache-Control: no-store` e `Pragma: no-cache`.

#### GET `/api/admin/stores`
Paginação 1-based (`page` padrão 1, `pageSize` padrão 20, máximo 100). Valores fora da faixa são
normalizados (não geram `400`).

| Query | Valores |
| --- | --- |
| `search` | até 120 caracteres; case-insensitive em nome, slug, e-mail e nome do proprietário |
| `status` | `all`, `onboarding`, `active`, `suspended` |
| `publication` | `all`, `published`, `draft` |
| `openState` | `all`, `open`, `closed` |
| `subscription` | `all`, `active`, `overdue`, `blocked`, `none` |
| `sort` | `name`, `name_desc`, `created`, `created_desc`, `updated`, `updated_desc` |

**200:**
```json
{
  "page": 1,
  "pageSize": 20,
  "totalItems": 1,
  "totalPages": 1,
  "items": [
    {
      "id": "guid...",
      "name": "Pizza Hunter",
      "slug": "pizza-hunter",
      "logoUrl": null,
      "owner": { "userId": "guid...", "email": "maria@exemplo.com", "name": "Maria Souza" },
      "status": "Onboarding",
      "isPublished": false,
      "isOpen": false,
      "isSubscriptionBlocked": false,
      "subscription": { "status": "None", "planName": null, "nextDueDateUtc": null },
      "createdAtUtc": "2026-11-10T13:00:00Z",
      "updatedAtUtc": "2026-11-12T18:40:00Z"
    }
  ]
}
```
`status`: `Onboarding` (`!IsSubscriptionBlocked && !IsPublished`), `Active`
(`!IsSubscriptionBlocked && IsPublished`) ou `Suspended` (`IsSubscriptionBlocked`).
A listagem **não** devolve `Document`, `PixKey`, telefone, endereço, taxas ou horários.

#### POST `/api/admin/stores/{storeId}/access-context`
Abre um contexto de 30 minutos (absoluto, sem renovação). Corpo opcional:
`{ "reason": "Chamado de suporte #4821" }` (máx. 200, usado só em auditoria). Rate limit:
bucket `admin-store-context` (30 req/min por administrador). O limite de contextos ativos é
serializado por administrador (gate em processo e advisory lock transacional no PostgreSQL).

**201:**
```json
{
  "contextId": "guid...",
  "adminUserId": "guid...",
  "storeId": "guid...",
  "storeName": "Pizza Hunter",
  "storeSlug": "pizza-hunter",
  "expiresAtUtc": "2026-11-16T18:30:00Z",
  "token": "<token-opaco-base64url>"
}
```
O `token` aparece **somente** nesta resposta. Erros: `404 STORE_NOT_FOUND`,
`409 STORE_OWNER_NOT_FOUND`, `403 ADMIN_STORE_CONTEXT_ADMIN_NOT_ALLOWED`, `429`.

#### GET `/api/admin/stores/{storeId}/access-context`
Exige o header `X-Admin-Store-Context`. Retorna os metadados (sem token). Usado no boot da aba e na
revalidação: `200` com `contextId`, `adminUserId`, `storeId`, `storeName`, `storeSlug`,
`expiresAtUtc`.

#### DELETE `/api/admin/stores/{storeId}/access-context`
Exige o header. `204 No Content`, idempotente para um contexto conhecido já encerrado. Revoga
apenas o contexto apresentado.

#### Header `X-Admin-Store-Context` (rotas de loja)
Processado somente nos prefixos `/api/stores/`, `/api/orders/`, `/api/neighborhoods/` e
`/api/subscriptions/` (este último por causa das leituras de assinatura delegadas). Sem JWT → `401`;
JWT sem role `Admin` → `403 ADMIN_STORE_CONTEXT_NOT_ALLOWED`; token inválido/revogado → `403
ADMIN_STORE_CONTEXT_INVALID`; TTL vencido → `403 ADMIN_STORE_CONTEXT_EXPIRED`; papel removido →
`403 ADMIN_STORE_CONTEXT_ADMIN_NOT_ALLOWED`; loja excluída → `403 ADMIN_STORE_CONTEXT_STORE_MISSING`
(quando a linha sobrevive ao cascade) ou `INVALID`; `storeId` de rota/query divergente → `403
ADMIN_STORE_CONTEXT_STORE_MISMATCH`; endpoint fora do escopo → `403 ADMIN_STORE_ACTION_NOT_ALLOWED`.

Rotas públicas (`[AllowAnonymous]`, storefront, checkout, health), `/api/auth/*` e `/api/admin/*` não
dependem do contexto.

#### Política `StoreAccess`
Sem contexto: exige role `Seller` (comportamento histórico). Com contexto: exige `Admin` e que o
`storeId` de rota/query (quando existir) seja o da loja do contexto. Controladores que seguem
`SellerOnly` continuam negando o administrador.

#### Ações não delegadas (permanecem `SellerOnly`)
Excluir loja, abrir/fechar loja (`PATCH status`), contratar/cancelar mensalidade, cadastrar loja,
criar bairro global/importar bairros, perfil/conta do lojista, entregadores, avaliações, clientes da
loja e gateway de pagamento.

#### Auditoria
`AdminStoreAccessGranted`, `AdminStoreAccessRevoked`, `AdminStoreAccessExpired`,
`AdminStoreAccessRejected`, `AdminStoreActionExecuted` e `AdminStoreActionDenied`. Linhas delegadas
gravam `UserId = administrador`, `ActorUserId`, `SubjectUserId = proprietário` e
`AdminStoreContextId`. O token nunca é gravado.

#### Desvios documentados
- Prefixo `/api/subscriptions/` incluído no middleware e no header do frontend: sem isso as leituras
  delegadas de assinatura cairiam no caminho `Seller` e retornariam `403`.
- `POST /api/auth/logout` revoga também os contextos administrativos do usuário (sem alterar o
  contrato `204`).
- A exclusão da loja usa FK `Cascade`: a linha do contexto desaparece com a loja e a próxima
  requisição é negada como `ADMIN_STORE_CONTEXT_INVALID` (fail-closed). O código
  `ADMIN_STORE_CONTEXT_STORE_MISSING` permanece para linhas cujo `StoreId` não resolve.
- O interceptor de auditoria preserva `SubjectUserId`/`AdminStoreContextId` já preenchidos
  explicitamente pela operação, em vez de sobrescrevê-los.

---

## 10. Cliente

Todas as rotas exigem `[CustomerOnly]`.

### GET `/api/customer/home`
Ping de verificação.

```json
{ "area": "customer", "message": "Customer authorized." }
```

### GET `/api/customer/me`
Perfil do cliente autenticado.

**Response 200:**
```json
{
  "fullName": "Maria Silva",
  "email": "maria@exemplo.com",
  "phoneNumber": "+5511999999999",
  "primaryAddressId": "guid..."
}
```
`fullName` vem do claim `FullName`; sem o claim, cai para o e-mail. `primaryAddressId` é o endereço
marcado como principal mais recente, ou `null`.

### PUT `/api/customer/me`
Atualiza nome, e-mail e telefone. **Request:** `UpdateCustomerProfileRequestDto`

```json
{
  "fullName": "Maria Silva",
  "email": "maria@exemplo.com",
  "phoneNumber": "+5511999999999"
}
```
E-mail, username e telefone são gravados juntos numa única transação relacional, junto com o claim
`FullName`. **Response 200** com o perfil atualizado.

Erros: `400` validação; `409` `{ "error": "Este e-mail já está em uso." }`.

---

## 11. Endereços do Cliente

Todas as rotas exigem `[CustomerOnly]`.

### GET `/api/customer/addresses`
Lista endereços do cliente.

**Response 200:**
```json
[
  {
    "id": "guid...",
    "cep": "01304001",
    "street": "Rua Augusta",
    "number": "1500",
    "neighborhood": "Consolação",
    "city": "São Paulo",
    "state": "SP",
    "complement": "Apto 42",
    "reference": null,
    "isPrimary": true,
    "latitude": null,
    "longitude": null
  }
]
```

### POST `/api/customer/addresses`
Cria novo endereço (máx. 3).

**Request:**
```json
{
  "cep": "01304001",
  "number": "1500",
  "street": "Rua Augusta",
  "neighborhood": "Consolação",
  "city": "São Paulo",
  "state": "SP",
  "complement": "Apto 42",
  "reference": null,
  "isPrimary": true,
  "latitude": null,
  "longitude": null
}
```
**Response 201:** `CustomerAddressResponseDto`

### PUT `/api/customer/addresses/{addressId}`
Atualiza endereço. **Request:** `UpsertCustomerAddressRequestDto`. **Response 200.**

### DELETE `/api/customer/addresses/{addressId}`
Exclui endereço. **Response:** 204 No Content

---

## 12. Notificações do Cliente

### GET `/api/customer/notifications`
**`[CustomerOnly]`** — Lista notificações.

### PATCH `/api/customer/notifications/{notificationId}/read`
**`[CustomerOnly]`** — Marca como lida. **Response:** 204

---

## 13. Vendedor

Todas as rotas exigem `[SellerOnly]`.

### GET `/api/seller/panel`
Ping de verificação.

```json
{ "area": "seller", "message": "Seller authorized." }
```

### GET `/api/seller/profile`
Perfil do vendedor autenticado.

**Response 200:**
```json
{
  "fullName": "João Souza",
  "document": "12345678901",
  "phoneNumber": "+5511988888888",
  "email": "joao@exemplo.com"
}
```
`document` vem do claim `Document`; `fullName` do claim `FullName`. **404** se o usuário do token não
existir mais.

### PUT `/api/seller/profile`
Atualiza o nome do vendedor. **Request:** `UpdateSellerProfileRequestDto`

```json
{ "fullName": "João Souza" }
```
**Response 200** com o perfil atualizado. **400** validação.

---

## 14. Notificações do Vendedor

Central de notificações do painel do lojista (o "sininho"). A lista une **duas tabelas de
origem** — `Notifications` (pedidos) e `SellerInboxItems` (avisos da régua de cobrança e
comunicados do administrador) — e o contador de não lidas soma as duas.

### GET `/api/seller/notifications`
**`[SellerOnly]`** — Lista as 50 notificações mais recentes das duas fontes em ordem cronológica
decrescente.

**Response 200:** `SellerNotificationsResponseDto`
```json
{
  "unreadCount": 3,
  "items": [
    {
      "id": "0199a1b2-...",
      "orderId": "00000000-0000-0000-0000-000000000000",
      "source": 1,
      "type": 11,
      "title": "Impressão automática parou",
      "message": "O celular \"Celular da cozinha\" parou de responder (sem contato desde 18/08 às 12:30). Os pedidos aceitos não estão saindo no papel. Confira o aparelho na tela de impressão.",
      "linkUrl": null,
      "isRead": false,
      "createdAtUtc": "2026-08-18T15:40:00Z"
    },
    {
      "id": "0199c0de-...",
      "orderId": null,
      "source": 2,
      "type": null,
      "title": "Sua fatura vence amanhã",
      "message": "Sua fatura de R$ 149,90 vence amanhã (11/12/2026). Pague hoje para evitar o bloqueio da loja.",
      "linkUrl": "/app/mensalidade",
      "isRead": false,
      "createdAtUtc": "2026-12-10T11:00:00Z"
    }
  ]
}
```

- `unreadCount` é **exato**: conta as duas tabelas inteiras, não apenas a página devolvida. O
  cliente esconde o badge do sininho quando é `0`.
- `source` (`SellerNotificationSource`, **número** como os demais enums do `WebApi`) diz de qual
  tabela o item veio e escolhe ícone/destino:

  | Valor | Nome | Origem |
  |---|---|---|
  | 1 | `Order` | `Notifications` — eventos de pedido |
  | 2 | `Billing` | `SellerInboxItems` — régua de cobrança da assinatura |
  | 3 | `Announcement` | `SellerInboxItems` — comunicado do administrador |

- `type` (enum `NotificationType`) só existe em itens `Order`; avisos de cobrança e comunicados
  vêm com `type: null`.
- `orderId` é `null` em avisos de cobrança, comunicados e no `PrintAgentOffline` zerado.
- `linkUrl` é o destino opcional ao abrir o item (por exemplo `/app/mensalidade`); `null` quando o
  item não leva a lugar nenhum.

**`type`** (enum `NotificationType`):

| Valor | Nome | Origem |
|---|---|---|
| 1 | `NewOrder` | Novo pedido aceito pela loja |
| 2 | `OrderReceived` | Pedido recebido |
| 3 | `OrderPreparing` | Pedido em preparo |
| 4 | `OrderReady` | Pedido pronto |
| 5 | `OrderOnDelivery` | Pedido saiu para entrega |
| 6 | `OrderDelivered` | Pedido entregue |
| 7 | `OrderCancelled` | Pedido cancelado |
| 8 | `SubscriptionDueSoon` | Assinatura perto do vencimento |
| 9 | `SubscriptionOverdue` | Assinatura vencida |
| 10 | `StoreBlockedBySubscription` | Loja bloqueada por assinatura |
| 11 | `PrintAgentOffline` | Celular pareado para impressão automática parou de responder |

`PrintAgentOffline` (11) vem com `orderId` zerado (`00000000-0000-0000-0000-000000000000`): o aviso é
sobre o canal de impressão, não sobre um pedido, então o painel não deve tentar abrir um cupom a
partir dele. É gerado por um job recorrente (`print-agent-offline-watch`, a cada 5 min, fila
`business`) quando o `lastSeenAtUtc` do `PrintAgentDevice` passa de 10 min para uma loja com
`autoPrint` ligado e `deliveryMode = "server-agent"`. Uma notificação por queda: quando o aparelho
volta a responder, a próxima queda gera uma nova. Também é publicado ao vivo pelo hub
`/hubs/seller-notifications` no evento `ReceiveSellerNotification`.

A régua de cobrança roda uma vez por dia (`seller-subscription-notifications`, `0 11 * * *` em UTC —
08:00 em `America/Sao_Paulo`, fila `business`) e grava um item por **marco** com
`OccurrenceKey` determinística, então o mesmo aviso nunca aparece duas vezes:

| Marco | Título | Quando |
|---|---|---|
| `…:d{N}` | "Sua fatura vence em {N} dias" | `NextDueDateUtc` cai em um dos `Subscription.WarningDays` |
| `…:d1` | "Sua fatura vence amanhã" | um dia antes do vencimento (aviso urgente) |
| `…:late:{dia}` | "Sua fatura está em atraso" | vencida, ainda dentro da tolerância; um por dia |
| `…:blocked` | "Sua loja foi bloqueada por falta de pagamento" | passou a tolerância de `Subscription.GraceDays` |

O canal segue `Subscription.DefaultChannel`: `InApp` só escreve no sininho, `Email` só manda
e-mail (sem item no sininho) e `Both` faz as duas coisas. Ao regravar chave ou ciclo a
`OccurrenceKey` muda, então a nova configuração já produz o aviso do próximo marco.

### PATCH `/api/seller/notifications/read-all`
**`[SellerOnly]`** — Marca **todas** as notificações do lojista como lidas, nas duas tabelas
(`IsRead = true`, `ReadAtUtc = agora`). **Response:** 204 (também quando não havia nenhuma).

### PATCH `/api/seller/notifications/{notificationId}/read`
**`[SellerOnly]`** — Marca uma notificação como lida; procura primeiro em `Notifications` e depois
em `SellerInboxItems`, sempre filtrando pelo destinatário do token. **Response:** 204; **404**
quando o id não existe ou pertence a outro lojista (não revela a existência da linha).

---

## 15. Busca de CEP e Logradouros

Rotas `[AllowAnonymous]`.

### GET `/api/address-lookup/cep/{cep}`
Busca endereço por CEP (ViaCEP).

**Exemplo:** `GET /api/address-lookup/cep/01304001`

**Response 200:**
```json
{
  "cep": "01304-001",
  "street": "Rua Augusta",
  "neighborhood": "Consolação",
  "city": "São Paulo",
  "state": "SP"
}
```

### GET `/api/address-lookup/streets`
Busca por prefixo de logradouro dentro de **um** município ou de uma UF. Varreduras nacionais em
texto livre são recusadas.

**Query:** `?cityId=guid&uf=SP&q=Augusta&limit=20`

| Parâmetro | Regra |
|---|---|
| `cityId` | GUID do município; ao menos um entre `cityId` e `uf` é obrigatório |
| `uf` | sigla da UF; usado quando não há `cityId` |
| `q` | prefixo do logradouro |
| `limit` | 1–50, padrão 20 (o servidor faz clamp) |

**Response 200:** lista de logradouros (CEP, nome, bairro, cidade, UF).
**Response 400:** `Problem` com `title: "Scope required"` quando faltam `cityId` e `uf`.

---

## 16. Lojas Públicas

Todas as rotas são `[AllowAnonymous]`. O identificador canônico de rota é `slug`.

### GET `/api/public/stores`
Lista lojas ativas (não bloqueadas por assinatura).

**Query params:** `cuisineType` (opcional)

**Response 200:** `IReadOnlyCollection<StorePublicListItemDto>`
```json
[
  {
    "id": "guid...",
    "name": "Burguer do Rafa",
    "slug": "burguer-do-rafa",
    "cuisineType": "Lanches",
    "isOpen": true,
    "logoUrl": "https://images.com/logo.jpg",
    "deliveryFee": 5.90,
    "minimumOrderValue": 15.00,
    "freeShippingThreshold": 60.00,
    "freeShippingToday": false,
    "deliveryAreas": [
      { "neighborhood": "Centro", "deliveryFee": 5.90 }
    ],
    "averageRating": 4.5,
    "totalReviews": 42
  }
]
```

### GET `/api/public/stores/{storeId}`
Detalhes públicos de uma loja por ID.

**Response 200:** `StorePublicDetailsDto`
```json
{
  "id": "guid...",
  "name": "Burguer do Rafa",
  "slug": "burguer-do-rafa",
  "phoneNumber": "(11) 99999-0001",
  "cuisineType": "Lanches",
  "bannerUrl": "https://images.com/banner.jpg",
  "logoUrl": "https://images.com/logo.jpg",
  "isOpen": true,
  "isOpenNow": true,
  "nextOpeningAt": null,
  "nextStatusChangeAt": "2026-05-27T23:00:00-03:00",
  "closedMessage": null,
  "supportsDelivery": true,
  "supportsPickup": true,
  "deliveryFee": 5.90,
  "minimumOrderValue": 15.00,
  "freeShippingThreshold": 60.00,
  "freeShippingToday": false,
  "initialMinute": null,
  "finalMinute": null,
  "address": { ... },
  "businessHours": [ ... ],
  "averageRating": 4.5,
  "totalReviews": 42
}
```
`isOpen` é o interruptor manual do vendedor; `isOpenNow` é o resultado do horário de funcionamento
naquele instante; `closedMessage` explica o fechamento quando houver.

O atraso da assinatura bloqueia a loja (`isSubscriptionBlocked = true`) sem apagar `isOpen`: bloquear
fecha a porta do bloqueio e preserva a pausa escolhida pelo lojista. Quando a assinatura é
regularizada — pela reconciliação do pagamento (`POST /api/webhooks/mercadopago`) ou pela passagem
diária do job — a loja volta a operar sozinha (`isOpen = true`, `isSubscriptionBlocked = false`) e
os horários de funcionamento decidem se ela está aberta agora; o lojista não precisa clicar em
"Retomar operação". A pausa manual sem bloqueio nunca é revertida pelo job.

**Status:** `200` | `404`

### GET `/api/public/stores/by-slug/{slug}`
Detalhes públicos de uma loja por slug.

**Exemplo:** `GET /api/public/stores/by-slug/burguer-do-rafa`

**Response 200:** `StorePublicDetailsDto` (mesmo formato acima)

### GET `/api/public/stores/by-path/{storePath}`
Alias legado de `by-slug`: o parâmetro `storePath` é resolvido **contra a coluna `Slug`**, não existe
coluna `storePath`. Usado quando o frontend carrega a loja a partir da URL
`https://www.urbeat.com.br/{slug}`.

**Exemplo:** `GET /api/public/stores/by-path/burguer-do-rafa`

**Response 200:** `StorePublicDetailsDto` · **404** se nenhuma loja com aquele slug existir ou se ela
estiver bloqueada por assinatura.

### GET `/api/public/stores/by-path/{storePath}/manifest.webmanifest`
Obtém o manifesto PWA da loja resolvida pelo alias `by-path`. Lojas inexistentes ou bloqueadas por
assinatura respondem **404**.

**Response 200:** JSON `application/manifest+json` com `id` em `/pwa/store/{guid}`, `start_url` e
`scope` em `/{slug}/`, `display=standalone` e ícones PNG nos tamanhos 192×192 e 512×512. Quando
`LogoUrl` for um URL HTTPS válido de `res.cloudinary.com`, no `cloud_name` configurado e com caminho
`/image/upload/` de formato raster suportado (asset raster válido), o manifesto entrega o logo por transformação Cloudinary:
`c_fit` limita a imagem inteira a uma caixa central com lado `floor(0,8 × dimensão / √2)`, cuja
diagonal cabe na safe circle central de 80% dos ícones maskable; `c_pad` com `g_center` completa o
canvas em PNG (`f_png`). Não são feitas
requisições a URLs remotas e o logo persistido não é alterado; nos demais casos, usa os ícones locais
maskable.

A resposta usa `ETag` e `Cache-Control: public, max-age=0, must-revalidate`. Envie `If-None-Match`
para revalidar; conteúdo inalterado responde **304**.

### GET `/api/public/stores/{storeId}/delivery-check`
Verifica se um bairro é atendido pela loja e qual a taxa.

**Query:** `?neighborhood=Centro`

**Response 200:**
```json
{ "covered": true, "deliveryFee": 5.90 }
```
`covered: false` (com `deliveryFee: 0`) quando o bairro não está nas áreas de entrega da loja.
A comparação é feita sobre o bairro normalizado. **404** se a loja não existir.

---

## 17. Catálogo Público

Todas as rotas são `[AllowAnonymous]`.

### GET `/api/public/stores/{storeId}/catalog/categories`
Lista categorias ativas de uma loja.

**Response 200:** `IReadOnlyCollection<ProductCategoryResponseDto>`
```json
[
  {
    "id": "guid...",
    "storeId": "guid...",
    "name": "Hambúrgueres",
    "description": null,
    "displayOrder": 1,
    "isActive": true,
    "isFeatured": false
  }
]
```

### GET `/api/public/stores/{storeId}/catalog/products`
Lista produtos disponíveis de uma loja.

**Response 200:** `IReadOnlyCollection<ProductResponseDto>`
```json
[
  {
    "id": "guid...",
    "storeId": "guid...",
    "categoryId": "guid...",
    "categoryName": "Hambúrgueres",
    "name": "Smash Burguer",
    "description": "Pão brioche, smash de 120g...",
    "price": 28.90,
    "promotionalPrice": null,
    "imageUrl": "https://placehold.co/400x400",
    "isAvailable": true,
    "specialClassification": "BestSeller",
    "displayOrder": 1,
    "stockEnabled": false,
    "stockQuantity": 0,
    "tagPriority": "",
    "saleMode": "single",
    "createdAtUtc": "2026-05-27T12:00:00Z",
    "additionals": [],
    "choiceOptions": [],
    "variations": [],
    "optionGroups": [],
    "weightConfig": null
  }
]
```

### GET `/api/public/stores/{storeId}/catalog/products/featured`
Endpoint legado cujo significado atual é **"Ofertas"**: retorna apenas produtos com
`specialClassification == Offers`. Não é "produtos em destaque" genérico.

**Response 200:** `IReadOnlyCollection<ProductResponseDto>`

---

## 18. Avaliações

### POST `/api/orders/{orderId}/review`
**`[CustomerOnly]`** — Cria ou atualiza avaliação de um pedido.

**Request:**
```json
{
  "rating": 5,
  "comment": "Hambúrguer incrível!"
}
```

**Response 200:**
```json
{
  "id": "guid...",
  "orderId": "guid...",
  "rating": 5,
  "comment": "Hambúrguer incrível!",
  "createdAtUtc": "2026-05-27T14:00:00Z"
}
```

### GET `/api/orders/{orderId}/review`
**`[Authorize]`** — Obtém avaliação do pedido pelo cliente.

### GET `/api/public/stores/{storeId}/reviews`
**`[AllowAnonymous]`** — Lista avaliações públicas de uma loja.

**Response 200:**
```json
[
  {
    "id": "guid...",
    "orderId": "guid...",
    "customerName": "João S.",
    "rating": 5,
    "comment": "Hambúrguer incrível!",
    "createdAtUtc": "2026-05-27T14:00:00Z"
  }
]
```

### GET `/api/reviews/store`
**`[SellerOnly]`** — Lista as avaliações da loja do vendedor autenticado. Mesmo shape de
`StoreReviewResponseDto` do endpoint público. Não aceita `storeId`: a loja vem do token.

---

## 19. Assinaturas

`GET /api/public/plans` é anônima. `plans` e `contract` exigem `SellerOnly`; `my` e `my/charges`
usam `StoreAccess` e resolvem a loja pelo contexto efetivo do vendedor (aceitando
`X-Admin-Store-Context`).

> **Corpo de erro:** toda resposta `4xx/5xx` desta seção sai como `application/problem+json`
> (`ProblemDetailsMiddleware`), com a mensagem do servidor em `detail` — as tabelas abaixo mostram
> só `detail` por brevidade. O envelope completo traz `type`, `title`, `status`, `instance`,
> `traceId` e, quando aplicável, a extensão `code`. O frontend deve ler `detail` (e não `error`).
> Quando a origem não tem mensagem própria (ex.: 404 de cobrança inexistente), o `detail` é omitido
> e restam `title`/`status`/`traceId`.

### GET `/api/public/plans`
Oferta pública anônima consumida pela landing page. Retorna apenas planos ativos, sem timestamps,
status interno ou identificadores de gateway.

**Response 200:** `PublicPlanOfferResponseDto`
```json
{
  "plans": [
    {
      "id": "guid...",
      "name": "Essencial",
      "amount": 49.90,
      "monthlyAmount": 49.90,
      "annualAmount": 539.00,
      "annualDiscountPercent": 10,
      "monthlyEnabled": true,
      "annualEnabled": true,
      "description": "Para lojas que estão começando",
      "trialDays": 14,
      "benefits": ["Cardápio online", "Pedidos ilimitados"],
      "level": 1
    }
  ]
}
```
> `amount` é o campo legado do preço mensal e espelha `monthlyAmount`.

### GET `/api/subscriptions/plans`
Lista planos de assinatura ativos.

**Response 200:** `IReadOnlyList<PlanResponseDto>` — mesmos campos da oferta pública, mais
`isActive`. `amount` também espelha `monthlyAmount`.

### POST `/api/subscriptions/contract`
Contrata um plano de assinatura.

**Request:** `ContractSellerSubscriptionRequestDto`
```json
{
  "storeId": "guid...",
  "planId": "guid...",
  "billingPeriod": 1,
  "firstDueDateUtc": "0001-01-01T00:00:00Z"
}
```

| Campo | Regra |
|---|---|
| `storeId` | obrigatório; o servidor valida o ownership da loja |
| `planId` | obrigatório; precisa existir e estar ativo |
| `billingPeriod` | `1` = Monthly, `2` = Annual; ausente assume mensal; o servidor valida se o plano oferece a periodicidade |
| `firstDueDateUtc` | aceito por compatibilidade, **ignorado**; a primeira cobrança vem do trial do plano |

**Response 201:** `ContractSellerSubscriptionResponseDto`
```json
{
  "subscriptionId": "guid...",
  "storeId": "guid...",
  "sellerUserId": "guid...",
  "planName": "Essencial",
  "planDescription": "Para lojas que estão começando",
  "planAmount": 49.90,
  "billingPeriod": 1,
  "status": 1,
  "startDateUtc": "2026-05-27T00:00:00Z",
  "trialEndsAtUtc": "2026-06-10T00:00:00Z",
  "nextBillingDateUtc": "2026-06-27T00:00:00Z",
  "gatewayCustomerId": "",
  "gatewaySubscriptionId": "",
  "awaitingGateway": true
}
```

**Erros:**

| Situação | Status | Body |
|---|---|---|
| Loja/plano não encontrado | 404 | — |
| Loja de outro vendedor | 403 | — |
| Plano inativo | 400 | `{ "detail": "Plan is invalid or inactive." }` |
| Periodicidade não oferecida pelo plano | 400 | `{ "detail": "The selected plan does not support this billing period." }` |
| Mudança de plano para nível inferior | 409 | `{ "detail": "Plan changes are upgrade-only." }` |
| Loja já tem assinatura contratada | 409 | `{ "detail": "Store already has a contracted subscription." }` |
| Upgrade com pagamento do plano atual em andamento | 409 | `{ "detail": "There is a payment in progress for the current plan. Cancel the PIX or wait for the payment confirmation before upgrading.", "code": "subscription_payment_in_progress" }` |

`awaitingGateway: true` indica que a cobrança do primeiro ciclo foi criada localmente e ainda não
teve pagamento enviado ao Mercado Pago; ela vira pagável em `/app/mensalidade` e o primeiro
`POST /api/subscriptions/charges/{chargeId}/payments` transiciona a mesma linha.
`gatewayCustomerId` e `gatewaySubscriptionId` seguem vazios: a cobrança da assinatura é avulsa por
ciclo (sem assinatura/preapproval no gateway).

Um upgrade substitui o ciclo do plano anterior: as cobranças em `AwaitingGateway` e as recusadas
(`Failed`) sem `GatewayPaymentId` — ambas ainda pagáveis — passam a `Cancelled`, e a única
cobrança em aberto é a do plano novo. Cobranças já enviadas ao gateway não são tocadas. Se,
porém, já existe um pagamento criado no gateway para o plano atual (`Pending` com
`gatewayPaymentId`), o upgrade é recusado com `409` e `code: "subscription_payment_in_progress"`:
o pagamento pode ser aprovado a qualquer momento e cobraria o valor antigo. A tela orienta o
lojista a cancelar o PIX (`POST …/charges/{chargeId}/pix/cancel`) ou aguardar a confirmação e
refazer a troca; um PIX que expira sem pagamento volta a cobrança para `AwaitingGateway` e
desbloqueia o upgrade.

### GET `/api/subscriptions/my`
Dados da assinatura do vendedor. **Response 200:** `SellerSubscriptionMyResponseDto`

Campos: `hasSubscription`, `storeId`, `planId`, `planName`, `planDescription`, `planAmount`,
`billingPeriod`, `billingPeriodLabel` (`Mensal`/`Anual`), `planLevel`, `nextChargeAmount`,
`trialDays`, `trialEndsAtUtc`, `isTrialActive`, `isTrialExpired`, `trialDaysRemaining`,
`isDueSoon`, `hasGatewaySubscription`, `hasPendingGatewayCharge`, `pendingChargeAmount`,
`pendingChargeDueDateUtc`, `currentCharge`, `billingStatus`, `nextDueDateUtc`,
`preferredDueDay`, `lastChargeStatus`, `storeBlocked`, `regularizationMessage`. Todos os campos de
plano são nulos quando `hasSubscription` é `false`.

- `isTrialExpired` / `trialDaysRemaining` são calculados com datas locais de São Paulo; o número de
  dias restantes vem da diferença entre o vencimento e o dia local atual.
- `isDueSoon` usa a janela `Subscription.DueSoonDays` (padrão **5** dias), a mesma do e-mail de
  lembrete.
- `currentCharge` é a cobrança em aberto mais urgente (`AwaitingGateway`/`Pending`) com o estado de
  pagamento vigente; é a fonte da verdade do painel de pagamento. `lastChargeStatus` não carrega
  mais o texto fixo "Boleto aguardando integração" nem "Nao contratado".
- `preferredDueDay` é o dia do mês escolhido pelo lojista (1–28) ou `null` quando nunca escolheu.

### PUT `/api/subscriptions/my/due-day`
Lojista escolhe o **dia de vencimento preferencial** da assinatura (1–28; 29–31 não existem em todo
mês). Policy `SellerOnly`. O dia desejado fica gravado na assinatura e, quando existe uma cobrança
em aberto com vencimento **hoje ou no futuro**, ela acompanha o novo dia (nova data, período e
`ConcurrencyStamp` rotacionado) e `SellerSubscriptionStatus.NextDueDateUtc` /
`SellerSubscription.NextBillingDateUtc` passam a apontar para ela. Una cobrança **já vencida não é
movida** — só o dia preferencial muda —, e uma cobrança com pagamento em andamento no gateway
(`Pending` com `GatewayPaymentId`) bloqueia a troca. A alteração é registrada em `AuditLog`
(`SellerSubscriptionDueDayUpdated`).

**Request:** `UpdateSellerSubscriptionDueDayRequestDto`
```json
{ "preferredDueDay": 15 }
```

**Response 200:** `SellerSubscriptionDueDayUpdateResultDto`
```json
{
  "outcome": 1,
  "preferredDueDay": 15,
  "movedChargeId": "guid...",
  "previousDueDateUtc": "2026-12-08T03:00:00Z",
  "dueDateUtc": "2026-12-15T03:00:00Z",
  "chargeMoved": true
}
```
`outcome` é o enum `SellerDueDayUpdateOutcome` (`Updated = 1`, `SubscriptionNotFound = 2`,
`PaymentInProgress = 3`, `InvalidDueDay = 4`); `chargeMoved` é derivado de `movedChargeId`.
`dueDateUtc` é o vencimento vigente após a troca (o mesmo da cobrança quando ela não se move) e pode
ser `null` quando não há cobrança em aberto.

**Erros:** `400` para dia fora de 1–28; `401` sem sessão; `403` para usuário sem papel Seller;
`404` para lojista sem assinatura; `409` com `{ "error": "...", "code": "subscription_payment_in_progress" }`
quando há pagamento em andamento aguardando confirmação.

### GET `/api/subscriptions/payment-brick?chargeId={guid}`
Configuração pública para montar o Payment Brick do Mercado Pago. Policy `SellerOnly` — pagar a
mensalidade **não** é delegável ao administrador (`X-Admin-Store-Context` não se aplica).

**Response 200:** `SubscriptionPaymentBrickConfigurationDto`
```json
{
  "publicKey": "TEST-00000000-0000-0000-0000-000000000000",
  "chargeId": "guid...",
  "planName": "Essencial",
  "amount": 49.90,
  "amountInCents": 4990,
  "payerEmail": "loja@exemplo.com",
  "payerFirstName": null,
  "payerLastName": null,
  "maxInstallments": 12,
  "isSandbox": false
}
```
`publicKey` sai **vazia** quando `MercadoPago:PublicKey` não está configurado no servidor (degrada
sem erro, igual ao Access Token ausente). A tela deve tratar esse caso como cartão indisponível e
oferecer o PIX — não como falha de conexão do lojista.

`isSandbox: true` quando `MercadoPago:SandboxEnabled` está ligado no servidor: a configuração usa
`MercadoPago:SandboxPublicKey` e qualquer pagamento criado pela tela vai para o **ambiente de teste**
do Mercado Pago (dinheiro fictício). A tela exibe o aviso "AMBIENTE DE TESTE — nenhuma cobrança real
será feita." Com o sandbox ligado e `SandboxAccessToken`/`SandboxPublicKey`/`SandboxPayerEmail`
incompletos, o servidor **falha fechado**: este `GET` responde `404` (o Brick não é oferecido),
`POST …/payments` responde `400` com `{ "detail": "Pagamento indisponível: configuração de sandbox
incompleta." }` e um `LogError` nomeia as chaves faltantes — nunca cai para as credenciais de
produção.

**Erros:** `401` sem sessão; `403` para usuário sem papel Seller; `404` para cobrança inexistente,
já paga/cancelada, com pagamento vivo aguardando confirmação, de outra loja, ou quando a conta do
lojista não tem e-mail (o Brick exige `payerEmail`).

### POST `/api/subscriptions/charges/{chargeId}/payments`
Cria o pagamento da cobrança no Mercado Pago (PIX ou cartão) e reconcilia a carga. Policy
`SellerOnly`. O valor cobrado é sempre o `Amount` persistido — o corpo nunca informa valor.

**Request:** `CreateSubscriptionChargePaymentRequestDto`
```json
{
  "paymentMethod": 1,
  "cardToken": null,
  "paymentMethodId": null,
  "paymentTypeId": null,
  "installments": null,
  "issuerId": null,
  "payerCpf": "12345678901"
}
```

| Campo | Regra |
|---|---|
| `paymentMethod` | `1` = Pix, `2` = CreditCard (enums trafegam como número) |
| `payerCpf` | obrigatório no PIX (11 dígitos); opcional no cartão |
| `cardToken` | obrigatório no cartão: token gerado pelo Brick no navegador |
| `paymentMethodId` / `paymentTypeId` | bandeira/tipo devolvidos pelo Brick (ex.: `visa`/`credit_card`) |
| `installments` | 1–12; validado pelo servidor |
| `issuerId` | aceito por compatibilidade com o contrato do Brick, mas **não é encaminhado**: a Orders API não aceita `issuer_id` dentro de `payment_method` |

**Response 200:** `CreateSubscriptionChargePaymentResponseDto`
```json
{
  "charge": {
    "chargeId": "guid...",
    "planName": "Essencial",
    "amount": 49.90,
    "billingPeriod": 1,
    "status": 2,
    "statusLabel": "PIX aguardando pagamento",
    "dueDateUtc": "2026-06-27T00:00:00Z",
    "billingPeriodStartUtc": "2026-05-27T00:00:00Z",
    "billingPeriodEndUtc": "2026-06-27T00:00:00Z",
    "dueDateLabel": "27/06/2026",
    "isPayable": false,
    "gatewayPaymentId": "ORDTST01ABC123",
    "gatewayPaymentMethodId": "pix",
    "gatewayPaymentTypeId": "bank_transfer",
    "gatewayStatus": "pending",
    "gatewayStatusDetail": "pending_waiting_transfer",
    "qrCode": "00020126580014BR.GOV.BCB.PIX...",
    "qrCodeBase64": "iVBORw0KGgo...",
    "ticketUrl": "https://www.mercadopago.com.br/payments/ORDTST01ABC123/ticket",
    "paymentExpiresAtUtc": "2026-06-28T00:00:00Z",
    "paidAtUtc": null,
    "isSandbox": false
  },
  "paymentId": "ORDTST01ABC123",
  "status": "pending",
  "statusDetail": "pending_waiting_transfer",
  "isSimulated": false,
  "isSandbox": false
}
```

`isSandbox` (na cobrança e na resposta) é `true` quando o pagamento foi enviado ao **ambiente de
teste** do Mercado Pago (`MercadoPago:SandboxEnabled`). O flag é gravado na cobrança pela tentativa
de pagamento — inclusive quando ela falha por transporte, porque uma order de teste pode ter sido
criada — e é ele que decide por qual credencial o **webhook** e o **`verify`** releem aquele
pagamento. Exceção: um `gatewayPaymentId` numérico da API legada de payments só existe em produção e
é sempre relido com as credenciais de produção. O `GET …/charges/{id}` não consulta o gateway (lê
só o banco) e o `pix/cancel` recusa id numérico legado com `409` antes de chamar o gateway, então
nenhum dos dois depende desse flag para escolher credencial. Uma nova tentativa
feita com o sandbox desligado passa a usar
as credenciais de produção e grava `isSandbox: false`. A tela exibe "AMBIENTE DE TESTE — nenhuma
cobrança real será feita." enquanto o flag estiver ligado.

> `paymentId` é o id da **order** (`ORD…`) — é ele que o webhook reenvia em `data.id` e que o
> polling compara com `gatewayPaymentId`. O status é normalizado para o vocabulário da assinatura
> (`approved`/`pending`/`rejected`/`cancelled`/`refunded`/`charged_back`): a Orders API responde
> `processed`/`accredited` para pago e `action_required` para PIX aguardando transferência.

**Recusa do gateway:** um pagamento recusado (cartão negado, PIX que o Mercado Pago não aceitou
criar por regra de negócio) **não é erro HTTP**: a resposta é `200` com a cobrança em
`charge.status = 4` (`Failed`), `paymentId`/`status`/`statusDetail` do gateway e o motivo em
`charge.statusLabel` ("Pagamento recusado" ou "Pagamento recusado e cobrança vencida"). A cobrança
continua pagável (`charge.isPayable = true`) para o lojista tentar de novo.

**Erros:**

| Situação | Status | Body |
|---|---|---|
| Cobrança inexistente ou de outra loja | 404 | — |
| PIX sem CPF válido, cartão sem token, parcelas fora de 1–12, conta sem e-mail | 400 | `{ "detail": "…" }` |
| Cobrança paga, cancelada, ou com pagamento vivo aguardando confirmação (PIX não expirado ou cartão em análise) | 409 | `{ "detail": "<rótulo do estado atual>" }` |
| Gateway rejeitou a requisição de criação (erro HTTP não-transporte) | 400 | `{ "detail": "Não foi possível criar o pagamento no Mercado Pago." }` |
| Gateway devolveu conflito (`409`, por exemplo `order_inconsistent_state`) mesmo depois de girar a chave de idempotência | 502 | `{ "detail": "O Mercado Pago não conseguiu processar o pagamento agora. Tente novamente em instantes." }` |
| Falha de transporte/comunicação com o gateway, gateway `401/403` (credencial recusada), plataforma sem token configurado ou resposta do gateway ilegível | 502 | `{ "detail": "Não foi possível criar o pagamento no Mercado Pago." }` / `{ "detail": "Pagamento indisponível no momento." }` |

> A chave de idempotência enviada ao gateway gira automaticamente quando ele afirma que a
> tentativa não valeu (recusa explícita `4xx` ou `order_inconsistent_state`, que o Mercado Pago
> instrui a repetir com outra chave — uma única nova tentativa acontece na mesma requisição). Falha
> de transporte mantém a chave para que uma order eventualmente criada seja deduplicada em vez de
> cobrada duas vezes.

### GET `/api/subscriptions/charges/{chargeId}`
Estado da cobrança, usado pelo polling da tela enquanto o PIX aguarda pagamento. Policy
`SellerOnly`. **Response 200:** `CurrentSubscriptionChargeDto` (mesmo objeto `charge` acima);
`404` para cobrança inexistente ou de outra loja.

Este `GET` **só lê o banco**: ele reflete o que o webhook/job já aplicou. Para pedir uma consulta
ativa ao Mercado Pago use o `POST …/verify` abaixo.

### POST `/api/subscriptions/charges/{chargeId}/verify`
"Já paguei, verificar agora". Consulta o Mercado Pago pelo pagamento que está em andamento na
cobrança (`GET /v1/orders/{id}` quando o id é da Orders API; a API legada de payments só é usada
para ids puramente numéricos) e aplica o estado devolvido antes de responder. Existe porque sem
job de reconciliação o webhook é o único outro caminho de confirmação — se ele falhar ou atrasar,
este botão é o que confirma o pagamento. Policy `SellerOnly`. **Sem corpo** (um JSON `{}` é ignorado).

**Response 200:** `VerifySubscriptionChargeResponseDto`:

```json
{
  "charge": { "chargeId": "guid", "status": 2, "statusLabel": "Aguardando pagamento", "isPayable": false },
  "gatewayChecked": true,
  "paymentConfirmed": false,
  "unverifiable": false,
  "notice": "O Mercado Pago ainda está processando este pagamento. A tela é atualizada sozinha assim que ele for aprovado."
}
```

O objeto `charge` é o `CurrentSubscriptionChargeDto` completo (o mesmo do `GET`).

| Campo | Significado |
| --- | --- |
| `charge` | Estado **persistido** da cobrança, idêntico ao do `GET`. |
| `gatewayChecked` | `true` quando o Mercado Pago foi consultado e respondeu o estado do pagamento. |
| `paymentConfirmed` | `true` quando a cobrança está paga. A tela deve parar o polling. |
| `unverifiable` | `true` quando o pagamento existe mas não pode ser lido (id legado recusado pelas credenciais Orders-only, ou order ainda desconhecida pelo gateway). Não é erro: a confirmação chega pelo webhook. |
| `notice` | Mensagem informativa pt-BR para `role="status"`. **Nunca** é erro de formulário — erros reais vêm em `detail` com status HTTP de falha. Pode ser `null` (cobrança já paga ou cancelada antes da consulta). |

Desfechos e códigos HTTP:

| Caso | Status | Corpo |
| --- | --- | --- |
| Consulta feita; estado aplicado (pago, ainda pendente, recusado ou sem pagamento em andamento) | 200 | `VerifySubscriptionChargeResponseDto` com `gatewayChecked: true` e `notice` explicando o desfecho |
| Cobrança já `Paid` ou `Cancelled` antes da consulta | 200 | `gatewayChecked: false`, `notice: null` (nada a consultar) |
| Cobrança sem `GatewayPaymentId` | 200 | `gatewayChecked: false`, `notice` explicando que ainda não existe pagamento criado |
| Order desconhecida pelo gateway (404) | 200 | `unverifiable: true` + `notice` pedindo para aguardar |
| Id legado recusado pelo gateway (401/403 nas credenciais Orders-only) | 200 | `unverifiable: true` + `notice` explicando que só o webhook confirma |
| Cobrança inexistente ou de outra loja (ids de terceiros não são revelados) | 404 | `application/problem+json` com `title`/`status`/`traceId` e sem `detail` |
| Falha transitória de transporte/comunicação com o gateway ou resposta ilegível | 502 | `{ "detail": "Não foi possível consultar o pagamento no Mercado Pago agora. Tente novamente em instantes." }` |

### POST `/api/subscriptions/charges/{chargeId}/pix/cancel`
"Cancelar PIX e pagar com cartão". Cancela no Mercado Pago o PIX em aberto da cobrança
(`POST /v1/orders/{id}/cancel` seguido de `GET /v1/orders/{id}`) para liberar a aba de cartão sem
esperar a expiração do QR Code. Só a **Orders API** tem cancelamento: o PIX nasce em
`charge.status = 2` (`Pending`) com id `ORD…`; ids puramente numéricos vieram da API legada de
payments e respondem `409`. Policy `SellerOnly`. **Sem corpo** (um JSON `{}` é ignorado).

O servidor usa o mesmo lock de `POST …/payments`, então um cartão nunca nasce enquanto o PIX ainda
está vivo. Repetir o POST é seguro: em qualquer estado que não seja `Pending`, a resposta sai do
banco sem consultar o gateway.

**Response 200:** `CancelSubscriptionChargePixResponseDto`:

```json
{
  "charge": { "chargeId": "guid", "status": 1, "statusLabel": "Aguardando pagamento", "isPayable": true, "gatewayPaymentId": null, "qrCode": null, "qrCodeBase64": null, "ticketUrl": null, "paymentExpiresAtUtc": null },
  "gatewayChecked": true,
  "cancelled": true,
  "paymentConfirmed": false,
  "notice": "PIX cancelado. Você já pode pagar com cartão."
}
```

O objeto `charge` é o `CurrentSubscriptionChargeDto` completo (o mesmo do `GET`).

| Campo | Significado |
| --- | --- |
| `charge` | Estado **persistido** da cobrança depois do cancelamento, idêntico ao do `GET`. Voltou a `status = 1` (`AwaitingGateway`) com `isPayable = true` e sem dados de PIX. |
| `gatewayChecked` | `true` quando o Mercado Pago foi chamado e respondeu. Nunca `true` em conflito nem em falha de gateway. |
| `cancelled` | `true` quando o PIX foi cancelado **nesta** requisição e a cobrança voltou para `AwaitingGateway`. |
| `paymentConfirmed` | `true` quando o PIX já havia sido pago. A cobrança **nunca** é descartada: o pagamento confirmado é preservado e a tela deve parar o polling. |
| `notice` | Mensagem informativa pt-BR para `role="status"`. **Nunca** é erro de formulário — erros reais vêm em `detail` com status HTTP de falha. Pode ser `null` (cobrança `Cancelled`). |

Desfechos e códigos HTTP:

| Caso | Status | Corpo |
| --- | --- | --- |
| PIX em aberto cancelado; cobrança volta a `AwaitingGateway` e fica pagável | 200 | `cancelled: true`, `notice` "PIX cancelado. Você já pode pagar com cartão." |
| O PIX já havia sido pago (revelado pelo gateway) | 200 | `gatewayChecked: true`, `paymentConfirmed: true`, `status = 3` (`Paid`), `notice` "O PIX já havia sido pago…" |
| Cobrança já `Paid` antes da chamada (repetição idempotente, gateway não consultado) | 200 | `gatewayChecked: false`, `cancelled: false`, `paymentConfirmed: true`, `status = 3` (`Paid`), `notice` "Pagamento confirmado. Sua assinatura está em dia." |
| Cancelamento aceito mas o estado ainda não voltou a `AwaitingGateway` (webhook/job concorrente) | 200 | `cancelled: false`, `notice` "O Mercado Pago ainda está processando o cancelamento…" |
| Cobrança `AwaitingGateway`, `Failed` ou `Cancelled` antes da chamada (nada em andamento) | 200 | `gatewayChecked: false`, estado preservado, `notice` explicando |
| Cobrança `Pending` sem `GatewayPaymentId` | 409 | `{ "detail": "Não há um PIX em andamento para cancelar." }` |
| Cobrança `Pending` de **cartão em análise** (não é PIX) | 409 | `{ "detail": "Este pagamento está em análise e não pode ser cancelado; aguarde a confirmação do Mercado Pago." }` |
| `Pending` com id numérico da API legada de payments **e método/tipo PIX** | 409 | `{ "detail": "Este pagamento antigo não pode ser cancelado automaticamente; aguarde a expiração." }` |
| O gateway recusou o cancelamento: `409` com código diferente de `cannot_cancel_order`/`order_already_canceled` (ex.: `order_locked`) ou conflito sem código (o adapter sintetiza `order_conflict`) | 409 | `{ "detail": "O Mercado Pago não permitiu cancelar este PIX agora. Tente novamente em instantes." }` |
| Cobrança inexistente ou de outra loja (ids de terceiros não são revelados) | 404 | `application/problem+json` com `title`/`status`/`traceId` e sem `detail` |
| Falha transitória de transporte/comunicação com o gateway, `401/403` (credencial recusada) ou plataforma sem token | 502 | `{ "detail": "Não foi possível cancelar o PIX no Mercado Pago agora. Tente novamente em instantes." }` |

> O `409 cannot_cancel_order` e o `order_already_canceled` **não** são erro: o adapter relê a
> order, aplica o estado devolvido e responde `200` (pago → `paymentConfirmed`; cancelado →
> `cancelled`). Em conflito ou falha de transporte o PIX continua vivo e a tela **não** deve liberar
> o cartão.

### GET `/api/subscriptions/my/charges`
Histórico de cobranças, deduplicado por `gatewayChargeId` (a cobrança paga aparece uma única vez).
**Response 200:** `IReadOnlyList<SellerSubscriptionChargeHistoryItemDto>`

```json
[
  {
    "gatewayChargeId": "",
    "gatewayStatus": "",
    "billingStatus": 1,
    "dueDateUtc": "2026-05-27T00:00:00Z",
    "billingPeriodStartUtc": "2026-05-27T00:00:00Z",
    "billingPeriodEndUtc": "2026-06-27T00:00:00Z",
    "paidAtUtc": null,
    "amount": 49.90,
    "externalReference": null,
    "isGatewayPending": true,
    "createdAtUtc": "2026-05-27T00:00:00Z"
  }
]
```
> `isGatewayPending: true` = cobrança criada localmente que ainda não teve pagamento enviado ao
> gateway (sem QR Code, ticket ou pagamento). Depois do primeiro `POST …/payments` a carga passa a
> trazer o estado real do Mercado Pago.
> `gatewayStatus: "cancelled"` + `billingStatus: 1` + `isGatewayPending: false` = cobrança anulada,
> por exemplo substituída por um upgrade de plano ou cancelada administrativamente. Ela continua no
> histórico, mas não é dívida, não conta como vencida e não pode ser paga. Uma cobrança recusada e
> depois anulada pelo upgrade preserva o `gatewayStatus` real do Mercado Pago (ex.: `rejected`); o
> estado anulado aparece em `status` e em `billingStatus: 1`.
> `createdAtUtc` existe apenas para ordenação estável do histórico.

---

## 20. Entregas (Motoboys e Rotas)

O motoboy **não tem conta, senha nem sessão**. A loja cadastra nome/telefone, atribui pedidos e
compartilha um link público com token. O token é a única credencial do motoboy; links inválidos,
expirados ou revogados nunca expõem dados de rota ou pedido.

Todas as rotas de vendedor abaixo usam `SellerOnly` e resolvem a loja a partir do claim `sub` do
próprio token. Elas **não** aceitam `X-Admin-Store-Context`: contexto administrativo delegado não se
aplica a entregas.

Os links expiram em `DeliveryRoute:ExpirationHours` (padrão **12 h**, limitado a
`MinExpirationHours`–`MaxExpirationHours`, padrão 1–48 h). Cada `share`/`update` renova
`expiresAtUtc`. O link é montado como `Email:FrontendBaseUrl` + `DeliveryRoute:PublicPath`
(padrão `/rota`) para rotas e `DeliveryRoute:IndividualPublicPath` (padrão `/entrega`) para o link
individual.

`SellerDeliveryDriverResponseDto`:
```json
{
  "id": "guid (StoreDeliveryDriver.Id — use este em atribuições e rotas)",
  "deliveryDriverId": "guid (id global do motorista)",
  "name": "João Motoboy",
  "phoneNumber": "(21) 99999-0000",
  "whatsAppPhoneNumber": "(21) 99999-0000",
  "isActive": true,
  "status": 2,
  "acceptedAtUtc": null,
  "revokedAtUtc": null
}
```

`DeliveryRouteResponseDto`:
```json
{
  "id": "guid",
  "deliveryDriverId": "guid",
  "driverName": "João Motoboy",
  "driverWhatsAppPhoneNumber": "(21) 99999-0000",
  "status": 1,
  "createdAtUtc": "2026-05-27T18:00:00Z",
  "expiresAtUtc": "2026-05-28T06:00:00Z",
  "revokedAtUtc": null,
  "completedAtUtc": null,
  "totalStops": 3,
  "deliveredStops": 1,
  "orders": [
    {
      "orderId": "guid",
      "sequence": 1,
      "code": "A1B2C3",
      "customerName": "Maria",
      "addressSummary": "Rua X, 10 — Centro",
      "status": 6,
      "deliveryConfirmedAtUtc": null,
      "isDelivered": false,
      "canDeliver": true
    }
  ]
}
```

### Motoboys

#### GET `/api/delivery-drivers/store`
**200:** `IReadOnlyCollection<SellerDeliveryDriverResponseDto>`.

#### POST `/api/delivery-drivers`
Corpo `UpsertStoreDeliveryDriverRequestDto`:

| Campo | Regra |
| --- | --- |
| `name` | obrigatório, 3–120 caracteres |
| `phoneNumber` | obrigatório, celular brasileiro com DDD, máx. 20 |
| `whatsAppPhoneNumber` | opcional; quando informado, celular com DDD, máx. 20 |
| `isActive` | padrão `true` |

**Response 201:** `SellerDeliveryDriverResponseDto`. **400** validação (`ValidationProblemDetails`),
**403** quando o usuário não é dono da loja.

#### POST `/api/delivery-drivers/store`
Alias de compatibilidade com o mesmo comportamento de `POST /api/delivery-drivers`. Aceita
`CreateStoreDeliveryDriverRequestDto` (`name` ou `fullName`, `phoneNumber`, `whatsAppPhoneNumber`,
`isActive`) e converte para o payload acima. Campos de e-mail/convite não existem mais.

#### PUT `/api/delivery-drivers/{storeDriverId}`
Mesmo corpo de `UpsertStoreDeliveryDriverRequestDto`. **200** `SellerDeliveryDriverResponseDto`;
**400/403/404/409** (`409` = `{ "error": "..." }`).

#### PATCH `/api/delivery-drivers/{storeDriverId}/status`
Corpo `{ "isActive": false }`. **200** `SellerDeliveryDriverResponseDto`; **403/404/409**.

#### DELETE `/api/delivery-drivers/{storeDriverId}`
**204**; **403/404**; **409** `{ "error": "..." }` quando o motoboy ainda tem vínculo ativo.

### Rotas

#### GET `/api/delivery-routes/store`
**200:** `IReadOnlyCollection<DeliveryRouteResponseDto>`.

#### GET `/api/delivery-routes/store/{routeId}`
**200:** `DeliveryRouteResponseDto`; **403/404**.

#### POST `/api/delivery-routes/store`
Corpo `CreateDeliveryRouteRequestDto`:
```json
{ "deliveryDriverId": "guid (StoreDeliveryDriver.Id)", "orderIds": ["guid", "guid"] }
```
`orderIds` é obrigatório, não vazio e sem duplicatas. A ordem enviada é a sequência das paradas.

**Response 201:** `DeliveryRouteOperationResultDto` — `{ notFound, forbidden, invalidState,
driverNotAvailable, orderNotEligible, conflict, error, shareUrl, route }`. Os booleanos vêm todos
`false` em sucesso; o payload útil é `route` (+ `shareUrl` quando aplicável).

**Erros:** `400` validação; `400` motoboy indisponível/inativo/de outra loja; `400` pedido não
entregável; `403`; `409` `{ "error": "..." }` conflito de estado/rota ativa.

#### POST `/api/delivery-routes/store/send`
Envia vários pedidos de uma vez. O **servidor agrupa os pedidos pela atribuição autoritativa** e
cria/reaproveita uma rota por motoboy; o chamador nunca envia `driverId`. Retorna um link absoluto e
uma mensagem de WhatsApp por grupo — o vendedor ainda confirma manualmente cada mensagem.

Corpo `SendDeliveryRoutesRequestDto`:
```json
{ "orderIds": ["guid", "guid"], "physicalConfirmation": true }
```
`orderIds` obrigatório, sem duplicatas. `physicalConfirmation` precisa ser exatamente `true` — é uma
declaração operacional, não prova de segurança, e o servidor exige o campo para impedir que uma
chamada direta pule a conferência.

**Response 200:** `SendDeliveryRoutesResultDto`
```json
{
  "forbidden": false,
  "physicalConfirmationRequired": false,
  "orderNotEligible": false,
  "driverNotAvailable": false,
  "conflict": false,
  "error": null,
  "groups": [
    {
      "storeDeliveryDriverId": "guid",
      "deliveryDriverId": "guid",
      "driverName": "João Motoboy",
      "whatsAppPhoneNumber": "(21) 99999-0000",
      "whatsAppUrl": "https://wa.me/5521999990000?text=...",
      "shareUrl": "https://www.urbeat.com.br/rota/<token>",
      "message": "texto pronto",
      "orderCount": 2,
      "totalStops": 5,
      "route": { }
    }
  ]
}
```
> `orderCount` = pedidos novos incluídos neste envio; `totalStops` = paradas totais do link público,
> incluindo pedidos já compartilhados antes.

**Erros:** `400` sem `physicalConfirmation`; `400` motoboy indisponível/inativo; `400` pedido não
entregável; `403`; `409` `{ "error": "..." }` conflito com rota ativa.

#### PUT `/api/delivery-routes/store/{routeId}`
Corpo `UpdateDeliveryRouteRequestDto` (`deliveryDriverId`, `orderIds` — mesmas regras do create).
**200** `DeliveryRouteOperationResultDto`; **400/403/404/409**.

#### POST `/api/delivery-routes/store/{routeId}/share`
Gera/renova o link público. **200** `DeliveryRouteOperationResultDto` com `shareUrl` e `route`.
**403/404**; `409` quando a rota não está em estado compartilhável.

#### POST `/api/delivery-routes/store/{routeId}/revoke`
Revoga o link público. **200** `DeliveryRouteOperationResultDto` com `route`; **403/404**; `409`.

### Links públicos (motoboy)

Rotas `[AllowAnonymous]` com rate limit `public-route`.

#### GET `/api/public/delivery-routes/{token}`
**200:** `PublicDeliveryRouteResponseDto`
```json
{
  "storeName": "Loja X",
  "driverName": "João Motoboy",
  "status": 1,
  "expiresAtUtc": "2026-05-28T06:00:00Z",
  "completedAtUtc": null,
  "originLatitude": -22.9,
  "originLongitude": -43.2,
  "nextSequence": 2,
  "totalStops": 3,
  "deliveredStops": 1,
  "stops": [
    {
      "sequence": 1,
      "orderCode": "A1B2C3",
      "status": 6,
      "isNext": true,
      "canDeliver": true,
      "paymentMethod": 3,
      "requiresHandoverConfirmation": true,
      "cashWithoutChange": false,
      "cashChangeForAmount": null,
      "cashReceivedAmount": null,
      "cashChangeAmount": null,
      "total": 89.9,
      "handoverConfirmedAtUtc": null,
      "paymentConfirmedAtUtc": null,
      "customerName": "Maria",
      "customerPhoneNumber": "(21) 98888-0000",
      "addressCep": "20000-000",
      "addressStreet": "Rua X",
      "addressNumber": "10",
      "addressNeighborhood": "Centro",
      "addressCity": "Rio de Janeiro",
      "addressState": "RJ",
      "addressComplement": null,
      "addressReference": null,
      "addressSummary": "Rua X, 10 — Centro",
      "destinationLatitude": -22.91,
      "destinationLongitude": -43.18,
      "notes": null,
      "deliveryConfirmedAtUtc": null
    }
  ]
}
```
> A parada usa `sequence` como identificador opaco; o `orderId` nunca é exposto publicamente.

**404** token inexistente; **410** `{ "error": "Este link de rota expirou ou foi revogado." }`.

#### POST `/api/public/delivery-routes/{token}/stops/{sequence}/deliver`
Corpo `ConfirmDeliveryPinRequestDto`:
```json
{ "pin": "1234", "handoverConfirmed": true, "cashReceivedAmount": 100.00 }
```
| Campo | Regra |
| --- | --- |
| `pin` | obrigatório, exatamente 4 dígitos |
| `handoverConfirmed` | obrigatório (`true`) quando o pedido exige conferência de recebimento/pagamento |
| `cashReceivedAmount` | opcional; > 0, até 2 casas decimais, ≤ limite de dinheiro. Só o valor recebido é enviado — o troco é calculado pelo servidor |

**200:** `PublicDeliveryRoutePinResultDto` com `succeeded`, `paymentConfirmedAtUtc`,
`cashReceivedAmount`, `cashChangeAmount`, `remainingAttempts`, `orderStatus`,
`deliveryConfirmedAtUtc` e a `route` atualizada.

| Situação | Status | Corpo |
| --- | --- | --- |
| Token inexistente | 404 | — |
| Link expirado/revogado | 410 | `{ "error": "Este link de rota expirou ou foi revogado." }` |
| Corpo inválido (PIN ≠ 4 dígitos etc.) | 400 | `ValidationProblemDetails` |
| PIN incorreto | 400 | `{ "error": "PIN incorreto. Tentativas restantes: N.", "remainingAttempts": N }` |
| Valor recebido inválido | 400 | `{ "error": "<PaymentError ou 'Valor recebido inválido.'>" }` |
| Conferência de recebimento ausente | 409 | `{ "error": "Confirme o recebimento e a forma de pagamento antes do PIN." }` |
| Pedido sem PIN de entrega | 409 | `{ "error": "Este pedido não possui PIN de entrega." }` |
| Não é a próxima parada / pedido ainda não saiu | 409 | `{ "error": "Esta entrega não é a próxima da rota ou o pedido ainda não saiu para entrega." }` |
| Outra confirmação simultânea | 409 | `{ "error": "Outra confirmação aconteceu ao mesmo tempo. Atualize a rota e confira o próximo cliente.", "remainingAttempts": N }` |
| Limite de tentativas do PIN atingido | 423 | `{ "error": "Limite de tentativas do PIN atingido. Peça ajuda à loja.", "remainingAttempts": 0 }` |

O PIN aceita **5 tentativas**; depois disso a entrega fica bloqueada por **15 minutos** a partir da
última tentativa.

#### GET `/api/public/deliveries/{token}`
Link individual (quando a loja não cria rota). **200:** `PublicDeliveryRouteResponseDto` com uma
única parada. **404**; **410** `{ "error": "Este link de entrega expirou ou foi revogado." }`.

#### POST `/api/public/deliveries/{token}/deliver`
Mesmo corpo e mesmos códigos do link de rota, com um detalhe: o `409` de estado inválido devolve
`{ "error": "O pedido ainda não saiu para entrega ou a entrega já foi encerrada." }` e o `409` de
concorrência devolve `"...Atualize a entrega antes de tentar novamente."`.

---

## 21. Adicionais (Vendedor)

Complementos de produto por loja. Todas as rotas usam `StoreAccess` (`SellerOnly` ou `Admin` com
`X-Admin-Store-Context` válido para a loja) e resolvem o dono no servidor — um `storeId` de outra
loja devolve `403`.

`StoreAdditionalDto`:
```json
{
  "id": "guid",
  "storeId": "guid",
  "groupId": "guid",
  "groupName": "Extras",
  "name": "Bacon extra",
  "description": "Fatias crocantes",
  "price": 5.00,
  "isActive": true,
  "displayOrder": 0,
  "productCount": 3
}
```

### GET `/api/stores/{storeId}/additionals`
**200:** `IReadOnlyCollection<StoreAdditionalDto>`; **401** sem identidade; **403**.

### GET `/api/stores/{storeId}/additionals/groups`
**200:** `IReadOnlyCollection<StoreAdditionalGroupDto>` — `{ id, name, isActive }`. Os grupos são
derivados dos `optionGroups` dos produtos da loja (mais o grupo legado `Extras`, quando existir
adicional antigo sem vínculo); grupos novos são criados automaticamente na primeira listagem.

### POST `/api/stores/{storeId}/additionals`
Corpo `StoreAdditionalRequestDto`:

| Campo | Regra |
| --- | --- |
| `name` | obrigatório, máx. 100 |
| `description` | opcional, máx. 300 |
| `groupId` | obrigatório (`GET .../groups` para obter) |
| `price` | ≥ 0, até 2 casas decimais |
| `isActive` | padrão `true` |
| `displayOrder` | ≥ 0 |

**Response 201:** `StoreAdditionalDto` com `Location` para a listagem; **400** validação
(`ValidationProblemDetails`); **401**; **403/404**.

### PUT `/api/stores/{storeId}/additionals/{additionalId}`
Mesmo corpo e regras. **200** `StoreAdditionalDto`; **400/401/403/404**.

### PATCH `/api/stores/{storeId}/additionals/{additionalId}/status`
Corpo `{ "isActive": false }`. **200** `StoreAdditionalDto`; **401/403/404**.

### DELETE `/api/stores/{storeId}/additionals/{additionalId}`
**204**; **401/403/404**; **409** `{ "error": "Não é possível excluir um adicional associado a produtos." }`
quando ainda existem produtos vinculados.

---

## 22. Impressão (Vendedor e Agente)

Há dois caminhos de impressão automática, e eles não se misturam — a fila de cada um é separada pelo
campo `deliveryChannel` do `OrderPrintJob`:

- **Agente desktop** (`deliveryChannel = browser`): consulta a fila com a própria sessão do vendedor
  (`SellerOnly`); a loja vem do claim `sub`.
- **Agente Android** (`deliveryChannel = serverAgent`): o celular emparelha uma vez com um código
  exibido no painel e passa a usar um token opaco de dispositivo. Esse token **não** é JWT e **não**
  satisfaz nenhuma policy de usuário; a loja vem da linha do dispositivo no banco, nunca do corpo da
  requisição. Uma loja tem no máximo um dispositivo emparelhado — parear outro substitui o anterior.

### GET `/api/printer-config/presets`
**200:** `IReadOnlyCollection<PrinterPresetResponseDto>` — `{ id, name, manufacturer, connectionType,
paperWidth, commandSet, adapterId, description, isActive }`.

### GET `/api/printer-config/store`
**200:** `StorePrinterConfigResponseDto`; **204** `No Content` quando a loja ainda não configurou
impressora. Isso é ausência de configuração, **não** erro.

### PUT `/api/printer-config/store`
Corpo `StorePrinterConfigRequestDto`:

| Campo | Regra |
| --- | --- |
| `printerPresetId` | obrigatório |
| `printerName` | máx. 120 |
| `connectionType` | opcional — `android-bluetooth`, `wifi`, `local-agent`, `browser-print` ou `mock`; `null`, ausente ou string vazia mantém o transporte do preset. Com `deliveryMode = server-agent` só `wifi` e `android-bluetooth` imprimem de fato (ver abaixo) |
| `deliveryMode` | obrigatório — `browser` ou `server-agent` (ausente cai no padrão `browser`, para um cliente antigo não ligar o agente por acidente); fora desses dois valores é 400 |
| `macAddress` | máx. 50 — MAC Bluetooth no formato `AA:BB:CC:DD:EE:FF`; obrigatório para o agente imprimir quando `connectionType = android-bluetooth` |
| `wifiIpAddress` | máx. 45; IPv4 de rede local (`10.*`, `172.16–31.*`, `192.168.*`) ou nulo quando não usa Wi-Fi |
| `wifiPort` | 1–65535, padrão 9100 |
| `copies` | 1–5, padrão 1 |
| `autoPrint` / `autoCut` | bool |
| `printKitchenCopy` / `printCounterCopy` | padrão `true` |
| `printCustomerReceipt` / `printLogo` | padrão `false` |
| `highlightOrderNumber` | padrão `true` |
| `printPhoneNumber` / `printAddress` / `printOrderNotes` / `printDeliveryDriver` | conteúdo do cupom, padrão `true` |
| `printItemOptions` | opções e adicionais do item, padrão `true` (a observação do item é sempre impressa) |
| `itemPriceLayout` | `auto` ou `two-lines`, padrão `auto` |
| `paperWidth` | `58mm` (32 colunas) ou `80mm` (48 colunas), padrão `58mm` |
| `printerCatalogId` | máx. 80 — id do catálogo do frontend quando o preset não é um id de catálogo |
| `footerText` | máx. 200 |

**200:** `StorePrinterConfigResponseDto` (inclui `id` e `storeId`, com os mesmos campos de volta —
inclusive `connectionType`, que vem `null` quando a loja nunca escolheu um transporte explícito).
**400:** mensagem de validação do ModelState (por exemplo `wifiPort` fora de 1–65535, `paperWidth`
diferente de `58mm`/`80mm`, `itemPriceLayout` diferente de `auto`/`two-lines`, `connectionType` fora
do catálogo de transportes) ou `"Informe um IP de rede local valido para o Wi-Fi."`.

`connectionType` é o transporte que o vendedor escolheu na tela e é gravado como **padrão da loja**:
a configuração é uma linha por loja, então o valor vale para todos os dispositivos que não tenham
escolhido um transporte próprio — o app guarda a escolha feita em cada aparelho, e ela prevalece
sobre este campo no reload daquele aparelho. Por isso o cliente só envia o campo quando houve escolha
explícita; ao trocar de preset ou de impressora local o valor vai `null`, para não fixar para a loja
inteira o transporte que o preset já implica. O `PUT` substitui a linha inteira, então `null` também
**apaga** um padrão gravado antes por outro aparelho — não significa "mantém o que está gravado".
Linhas gravadas antes do campo existir ficam com `connectionType: null`, e aí o cliente volta a
derivar o transporte do preset.
String vazia (`""`) é gravada como `null` — equivale a não escolher; só espaços ou um valor fora do
catálogo (incluindo um `\n` no fim) é recusado com 400.

`deliveryMode` e `connectionType` não são independentes: o celular Android pareado só imprime ESC/POS
sozinho por **Wi-Fi** (TCP 9100 na rede da loja) ou por **Bluetooth SPP** (`android-bluetooth`, no MAC
gravado em `macAddress`). O servidor aceita a combinação `server-agent` com qualquer transporte do
catálogo, porque a linha é uma só e o seller pode estar no meio de uma correção; quem decide na hora de
imprimir é o app, que responde os demais transportes como `failed`, com uma mensagem pedindo Wi-Fi ou
Bluetooth — o cupom não sai, mas o pedido aparece na lista de pendências do painel e pode ser reimpresso.
Por isso o painel troca a seleção: escolher `server-agent` com um transporte
que o celular não imprime pina `connectionType = wifi` na hora, e escolher `local-agent`,
`browser-print` ou `mock` com `server-agent` ligado devolve a fila para o navegador
(`deliveryMode = browser`).

`paperWidth` é autoritativo para o layout: o preset apenas o pré-seleciona na tela, porque uma
impressora instalada pode ser 58mm ou 80mm independentemente do modelo.

### POST `/api/printer-config/wifi-print`
Envia bytes ESC/POS crus direto para uma impressora de rede local.

```json
{ "ipAddress": "192.168.0.50", "port": 9100, "base64Data": "<escpos em base64>" }
```

Só IPs privados (`10.*`, `172.16–31.*`, `192.168.*`) são aceitos. `port` cai para `9100` quando
ausente ou `0`. O frontend envia o `wifiPort` salvo em `PUT /store`; o fallback 9100 existe para
clientes antigos que não enviavam a porta. Porta negativa ou acima de `65535` é rejeitada — nunca
cai silenciosamente no padrão.

**200:** `{ "ok": true, "message": "Enviado para a impressora Wi-Fi." }`

**400:** `application/problem+json` — o texto da rejeição chega em `detail` (o
`ProblemDetailsMiddleware` reescreve todo 4xx; o frontend lê `detail`).

```json
{ "status": 400, "type": "https://httpstatuses.com/400", "title": "Bad Request",
  "detail": "Apenas IPs de rede local sao permitidos.", "instance": "/api/printer-config/wifi-print",
  "traceId": "..." }
```

| `detail` | Quando |
| --- | --- |
| `"IP e dados sao obrigatorios."` | `ipAddress` ou `base64Data` vazio |
| `"Apenas IPs de rede local sao permitidos."` | IP público, hostname ou IPv6 |
| `"Porta invalida."` | `port < 0` ou `port > 65535` |
| `"Dados da impressao em base64 invalidos."` | `base64Data` que não decodifica |
| `"Falha ao conectar na impressora: ..."` | TCP recusado/timeout após as validações |

### GET `/api/seller/printing/jobs`
Fila de impressão pendente do vendedor, paginada por cursor.

| Query | Padrão |
| --- | --- |
| `afterCursor` | `0` |
| `limit` | `50` |

**200:** `PendingPrintJobsResponseDto`
```json
{
  "items": [
    {
      "cursor": 120,
      "orderId": "guid",
      "storeId": "guid",
      "orderCode": "A1B2C3",
      "acceptanceSequence": 42,
      "acceptedAtUtc": "2026-05-27T18:00:00Z",
      "status": "pending",
      "attemptCount": 0,
      "lastError": null
    }
  ],
  "nextCursor": 120,
  "hasMore": false
}
```

### POST `/api/seller/printing/jobs/{orderId}/result`
Corpo `RecordPrintJobResultRequestDto`:
```json
{ "success": true, "ambiguous": false, "operationKey": "guid-op", "message": null }
```
> `ambiguous: true` é para quando o agente **não sabe** se o spooler aceitou os bytes.

**200:** `RecordPrintJobResultResponseDto` (`notFound`, `job`); **404** quando o pedido não pertence
à loja ou não está na fila.

### POST `/api/seller/printing/agent/pairing-code`
`SellerOnly`. Emite um código de 6 caracteres para o app Android digitar. O código vence em 10
minutos, serve para **um** aparelho e o mais recente invalida os anteriores ainda não usados.

**200:**
```json
{ "code": "K7HM2Q", "expiresAtUtc": "2026-11-30T19:10:00Z" }
```
Alfabeto sem `I`, `O`, `0` e `1` (32 símbolos), para não ser confundido ao digitar. **404** quando o
vendedor ainda não tem loja.

### GET `/api/seller/printing/agent/status`
`SellerOnly`. Estado do aparelho emparelhado na loja do vendedor.

**200:** `PrintAgentStatusResponseDto`
```json
{
  "paired": true,
  "deviceName": "Celular da cozinha",
  "platform": "android",
  "appVersion": "1.4.0",
  "lastSeenAtUtc": "2026-11-30T19:02:11Z",
  "isOnline": true
}
```
`paired: false` com os demais campos nulos quando não há aparelho ativo (nunca pareado ou
desemparelhado). `isOnline` é `true` quando o último sinal (`heartbeat`, `jobs/next` ou `pair`) foi
visto nos últimos 2 minutos. **404** quando o vendedor não tem loja.

### DELETE `/api/seller/printing/agent`
`SellerOnly`. Revoga o token do aparelho e devolve à fila, imediatamente, os trabalhos que ele estava
segurando sob reserva. O token antigo passa a receber **401** na requisição seguinte.

**204:** sempre que o vendedor tem loja — inclusive quando não havia nenhum aparelho pareado. **404**
quando não tem loja.

### GET `/api/seller/printing/agent/jobs`
`SellerOnly`. Cupons que o aparelho informou como `failed` ou `ambiguous` na loja do vendedor. O
agente **nunca** volta a pegar esses trabalhos sozinho, então é esta lista que o painel usa para
oferecer a reimpressão. Ordenada do mais recente para o mais antigo, no máximo 50 itens.

**200:** `PrintAgentAttentionResponseDto`
```json
{
  "items": [
    {
      "cursor": 812,
      "orderId": "3f0c...",
      "orderCode": "URB-4X2K9",
      "status": "failed",
      "attemptCount": 1,
      "lastError": "Sem papel na impressora",
      "acceptedAtUtc": "2026-11-30T19:01:00Z",
      "updatedAtUtc": "2026-11-30T19:01:40Z"
    }
  ]
}
```
`status` é `failed` (a impressora certamente não imprimiu) ou `ambiguous` (situação desconhecida).
Um pedido cuja **reimpressão mais recente** foi concluída pelo aparelho sai da lista — o cupom chegou ao
papel e uma segunda reimpressão seria duplicata; a linha original continua no histórico com o status
antigo. Se uma reimpressão posterior falhar de novo, o pedido volta à lista, porque o cliente ainda não
tem o cupom. **404** quando o vendedor não tem loja.

### POST `/api/seller/printing/agent/jobs/{cursor}/reprint`
`SellerOnly`. Enfileira um **novo** trabalho `Pending` com `IsReprint = true` para a mesma venda,
renderizado com a configuração de impressora vigente agora (é o caminho para o vendedor corrigir o
endereço e imprimir de novo). O trabalho original permanece como histórico, com o status que tinha.
Só aceita trabalhos `failed` ou `ambiguous` do canal `server-agent`.

Idempotente por venda: se já existe uma reimpressão `Pending`/`Claimed` daquele pedido, devolve o
cursor dela em vez de enfileirar uma segunda cópia. As reimpressões de um mesmo pedido são
serializadas no servidor (transação + advisory lock do PostgreSQL), então dois cliques simultâneos —
inclusive de abas ou réplicas diferentes — nunca enfileiram duas cópias.

**200:** `PrintAgentReprintResponseDto`
```json
{ "cursor": 815 }
```
**404** quando o trabalho não existe, é de outra loja ou não está em `failed`/`ambiguous`.
**409** em dois casos, com a razão em `detail` (problem+json):
```json
{ "detail": "Este cupom já foi impresso pela reimpressão anterior." }
```
```json
{ "detail": "A loja não tem impressora configurada." }
```
O primeiro é a proteção contra duplicata: quando a reimpressão mais recente do pedido já foi
concluída pelo aparelho, o cupom está no balcão e uma nova cópia é recusada.

### POST `/api/print-agent/pair`
**Anônimo** (o código é a credencial), limitado por IP (`RateLimiting:PrintAgentPairPermitLimit`,
padrão 10 tentativas por 10 minutos).

```json
{ "code": "K7HM2Q", "deviceName": "Celular da cozinha", "platform": "android", "appVersion": "1.4.0" }
```

| Campo | Regra |
| --- | --- |
| `code` | obrigatório, 6 letras/dígitos; maiúsculas e minúsculas são equivalentes |
| `deviceName` | máx. 120 — padrão `Celular da loja` |
| `platform` | máx. 30 |
| `appVersion` | máx. 40 |

**200:** `PrintAgentPairResponseDto`
```json
{ "token": "<43 caracteres base64url>", "deviceId": "guid", "storeId": "guid", "deviceName": "Celular da cozinha", "connectionType": "wifi" }
```
O `token` é devolvido **uma única vez** — o servidor guarda só o hash. O app deve gravá-lo no
AndroidKeyStore e enviá-lo em `Authorization: Bearer <token>` nas rotas `/api/print-agent/*`.

`connectionType` é o transporte da impressora da loja no momento do pareamento (`wifi`,
`android-bluetooth`, …), ou `null` quando a loja ainda não tem impressora configurada. Ele existe
para o app pedir a permissão de Bluetooth do Android (`BLUETOOTH_CONNECT`, obrigatória a partir do
Android 12) **com a tela na frente do seller**: quando o agente imprime, o painel está fechado e não
há ninguém para responder ao diálogo. Leia `connectionType` e peça a permissão quando for
`android-bluetooth`; para os outros transportes ela não é usada.

Um segundo pareamento substitui o aparelho anterior (um agente por loja): o token antigo deixa de
autenticar e os trabalhos que ele segurava sob reserva voltam imediatamente para `pending`.

**400:** código desconhecido, vencido ou já usado — todos com a mesma mensagem, para a resposta não
servir de oráculo:
```json
{ "detail": "Código inválido ou expirado. Gere um novo código no painel." }
```
**429:** orçamento de tentativas por IP esgotado.

### POST `/api/print-agent/jobs/next`
Dispositivo. Retira o próximo trabalho pendente **do canal `serverAgent`** da loja do aparelho, sob
uma reserva de 3 minutos, e devolve os bytes finais do cupom.

**200:** `PrintAgentClaimedJobDto`
```json
{
  "cursor": 987,
  "orderId": "guid",
  "orderCode": "A1B2C3",
  "acceptanceSequence": 42,
  "attemptCount": 1,
  "claimToken": "<43 caracteres>",
  "claimedUntilUtc": "2026-11-30T19:05:00Z",
  "payloadBase64": "<escpos em base64>",
  "payloadSha256": "<sha-256 hex minúsculo>",
  "targetSnapshotJson": "{\"PrinterName\":\"Impressora do balcão\",\"ConnectionType\":\"wifi\",\"WifiIpAddress\":\"192.168.0.50\",\"WifiPort\":9100,\"MacAddress\":null}"
}
```

- `targetSnapshotJson` é o `PrintOrderTargetSnapshot` serializado com o `JsonSerializer` padrão, ou
  seja, com os nomes em **PascalCase** (`PrinterName`, `ConnectionType`, `WifiIpAddress`, `WifiPort`,
  `MacAddress`) — é esse formato que o app Android lê. O snapshot é congelado na aceitação: mudar a
  impressora depois não altera o cupom já aceito, só os próximos. Uma loja Bluetooth recebe
  `"ConnectionType":"android-bluetooth","MacAddress":"00:11:22:AA:BB:CC"`, com IP e porta nulos; o MAC
  vai como o seller gravou, e o app aceita qualquer caixa e normaliza para maiúsculas.
- O destino depende do `ConnectionType` do snapshot. `wifi` usa `WifiIpAddress`/`WifiPort` por TCP
  escravo; `android-bluetooth` usa `MacAddress` pelo Serial Port Profile, com o UUID padrão
  `00001101-0000-1000-8000-00805F9B34FB`. Snapshot sem `ConnectionType` mas com IP continua sendo Wi-Fi
  (compatibilidade com trabalhos antigos). Qualquer outro transporte — `local-agent`, `browser-print`,
  `mock` — ou um endereço ausente/malformado não é impresso: o app responde `failed` com a mensagem na
  lista de pendências, em vez de tentar adivinhar. No Bluetooth, falhar em abrir o socket também é
  `failed`; um timeout ao escrever depois do socket aberto é `ambiguous`, porque os bytes podem ter
  saído.

- Os bytes são finais: o app **não** re-renderiza o cupom, só envia o que recebeu. Um trabalho sem
  bytes gravados (a aceitação não conseguiu renderizar) é renderizado agora, uma vez, e persistido.
  Se essa renderização também falhar, o trabalho passa a `failed` na hora (sem reserva, com
  `lastError`) e só volta a imprimir por uma reimpressão pedida pelo vendedor.
- Um trabalho nunca é entregue duas vezes enquanto a reserva vale — a retirada usa
  `FOR UPDATE SKIP LOCKED`. Reservas vencidas voltam para `pending` antes da próxima retirada, com
  `lastError` explicando o motivo, e podem ser reentregues com um `claimToken` novo.
- `payloadSha256` permite conferir a transferência antes de mandar para a impressora.

**204:** fila vazia para esse canal. **401:** token desconhecido ou revogado.

### POST `/api/print-agent/jobs/{cursor}/ack`
Dispositivo. Informa o que aconteceu com os bytes.

```json
{ "claimToken": "<o mesmo recebido em jobs/next>", "outcome": "completed", "message": null, "operationKey": "guid-op" }
```

| `outcome` | Efeito |
| --- | --- |
| `completed` | trabalho `completed`, com `completedAtUtc` |
| `failed` | trabalho `failed`; `message` (máx. 500) vai para `lastError`. A loja corrige e reimprime |
| `ambiguous` | trabalho `ambiguous` — o app **não sabe** se a impressora aceitou. Nunca há reprocessamento automático |

**200:** `PrintAgentAckResult` — `{ "outcome": 0, "status": "completed" }`. `outcome` é o enum
numérico (`0` `Accepted`, `1` `NotFound`, `2` `StaleClaim`) porque a WebApi não serializa enums como
string; o app confere só o status HTTP. Um ack repetido para um trabalho já `completed` também devolve
**200** (`status: "completed"`): a resposta anterior pode ter se perdido na rede, e o cupom já saiu uma
vez.

**404 e 409:** chegam como `application/problem+json` do `ProblemDetailsMiddleware`, sem o corpo de
`PrintAgentAckResult` — o status é o contrato. **404:** o trabalho não pertence à loja do dispositivo
(ou não é do canal `serverAgent`). **409:** `claimToken` desconhecido ou reserva já liberada; o app
**não** deve repetir esse ack, o trabalho volta à fila e será reentregue com outro token.

### POST `/api/print-agent/heartbeat`
Dispositivo. Marca presença e reporta a versão do app; é o que mantém `isOnline: true` no painel.

```json
{ "appVersion": "1.4.0" }
```

**204:** presença registrada. **401:** token revogado (o app deve voltar à tela de emparelhamento).

---

## 23. Bairros e Cidades

`NeighborhoodSearchResultDto`:
```json
{
  "id": "guid",
  "name": "Centro",
  "displayName": null,
  "latitude": -22.9,
  "longitude": -43.2,
  "isActive": true,
  "freightRate": { }
}
```

### GET `/api/neighborhoods/cities`
**200:** `IReadOnlyCollection<CityResponseDto>` — `{ id, name, uf }`. `StoreAccess`.

### GET `/api/neighborhoods/cities/{cityId}/search`
`StoreAccess`. Query: `storeId` (opcional, para calcular frete), `search` (texto livre),
`activeOnly` (padrão `true`). **200:** `IReadOnlyCollection<NeighborhoodSearchResultDto>`.

### GET `/api/neighborhoods/cities/{cityId}/map`
`StoreAccess`. Query: `storeId` (opcional). **200:** `NeighborhoodMapResponseDto` — `city`,
`items` (`neighborhoodId`, `name`, `displayName`, `latitude`, `longitude`, `rate`,
`estimatedDeliveryTimeMinutes`, `active`) e `withoutCoordinates` (`neighborhoodId`, `name`,
`displayName`).

### POST `/api/neighborhoods/import-by-city`
`SellerOnly` — importação de dados operacionais globais, não exposta no dashboard delegado.
Corpo `ImportNeighborhoodsByCityRequestDto`:
```json
{ "city": "Rio de Janeiro", "uf": "RJ", "storeId": null }
```
`city` e `uf` obrigatórios; **400** sem corpo quando faltam.

**200:** `ImportNeighborhoodsResultDto` — `{ city, uf, found, created, updated, ignored }`.

---

## 24. Landing Page (Conteúdo)

Rotas sob `api/landingpagecontent` (rota por `[controller]`, minúscula, sem hífen).

`LandingPageContentResponseDto`:
```json
{
  "id": "guid",
  "section": "hero",
  "key": "title",
  "value": "Venda pelo WhatsApp",
  "displayOrder": 0,
  "isActive": true,
  "description": null,
  "createdAt": "2026-05-27T18:00:00Z",
  "updatedAt": "2026-05-27T18:00:00Z"
}
```
> `createdAt`/`updatedAt` não têm sufixo `Utc`.

### GET `/api/landingpagecontent`
Anônimo. **200:** `LandingPageContentResponseDto[]`.

### GET `/api/landingpagecontent/section/{section}`
Anônimo. **200:** `LandingPageContentResponseDto[]` da seção indicada.

### GET `/api/landingpagecontent/{id}`
`AdminOnly`. **200**; **404**.

### POST `/api/landingpagecontent`
`AdminOnly`. Corpo `LandingPageContentRequestDto`:

| Campo | Regra |
| --- | --- |
| `section` | obrigatório, máx. 80 |
| `key` | obrigatório, máx. 120 |
| `value` | obrigatório |
| `displayOrder` | inteiro, padrão 0 |
| `isActive` | padrão `true` |
| `description` | opcional, máx. 500 |

**Response 201** com `Location` para `GET /{id}`; **400** validação.

### PUT `/api/landingpagecontent/{id}`
`AdminOnly`, mesmo corpo. **200**; **400**; **404** (`KeyNotFoundException` é traduzido).

### DELETE `/api/landingpagecontent/{id}`
`AdminOnly`. **204**; **404**.

---

## 25. Operações e Manutenção (Admin)

Todas as rotas desta seção exigem `AdminOnly`.

### GET `/api/admin/operations/outbox`
Snapshot operacional do Outbox. **200:** `OutboxOperationsResponse`
```json
{
  "generatedAtUtc": "2026-05-27T18:00:00Z",
  "status": "healthy",
  "backlogThreshold": 100,
  "totals": { "pending": 0, "processing": 0, "processed": 120, "failed": 1,
              "oldestBacklogAtUtc": null, "oldestBacklogAgeSeconds": null },
  "business": { "channel": "business", "pending": 0, "processing": 0, "processed": 80,
                "failed": 0, "oldestBacklogAtUtc": null, "oldestBacklogAgeSeconds": null },
  "communications": { "channel": "communications", "pending": 0, "processing": 0, "processed": 40,
                      "failed": 1, "oldestBacklogAtUtc": "2026-05-27T17:00:00Z",
                      "oldestBacklogAgeSeconds": 3600 },
  "messages": { "pending": 0, "processing": 0, "processed": 120, "failed": 1,
                "oldestBacklogAtUtc": null, "oldestBacklogAgeSeconds": null },
  "workers": { "available": true, "status": "healthy", "message": null,
               "workers": [ { "role": "Business", "queues": ["business"],
                              "lastHeartbeatUtc": "2026-05-27T17:59:50Z",
                              "heartbeatAgeSeconds": 10, "status": "healthy",
                              "source": "heartbeat" } ] },
  "dependencies": [ { "name": "postgres", "status": "healthy", "durationMs": 3, "message": null } ]
}
```
Valores de `status`: `healthy`, `degraded`, `unhealthy`, `unknown`, `not_configured`. A resposta nunca
inclui mensagens de exceção, payloads ou dados de conexão.

### Rotas de outbox (`api/outbox`)
Conjunto legado mantido para dashboards existentes; a visão autoritativa por handler é a de
`/api/admin/operations/outbox`.

#### GET `/api/outbox/summary`
**200:** contadores por mensagem (`pending`, `processing`, `processed`, `failed`) e `deliveries` com
`business`/`communications`, cada um com os mesmos quatro contadores por entrega de handler.

#### GET `/api/outbox/failed`
Query `page` (padrão 1, mínimo 1) e `pageSize` (padrão 20, máximo 100). **200:**
`{ page, pageSize, totalItems, totalPages, items }`, ordenado por `occurredAtUtc` decrescente.
Cada item: `{ id, type, aggregateId, aggregateType, occurredAtUtc, attemptCount, lastError }` com o
erro higienizado (`OutboxErrorSanitizer`).

#### POST `/api/outbox/{id}/retry`
Reenfileira **apenas** as entregas de handler com `Failed` e devolve a mensagem para `Pending`;
entregas já processadas não são reenviadas.

**204**; **404** id inexistente; **400** `{ "error": "Only failed messages can be retried." }`.

### GET `/api/admin/cloudinary/orphan-images`
Dry-run: lista candidatos a órfãos sob `stores/`, nunca apaga. Query `maximumAssets` e
`minimumAgeMinutes` (ambos limitados ao máximo configurado).

**200:** `StoreImageOrphanScanResultDto` — `prefix`, `minimumAgeMinutes`, `scannedCount`,
`referencedCount`, `recentCount`, `unknownAgeCount`, `outsidePrefixCount`,
`orphans` (`publicId`, `createdAtUtc`, `ageMinutes`, `isPending`) e `truncated`.

### POST `/api/admin/cloudinary/orphan-images/cleanup`
Corpo `StoreImageOrphanCleanupRequestDto`:
```json
{ "confirm": true, "maximumAssets": null, "minimumAgeMinutes": null, "maximumDeletions": null }
```
Sem `confirm: true` nada é apagado: **400**
`{ "error": "Confirmation required. Resend the request with confirm=true to delete orphan images.", "requiresConfirmation": true, "prefix": "stores/" }`.

**200:** `StoreImageOrphanCleanupResultDto` — `prefix`, `minimumAgeMinutes`,
`confirmationRequired`, `scannedCount`, `orphanCount`, `deletedCount`, `failedCount`, `truncated`,
`deletedPublicIds`, `failures` (`publicId`, `error`).

### POST `/api/admin/migrate-images`
Migração one-shot de imagens legadas para o layout `stores/{slug}/products/` e
`stores/{slug}/store-media/`. **200:** `{ totalMoved, errors[], details[] }`, com `details`
limitado a 50 itens. Operação idempotente por tentativa: imagens já migradas falham no rename e
aparecem em `errors`.

### POST `/api/admin/import-neighborhoods-rj`
Enfileira (Hangfire) a importação OSM para as 92 cidades do RJ. **200:**
`{ "message": "Importacao OSM iniciada para 92 cidades do RJ", "cities": 92 }`.

### POST `/api/admin/import-neighborhoods-google?uf=RJ`
Enfileira (Hangfire) o importador Google Places (New) para a UF informada (`RJ` por padrão).
**200:** `{ "message": "Importacao Google Places (New) iniciada para <uf>" }`.

### POST `/api/admin/delivery-neighborhoods`
Cria bairro de entrega global (dado de referência compartilhado por todas as lojas da cidade).
Vendedores só conseguem adicionar bairro à **própria** cidade via
`POST /api/stores/delivery-neighborhoods`; criação livre para qualquer cidade é exclusiva do admin.

Corpo `CreateDeliveryNeighborhoodRequestDto`: `{ "neighborhood": "Centro", "city": "Rio de Janeiro" }`.

**201:** `DeliveryNeighborhoodResponseDto`; **409**
`{ "error": "Já existe um bairro com esse nome nesta cidade." }`.

---

## Enums

### OrderStatus
| Valor | Nome |
|---|---|
| 1 | Created |
| 2 | PendingPayment |
| 3 | Received |
| 4 | Preparing |
| 5 | Ready |
| 6 | OnDelivery |
| 7 | Delivered |
| 8 | Cancelled |

### PaymentMethod
| Valor | Nome |
|---|---|
| 1 | PixOnline (legado; não aceito em pedido novo) |
| 2 | CardOnline (legado; não aceito em pedido novo) |
| 3 | CashOnDelivery (dinheiro na entrega) |
| 4 | CardOnDelivery (cartão genérico na entrega; legado) |
| 5 | PixOnDelivery (Pix na maquininha na entrega) |
| 6 | DebitOnDelivery (débito na maquininha na entrega) |
| 7 | CreditOnDelivery (crédito na maquininha na entrega) |

Os valores são persistidos como inteiros e nunca são renumerados.

### FulfillmentType
| Valor | Nome |
|---|---|
| 1 | Delivery (entrega) |
| 2 | PickUp (retirada) |

### PaymentStatus
| Valor | Nome |
|---|---|
| 1 | Pending |
| 2 | Paid |
| 3 | Failed |
| 4 | Cancelled |
| 5 | Refunded |

### PaymentGateway
| Valor | Nome |
|---|---|
| 1 | MercadoPago |
| 2 | Mock (Pix simulado, prazo em `expiresAtUtc`) |

### SellerSubscriptionBillingStatus
| Valor | Nome |
|---|---|
| 1 | Active |
| 2 | Overdue |
| 3 | Blocked |

### SubscriptionBillingPeriod
| Valor | Nome |
|---|---|
| 1 | Monthly |
| 2 | Annual |

### StoreDeliveryDriverStatus
| Valor | Nome |
|---|---|
| 1 | Pending |
| 2 | Active |
| 3 | Revoked |

### DeliveryRouteStatus
| Valor | Nome |
|---|---|
| 1 | Active |
| 2 | Completed |
| 3 | Revoked |
| 4 | Expired |

> `Expired` é derivado de `expiresAtUtc` no momento da leitura; não é persistido.

---

## Políticas de Autorização

| Policy | Roles |
|---|---|
| `CustomerOnly` | Customer |
| `SellerOnly` | Seller |
| `AdminOnly` | Admin |
| `StoreAccess` | Seller **ou** Admin com o header `X-Admin-Store-Context` válido e correspondente à loja |

`StoreAccess` é a policy da maioria das rotas `/api/stores/{storeId}/...`: o vendedor mantém o
comportamento histórico de dono da loja; o administrador só passa quando anexa um contexto de loja
válido no header, validado no servidor.

O token JWT deve conter os claims:
- `sub` ou `ClaimTypes.NameIdentifier`: GUID do usuário
- `role`: papel do usuário (Customer, Seller, Admin)

---

## Códigos de Erro Comuns

| Status | Significado |
|---|---|
| 200 | Sucesso |
| 201 | Criado |
| 204 | Sem conteúdo (DELETE/operações sem retorno) |
| 400 | Requisição inválida (validação) |
| 401 | Não autenticado |
| 403 | Proibido (sem permissão) |
| 404 | Não encontrado |
| 409 | Conflito (loja fechada, bloqueada, pedido inválido) |
| 423 | Bloqueado (lockout por muitas tentativas de login) |
