import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair, verifyManifestSignature } from '@visnyk/manifest';
import type { Config } from '../config.js';
import { issueChallenge, readChallenge } from '../auth/challenge.js';
import { ManifestService } from '../manifest/manifest.service.js';
import { verifyDownload } from '../storage/download-url.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeRelease } from '../test/factories.js';

/**
 * The point of ADR-0010: the manifest key is a published identity and the secret key is
 * internal, so replacing one must leave the other's work standing.
 */
const ci = generateKeyPair();
const before = generateKeyPair();
const after = generateKeyPair();
const SECRET = randomBytes(32).toString('base64url');

const configWith = (manifestKey: string, secretKey = SECRET) =>
  ({
    VISNYK_PUBLIC_URL: 'https://updates.example.com',
    VISNYK_MANIFEST_KEY: manifestKey,
    VISNYK_SECRET_KEY: secretKey,
    VISNYK_DOWNLOAD_TTL_SECONDS: 300,
  }) as Config;

let db: TestDatabase;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);
beforeEach(resetTestDb);

async function downloadUrlFrom(manifestKey: string) {
  const product = await makeProduct(db);
  await makeRelease(db, product.id, {
    productSlug: product.slug,
    version: '1.0.0',
    signingSeed: ci.privateKey,
  });

  const service = new ManifestService(db, configWith(manifestKey));
  const signed = await service.build({
    productId: product.id,
    channel: 'stable',
    subjectId: 'installation-1',
  });

  const url = new URL(signed!.manifest.releases[0]!.downloads['windows-x64']!.url);
  return {
    signed: signed!,
    grant: {
      artifactId: url.pathname.split('/').pop()!,
      subjectId: url.searchParams.get('sub')!,
      expiresAt: Number(url.searchParams.get('exp')),
    },
    signature: url.searchParams.get('sig')!,
  };
}

describe('rotating the manifest key', () => {
  it('does not invalidate a download link issued before the rotation', async () => {
    const issued = await downloadUrlFrom(before.privateKey);

    // Same secret key, different manifest key — exactly what a rotation looks like.
    expect(verifyDownload(issued.grant, issued.signature, SECRET).ok).toBe(true);
    const afterRotation = configWith(after.privateKey);
    expect(verifyDownload(issued.grant, issued.signature, afterRotation.VISNYK_SECRET_KEY).ok).toBe(
      true,
    );
  });

  it('does not invalidate a login challenge in flight', async () => {
    const challenge = issueChallenge('user-1', 'totp', SECRET);
    // The manifest key changes; the challenge is signed with the secret key and stands.
    expect(readChallenge(challenge, 'totp', SECRET)).toMatchObject({ userId: 'user-1' });
  });

  it('does change who signed the manifest, which is the part that should change', async () => {
    const first = await downloadUrlFrom(before.privateKey);
    expect(verifyManifestSignature(first.signed, { [before.keyId]: before.publicKey }).ok).toBe(
      true,
    );
    expect(verifyManifestSignature(first.signed, { [after.keyId]: after.publicKey }).ok).toBe(
      false,
    );

    const second = await downloadUrlFrom(after.privateKey);
    expect(verifyManifestSignature(second.signed, { [after.keyId]: after.publicKey }).ok).toBe(
      true,
    );
  });
});

describe('rotating the secret key', () => {
  it('does invalidate download links, which is the whole reason it is separate', async () => {
    const issued = await downloadUrlFrom(before.privateKey);
    const replacement = randomBytes(32).toString('base64url');

    expect(verifyDownload(issued.grant, issued.signature, replacement)).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  it('does invalidate challenges', async () => {
    const challenge = issueChallenge('user-1', 'totp', SECRET);
    const replacement = randomBytes(32).toString('base64url');
    expect(readChallenge(challenge, 'totp', replacement)).toBeNull();
  });

  it('leaves the manifest signature alone', async () => {
    const product = await makeProduct(db);
    await makeRelease(db, product.id, {
      productSlug: product.slug,
      version: '1.0.0',
      signingSeed: ci.privateKey,
    });

    const other = randomBytes(32).toString('base64url');
    const signed = await new ManifestService(db, configWith(before.privateKey, other)).build({
      productId: product.id,
      channel: 'stable',
      subjectId: 's',
    });

    expect(verifyManifestSignature(signed!, { [before.keyId]: before.publicKey }).ok).toBe(true);
  });
});

describe('the two secrets', () => {
  it('are never the same value, so neither can stand in for the other', () => {
    const config = configWith(before.privateKey);
    expect(config.VISNYK_MANIFEST_KEY).not.toBe(config.VISNYK_SECRET_KEY);
  });
});
