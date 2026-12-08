import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function luminance(hex: string): number {
  const channels = hex.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i);
  if (!channels) throw new Error(`Invalid opaque theme color: ${hex}`);
  const [r, g, b] = channels.slice(1).map(value => {
    const channel = parseInt(value, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('PWA system bar theme', () => {
  it('uses matching browser and installed themes with contrast for white system icons', () => {
    const index = readFileSync(resolve(process.cwd(), 'src/index.html'), 'utf8');
    const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'src/manifest.webmanifest'), 'utf8').replace(/^﻿/, ''));
    const document = new DOMParser().parseFromString(index, 'text/html');
    const theme = document.querySelector('meta[name="theme-color"]')?.getAttribute('content');

    expect(theme).toBeTruthy();
    expect(manifest.theme_color.toLowerCase()).toBe(theme!.toLowerCase());
    expect(1.05 / (luminance(theme!) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});
