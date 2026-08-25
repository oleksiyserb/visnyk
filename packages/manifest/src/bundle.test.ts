import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateKeyPair } from './keys.js';
import { verifyDescriptor } from './sign.js';

const BUNDLE = fileURLToPath(new URL('../../../action/dist/visnyk.mjs', import.meta.url));

const run = (args: string[], env: Record<string, string> = {}) =>
  execFileSync(process.execPath, [BUNDLE, ...args], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/**
 * The GitHub Action runs this file and nothing else -- it cannot install anything first.
 * Testing the sources would say nothing about what actually ships, so this drives the
 * bundle itself, with plain node and no workspace around it.
 */
describe('the bundle the action runs', () => {
  it('is committed', () => {
    expect(existsSync(BUNDLE), 'run `pnpm --filter @visnyk/manifest bundle`').toBe(true);
  });

  it('signs a release that verifies against the key it was signed with', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const directory = mkdtempSync(join(tmpdir(), 'visnyk-bundle-'));
    const artifact = join(directory, 'Setup.exe');
    const out = join(directory, 'release.json');
    writeFileSync(artifact, 'not really an installer');

    run(
      [
        'sign',
        '--product',
        'atlas-desktop-7f3a91',
        '--version',
        '1.4.2',
        '--artifact',
        `windows-x64=${artifact}`,
        '--out',
        out,
      ],
      { VISNYK_SIGNING_KEY: privateKey },
    );

    const signed = JSON.parse(readFileSync(out, 'utf8'));
    const result = verifyDescriptor(signed, publicKey);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.version).toBe('1.4.2');
  });

  it('carries the firmware a build pins, which is what the action passes through', () => {
    const { privateKey } = generateKeyPair();
    const directory = mkdtempSync(join(tmpdir(), 'visnyk-bundle-'));
    const artifact = join(directory, 'app.bin');
    const out = join(directory, 'release.json');
    writeFileSync(artifact, 'bytes');

    run(
      [
        'sign',
        '--product',
        'atlas-desktop-7f3a91',
        '--version',
        '1.4.2',
        '--artifact',
        `windows-x64=${artifact}`,
        '--firmware',
        'sensor-firmware-91b2c4=2026.08.20',
        '--out',
        out,
      ],
      { VISNYK_SIGNING_KEY: privateKey },
    );

    expect(JSON.parse(readFileSync(out, 'utf8')).descriptor.firmware).toEqual([
      { productSlug: 'sensor-firmware-91b2c4', version: '2026.08.20' },
    ]);
  });

  it('refuses to sign without a key, rather than producing an unsigned file', () => {
    expect(() => run(['sign', '--product', 'x', '--version', '1.0.0'], {})).toThrow();
  });
});
