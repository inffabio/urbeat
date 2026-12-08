---
name: urbeat
description: A local-first delivery marketplace that makes small merchants look big.
colors:
  brand-green: "#6eaf4a"
  brand-green-dark: "#5fa13d"
  brand-green-soft: "#e8f5e9"
  primary: "#D54A51"
  primary-dark: "#B63A41"
  primary-soft: "#FDECEE"
  success-green: "#119441"
  bg: "#ede9e3"
  bg-warm: "#fbf7f2"
  surface: "#ffffff"
  surface-soft: "#fff8f0"
  hairline-warm: "#f3efe9"
  text-primary: "#171717"
  ink: "#161616"
  ink-soft: "#3a3632"
  slate-warm: "#565049"
  text-secondary: "#5a5a63"
  muted-strong: "#6f6f6f"
  text-muted: "#767680"
  muted-warm: "#b5a89e"
  border-light: "#eadfd6"
  border-medium: "#d6d0cc"
  brown: "#6c4634"
  error: "#D32F2F"
  error-soft: "#fef2f2"
  error-border: "#fecaca"
  onboarding-green: "#6eaf4a"
  onboarding-green-dark: "#5fa13d"
  onboarding-green-soft: "#e8f5e9"
  dashboard-primary: "#6d5df2"
  dashboard-orange: "#ff4b1f"
  dashboard-text: "#111426"
  dashboard-muted: "#7d8298"
  dashboard-line: "#e7e9f3"
  dashboard-green: "#19b86a"
  admin-green-950: "#0b2016"
  admin-green-800: "#163f2b"
  admin-green-600: "#2f7a4e"
  admin-ink: "#14211a"
  admin-canvas: "#f3f7f3"
typography:
  body:
    fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  headline:
    fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "29px"
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: "-0.04em"
  title:
    fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "0.3px"
  label:
    fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.3px"
rounded:
  sm: "10px"
  md: "14px"
  lg: "18px"
  xl: "26px"
  "2xl": "34px"
  full: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "7": "32px"
  "8": "40px"
shadows:
  sm: "0 8px 22px rgba(33, 20, 8, .07)"
  md: "0 14px 34px rgba(33, 20, 8, .09)"
  lg: "0 30px 90px rgba(0, 0, 0, .18)"
  none: "0 0 0 transparent"
components:
  # Os componentes abaixo são da vitrine (loja, produto, carrinho, checkout).
  # Aqui "{colors.primary}" resolve para o bordô #D54A51 — o acento da vitrine.
  # Nas superfícies de marca (landing, login/cadastro, /configurar-loja, admin)
  # a cor equivalente é "{colors.brand-green}" (#6eaf4a). Ver §2.0 e §2.1.
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    typography: "{typography.title}"
    rounded: "{rounded.full}"
    padding: "16px 20px"
  button-primary-active:
    backgroundColor: "{colors.primary-dark}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.primary}"
    typography: "{typography.title}"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "16px"
  input-field:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "14px 16px"
  chip-category:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    padding: "0 10px"
  chip-category-active:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
---

# Design System: urbeat

> **Este documento descreve o código.** A fonte da verdade é `frontend/src`; se o CSS divergir daqui, o CSS está certo e o documento deve ser atualizado. As dívidas visuais conhecidas estão listadas no final, não escondidas em regras.

## 1. Mapa das superfícies

O app tem **cinco sistemas visuais distintos**, não um. Cada um tem escopo próprio e não deve vazar para o outro.

A **identidade da marca é verde**: o emblema/ícone usa `#68a440` e o tema de onboarding/landing usa `#6eaf4a`. O bordô `#D54A51` **não** é a cor da marca — é o acento da vitrine, o "vivo" que faz a loja parecer um estabelecimento de bairro em vez de uma página corporativa. Essa separação é deliberada: quem descobre o urbeat vê verde; quem entra na loja de um lojista vê bordô.

| Superfície | Escopo | Tokens | Paleta |
|---|---|---|---|
| **Produto** (loja, produto, carrinho, checkout, acompanhamento, conta) | `.app-shell` | `--app-*` em `frontend/src/theme/variables.scss` | acento bordô `#D54A51` + creme quente |
| **Onboarding verde** (landing, login/cadastro do lojista, wizard `/configurar-loja`, confirmação de e-mail, login admin) | `.urbeat-onboarding` | sobrescreve `--app-*` em `frontend/src/theme/onboarding-green.scss` | verde `#6eaf4a` + neutros frios |
| **Dashboard do lojista** (`/app/**`) | `.seller-shell` | `--dash-*` em `frontend/src/styles/seller-dashboard-bootstrap.scss` | índigo `#6d5df2` + laranja `#ff4b1f` |
| **Admin** (`/admin/**`, `/painel/**`) | `.admin-shell` | `--admin-*` em `frontend/src/app/features/admin-shell/admin-shell.component.scss` | rampa verde `#0b2016` → `#3d9460` |
| **Landing page** | `.urbeat-onboarding` | zinc hardcoded + `--green-*` | zinc `#18181b` + verde `#6eaf4a` |

`frontend/src/theme/onboarding-green.scss` define `--green-50`, `--green-100`, `--green-500`, `--green-600`, `--green-700`, `--surface-alt` e `--ink-dark` usados pela landing. As telas de convite/reset de senha do admin usam `--auth-green-700` / `--auth-green-600` próprios (em `frontend/src/app/features/admin-invite/admin-invite-page.component.scss`), com os mesmos valores.

## 2. Cores

### 2.0 Marca (verde)

O verde é a cor de marca do urbeat. Ele aparece na landing, no login/cadastro do lojista, no wizard `/configurar-loja`, na confirmação de e-mail, no admin e nos ícones do PWA/app.

- **Verde de marca** `#6eaf4a` (`--green-500`; `--app-brand` dentro de `.urbeat-onboarding`).
- **Verde profundo** `#5fa13d` (`--green-600` / `--app-brand-dark` no onboarding).
- **Verde claro** `#e8f5e9` (`--green-50` / `--app-brand-soft` no onboarding).
- **Verde do emblema** `#68a440`: cor dominante do logo `urbeat-logo.jpg` e dos ícones gerados (`frontend/src/assets/images/icon-*.png`, ícones Android/iOS). É ~6 de distância de tom do `#6eaf4a`; **não é uma segunda cor de marca** — é a mesma família, e o PWA usa o token verde para `theme-color`.
- **Rampa tonal** (para o sidecar): `#0f190a`, `#1f3115`, `#2f4b20`, `#3f642a`, `#4f7e35`, `#5f9640`, `#6eaf4a`, `#85bc67`, `#9cc984`, `#b6d7a4`, `#cee4c1`, `#e5f1de`, `#f3f9f1`.

O verde de marca **não** é o verde de status `#119441` (§2.1): status é semântico e só aparece em "aberta/economia/confirmado". Nem o bordô da vitrine: a loja de um lojista pode (e deve) parecer dele, não do urbeat.

### 2.1 Vitrine (acento bordô)

Definidas em `frontend/src/theme/variables.scss` como `:root`. O bordô é o **acento da vitrine**, não a cor da marca. Sempre use o token; o hex só aparece como fallback (`var(--app-brand, #D54A51)`).

- **Bordô** (`--app-brand` `#D54A51`): acento da vitrine — CTA primário, chip ativo, preço, barra de carrinho, foco. `--app-brand-rgb` existe para compor `rgba()`.
- **Bordô profundo** (`--app-brand-dark` `#B63A41`): estado pressionado.
- **Bordô claro** (`--app-brand-soft` `#FDECEE`): hover de cards, fundo de seleção. `--app-brand-shadow` (`rgba(213,74,81,.18)`) é o anel de foco e o glow.
- **Verde de status** (`--app-success-green` `#119441`): somente status (loja aberta, economia, confirmado). `--app-success-soft` `#dcfce7` para fundos.
- **Fundo** `--app-bg` `#ede9e3`; **fundo quente** `--app-bg-warm` `#fbf7f2`; **shell gradiente** `--app-shell-bg` (`#fffdf9 → #fbf6ef`).
- **Superfícies** `--app-surface` `#ffffff`, `--app-surface-soft` `#fff8f0`.
- **Texto**: `--app-ink` `#161616` (títulos globais), `--app-text-primary` `#171717`, `--app-ink-soft` `#3a3632`, `--app-slate-warm` `#565049`, `--app-text-secondary` `#5a5a63`, `--app-muted-strong` `#6f6f6f`, `--app-text-muted` `#767680` (só metadado terciário), `--app-muted-warm` `#b5a89e` (desabilitado).
- **Bordas** `--app-line` e `--app-border-light` (mesmo valor `#eadfd6`), `--app-border-medium` `#d6d0cc`, `--app-hairline-warm` `#f3efe9`.
- **Erro** `--app-error` `#D32F2F`, `--app-error-soft`/`--app-error-bg` `#fef2f2`, `--app-error-border` `#fecaca`.
- **Marrom** `--app-brown` `#6c4634`: ícones inativos.

### 2.2 Onboarding verde

Esta superfície usa a cor de marca (§2.0), não o bordô: ao entrar no urbeat, o lojista vê o verde da marca, e só vê o bordô quando abre a própria vitrine.

- `--app-brand` `#6eaf4a`, `--app-brand-dark` `#5fa13d`, `--app-brand-soft` `#e8f5e9`, `--app-brand-shadow` `rgba(110,175,74,.22)`.
- Fundos: `--app-bg` e `--app-bg-warm` viram `#f9fafb`; `--app-surface-soft` `#f2faf0`; `--app-wizard-bg` `#f5f6fb`.
- `--ion-background-color` vira branco puro.
- `--app-accent-red` é remapeado para o verde, então qualquer uso legado de "accent red" no escopo fica verde de propósito.

### 2.3 Dashboard do lojista

Definidas em `.seller-shell` (`frontend/src/styles/seller-dashboard-bootstrap.scss`):

| Token | Valor | Uso |
|---|---|---|
| `--dash-bg` | `#f5f6fb` | canvas |
| `--dash-surface` | `#fff` | cards |
| `--dash-text` | `#111426` | texto principal |
| `--dash-muted` | `#7d8298` | texto secundário |
| `--dash-muted-strong` | `#565b70` | texto terciário |
| `--dash-line` | `#e7e9f3` | bordas |
| `--dash-primary` | `#6d5df2` | ação primária |
| `--dash-primary-strong` | `#5b4de2` | hover/pressed |
| `--dash-primary-soft` | `#eeeaff` | fundo de seleção |
| `--dash-orange` | `#ff4b1f` | destaque/laranja |
| `--dash-orange-2` | `#ff763f` | gradiente do laranja |
| `--dash-orange-strong` | `#c2410c` | laranja pressionado |
| `--dash-green` | `#19b86a` | status positivo |
| `--dash-green-soft` | `#e8f8ef` | fundo do status |

`body:has(.seller-shell)` recebe `background: #f5f6fb` e o shell ocupa a tela toda (`max-width: none`, `border-radius: 0`).

Cores de apoio que aparecem no dashboard sem token: azul `#3478ff` sobre `#edf4ff` (ícone padrão do `metric-card`), laranja `#fff1ea`/`#c2410c`, amarelo `#fff5df`/`#f6a500`, verde `#e8f8ef`/`#19b86a`, vermelho `#feecec`/`#ef4444` e neutro `#f3f4f8`.

### 2.4 Admin

`:host` de `.admin-shell` (`frontend/src/app/features/admin-shell/admin-shell.component.scss`) define a rampa: `--admin-green-950` `#0b2016`, `900` `#113023`, `800` `#163f2b`, `700` `#1f5138`, `600` `#2f7a4e`, `500` `#3d9460`, `100` `#e6f2e9`, `50` `#f1f8f3`; `--admin-ink` `#14211a`, `--admin-muted` `#5d6f63`, `--admin-line` `#dbe6de`, `--admin-surface` `#fff`, `--admin-canvas` `#f3f7f3`. Sidebar: `linear-gradient(180deg, var(--admin-green-800), var(--admin-green-950))` com texto `#eaf5ed`.

### 2.5 Landing

Zinc hardcoded: `#18181b`, `#27272a`, `#3f3f46`, `#52525b`, `#71717a`, `#e4e4e7`, `#f4f4f5`, `#fafafa`, `#f9fafb`; acentos via `--green-500`, `--green-600`, `--green-700`, `--green-50` e `--green-100`. Toasts/pills pastel usam `#fffbeb`, `#fff1f2`, `#eff6ff`, `#e11d48`, `#d97706`.

## 3. Tipografia

**Fonte única:** Plus Jakarta Sans (`--app-font`), carregada em `frontend/src/theme/global.scss` nos pesos 400–800. `ion-font-family` também aponta para ela.

- **Títulos globais** (`h1`–`h5` em `global.scss`): peso 800, `letter-spacing: -0.04em`, cor `--app-ink`.
- **`.page-title h1`**: 29px / 800 / -0.04em.
- **Dashboard**: base 14px, escala em uso 10–13px para apoio e 16–28px para títulos; pesos 600/650/700/800 dominantes.
- **Landing**: Plus Jakarta Sans também (não há Poppins no CSS).
- **Fallback**: `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif`.

Pesos efetivamente usados no CSS: 400, 500, 600, 650, 700, 750, 800, 850, 900. A escala canônica é **400/500/600/700/800**; 650/750/850/900 existem em código legado (ver §6).

`index.html` não carrega **Poppins** nem **JetBrains Mono**; a única fonte linkada é Plus Jakarta Sans (`@import` em `frontend/src/theme/global.scss`).

## 4. Elevação, raios e espaçamento

### Tokens

- `--shadow-sm` `0 8px 22px rgba(33,20,8,.07)` — cards, headers.
- `--shadow-md` `0 14px 34px rgba(33,20,8,.09)` — quase não usado (1 ocorrência).
- `--shadow-lg` `0 30px 90px rgba(0,0,0,.18)` — shell desktop, sheets.
- `--shadow-none` `0 0 0 transparent`.
- Auxiliares: `--shadow-panel` `0 -10px 26px rgba(0,0,0,.04)`, `--shadow-logo` `0 12px 26px rgba(0,0,0,.14)`, `--shadow-search` `0 7px 20px rgba(0,0,0,.03)`.
- Dashboard usa sombras próprias: `0 14px 34px rgba(40,44,80,.04–.07)` e glow índigo `0 0 0 3px` com 15% de opacidade.

### Raios

Escala canônica (`variables.scss`): `--radius-sm` 10, `--radius-md` 14, `--radius-lg` 18, `--radius-xl` 26, `--radius-2xl` 34, `--radius-full` 999.

Na prática também aparecem 8, 11, 12, 13, 16, 22, 28, 32 e 40px em componentes específicos (sheet de produto 28px, cards do dashboard 22px, store panel 34px).

### Espaçamento

`--space-1..8` = 4, 8, 12, 16, 20, 24, 32, 40. Telas do produto usam gutter lateral de 18–22px; o dashboard usa 24px.

### Shell

- Mobile: `.app-shell` largura 100%, fundo `--app-shell-bg`.
- Desktop (`min-width: 900px`): `body` com padding vertical 28px; `.app-shell` com `60vw`, `max-width: 620px` (720px em `≥1400px`), `border-radius: 34px`, `--shadow-lg`.
- O dashboard ignora isso: `.seller-shell.app-shell` volta a `width: 100%`, sem raio nem sombra.

## 5. Componentes

Todos os interativos devem ter default, hover, focus-visible, active, disabled; estados de carregamento usam skeleton e de erro banner inline.

### 5.1 Botões (produto)

- **`.btn-primary`** (`global.scss`): largura 100%, padding `16px 20px`, fill sólido `--app-brand`, texto branco 16px/700, `letter-spacing: .3px`, pill (`--radius-full`), transition `background .15s / opacity .15s / transform .05s`. Active → `--app-brand-dark` + `scale(.98)`. Disabled → fill `--app-border-medium`, `not-allowed`.
- **`.btn-secondary`**: transparente, texto `--app-brand` 16px/700, padding 12px, active → `--app-brand-dark`.
- **`.circle-btn`**: 54×54, 50%, `rgba(255,255,255,.96)`, `--shadow-sm`, active `scale(.95)`.
- **`.ghost-btn`**: sem borda, sem fundo, herda cor.
- No onboarding verde, `.btn-primary` ganha borda 1px verde e hover `--app-brand-dark`.
- Anel de foco: `box-shadow: 0 0 0 3px var(--app-brand-shadow)`.

### 5.2 Loja (storefront)

- **Hero**: 286px, fundo `--app-ink` com imagem `object-fit: cover`, overlay `linear-gradient(180deg, rgba(0,0,0,.2), rgba(0,0,0,.05) 42%, rgba(0,0,0,.44))`.
- **Painel**: `margin-top: -58px`, `border-radius: 34px 34px 0 0`, fundo branco, `padding: 146px 18px 0`, `z-index: 8`, `box-shadow: 0 -10px 26px rgba(0,0,0,.04)`.
- **Logo**: 144×144 com imagem 132×132, anel branco de 6px, `top: -26px` centralizado, `box-shadow: var(--shadow-logo)`.
- **Título**: `clamp(1.3rem, 3.5vw, 1.55rem)`, peso 700, -0.04em, centralizado. **Subtítulo**: 14px `--app-text-secondary`.
- **Métricas** (`store-metrics`): grid 3 colunas, borda 1px `--app-border-light`, raio 18px, `padding: 12px 6px`, divisores verticais; ícone 16px, valor 13px/700, label 10px `--app-text-muted`. Status aberto em `--app-success-green`.
- **Abas de categoria** (`category-tabs`): sticky no topo com `env(safe-area-inset-top)`, scroll horizontal, `gap: 8px`, `touch-action: pan-x`, `overscroll-behavior-x: contain`; aba com `min-height: 44px`, radius 999, 11px/700; no desktop ganha scrollbar fina de 4px em `rgba(213,74,81,.35)`.
- **Product card** (`product-card`): grid `minmax(0,1fr) 78px`, `padding: 9px 0`, **sem borda em volta** — só `border-bottom: 1px solid var(--app-border-light)`, raio 0; imagem 78px; nome 14px/700; descrição 12px em 2 linhas; preço 13px/700 `--app-brand`. Hover: `color-mix(brand-soft 45%, #fff)`. Active: `scale(.985)`. Abaixo de 400px a coluna vira 88px, a mídia 88×80 e os textos sobem 1px.
- **Barra de carrinho flutuante** (`floating-cart`): 48px de altura, `border-radius: 8px`, fill `--app-brand`, grid `54px 1fr 1px auto`, `padding: 0 18px`, `box-shadow: 0 4px 16px rgba(213,74,81,.3)`. Badge `.cart-count` branco de 19px, `border: 2px solid var(--app-brand)`, texto bordô 10px/800, `top: -4px; right: -6px`.
- **Sem busca por texto**: a vitrine não tem campo de busca nem botão de filtro. A navegação é feita pelas abas de categoria e pelas prateleiras especiais, com estado em `StoreFilterStateService`.
- **Erro**: `.error-banner` em `--app-error-soft`/`--app-error-border`; `.btn-retry` pill branco com borda `--app-border-light` e texto bordô.
- **Skeletons**: classes `.skeleton-hero`, `.skeleton-panel`, `.skeleton-logo`, `.skeleton-title`, `.skeleton-sub`, `.skeleton-metrics`, `.skeleton-tabs` e `.skeleton-card` em `frontend/src/app/features/store/store-page.component.scss`, com shimmer em `--app-border-light`/`--app-hairline-warm`.

### 5.3 Produto (detail)

- Bottom sheet com `border-radius: 28px 28px 0 0`, `max-width: 620px`, `box-shadow: 0 -12px 32px rgba(0,0,0,.14)`, handle de 4px.
- Opções: botões `min-height: 56px`, 10px de raio, borda `--app-border-light`; ativo → borda `--app-brand` + fundo `--app-brand-soft`; badge de check 22px no canto.
- Labels de obrigatório: 11px/700, pill, fundo `--app-brand-soft`.
- A barra de ação inferior é sticky e usa o padrão `sticky-action-bar`; o comentário no componente referencia o estado disabled do `DESIGN.md` (`border-medium`, sem sombra).

### 5.4 Carrinho

- `.cart-qty-pill`: 40px de altura, radius 16px, grid `28px 36px 28px`, borda `rgba(234,223,214,.9)`, `inset 0 0 0 1px rgba(255,255,255,.55)`; botões 30px circulares em `--app-brand`. No breakpoint estreito vira 38px/94px.
- `.cart-product-card`, `.summary-card`, `.cart-remove` e o estado vazio seguem os tokens do produto.
- `color: #141414` em `.cart-remove` é o único hex fora de token na tela.

### 5.5 Checkout

- `.option-card` de pagamento/entrega: `min-height: 78px`, grid `24px 56px 1fr 24px`, `padding: 14px`, `border-radius: var(--radius-lg)`, `1px solid var(--app-line)` + `--shadow-sm`; ativo → borda `--app-brand` + `--app-surface-soft`; rádio customizado de 22px com borda 2px; foco via `:has(.payment-input:focus-visible)` com `outline: 3px solid var(--app-brand-shadow)`.
- OTP (`sms-verification`): `.otp-grid`, inputs separados, `.verification-error` com tokens de erro.
- **Exceção conhecida**: `.account-save-btn` (`frontend/src/app/features/checkout/customer-page.component.scss`) usa o laranja do dashboard (`#ff4b1f` / hover `#ff763f` / active `#e24119`). Está listado em §6.

### 5.6 Inputs

- Não há estilo global de input; cada tela define o wrapper. O padrão do checkout (`.field`) é: `min-height: 56px`, fundo `--app-surface`, borda 1px `--app-border-light`, `border-radius: var(--radius-md)`, `padding: 14px 13px 5px`, `--shadow-sm`; `:focus-within` → borda `--app-brand`; inválido → borda `--app-error` e sombra removida, com label/ícone em `--app-error`.
- O `input` interno é transparente, sem borda, 14px, `--app-ink`; o label flutua no padding superior.
- `input::placeholder, textarea::placeholder` → `--app-text-secondary` com `opacity: 1` (AA). Nunca usar `--app-text-muted` para placeholder.

### 5.7 Toasts

`.urbeat-toast` base: raio 12px, `0 4px 16px rgba(0,0,0,.10)`, altura 36–48px, 13px/500, container `6px 12px`. Variantes pastel: error `#fee2e2`/`#991b1b`, success `#dcfce7`/`#166534`, warning `#fef3c7`/`#92400e`, info `#dbeafe`/`#1e40af`. A variante `-grouped` usa `white-space: pre-line`, `line-height: 1.55` e alinhamento à esquerda.

### 5.8 Dashboard do lojista

- Base 14px/1.5, Plus Jakarta Sans.
- Cards: raio 22px, borda `--dash-line`, sombra `0 14px 34px rgba(40,44,80,.06–.07)`.
- **`metric-card`** (componente compartilhado, `frontend/src/app/shared/components/metric-card`): `min-height: 112px`, grid `48px 1fr`, `border-radius: 22px`; barra lateral `::before` de 4px × 44px, `border-radius: 0 999px 999px 0`, gradiente `#ff763f → #ff4b1f`; ícone 46px com raio 16px; rótulo 11px/800 `#7d8298`; valor 26px/800 `#111426`. Variante `.seller-shell .metric-card` usa ícone 52px, `min-height: 132px` e **sem** a barra lateral.
- Ações primárias em `--dash-primary`; foco com anel índigo de 3px a 15%.
- Estados positivos em `--dash-green` com fundo `--dash-green-soft`.
- Listas de pedidos usam 750/900; ver §6.

### 5.9 Admin

- Layout de duas colunas: sidebar 280px + conteúdo fluido, altura 100dvh.
- Sidebar com gradiente verde escuro, links 12–13px; item ativo recebe fundo claro; `is-featured` usa destaque próprio.
- Conteúdo em `--admin-canvas` com cards `--admin-surface`, borda `--admin-line`, textos `--admin-ink`/`--admin-muted`.
- Telas de autenticação do admin (login, convite, reset) usam a variante verde: convite/reset definem `--auth-green-700` `#1f5138` e `--auth-green-600` `#2f7a4e`; o login herda `.urbeat-onboarding`, então seu fundo é `#f9fafb` com `radial-gradient(circle at 50% 0%, rgba(var(--app-brand-rgb), .12), transparent 34%)` — verde, porque `--app-brand-rgb` já foi remapeado no escopo.

### 5.10 Landing

- Seções em branco, `#f9fafb` e zinc-900 (`#18181b`) para blocos escuros.
- CTAs e ícones em `--green-500`, hover `--green-600`, texto sobre `--green-50` em `--green-700`.
- Cards e hero com raios de 24–40px; sombras neutras suaves.

## 6. Dívidas visuais conhecidas

Estas são inconsistências reais no código atual. Não são padrões a seguir — estão listadas para que o próximo trabalho corrija, não propague.

1. **Laranja em superfície de cliente** — `frontend/src/app/features/checkout/customer-page.component.scss` usa `#ff4b1f`, cor do dashboard. Deveria ser `var(--app-brand)`.
2. **Pesos acima de 800** — 12 ocorrências de `850` (`store-products.shared.scss` 10, `seller-shell` 2) e 4 de `900` (`recent-orders-list` 3, `landing-page` 1). Ceiling canônico é 800.
3. **Tokens de raio inexistentes** — 6 usos de `var(--app-radius-md)` / `var(--app-radius-lg)`; os tokens definidos são `--radius-md`/`--radius-lg`. Funcionam hoje só pelo fallback.
4. **Fallbacks desatualizados** — `store-metrics` usa `var(--app-text-secondary, #6f6f76)` e `var(--app-text-muted, #8c8c91)`; os tokens valem `#5a5a63` e `#767680`. O `#b42318` do estado fechado é hex cru.
5. **Fallback de erro divergente** — páginas do admin usam `var(--app-error, #8a2c2c)`; o token global é `#D32F2F`.
6. **Borda + sombra no mesmo elemento** — dezenas de blocos, incluindo `.card` global (`global.scss:147`), `.option-card` e os cards do dashboard. Escolher separação tonal **ou** sombra.
7. **Nome enganoso** — `.link-orange` pinta bordô (`--app-brand`).
8. **Anel de foco bordô dentro do dashboard** — `.metric-card:focus-visible` (`frontend/src/app/shared/components/metric-card`) usa `var(--app-brand-shadow)`, que no `.seller-shell` continua bordô. Deveria usar o anel índigo.
9. **Cores sem token** — dashboard e admin expõem acentos próprios que não existem em `--dash-*`/`--admin-*` (azul `#3478ff`, amarelo `#f6a500`, vermelho `#ef4444`). Ou viram tokens, ou saem.
10. **Três escalas de cor paralelas** — dashboard (`--dash-*`) e admin (`--admin-*`) não usam `--app-*`. Isso é intencional hoje; qualquer unificação precisa ser decidida antes de começar, não durante.

## 7. Regras que o código segue

- Use `var(--app-*)` em superfícies de produto; hex cru só como fallback dentro de `var()`.
- Verde da marca (`#6eaf4a`) em superfícies da plataforma: landing, login/cadastro, `/configurar-loja`, confirmação de e-mail, admin.
- Bordô é acento da vitrine, não decoração: CTA, estado ativo, preço, barra de carrinho.
- Verde de status (`#119441`) só significa aberto/confirmado/economia — nunca decoração, e nunca no lugar do verde da marca.
- Toque mínimo 44px; respeite `env(safe-area-inset-*)`.
- Respeite `prefers-reduced-motion` (tratado globalmente em `global.scss`).
- Skeleton para conteúdo assíncrono; erro inline com retry; toast para feedback transitório.
- Mobile-first; desktop do produto é um shell centralizado de 620–720px.
- Marca em texto voltado ao usuário é sempre minúscula (`urbeat`).
