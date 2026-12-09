import { FulfillmentType } from '../../shared/enums/fulfillment-type.enum';
import { OrderStatus } from '../../shared/enums/order-status.enum';
import { PaymentMethod } from '../../shared/enums/payment-method.enum';
import { OrderDetails, OrderItem } from '../../shared/models/order.model';
import {
  buildItemDetailLines,
  composeItemName,
  encodeLatin1,
  formatWeight,
  optionNamesFor,
  toPrintableItem,
} from './printable-item.mapper';

function orderItem(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    productName: 'X-Burger',
    quantity: 1,
    unitPrice: 25,
    totalPrice: 25,
    ...overrides,
  };
}

describe('printable-item.mapper', () => {
  describe('optionNamesFor', () => {
    it('uses optionPrices as the canonical source', () => {
      const item = orderItem({
        choiceOptionName: 'Com fritas',
        additionalNames: 'Bacon, Queijo',
        optionPrices: [
          { name: 'Com fritas', price: 5 },
          { name: 'Bacon', price: 3 },
          { name: 'Queijo', price: 0 },
        ],
      });

      expect(optionNamesFor(item)).toEqual(['Com fritas', 'Bacon', 'Queijo']);
    });

    it('falls back to legacy names when optionPrices is empty', () => {
      const item = orderItem({ choiceOptionName: 'Com fritas', additionalNames: 'Bacon, Queijo' });

      expect(optionNamesFor(item)).toEqual(['Com fritas', 'Bacon, Queijo']);
    });

    it('returns no names when neither source has content', () => {
      expect(optionNamesFor(orderItem())).toEqual([]);
      expect(optionNamesFor(orderItem({ choiceOptionName: '  ', additionalNames: '' }))).toEqual([]);
    });

    it('trims names and drops empties from optionPrices', () => {
      const item = orderItem({ optionPrices: [{ name: '  Bacon ', price: 1 }, { name: '   ', price: 0 }] });

      expect(optionNamesFor(item)).toEqual(['Bacon']);
    });
  });

  describe('formatWeight', () => {
    it.each([
      [600, '600 g'],
      [999, '999 g'],
      [1000, '1 kg'],
      [1500, '1,5 kg'],
      [1250, '1,25 kg'],
      [1005, '1,005 kg'],
    ])('formats %s grams as %s', (grams, expected) => {
      expect(formatWeight(grams)).toBe(expected);
    });

    it('omits absent and non-positive weights', () => {
      expect(formatWeight(undefined)).toBeUndefined();
      expect(formatWeight(0)).toBeUndefined();
      expect(formatWeight(-100)).toBeUndefined();
      expect(formatWeight(Number.NaN)).toBeUndefined();
    });

    it('clamps an absurd weight instead of printing a huge label', () => {
      expect(formatWeight(50_000_000)).toBe('999,999 kg');
    });
  });

  describe('composeItemName', () => {
    it('keeps the plain name when there is no qualifier', () => {
      expect(composeItemName({ name: 'X-Burger', quantity: 1, unitPrice: 25 })).toBe('X-Burger');
    });

    it('appends the variation in parentheses', () => {
      expect(composeItemName({ name: 'X-Burger', quantity: 1, unitPrice: 30, variationName: 'Grande' }))
        .toBe('X-Burger (Grande)');
    });

    it('appends the weight in parentheses', () => {
      expect(composeItemName({ name: 'Picanha', quantity: 1, unitPrice: 60, weightGrams: 600 }))
        .toBe('Picanha (600 g)');
    });

    it('joins variation and weight when both are present', () => {
      expect(composeItemName({ name: 'Item', quantity: 1, unitPrice: 10, variationName: 'Grande', weightGrams: 600 }))
        .toBe('Item (Grande, 600 g)');
    });

    it('never renders a qualifier for a blank name, like the local agent', () => {
      expect(composeItemName({ name: ' ', quantity: 1, unitPrice: 10, variationName: 'Grande' })).toBe('');
      expect(composeItemName({ name: '', quantity: 1, unitPrice: 10, weightGrams: 600 })).toBe('');
    });
  });

  describe('toPrintableItem', () => {
    it('carries variation, weight, options and the item note', () => {
      const item = orderItem({
        variationName: 'Grande',
        weightGrams: 600,
        notes: 'Sem cebola',
        optionPrices: [{ name: 'Bacon', price: 3 }],
      });

      expect(toPrintableItem(item)).toEqual({
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 25,
        variationName: 'Grande',
        weightGrams: 600,
        optionNames: ['Bacon'],
        notes: 'Sem cebola',
      });
    });

    it('omits every optional field when the source has nothing to print', () => {
      expect(toPrintableItem(orderItem())).toEqual({ name: 'X-Burger', quantity: 1, unitPrice: 25 });
    });

    it('omits blank-only optionals instead of sending empty strings', () => {
      const printable = toPrintableItem(orderItem({ variationName: '   ', notes: '  ', choiceOptionName: '' }));

      expect(printable).toEqual({ name: 'X-Burger', quantity: 1, unitPrice: 25 });
    });

    it('drops a zero weight so the name is not qualified with "0 g"', () => {
      expect(toPrintableItem(orderItem({ weightGrams: 0 })).weightGrams).toBeUndefined();
    });

    it('caps a pathological variation name', () => {
      const printable = toPrintableItem(orderItem({ variationName: 'G'.repeat(80) }));

      expect(printable.variationName).toHaveLength(40);
    });
  });

  describe('buildItemDetailLines', () => {
    it('prints one line per option prefixed with +', () => {
      const lines = buildItemDetailLines({ name: 'X-Burger', quantity: 1, unitPrice: 25, optionNames: ['Bacon', 'Cheddar'] });

      expect(lines).toEqual([
        { text: '+ Bacon', emphasis: false },
        { text: '+ Cheddar', emphasis: false },
      ]);
    });

    it('prints the item note uppercased and flagged as emphasis', () => {
      const lines = buildItemDetailLines({ name: 'X-Burger', quantity: 1, unitPrice: 25, notes: 'sem cebola' });

      expect(lines).toEqual([{ text: '! SEM CEBOLA', emphasis: true }]);
    });

    it('prints every option even when there are more than four', () => {
      const lines = buildItemDetailLines({
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 25,
        optionNames: ['A', 'B', 'C', 'D', 'E', 'F'],
      });

      expect(lines.map((line) => line.text)).toEqual([
        '+ A', '+ B', '+ C', '+ D', '+ E', '+ F',
      ]);
    });

    it.each([32, 48])('preserves and wraps a long option at width %i', (width) => {
      const option = 'X'.repeat(90);
      const mapped = toPrintableItem(orderItem({ additionalNames: option }));
      expect(mapped.optionNames).toEqual([option]);
      const lines = buildItemDetailLines(mapped, width);
      expect(lines.every((line) => line.text.length <= width)).toBe(true);
      expect(lines.map((line) => line.text.replace(/^\s*(?:\+ )?/, '')).join('')).toBe(option);
    });

    it('fits every line within the ESC/POS width and indents the detail', () => {
      const lines = buildItemDetailLines({
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 25,
        optionNames: ['Molho especial da casa com pimenta', 'Bacon'],
        notes: 'sem cebola e sem tomate por favor',
      }, 32);

      expect(lines.every((line) => line.text.length <= 32)).toBe(true);
      expect(lines[0].text.startsWith('  + ')).toBe(true);
      expect(lines.map((line) => line.text).join(' ')).toContain('pimenta');
      // The note occupies two lines at 32 columns; the continuation keeps the first line's indent.
      expect(lines.slice(-2)).toEqual([
        { text: '  ! SEM CEBOLA E SEM TOMATE POR', emphasis: true },
        { text: '    FAVOR', emphasis: true },
      ]);
    });

    it('wraps a long note over two lines and marks the cut', () => {
      const lines = buildItemDetailLines({
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 25,
        notes: Array.from({ length: 30 }, () => 'sem').join(' '),
      }, 32);

      const noteLines = lines.filter((line) => line.emphasis);
      expect(noteLines).toHaveLength(2);
      expect(noteLines[1].text.endsWith('...')).toBe(true);
      expect(noteLines.every((line) => line.text.length <= 32)).toBe(true);
    });

    it('caps a long item note at 160 characters before wrapping', () => {
      const lines = buildItemDetailLines({
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 25,
        notes: 'z'.repeat(400),
      });

      const text = lines.map((line) => line.text).join('');
      expect(text.length).toBeLessThanOrEqual(160 + 2);
    });

    it('caps a long item note at 160 characters and marks the cut, even with a paper width', () => {
      const lines = buildItemDetailLines({
        name: 'X-Burger',
        quantity: 1,
        unitPrice: 25,
        notes: 'sem cebola '.repeat(30),
      }, 32);

      const noteLines = lines.filter((line) => line.emphasis);
      expect(noteLines).toHaveLength(2);
      expect(noteLines.every((line) => line.text.length <= 32)).toBe(true);
      expect(noteLines[1].text.endsWith('...')).toBe(true);

      const content = noteLines.map((line) => line.text.replace(/^\s+!?\s*/, '')).join(' ');
      expect(content.length).toBeLessThanOrEqual(160);
    });

    it('returns nothing when the item has no details', () => {
      expect(buildItemDetailLines({ name: 'X-Burger', quantity: 1, unitPrice: 25 })).toEqual([]);
    });
  });

  it('keeps the order-level note and the item note independent', () => {
    const details: OrderDetails = {
      id: 'order-1',
      code: 'URB-1',
      storeId: 'store-1',
      fulfillmentType: FulfillmentType.Delivery,
      status: OrderStatus.Preparing,
      paymentMethod: PaymentMethod.PixOnline,
      subtotal: 25,
      deliveryFee: 0,
      total: 25,
      createdAtUtc: '2026-11-27T12:00:00Z',
      notes: 'Tocar a campainha',
      items: [orderItem({ notes: 'Sem cebola' })],
      history: [],
    };

    const printable = toPrintableItem(details.items[0]);

    expect(printable.notes).toBe('Sem cebola');
    expect(details.notes).toBe('Tocar a campainha');
  });

  describe('encodeLatin1', () => {
    // Generic 58mm ESC/POS firmwares decode bytes above 0x7E with a code page we never select;
    // some swallow the byte and the line feeds that follow it (the "Maricá" cupom lost the end of
    // the address). Only printable ASCII prints the same on every code page.
    const ascii = (value: string): string => Array.from(encodeLatin1(value), (byte) => String.fromCharCode(byte)).join('');

    it('folds accented Latin-1 letters to their ASCII base', () => {
      expect(ascii('Maricá')).toBe('Marica');
      expect(ascii('Ação Confeitaria - José')).toBe('Acao Confeitaria - Jose');
    });

    it('never emits a byte outside printable ASCII', () => {
      const latin1 = 'ÁÀÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿªº°·¡¿“”‘’–—…';

      for (const byte of encodeLatin1(latin1)) {
        expect(byte).toBeGreaterThanOrEqual(0x20);
        expect(byte).toBeLessThanOrEqual(0x7e);
      }
    });

    it('neutralises control bytes with a space and keeps astral characters as two question marks', () => {
      expect(encodeLatin1('a\u001bb\nc\u0000')).toEqual(Uint8Array.from([0x61, 0x20, 0x62, 0x20, 0x63, 0x20]));
      expect(encodeLatin1('🍕')).toEqual(Uint8Array.from([0x3f, 0x3f]));
    });
  });
});
