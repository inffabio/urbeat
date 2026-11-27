# Admin Plans Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the admin area open on Lojas, keep the legacy `/admin/visao-geral` URL working as a redirect, remove the Visão geral entry from the sidebar, and keep Planos as the visually emphasized subscription hub without changing its CRUD, pagination, metrics, or API contracts.

**Architecture:** This is a frontend-only routing and navigation change in the Angular standalone admin shell. The `/admin` index child and the legacy `visao-geral` child both redirect to `lojas`; the now-unused overview component is deleted. The sidebar keeps Lojas, Operações, Planos, Administradores, and Configurações, with Planos receiving a non-color-only `Assinaturas` tag and a stronger active/rest treatment. `AdminPlansPageComponent`, its service, models, and every backend contract stay untouched.

**Tech Stack:** Angular 20 standalone components, Angular Router, Signals, Jest, SCSS, Ionic icons, existing Urbeat admin design tokens.

---

## Global Constraints

- Work only in `frontend/`; do not modify backend files, `AdminPlansService`, `subscription.model.ts`, or any plan API contract.
- Preserve the full Planos CRUD, pagination, gateway configuration, loading/error/empty states, and accessibility already implemented in `admin-plans-page.component.*`.
- Do not add charts, counters, KPIs, metrics endpoints, or new data sources to the Planos page.
- `/admin` must resolve to `/admin/lojas`.
- `/admin/visao-geral` must remain a valid URL that redirects to `/admin/lojas` for bookmarks and old links.
- The sidebar must not render a Visão geral entry. Configurações must remain.
- Planos must remain in the sidebar and be visually emphasized with a real text label (`Assinaturas`), not color alone.
- Keep every interactive target at 44 px or larger, preserve keyboard focus visibility, mobile drawer behavior, PWA, and Capacitor behavior.
- Keep TypeScript and Angular template strictness enabled; do not weaken `tsconfig` or add `any`.
- Use TDD: write the failing test, run it, implement the smallest change, run the focused spec, then run the full frontend suite and production build.
- Commit only the files listed in each task. Do not include unrelated untracked files.
- All frontend commands run from `frontend/` unless stated otherwise. All git commands run from the repository root.
- If `frontend/node_modules` is missing, run `npm ci` from `frontend/` before executing test steps.

## File Structure

**Modify**

- `frontend/src/app/app.routes.ts` — admin child redirects and removal of the overview lazy route.
- `frontend/src/app/app.routes.admin.spec.ts` — route contract tests for the new redirects.
- `frontend/src/app/features/admin-shell/admin-shell.component.ts` — remove the overview nav item/icon and add the `featured` flag to Planos.
- `frontend/src/app/features/admin-shell/admin-shell.component.html` — apply `is-featured` and render the `Assinaturas` tag.
- `frontend/src/app/features/admin-shell/admin-shell.component.scss` — featured nav styling with existing admin green tokens.
- `frontend/src/app/features/admin-shell/admin-shell.component.spec.ts` — navigation structure and emphasis tests.

**Delete**

- `frontend/src/app/features/admin-overview/admin-overview-page.component.ts`
- `frontend/src/app/features/admin-overview/admin-overview-page.component.html`
- `frontend/src/app/features/admin-overview/admin-overview-page.component.scss`

**Must not change**

- `frontend/src/app/features/admin-plans/**`
- `frontend/src/app/core/services/admin-plans.service.ts`
- `frontend/src/app/shared/models/subscription.model.ts`
- `frontend/src/app/features/admin-settings/**`
- Any file under `backend/`

---

## Task 1: Redirect the admin entry and the legacy overview URL

**Files:**
- Modify: `frontend/src/app/app.routes.ts:80-87`
- Modify: `frontend/src/app/app.routes.admin.spec.ts:21-47`
- Delete: `frontend/src/app/features/admin-overview/admin-overview-page.component.ts`
- Delete: `frontend/src/app/features/admin-overview/admin-overview-page.component.html`
- Delete: `frontend/src/app/features/admin-overview/admin-overview-page.component.scss`

**Interfaces:**
- Consumes: the existing `admin` parent route with `canActivate: [adminGuard]` and `canActivateChild: [adminGuard]`.
- Produces:
  - `{ path: '', pathMatch: 'full', redirectTo: 'lojas' }`
  - `{ path: 'visao-geral', pathMatch: 'full', redirectTo: 'lojas' }`
  - No route loads `AdminOverviewPageComponent`.

- [ ] **Step 1: Write the failing route tests**

Replace the existing `exposes only the administrative children` test and add two redirect tests in `frontend/src/app/app.routes.admin.spec.ts`:

```ts
  it('exposes only the administrative children', () => {
    const admin = routes[adminIndex];
    const childPaths = (admin.children ?? []).map((child) => child.path);

    expect(childPaths).toEqual([
      '',
      'visao-geral',
      'lojas',
      'operacoes',
      'planos',
      'administradores',
      'configuracoes',
    ]);
    expect(childPaths).not.toContain('dashboard');
    expect(childPaths).not.toContain('pedidos');
  });

  it('redirects the admin root to the stores area', () => {
    const admin = routes[adminIndex];
    const indexRoute = (admin.children ?? []).find((child) => child.path === '');

    expect(indexRoute?.redirectTo).toBe('lojas');
    expect(indexRoute?.pathMatch).toBe('full');
  });

  it('redirects the legacy overview URL to the stores area', () => {
    const admin = routes[adminIndex];
    const overviewRoute = (admin.children ?? []).find(
      (child) => child.path === 'visao-geral',
    );

    expect(overviewRoute).toBeDefined();
    expect(overviewRoute?.redirectTo).toBe('lojas');
    expect(overviewRoute?.pathMatch).toBe('full');
    expect(overviewRoute?.loadComponent).toBeUndefined();
  });
```

- [ ] **Step 2: Run the route spec and verify it fails**

Run:

```powershell
npx jest --no-coverage src/app/app.routes.admin.spec.ts
```

Expected: FAIL.

- `redirects the admin root to the stores area` receives `"visao-geral"` instead of `"lojas"`.
- `redirects the legacy overview URL to the stores area` receives `undefined` instead of `"lojas"`.

- [ ] **Step 3: Implement the redirects**

In `frontend/src/app/app.routes.ts`, replace the `children` block start with:

```ts
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'lojas' },
      { path: 'visao-geral', pathMatch: 'full', redirectTo: 'lojas' },
      {
        path: 'lojas',
        loadComponent: () =>
          import('./features/admin-stores/admin-stores-page.component').then(
            (m) => m.AdminStoresPageComponent,
          ),
      },
```

Remove the entire old `visao-geral` child that lazy-loads `AdminOverviewPageComponent`. Do not remove the `visao-geral` path itself; it must stay as the compatibility redirect.

- [ ] **Step 4: Delete the unused overview feature**

Run from the repository root:

```powershell
git rm -r frontend/src/app/features/admin-overview
```

Expected: three files are removed and the deletion is staged.

- [ ] **Step 5: Run the route spec and verify it passes**

Run:

```powershell
npx jest --no-coverage src/app/app.routes.admin.spec.ts
```

Expected: PASS, all tests green, including the two new redirect tests.

- [ ] **Step 6: Verify no stale overview references remain**

Run from the repository root:

```powershell
Get-ChildItem frontend/src -Recurse -File | Select-String -Pattern 'admin-overview|AdminOverviewPageComponent'
```

Expected: no output.

- [ ] **Step 7: Commit the route change**

Run from the repository root:

```powershell
git add frontend/src/app/app.routes.ts frontend/src/app/app.routes.admin.spec.ts frontend/src/app/features/admin-overview
git commit -m "feat: route admin entry to stores"
```

Expected: one commit containing the route redirects, their tests, and the deleted overview component.

---

## Task 2: Remove Visão geral from the sidebar and emphasize Planos

**Files:**
- Modify: `frontend/src/app/features/admin-shell/admin-shell.component.ts:6-16`, `:21-26`, `:28-38`, `:54-61`
- Modify: `frontend/src/app/features/admin-shell/admin-shell.component.html:23-37`
- Modify: `frontend/src/app/features/admin-shell/admin-shell.component.scss:118-128`
- Modify: `frontend/src/app/features/admin-shell/admin-shell.component.spec.ts:68-85`

**Interfaces:**
- Consumes: `AdminNavItem` rendered by the shared `#sidebarContent` template on desktop and mobile.
- Produces:
  - `AdminNavItem.featured?: boolean`
  - Menu order: `Lojas`, `Operações`, `Planos` (`featured: true`), `Administradores`, `Configurações`.
  - Planos anchor classes: `admin-nav-link is-featured`, plus `is-active` on `/admin/planos`.
  - Planos anchor contains `<span class="admin-nav-tag" aria-hidden="true">Assinaturas</span>`.

- [ ] **Step 1: Write the failing sidebar tests**

Replace the existing `renders the exclusive administrative navigation` test and add the featured-plan test in `frontend/src/app/features/admin-shell/admin-shell.component.spec.ts`:

```ts
  it('renders the exclusive administrative navigation without the overview entry', () => {
    const text = fixture.nativeElement.textContent;

    expect(text).not.toContain('Visão geral');
    expect(text).toContain('Lojas');
    expect(text).toContain('Operações');
    expect(text).toContain('Planos');
    expect(text).toContain('Administradores');
    expect(text).toContain('Configurações');
    expect(text).toContain('Sair');
    expect(text).not.toContain('Pedidos');
    expect(text).not.toContain('Cardápio');

    expect(
      fixture.nativeElement.querySelector('a[href="/admin/visao-geral"]'),
    ).toBeNull();
    expect(
      fixture.nativeElement.querySelector('a[href="/admin/configuracoes"]'),
    ).not.toBeNull();

    const administratorsLink = fixture.nativeElement.querySelector(
      'a[href="/admin/administradores"]',
    ) as HTMLAnchorElement | null;
    expect(administratorsLink).not.toBeNull();
  });

  it('highlights the plans entry as the subscription hub', async () => {
    const plansLink = fixture.nativeElement.querySelector(
      'a[href="/admin/planos"]',
    ) as HTMLAnchorElement | null;

    expect(plansLink).not.toBeNull();
    expect(plansLink?.classList).toContain('is-featured');
    expect(plansLink?.querySelector('.admin-nav-tag')?.textContent?.trim()).toBe(
      'Assinaturas',
    );

    await router.navigateByUrl('/admin/planos');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const activePlansLink = fixture.nativeElement.querySelector(
      'a[href="/admin/planos"]',
    ) as HTMLAnchorElement | null;
    expect(activePlansLink?.classList).toContain('is-active');
    expect(activePlansLink?.classList).toContain('is-featured');
  });
```

- [ ] **Step 2: Run the shell spec and verify it fails**

Run:

```powershell
npx jest --no-coverage src/app/features/admin-shell/admin-shell.component.spec.ts
```

Expected: FAIL.

- `renders the exclusive administrative navigation without the overview entry` finds `Visão geral` and/or the old `/admin/visao-geral` link.
- `highlights the plans entry as the subscription hub` fails because `.is-featured` and `.admin-nav-tag` do not exist.

- [ ] **Step 3: Update the shell component metadata**

In `frontend/src/app/features/admin-shell/admin-shell.component.ts`, remove `gridOutline` from the `ionicons/icons` import and from the `addIcons` registration. The resulting import and registration blocks are:

```ts
import {
  cardOutline,
  closeOutline,
  logOutOutline,
  menuOutline,
  peopleOutline,
  pulseOutline,
  settingsOutline,
  storefrontOutline,
} from 'ionicons/icons';
```

```ts
addIcons({
  'card-outline': cardOutline,
  'close-outline': closeOutline,
  'log-out-outline': logOutOutline,
  'menu-outline': menuOutline,
  'people-outline': peopleOutline,
  'pulse-outline': pulseOutline,
  'settings-outline': settingsOutline,
  'storefront-outline': storefrontOutline,
});
```

Add the optional featured flag to the item contract:

```ts
interface AdminNavItem {
  label: string;
  route: string;
  icon: string;
  exact?: boolean;
  featured?: boolean;
}
```

Replace the menu items with:

```ts
  readonly menuItems: AdminNavItem[] = [
    { label: 'Lojas', route: '/admin/lojas', icon: 'storefront-outline' },
    { label: 'Operações', route: '/admin/operacoes', icon: 'pulse-outline' },
    { label: 'Planos', route: '/admin/planos', icon: 'card-outline', featured: true },
    { label: 'Administradores', route: '/admin/administradores', icon: 'people-outline' },
    { label: 'Configurações', route: '/admin/configuracoes', icon: 'settings-outline' },
  ];
```

- [ ] **Step 4: Update the sidebar template**

In `frontend/src/app/features/admin-shell/admin-shell.component.html`, replace the nav loop with:

```html
  <nav class="admin-nav" aria-label="Navegação administrativa">
    @for (item of menuItems; track item.route) {
      <a
        class="admin-nav-link"
        [class.is-featured]="item.featured === true"
        [routerLink]="item.route"
        routerLinkActive="is-active"
        [routerLinkActiveOptions]="{ exact: item.exact ?? false }"
        [attr.aria-label]="item.label"
        (click)="mobile ? closeMobileMenu() : null"
      >
        <ion-icon [attr.name]="item.icon" aria-hidden="true"></ion-icon>
        <span>{{ item.label }}</span>
        @if (item.featured) {
          <span class="admin-nav-tag" aria-hidden="true">Assinaturas</span>
        }
      </a>
    }
  </nav>
```

The `aria-label` stays on the anchor so the badge does not change the link's accessible name. The badge is visual reinforcement only; the Planos link remains the functional and accessible target.

- [ ] **Step 5: Add the featured visual treatment**

In `frontend/src/app/features/admin-shell/admin-shell.component.scss`, immediately after `.admin-nav-link.is-active` and before `.admin-nav-link:focus-visible`, add:

```scss
.admin-nav-link.is-featured {
  grid-template-columns: 22px minmax(0, 1fr) auto;
  border-color: rgba(168, 220, 185, 0.52);
  background: rgba(61, 148, 96, 0.2);
}

.admin-nav-link.is-featured:hover {
  border-color: rgba(168, 220, 185, 0.74);
  background: rgba(61, 148, 96, 0.3);
}

.admin-nav-link.is-featured.is-active {
  border-color: #a8dcb9;
  background: linear-gradient(135deg, var(--admin-green-600), var(--admin-green-700));
  box-shadow:
    0 14px 28px rgba(11, 32, 22, 0.36),
    inset 0 0 0 1px rgba(168, 220, 185, 0.32);
}

.admin-nav-tag {
  justify-self: end;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  color: #eaf5ed;
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 0.08em;
  line-height: 1.4;
  text-transform: uppercase;
  white-space: nowrap;
}

.admin-nav-link.is-featured.is-active .admin-nav-tag {
  background: rgba(255, 255, 255, 0.24);
}
```

The existing `.admin-nav-link` keeps `min-height: 46px`, so the Planos entry still exceeds the 44 px touch target. The third grid column is `auto`, so the label truncates before the badge at narrow widths; the mobile drawer is already `min(312px, calc(100vw - 24px))` wide.

- [ ] **Step 6: Run the shell spec and verify it passes**

Run:

```powershell
npx jest --no-coverage src/app/features/admin-shell/admin-shell.component.spec.ts
```

Expected: PASS, including the new overview-removal and Planos-emphasis tests.

- [ ] **Step 7: Run the route spec again as a regression check**

Run:

```powershell
npx jest --no-coverage src/app/app.routes.admin.spec.ts
```

Expected: PASS.

- [ ] **Step 8: Commit the sidebar change**

Run from the repository root:

```powershell
git add frontend/src/app/features/admin-shell
git commit -m "feat: highlight admin plans navigation"
```

Expected: one commit containing the shell component, template, styles, and spec changes.

---

## Task 3: Verify plan-page preservation and the full frontend regression suite

**Files:**
- Verify only: `frontend/src/app/features/admin-plans/admin-plans-page.component.ts`
- Verify only: `frontend/src/app/features/admin-plans/admin-plans-page.component.html`
- Verify only: `frontend/src/app/features/admin-plans/admin-plans-page.component.scss`
- Verify only: `frontend/src/app/features/admin-plans/admin-plans-page.component.spec.ts`

**Interfaces:**
- Consumes: the unchanged `AdminPlansPageComponent` contract and the completed navigation changes from Tasks 1 and 2.
- Produces: evidence that CRUD, pagination, gateway configuration, and the production build still work.

- [ ] **Step 1: Run the dedicated plans spec**

Run:

```powershell
npx jest --no-coverage src/app/features/admin-plans/admin-plans-page.component.spec.ts
```

Expected: PASS. This proves the existing create, edit, activate/deactivate, gateway, validation, and pagination behavior is unchanged.

- [ ] **Step 2: Run the full frontend test suite**

Run:

```powershell
npx jest --no-coverage
```

Expected: PASS with no failing suites. This also runs `branding-consistency.spec.ts`, so the new user-facing copy must keep the lowercase `urbeat` convention.

- [ ] **Step 3: Run the production build**

Run:

```powershell
npx ng build --configuration production
```

Expected: build completes successfully with no Angular template/type errors and no component-style budget warnings.

- [ ] **Step 4: Confirm the intended diff is the only diff**

Run from the repository root:

```powershell
git status --short
git diff --stat HEAD~2..HEAD
```

Expected:

- `git status --short` is empty.
- The last two commits touch only the six `admin-shell`/route files listed in Tasks 1 and 2 and delete the three `admin-overview` files.
- No files under `frontend/src/app/features/admin-plans`, `frontend/src/app/features/admin-settings`, or `backend/` appear.

- [ ] **Step 5: Perform the optional manual acceptance check**

Only when a local API is already running on `http://localhost:5000`, run:

```powershell
npx ng serve
```

In the browser at `http://localhost:4200`:

1. Sign in at `/painel/login`.
2. Open `/admin` and confirm the address becomes `/admin/lojas` with the Lojas page visible.
3. Open `/admin/visao-geral` directly and confirm it becomes `/admin/lojas`.
4. Confirm the sidebar shows Lojas, Operações, Planos, Administradores, Configurações, and Sair, with no Visão geral.
5. Confirm Planos carries the `Assinaturas` tag and the stronger green treatment on desktop and inside the mobile drawer.
6. Resize to 375 px width, open the drawer, and confirm links remain at least 44 px tall, receive visible keyboard focus, and do not overflow horizontally.
7. Open Planos and confirm the page still shows the title, plan count, form, plan list, pagination, and gateway action with no new metrics.

If no API is running, the Jest route/component specs and the production build are the authoritative checks because this repository has no e2e suite.

---

## Acceptance Criteria

- [ ] The admin sidebar no longer contains a Visão geral item or an `/admin/visao-geral` link.
- [ ] The sidebar still contains Configurações and its route still resolves.
- [ ] The sidebar still contains Planos, and the Planos item has `is-featured` plus a visible `Assinaturas` tag.
- [ ] Planos becomes `is-active` on `/admin/planos` and remains `is-featured`.
- [ ] `/admin` redirects to `/admin/lojas`.
- [ ] `/admin/visao-geral` redirects to `/admin/lojas` and does not render the deleted overview component.
- [ ] No `AdminOverviewPageComponent`, `admin-overview`, or `grid-outline` reference remains in `frontend/src`.
- [ ] `admin-plans-page.component.*`, `AdminPlansService`, `subscription.model.ts`, and all backend files are unchanged.
- [ ] The dedicated plans spec, the shell spec, the route spec, the full Jest suite, and the production build all pass.
- [ ] Touch targets remain at least 44 px and focus-visible styles remain present.
- [ ] No new API endpoint, DTO, metric, chart, or data contract is introduced.

## Risks and Mitigations

| Risk | Mitigation |
| --- | --- |
| A bookmarked `/admin/visao-geral` URL becomes a 404. | Keep the `visao-geral` child route as an explicit `redirectTo: 'lojas'` and test it in `app.routes.admin.spec.ts`. |
| Deleting the overview component breaks a hidden import. | Search the whole `frontend/src` tree for `admin-overview` and `AdminOverviewPageComponent` after deletion; the route spec must not contain a lazy loader for it. |
| The highlight relies on color alone. | Add the real `Assinaturas` text tag in addition to the green treatment. The anchor keeps its `aria-label="Planos"`. |
| The extra badge overflows the 280 px sidebar. | Use a three-column grid with `auto` for the tag, `minmax(0, 1fr)` for the label, and `white-space: nowrap` on the tag; verify at 375 px in the mobile drawer. |
| A broad `routerLinkActive` match leaves two items active. | Keep the existing `exact` option behavior; all current admin children are direct siblings with no nested routes. |
| The change accidentally reaches plan CRUD or backend contracts. | Restrict edits to the six shell/route files, delete only the overview folder, and run the dedicated plans spec plus `git diff --stat`. |
| New copy breaks brand casing. | Use lowercase `urbeat` in any touched user-facing source and run the full Jest suite, which includes `branding-consistency.spec.ts`. |
| Production style budget is exceeded. | The added SCSS is small; the production build step verifies the `anyComponentStyle` budget. |

## Self-Review

**Spec coverage**

- Remove Visão geral from the sidebar: Task 2, Step 1 and Steps 3–4.
- Keep Configurações: Task 2, Step 1 (`a[href="/admin/configuracoes"]`) and unchanged menu item.
- Keep and emphasize Planos with structured content: Task 2, Steps 1 and 3–5; Task 3, Step 1 proves the existing structured plan page is preserved.
- `/admin` opens `/admin/lojas`: Task 1, Step 3.
- `/admin/visao-geral` redirects to `/admin/lojas`: Task 1, Step 3 and Step 5.
- Preserve CRUD/pagination without metrics or new contracts: Global Constraints and Task 3, Steps 1–4; no plan/service/model/backend file is listed for modification.

**Placeholder scan**

No `TBD`, `TODO`, “implement later”, “similar to Task N”, or unspecified error-handling steps are present. Every code-changing step includes the exact code or command.

**Type consistency**

`AdminNavItem.featured` is declared as `boolean | undefined` and consumed as `item.featured === true` in the template and `@if (item.featured)` for the tag. The route tests use the same `routes` import and `adminIndex` already present in `app.routes.admin.spec.ts`. The shell tests use the existing `router` variable and `stubLazyRoutes` helper. No new service method, DTO, or model field is introduced.
