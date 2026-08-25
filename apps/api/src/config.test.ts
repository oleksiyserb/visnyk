import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const EXAMPLE = fileURLToPath(new URL('../../../.env.example', import.meta.url));

/** The shipped example, read the way an operator uses it: uncommented lines only. */
function example(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const line of readFileSync(EXAMPLE, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const at = trimmed.indexOf('=');
    if (at > 0) env[trimmed.slice(0, at)] = trimmed.slice(at + 1);
  }
  return env;
}

/**
 * `.env.example` is the first deploy's instructions. It leaves several keys present and
 * empty -- `VISNYK_SMTP_URL=` reads as "no mail" -- and an empty string is not the same
 * as absent to a validator: the server refused to start on its own example.
 */
describe('the shipped example is a working configuration', () => {
  it('needs only the four values it tells you to fill in', () => {
    const config = loadConfig({
      ...example(),
      DATABASE_URL: 'postgres://visnyk:pw@postgres:5432/visnyk',
      POSTGRES_PASSWORD: 'pw',
      VISNYK_MANIFEST_KEY: 'a'.repeat(43),
      VISNYK_SECRET_KEY: 'b'.repeat(43),
    });
    expect(config.VISNYK_PUBLIC_URL).toBe('https://updates.example.com');
    expect(config.isProduction).toBe(true);
    expect(config.VISNYK_TRUSTED_PROXIES).toBe(1);
  });

  it('reads a key left empty as one left out', () => {
    const base = {
      NODE_ENV: 'production',
      VISNYK_PUBLIC_URL: 'https://updates.example.com',
      DATABASE_URL: 'postgres://visnyk:pw@postgres:5432/visnyk',
      VISNYK_MANIFEST_KEY: 'a'.repeat(43),
      VISNYK_SECRET_KEY: 'b'.repeat(43),
      VISNYK_STORAGE_DIR: '/var/lib/visnyk/storage',
    };
    for (const blank of ['VISNYK_SMTP_URL', 'VISNYK_OIDC_ISSUER', 'VISNYK_S3_ENDPOINT']) {
      expect(() => loadConfig({ ...base, [blank]: '' }), blank).not.toThrow();
    }
  });

  it('still refuses a required value that is missing', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/Invalid configuration/);
  });
});
