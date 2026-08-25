import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildDownloadUrl,
  signDownload,
  verifyDownload,
  type DownloadGrant,
} from './download-url.js';

const SEED = randomBytes(32).toString('base64url');
const OTHER_SEED = randomBytes(32).toString('base64url');
const NOW = 1_800_000_000_000;

const grant = (over: Partial<DownloadGrant> = {}): DownloadGrant => ({
  artifactId: 'a1b2c3',
  subjectId: 'installation-1',
  expiresAt: Math.floor(NOW / 1000) + 300,
  ...over,
});

describe('verifyDownload', () => {
  it('accepts a fresh, correctly signed grant', () => {
    const g = grant();
    expect(verifyDownload(g, signDownload(g, SEED), SEED, NOW)).toEqual({ ok: true });
  });

  it('rejects a grant signed with a different key', () => {
    const g = grant();
    expect(verifyDownload(g, signDownload(g, OTHER_SEED), SEED, NOW)).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  it('rejects a URL replayed by a different installation', () => {
    const g = grant();
    const signature = signDownload(g, SEED);
    const stolen = { ...g, subjectId: 'installation-2' };
    expect(verifyDownload(stolen, signature, SEED, NOW)).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  it('rejects a swapped artifact id', () => {
    const g = grant();
    const signature = signDownload(g, SEED);
    expect(verifyDownload({ ...g, artifactId: 'other' }, signature, SEED, NOW)).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  it('rejects an extended expiry', () => {
    const g = grant();
    const signature = signDownload(g, SEED);
    expect(verifyDownload({ ...g, expiresAt: g.expiresAt + 86_400 }, signature, SEED, NOW)).toEqual(
      {
        ok: false,
        reason: 'signature',
      },
    );
  });

  it('rejects a genuine grant once it has expired', () => {
    const g = grant({ expiresAt: Math.floor(NOW / 1000) - 1 });
    expect(verifyDownload(g, signDownload(g, SEED), SEED, NOW)).toEqual({
      ok: false,
      reason: 'expired',
    });
  });

  it('rejects a malformed signature without throwing', () => {
    expect(verifyDownload(grant(), '', SEED, NOW).ok).toBe(false);
    expect(verifyDownload(grant(), 'not-base64!!', SEED, NOW).ok).toBe(false);
  });
});

describe('buildDownloadUrl', () => {
  it('produces a URL that verifies from its own parameters', () => {
    const g = grant();
    const url = new URL(
      buildDownloadUrl('https://updates.example.com', 'my-product-abc123', g, SEED),
    );

    expect(url.pathname).toBe(`/d/my-product-abc123/artifact/${g.artifactId}`);
    const parsed: DownloadGrant = {
      artifactId: g.artifactId,
      subjectId: url.searchParams.get('sub')!,
      expiresAt: Number(url.searchParams.get('exp')),
    };
    expect(verifyDownload(parsed, url.searchParams.get('sig')!, SEED, NOW)).toEqual({ ok: true });
  });

  it('never puts the signing seed in the URL', () => {
    const url = buildDownloadUrl('https://updates.example.com', 'p-abc123', grant(), SEED);
    expect(url).not.toContain(SEED);
  });
});
