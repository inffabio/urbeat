import type { TicketLine } from '../order-ticket.builder';
import { encodeLatin1 } from '../printable-item.mapper';

/**
 * The one ESC/POS byte encoder. Before it existed the same ~60 lines lived twice — in
 * `adapters/escpos-bluetooth.adapter.ts` and `adapters/wifi-escpos.adapter.ts` — so a fix to one
 * transport (a command, a code page byte) silently skipped the others. Every transport that speaks
 * ESC/POS is now a byte sink: it receives `buildOrderTicketLines`/`buildTestTicketLines` output,
 * calls `encodeTicketLines` and writes the result over its own wire (SPP, BLE, TCP 9100 or the
 * backend proxy).
 *
 * Paper width is not a parameter here on purpose: the builder already truncated every line to the
 * column count and picked the divider width, so the byte stream depends only on what will be
 * printed, not on which printer prints it.
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

/** `ESC @` — reset to the printer's power-on state. */
export function encodeInit(): Uint8Array {
  return new Uint8Array([ESC, 0x40]);
}

/** `ESC a n` — 0 left, 1 centre, 2 right. */
export function encodeAlign(direction: TicketLine['align']): Uint8Array {
  const value = direction === 'center' ? 1 : direction === 'right' ? 2 : 0;
  return new Uint8Array([ESC, 0x61, value]);
}

/** `ESC E n` — emphasised (bold) text. */
export function encodeBold(on: boolean): Uint8Array {
  return new Uint8Array([ESC, 0x45, on ? 1 : 0]);
}

/** `GS ! n` — `0x11` is double width *and* double height, `0x00` is back to normal. */
export function encodeDoubleSize(on: boolean): Uint8Array {
  return new Uint8Array([GS, 0x21, on ? 0x11 : 0x00]);
}

export function encodeLineFeed(): Uint8Array {
  return new Uint8Array([LF]);
}

/**
 * Ends the ticket with the feed the paper needs to clear the tear bar, then the cut when the store
 * asked for one. Never re-initialises: an `ESC @` after printing makes the TC-163 feed paper
 * continuously until the next job, which is why the printer has to be left in its current state.
 */
export function encodeFeedAndCut(autoCut: boolean): Uint8Array[] {
  const chunks: Uint8Array[] = [encodeLineFeed(), encodeLineFeed(), encodeLineFeed(), encodeLineFeed()];
  if (autoCut) {
    chunks.push(new Uint8Array([ESC, 0x64, 0x03]));
  }
  chunks.push(encodeLineFeed(), encodeLineFeed());
  return chunks;
}

/**
 * Renders a prepared ticket as one ESC/POS byte stream. Alignment, bold and double size are printer
 * state, not text, so each command is emitted only when the state changes — that keeps the stream
 * close to the hand-written layout this replaced and stops a printer from re-processing a command
 * for every line.
 *
 * Text goes through `encodeLatin1`, which neutralises every control byte: no customer-controlled
 * string (name, address, note) can reach the printer as an `ESC` or a cut.
 */
export function encodeTicketLines(lines: readonly TicketLine[], autoCut: boolean): Uint8Array {
  const chunks: Uint8Array[] = [encodeInit()];
  let align: TicketLine['align'] | undefined;

  for (const line of lines) {
    if (align !== line.align) {
      chunks.push(encodeAlign(line.align));
      align = line.align;
    }
    if (line.bold) chunks.push(encodeBold(true));
    if (line.doubleSize) chunks.push(encodeDoubleSize(true));

    chunks.push(encodeLatin1(line.text));
    chunks.push(encodeLineFeed());

    if (line.doubleSize) chunks.push(encodeDoubleSize(false));
    if (line.bold) chunks.push(encodeBold(false));
  }

  chunks.push(...encodeFeedAndCut(autoCut));
  return concat(chunks);
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.length;
  }
  return buffer;
}
