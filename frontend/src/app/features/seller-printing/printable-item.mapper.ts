import { OrderItem } from '../../shared/models/order.model';
import { PrintableOrderItem, PrinterItemPriceLayout } from './seller-printing.models';

/** A single printable detail line under an item; `emphasis` is rendered bold/<strong>. */
export interface ItemDetailLine {
  text: string;
  emphasis: boolean;
}

const MAX_ITEM_NAME_LENGTH = 120;
const MAX_VARIATION_LENGTH = 40;
const MAX_ITEM_NOTE_LENGTH = 160;
const MAX_NOTE_LINES = 2;
const MAX_WEIGHT_GRAMS = 999_999;
/** Mirrors `OrderTicketFormatter.MaxUnitPrice`, so both renderers clamp a corrupt amount the same. */
const MAX_UNIT_PRICE = 9_999_999;

/**
 * Option names for the kitchen receipt. Mirrors the dashboard rule
 * (`seller-orders-page.component.ts` / `tracking-page.component.ts`): when `optionPrices` exists it
 * is canonical and the legacy names are ignored; otherwise fall back to them.
 *
 * Prices are deliberately dropped: `unitPrice` already includes choices and additionals, so
 * reprinting them per option would either misstate the line or double its length for no
 * operational value.
 */
export function optionNamesFor(item: OrderItem): string[] {
  const fromPrices = (item.optionPrices ?? [])
    .map((option) => (option.name ?? '').trim())
    .filter((name) => name.length > 0);

  if (fromPrices.length > 0) return fromPrices;

  return [item.choiceOptionName, item.additionalNames]
    .map((name) => (name ?? '').trim())
    .filter((name) => name.length > 0);
}

/** "600 g" / "1 kg" / "1,5 kg" — comma decimals to match the receipt's BRL formatting. */
export function formatWeight(grams: number | undefined): string | undefined {
  if (grams === undefined || !Number.isFinite(grams) || grams <= 0) return undefined;

  const safeGrams = Math.min(Math.round(grams), MAX_WEIGHT_GRAMS);
  if (safeGrams < 1000) return `${safeGrams} g`;

  const text = (safeGrams / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  return `${text.replace('.', ',')} kg`;
}

/**
 * Product identity as the kitchen reads it: name plus the size/weight qualifier in parentheses.
 * Variation and weight are mutually exclusive in practice (`fixed_weight` variations already
 * carry the weight in their name), but the join tolerates both.
 */
export function composeItemName(item: PrintableOrderItem): string {
  const name = sanitizeText(item.name, MAX_ITEM_NAME_LENGTH);
  // Mirrors `OrderTicketFormatter.ComposeItemName`: a blank name means there is nothing to print,
  // and the qualifier alone (" (Grande)") would be an orphan line the .NET agent never emits.
  if (name.length === 0) return '';

  const qualifiers = [
    sanitizeText(item.variationName, MAX_VARIATION_LENGTH),
    formatWeight(item.weightGrams) ?? '',
  ].filter((value) => value.length > 0);

  return qualifiers.length > 0 ? `${name} (${qualifiers.join(', ')})` : name;
}

export function toPrintableItem(item: OrderItem): PrintableOrderItem {
  const variationName = sanitizeText(item.variationName, MAX_VARIATION_LENGTH);
  const notes = sanitizeText(item.notes, MAX_ITEM_NOTE_LENGTH);
  const optionNames = optionNamesFor(item)
    .map((name) => sanitizeText(name, name.length))
    .filter((name) => name.length > 0);

  const printable: PrintableOrderItem = {
    name: sanitizeText(item.productName, MAX_ITEM_NAME_LENGTH),
    quantity: item.quantity,
    unitPrice: item.unitPrice,
  };

  if (variationName.length > 0) printable.variationName = variationName;
  if (item.weightGrams !== undefined && item.weightGrams > 0) printable.weightGrams = item.weightGrams;
  if (optionNames.length > 0) printable.optionNames = optionNames;
  if (notes.length > 0) printable.notes = notes;

  return printable;
}

/**
 * Detail lines printed between the item name and its price line. Kept separate from the adapter so
 * the ESC/POS and browser renderers share one source of truth for the text.
 *
 * `width` is the ESC/POS column count (32/48); when given, options wrap to fit. The
 * browser renderer omits it and lets CSS wrap.
 *
 * `includeOptions` mirrors the store's receipt toggle: the options block can be suppressed, but the
 * per-item note is always printed because the kitchen cannot plate a dish without it.
 */
export function buildItemDetailLines(
  item: PrintableOrderItem,
  width?: number,
  includeOptions = true,
): ItemDetailLine[] {
  const lines: ItemDetailLine[] = [];
  // ESC/POS trades columns for indentation; the browser gets its indent from CSS padding.
  const indent = width === undefined ? '' : '  ';
  const prefix = `${indent}+ `;
  const options = includeOptions
    ? (item.optionNames ?? [])
      .map((option) => sanitizeText(option, option.length))
      .filter((option) => option.length > 0)
    : [];

  for (const option of options) {
    const body = width === undefined ? [option] : wrapWords(option, Math.max(1, width - prefix.length), 0);
    body.forEach((part, index) => lines.push({
      text: (index === 0 ? prefix : ' '.repeat(prefix.length)) + part,
      emphasis: false,
    }));
  }

  const note = sanitizeText(item.notes, MAX_ITEM_NOTE_LENGTH);
  if (note.length > 0) {
    // Uppercase is the only emphasis plain text has on the .NET agent; ESC/POS and browser
    // renderers also bold this line via `emphasis`. Kept as one entry per wrapped line so every
    // renderer can bold the whole note without re-wrapping it.
    const prefix = `${indent}! `;
    const body = width === undefined
      ? [note.toUpperCase()]
      : wrapWords(note.toUpperCase(), Math.max(1, width - prefix.length), MAX_NOTE_LINES);
    for (let index = 0; index < body.length; index++) {
      const linePrefix = index === 0 ? prefix : ' '.repeat(prefix.length);
      lines.push({ text: linePrefix + body[index], emphasis: true });
    }
  }

  return lines;
}

/**
 * Item name split over at most two lines, matching `OrderTicketFormatter.Wrap(name, width, 2)` so
 * the ESC/POS adapters and the .NET agent break long names identically. Without `width` the name
 * stays on one line and the renderer wraps it (browser).
 */
export function itemNameLines(item: PrintableOrderItem, width?: number): string[] {
  const name = composeItemName(item);
  if (name.length === 0) return [];
  return width === undefined ? [name] : wrapWords(name, width, 2);
}

/**
 * Price line for the item. `auto` splits it in two only when it does not fit the paper — the same
 * rule the .NET agent applies, so a 58mm ticket never wraps mid-number on one renderer and not on
 * the other. `two-lines` always splits, which is what a seller picks when they want the total
 * isolated on the right. Quantity and unit price are clamped to the same bounds as
 * `OrderTicketFormatter`.
 */
export function itemPriceLines(
  item: PrintableOrderItem,
  width?: number,
  layout: PrinterItemPriceLayout = 'auto',
): string[] {
  const quantity = Math.max(0, Math.min(999, Math.trunc(item.quantity) || 0));
  const unitPrice = Math.max(-MAX_UNIT_PRICE, Math.min(MAX_UNIT_PRICE, item.unitPrice));
  const lineTotal = quantity * unitPrice;
  const detail = `  ${quantity} x ${formatBrl(unitPrice)} = ${formatBrl(lineTotal)}`;
  const unit = `  ${quantity} x ${formatBrl(unitPrice)}`;

  // Without a width the browser renderer lays the row out in a table, so `auto` never splits.
  const forceTwoLines = layout === 'two-lines';
  if (!forceTwoLines && (width === undefined || detail.length <= width)) return [detail];
  if (width === undefined) return [unit, formatBrl(lineTotal)];

  const total = formatBrl(lineTotal);
  return [unit, ' '.repeat(Math.max(0, width - total.length)) + total];
}

/**
 * Deterministic "R$ 1.234,50". Never uses `Intl`'s currency style: pt-BR inserts a non-breaking
 * space between "R$" and the amount, and ESC/POS would emit it as byte 0xA0 (a printable accent in
 * CP437/CP850), corrupting the line on a thermal printer.
 */
export function formatBrl(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const negative = safe < 0;
  const centsTotal = Math.round(Math.abs(safe) * 100);
  const whole = Math.floor(centsTotal / 100);
  const cents = String(centsTotal % 100).padStart(2, '0');

  const digits = String(whole);
  let grouped = '';
  for (let index = 0; index < digits.length; index++) {
    if (index > 0 && (digits.length - index) % 3 === 0) grouped += '.';
    grouped += digits[index];
  }

  return `${negative ? '-' : ''}R$ ${grouped},${cents}`;
}

/**
 * Line-safe text for a printer that interprets control bytes as commands. Drops C0/C1 control
 * characters (an ESC or a NUL must never reach the printer), lone surrogates and line/paragraph
 * separators, collapses every whitespace run (including U+00A0) to a single space, trims and caps
 * the length — marking the cut with "..." so a truncated name is never mistaken for the real one.
 * Customer-controlled input must not be able to inject an ESC/POS command or a line break into the
 * payload.
 */
export function sanitizeText(value: string | undefined, maxLength: number): string {
  if (!value) return '';

  let out = '';
  let pendingSpace = false;

  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;

    if (/\s/u.test(character)) {
      pendingSpace = out.length > 0;
      continue;
    }

    // C0 (incl. ESC, NUL, CR, LF), DEL, C1 and the Unicode line/paragraph separators.
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) continue;
    // A lone surrogate cannot be encoded; drop it instead of emitting a replacement byte.
    if (code >= 0xd800 && code <= 0xdfff) continue;

    if (pendingSpace) {
      out += ' ';
      pendingSpace = false;
    }

    out += character;
    // One character past the cap is enough to know the text was cut — see `markCut` below.
    if (out.length > maxLength) break;
  }

  return markCut(out, maxLength);
}

/**
 * Printable ASCII (0xA0-0xFF) for a printable Latin-1 byte (0xA1-0xFF), one 95-character row.
 * A generic 58mm firmware decodes bytes above 0x7E with a code page we never select; one such
 * firmware swallowed an accented byte and the two line feeds after it, so the divider overlapped
 * the address ("…, ITAIPUACU, Maric"). Folding to ASCII prints the same on every code page.
 */
const LATIN1_TO_ASCII = '!????|???a<--? o+23 u?- 1o>????AAAAAAACEEEEIIIIDNOOOOOxOUUUUYPsaaaaaaaceeeeiiiidnooooo/ouuuuypy';

/**
 * Last line of defence before the thermal printer: printable ASCII with every control character
 * neutralized and every Latin-1 letter folded to its ASCII base. Even if an unsanitized string
 * reaches `text()` (store name, footer, order code), the printer can never interpret a byte as a
 * command — an ESC here would cut paper or realign the ticket. 0xA0 (the non-breaking space `Intl`
 * emits) becomes a regular space, and 0xA1+ never reach the paper as accented bytes, which generic
 * firmwares decode with a code page we never select. Mirrors `PrintTicketText.EncodeLatin1`.
 */
export function encodeLatin1(value: string): Uint8Array {
  const bytes: number[] = [];
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);

    if (code < 0x20 || (code >= 0x7f && code <= 0xa0)) {
      bytes.push(0x20);
      continue;
    }

    // A lone surrogate would become '?' instead of a truncated multi-byte sequence.
    if (code >= 0xd800 && code <= 0xdfff) {
      bytes.push(0x3f);
      continue;
    }

    // 0x20-0x7E is already printable ASCII; 0xA1-0xFF is folded to its ASCII base.
    bytes.push(code > 0xff ? 0x3f : code <= 0x7e ? code : LATIN1_TO_ASCII.charCodeAt(code - 0xa1));
  }

  return Uint8Array.from(bytes);
}

/**
 * Greedy word wrap capped at `maxLines`, mirroring `OrderTicketFormatter.Wrap` in the .NET agent
 * step by step: a word longer than the line is split into chunks (never dropped) and the last line
 * of a capped wrap is marked with "..." so nothing disappears silently.
 */
export function wrapWords(value: string, budget: number, maxLines: number): string[] {
  const lines: string[] = [];
  const words = value.split(/\s+/u).filter((token) => token.length > 0);
  let current = '';

  for (const word of words) {
    for (const piece of splitLongWord(word, budget)) {
      if (current.length === 0) {
        current = piece;
      } else if (current.length + 1 + piece.length <= budget) {
        current = `${current} ${piece}`;
      } else {
        lines.push(current);
        current = piece;
      }
    }
  }

  if (current.length > 0) lines.push(current);

  if (maxLines > 0 && lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = truncateWithEllipsis(lines[maxLines - 1], budget);
  }

  return lines;
}

/** Chunks a word that cannot fit a line, so a long token wraps instead of being cut. */
function splitLongWord(word: string, budget: number): string[] {
  if (word.length <= budget) return [word];

  const pieces: string[] = [];
  for (let start = 0; start < word.length; start += budget) {
    pieces.push(word.slice(start, start + budget));
  }
  return pieces;
}

/** Same rule as `OrderTicketFormatter.TruncateWithEllipsis`: keeps as much as fits plus "...". */
function truncateWithEllipsis(value: string, budget: number): string {
  if (budget <= 3) return '.'.repeat(Math.max(0, budget));
  const text = value.trimEnd();
  return text.length + 3 <= budget
    ? `${text}...`
    : `${text.slice(0, budget - 3)}...`;
}

/** Truncates to `budget`, always marking the cut with "..." so nothing disappears silently. */
function markCut(value: string, budget: number): string {
  const text = value.trimEnd();
  if (text.length <= budget) return text;
  return truncateWithEllipsis(text, budget);
}

/**
 * Truncates to the paper width, marking the cut with "..." so a shortened header line (phone,
 * address, note) is never mistaken for the whole value.
 */
export function truncateToWidth(value: string, width: number): string {
  return markCut(value, width);
}

