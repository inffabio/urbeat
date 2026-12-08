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

<!-- impeccable:design-map -->
Name: urbeat
Colors: brand-green #6eaf4a, brand-green-dark #5fa13d, brand-green-soft #e8f5e9, primary #D54A51, primary-dark #B63A41, primary-soft #FDECEE, success-green #119441, bg #ede9e3, bg-warm #fbf7f2, surface #ffffff, surface-soft #fff8f0 (+29 more in the frontmatter)
Fonts: Plus Jakarta Sans (body, headline, title, label)
Spacing: 1 4px, 2 8px, 3 12px, 4 16px, 5 20px, 6 24px, 7 32px, 8 40px
Radius: sm 10px, md 14px, lg 18px, xl 26px, 2xl 34px, full 999px
Map: frontend/src
Map: frontend/src/theme/variables.scss
Map: frontend/src/theme/onboarding-green.scss
Map: frontend/src/styles/seller-dashboard-bootstrap.scss
Map: frontend/src/app/features/admin-shell/admin-shell.component.scss
Map: frontend/src/app/features/admin-invite/admin-invite-page.component.scss
Map: frontend/src/theme/global.scss
Map: frontend/src/app/features/store/store-page.component.scss
Full: .impeccable/design-full.md (read a section when you need its detail)
