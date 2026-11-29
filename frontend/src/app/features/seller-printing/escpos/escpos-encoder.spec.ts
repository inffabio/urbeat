import type { TicketLine } from '../order-ticket.builder';
import {
  encodeAlign,
  encodeBold,
  encodeDoubleSize,
  encodeFeedAndCut,
  encodeInit,
  encodeLineFeed,
  encodeTicketLines,
} from './escpos-encoder';

const ESC = '\u001b';
const GS = '\u001d';
const LATIN1 = 'latin1' as const;

const asText = (bytes: Uint8Array): string => Buffer.from(bytes).toString(LATIN1);
const concatAll = (chunks: Uint8Array[]): string => chunks.map(asText).join('');

/** Four line feeds to clear the tear bar, then the two trailing ones — no `ESC @` at the end. */
const FEED = '\n\n\n\n\n\n';

describe('escpos-encoder', () => {
  describe('commands', () => {
    it('encodes the documented byte sequences', () => {
      expect(Array.from(encodeInit())).toEqual([0x1b, 0x40]);
      expect(Array.from(encodeAlign('left'))).toEqual([0x1b, 0x61, 0x00]);
      expect(Array.from(encodeAlign('center'))).toEqual([0x1b, 0x61, 0x01]);
      expect(Array.from(encodeAlign('right'))).toEqual([0x1b, 0x61, 0x02]);
      expect(Array.from(encodeBold(true))).toEqual([0x1b, 0x45, 0x01]);
      expect(Array.from(encodeBold(false))).toEqual([0x1b, 0x45, 0x00]);
      expect(Array.from(encodeDoubleSize(true))).toEqual([0x1d, 0x21, 0x11]);
      expect(Array.from(encodeDoubleSize(false))).toEqual([0x1d, 0x21, 0x00]);
      expect(Array.from(encodeLineFeed())).toEqual([0x0a]);
    });

    it('feeds six lines and only cuts when the store asked for it', () => {
      expect(concatAll(encodeFeedAndCut(false))).toBe(FEED);
      expect(concatAll(encodeFeedAndCut(true))).toBe(`${'\n\n\n\n'}${ESC}d\x03\n\n`);
    });
  });

  describe('encodeTicketLines', () => {
    it('starts with the init sequence and ends with the feed', () => {
      const bytes = encodeTicketLines([{ text: 'oi', align: 'left' }], false);
      const text = asText(bytes);

      expect(bytes[0]).toBe(0x1b);
      expect(text.startsWith(`${ESC}@`)).toBe(true);
      expect(text.endsWith(`oi\n${FEED}`)).toBe(true);
      // A re-init at the end makes the TC-163 feed continuously: it must never come back.
      expect(text.lastIndexOf(`${ESC}@`)).toBe(0);
    });

    it('emits state commands only when the state changes', () => {
      const lines: TicketLine[] = [
        { text: 'um', align: 'center' },
        { text: 'dois', align: 'center' },
        { text: 'tres', align: 'center' },
      ];

      const text = asText(encodeTicketLines(lines, false));

      // One alignment command for three left-aligned lines, not one per line.
      expect(text.split(`${ESC}a\x01`)).toHaveLength(2);
    });

    it('wraps a bold line in bold on/off and restores the previous style after it', () => {
      const text = asText(encodeTicketLines([
        { text: 'normal', align: 'left' },
        { text: 'PEDIDO #1', align: 'center', bold: true },
        { text: 'de novo', align: 'left' },
      ], false));

      expect(text).toContain(
        `${ESC}a\x01${ESC}E\x01PEDIDO #1\n${ESC}E\x00${ESC}a\x00de novo\n`,
      );
    });

    it('turns double size on for the header and off right after it', () => {
      const text = asText(encodeTicketLines([{ text: 'Pizzaria', align: 'center', doubleSize: true }], false));

      expect(text).toContain(`${GS}!\x11Pizzaria\n${GS}!\x00`);
    });

    it('neutralises control bytes so a text field can never become a command', () => {
      const text = asText(encodeTicketLines([{ text: `a${ESC}@b${ESC}d\x03c`, align: 'left' }], false));

      // Every C0 byte becomes a space; only the encoder's own commands carry ESC.
      expect(text).toContain('a @b d c\n');
      expect(text.indexOf(ESC)).toBe(0);
      expect(text.lastIndexOf(`${ESC}@`)).toBe(0);
      expect(text).not.toContain(`${ESC}d`);
    });

    it('renders an empty ticket as init + feed, without inventing content', () => {
      expect(asText(encodeTicketLines([], false))).toBe(`${ESC}@${FEED}`);
    });
  });
});
