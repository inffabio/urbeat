# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Urbeat is a two-sided delivery marketplace, and both sides matter equally:

- **End customers** browsing a merchant's store on their phone, adding items to a cart, checking out, paying, and tracking a live delivery order. Context: on mobile, often hungry/impatient, deciding quickly, frequently on the go or at home. Job to be done: find what they want, order it with minimal friction, and know when it arrives.
- **Sellers / merchants** (small local business owners) setting up and running their store: configuring hours, delivery zones, products, and publishing. Context: often non-technical, doing this between other tasks, wanting to look professional without effort. Job to be done: stand up a credible storefront fast and manage orders confidently.

## Product Purpose

Urbeat lets local merchants create a delivery storefront and sell directly to customers, and lets customers order and track deliveries from those stores. It exists to give small businesses a professional, trustworthy online ordering presence without the density, noise, or commodity feel of the big delivery apps. Success looks like: sellers publish a store they're proud of, and customers complete orders confidently on their phones with minimal drop-off.

## Positioning

Each merchant runs their own store, with its own identity and address, and delivers the orders themselves. Urbeat handles the order, the payment, and the printing. The customer belongs to the merchant, not to the marketplace.

## Operating Context

- Merchants operate their store from a web dashboard, installed on a phone as a PWA or through the Capacitor app, and publish or pause the store from there. They configure opening hours, delivery zones, product catalog, and store identity themselves.
- Orders print on a thermal printer through the urbeat print agent: an Android app, a Windows installer, or a Linux package, paired per store. Printing is a real operating step, not a dashboard notification.
- Payments run through Mercado Pago (PIX and card) for both customer orders and the merchant's own urbeat subscription. Store data is persisted in UTC and displayed in `America/Sao_Paulo`.
- Customers reach a merchant's storefront by its own address on the urbeat domain.
- Operations span a shared homologation environment on OCI, a separate internal deploy, and the public site at `urbeat.com.br`.

## Capabilities and Constraints

- Storefront with categorized products, cart, delivery-or-pickup checkout, payment, and live order tracking.
- Merchant dashboard for catalog, store hours, delivery zones, orders, printing, subscription billing, and pausing/resuming the store.
- The backend is authoritative for validation, prices, discounts, fees, totals, and every order, payment, and store transition; the frontend never decides those.
- Time zone is `America/Sao_Paulo`: persist in UTC, convert with the existing helpers, never with a fixed `-3h` offset.
- Any HTTP route, request/response DTO, or webhook change updates `backend/API.md` and the Postman collection in the same task.
- OCI is shared homologation, not production; deploys happen only on explicit request.

## Brand Commitments

Local, trustworthy, premium. Warm but sharper than expected — the product is composed and confident, not soft. The voice is clear, reassuring, and decisive — a well-run neighborhood shop with a point of view, not a faceless platform. Typography and spacing carry the premium restraint everywhere; the color voice changes by surface (see `DESIGN.md` §1). Bordeaux and cream carry the **customer-facing** product — storefront, product, cart, checkout, tracking. The seller dashboard uses indigo and orange; the admin panel uses a green ramp; landing and seller onboarding use the green `urbeat` variant. That split is deliberate: the customer sees the merchant's brand, the merchant sees a working tool. It should feel curated and credible: the kind of place you'd trust with your card and your dinner, run by someone who knows what they're doing.

## Anti-references

- **Generic iFood / Uber Eats clone.** No loud, dense, ad-saturated, banner-stacked big-delivery-app aesthetic. Avoid visual overload and aggressive upsell.
- **Cheap templated marketplace.** Nothing that reads as a low-effort Shopify/template store — no stock-generic layouts, no default-widget look.
- **Sterile corporate SaaS.** No cold gray enterprise-dashboard blandness, even on the seller-facing config screens.
- **A sixth color system.** The codebase currently carries five scoped systems — bordeaux product (`--app-*`), green onboarding (`.urbeat-onboarding`), seller dashboard (`--dash-*`), admin (`--admin-*`), and the landing page's zinc palette — and the dashboard/admin still mix raw hex into token-driven rules. That is existing debt, inventoried in `DESIGN.md` §6, not a precedent. New work extends the token source of the surface it lives in; it never invents another palette or copies a hex from a neighbor. Fewer systems over time, never more.

## Evidence on Hand

- Emblem artwork (balloon + fork) and the icon set for the web app, PWA, Android, and iOS; the green brand hue in `#68a440` artwork form.
- Storefront photography assets, including the landing hero (`assets/imghero.webp`).
- The shipped print agent (Android APK, Windows MSI, Linux package) and its installation documentation under `downloads/urbeat-print-agent/`.
- No real customer testimonials, case studies, press coverage, or merchant logos are on hand. Future work must not fabricate them.

## Product Principles

- **The merchant owns the customer.** Every store should feel like *that merchant's* place, not a urbeat template, and the relationship stays with the merchant.
- **The order is the product.** The path from browse to paid-and-tracked is what customers judge; remove steps, default over prompting, and leave no dead ends.
- **Mobile is the real product.** The phone experience is primary, not a shrunk-down desktop: thumb-reachable actions, generous touch targets, fast perceived performance.
- **Trust is earned in the details.** Clear pricing, honest delivery estimates, unambiguous states, and no dark patterns. Confidence comes from precision, not persuasion.
- **Error before elegance.** A beautiful interface that silently breaks is broken: every async call has an error handler, every image a fallback, every interactive element all of its states.

## Accessibility & Inclusion

- Target **WCAG 2.1 AA**: body text ≥4.5:1 contrast, large text ≥3:1, including placeholder text.
- **Mobile-first priority** — most customers order on phones; optimize touch targets (≥44px), thumb reach, and readable type at small sizes.
- Honor `prefers-reduced-motion` with crossfade/instant fallbacks for every animation.
- Full keyboard and screen-reader support on forms and checkout; visible focus states throughout.
