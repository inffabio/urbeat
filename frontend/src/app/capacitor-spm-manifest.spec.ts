import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * `npx cap sync ios` regenerates this manifest, and `@capacitor/cli` builds the local package path
 * with `path.relative`, which emits `\` on Windows. SwiftPM only understands `/`, so a sync run on a
 * Windows machine silently produces an Xcode project that cannot resolve the plugin — a failure that
 * only shows up later, on a Mac. This test is the alarm.
 */
describe('iOS Swift package manifest', () => {
  const manifest = readFileSync(resolve(process.cwd(), 'ios/App/CapApp-SPM/Package.swift'), 'utf8');

  it('appends the local plugin package as a sibling with SwiftPM separators', () => {
    expect(manifest).toContain(
      '.package(name: "UrbeatNativePrint", path: "../../../plugins/urbeat-native-print")',
    );
    expect(manifest).toContain(
      '.product(name: "UrbeatNativePrint", package: "UrbeatNativePrint")',
    );
  });

  it('never leaves a Windows separator in a package path', () => {
    expect(manifest).not.toMatch(/path:\s*"[^"]*\\/);
  });

  it('keeps the plugin manifest at the root the CLI scans', () => {
    expect(existsSync(resolve(process.cwd(), 'plugins/urbeat-native-print/Package.swift'))).toBe(true);
  });
});
