import { Component, Input } from '@angular/core';

type CardBrand = 'visa' | 'mastercard' | 'amex' | 'elo' | 'hipercard' | 'diners';

interface CardBrandDefinition {
  readonly id: CardBrand;
  readonly name: string;
}

/**
 * Faixa com as bandeiras de cartão aceitas no checkout de mensalidade.
 *
 * Os desenhos são SVGs inline (sem dependência externa e sem requisição de rede)
 * e trazem o nome acessível em `<title>`: a faixa decorativa não é a única
 * portadora da informação — o texto "Cartão de crédito" aparece ao lado.
 */
@Component({
  selector: 'app-card-brand-strip',
  standalone: true,
  template: `
    <ul class="brand-strip" [class.is-md]="size === 'md'" aria-label="Bandeiras aceitas">
      @for (brand of brands; track brand.id) {
        <li [class]="'brand-chip is-' + brand.id">
          <svg viewBox="0 0 48 30" preserveAspectRatio="xMidYMid meet" role="img" focusable="false">
            <title>{{ brand.name }}</title>
            @switch (brand.id) {
              @case ('visa') {
                <rect width="48" height="30" rx="4" fill="#1A1F71" />
                <text x="24" y="20.2" text-anchor="middle" fill="#fff" font-family="'Plus Jakarta Sans', system-ui, sans-serif" font-size="12" font-weight="800" font-style="italic" letter-spacing=".4">VISA</text>
              }
              @case ('mastercard') {
                <rect width="48" height="30" rx="4" fill="#fff" stroke="#e7e9f3" />
                <circle cx="20" cy="15" r="8" fill="#EB001B" />
                <circle cx="28" cy="15" r="8" fill="#F79E1B" fill-opacity=".9" />
              }
              @case ('amex') {
                <rect width="48" height="30" rx="4" fill="#2E77BC" />
                <text x="24" y="20" text-anchor="middle" fill="#fff" font-family="'Plus Jakarta Sans', system-ui, sans-serif" font-size="10" font-weight="800" letter-spacing=".6">AMEX</text>
              }
              @case ('elo') {
                <rect width="48" height="30" rx="4" fill="#000" />
                <text x="24" y="20" text-anchor="middle" fill="#fff" font-family="'Plus Jakarta Sans', system-ui, sans-serif" font-size="12" font-weight="800" letter-spacing=".4">elo</text>
              }
              @case ('hipercard') {
                <rect width="48" height="30" rx="4" fill="#B3131B" />
                <text x="24" y="19.8" text-anchor="middle" fill="#fff" font-family="'Plus Jakarta Sans', system-ui, sans-serif" font-size="8.4" font-weight="800" letter-spacing=".2">Hipercard</text>
              }
              @case ('diners') {
                <rect width="48" height="30" rx="4" fill="#0079BE" />
                <text x="24" y="18.6" text-anchor="middle" fill="#fff" font-family="'Plus Jakarta Sans', system-ui, sans-serif" font-size="7.6" font-weight="800" letter-spacing=".1">DINERS CLUB</text>
                <text x="24" y="24.4" text-anchor="middle" fill="#fff" font-family="'Plus Jakarta Sans', system-ui, sans-serif" font-size="5.4" font-weight="600" letter-spacing=".1">INTERNATIONAL</text>
              }
            }
          </svg>
        </li>
      }
    </ul>
  `,
  styles: [`
    .brand-strip {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .brand-strip.is-md { gap: 6px; }
    .brand-chip { display: block; flex: 0 0 auto; }
    .brand-chip svg { display: block; width: 40px; height: 26px; }
    .brand-strip.is-md .brand-chip svg { width: 48px; height: 30px; }
  `],
})
export class CardBrandStripComponent {
  @Input() size: 'sm' | 'md' = 'sm';

  readonly brands: readonly CardBrandDefinition[] = [
    { id: 'visa', name: 'Visa' },
    { id: 'mastercard', name: 'Mastercard' },
    { id: 'amex', name: 'American Express' },
    { id: 'elo', name: 'Elo' },
    { id: 'hipercard', name: 'Hipercard' },
    { id: 'diners', name: 'Diners Club' },
  ];
}
