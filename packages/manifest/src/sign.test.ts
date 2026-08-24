import { describe, expect, it } from 'vitest';
import {
  MANIFEST_SCHEMA,
  RELEASE_DESCRIPTOR_SCHEMA,
  type Manifest,
  type ReleaseDescriptor,
} from '@visnyk/schemas';
import { generateKeyPair, keyIdOf, publicKeyOf } from './keys.js';
import {
  signCanonical,
  signDescriptor,
  verifyDescriptor,
  verifyManifestSignature,
} from './sign.js';

const descriptor = (over: Partial<ReleaseDescriptor> = {}): ReleaseDescriptor => ({
  schema: RELEASE_DESCRIPTOR_SCHEMA,
  productSlug: 'atlas-desktop-7f3a91',
  versioning: 'semver',
  channel: 'stable',
  version: '1.4.2',
  releasedAt: '2026-08-22T10:00:00.000Z',
  artifacts: [
    { target: 'windows-x64', filename: 'Setup.exe', sizeBytes: 1024, sha256: 'a'.repeat(64) },
  ],
  ...over,
});

describe('keys', () => {
  it('derives a stable public key and key id from the seed', () => {
    const pair = generateKeyPair();
    expect(publicKeyOf(pair.privateKey)).toBe(pair.publicKey);
    expect(keyIdOf(pair.publicKey)).toBe(pair.keyId);
    expect(pair.keyId).toHaveLength(16);
  });

  it('rejects a key of the wrong length', () => {
    expect(() => publicKeyOf('too-short')).toThrow();
  });
});

describe('signDescriptor / verifyDescriptor', () => {
  it('round-trips', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const signed = signDescriptor(descriptor(), privateKey);
    expect(verifyDescriptor(signed, publicKey)).toEqual({ ok: true, value: signed.descriptor });
  });

  it('is insensitive to key order in the transmitted JSON', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const signed = signDescriptor(descriptor(), privateKey);
    const reordered = JSON.parse(
      JSON.stringify({
        keyId: signed.keyId,
        signature: signed.signature,
        descriptor: signed.descriptor,
      }),
    );
    expect(verifyDescriptor(reordered, publicKey).ok).toBe(true);
  });

  it('detects a tampered version — the rollback a compromised server would attempt', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const signed = signDescriptor(descriptor({ version: '1.4.2' }), privateKey);
    signed.descriptor.version = '9.9.9';
    expect(verifyDescriptor(signed, publicKey)).toMatchObject({
      ok: false,
      code: 'release.signature_invalid',
    });
  });

  it('detects a swapped artifact hash', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const signed = signDescriptor(descriptor(), privateKey);
    signed.descriptor.artifacts[0]!.sha256 = 'b'.repeat(64);
    expect(verifyDescriptor(signed, publicKey).ok).toBe(false);
  });

  it('refuses a signature made by a different key', () => {
    const attacker = generateKeyPair();
    const trusted = generateKeyPair();
    const signed = signDescriptor(descriptor(), attacker.privateKey);
    expect(verifyDescriptor(signed, trusted.publicKey)).toMatchObject({
      ok: false,
      code: 'release.unknown_signing_key',
    });
  });

  it('refuses a forged key id claiming to be a trusted key', () => {
    const attacker = generateKeyPair();
    const trusted = generateKeyPair();
    const signed = signDescriptor(descriptor(), attacker.privateKey);
    signed.keyId = trusted.keyId;
    expect(verifyDescriptor(signed, trusted.publicKey)).toMatchObject({
      ok: false,
      code: 'release.signature_invalid',
    });
  });

  it('rejects a descriptor with duplicate targets', () => {
    const { privateKey } = generateKeyPair();
    expect(() =>
      signDescriptor(
        descriptor({
          artifacts: [
            { target: 'windows-x64', filename: 'a.exe', sizeBytes: 1, sha256: 'a'.repeat(64) },
            { target: 'windows-x64', filename: 'b.exe', sizeBytes: 1, sha256: 'b'.repeat(64) },
          ],
        }),
        privateKey,
      ),
    ).toThrow();
  });
});

/**
 * A signature covers the bytes as sent, so a verifier that drops fields it does not
 * recognise signs something else and rejects a perfectly good document. That would make
 * every future addition a breaking change, which is the opposite of what optional means.
 */
describe('a field this build has never heard of', () => {
  const withExtra = (seed: string) => {
    const document = { ...descriptor(), patches: [{ target: 'windows-x64', from: '1.4.1' }] };
    return {
      descriptor: document as unknown as ReleaseDescriptor,
      signature: signCanonical(document, seed),
      keyId: keyIdOf(publicKeyOf(seed)),
    };
  };

  it('rides along inside a descriptor signature instead of breaking it', () => {
    const { privateKey, publicKey } = generateKeyPair();
    expect(verifyDescriptor(withExtra(privateKey), publicKey).ok).toBe(true);
  });

  it('is not handed back as though it had been validated', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const signed = withExtra(privateKey);
    const result = verifyDescriptor(signed, publicKey);

    expect(result.ok && 'patches' in result.value).toBe(false);
    // Still in the document, which is what the signature was checked against.
    expect((signed.descriptor as Record<string, unknown>).patches).toBeDefined();
  });

  it('rides along inside a manifest signature too', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const manifest = {
      schema: MANIFEST_SCHEMA,
      productSlug: 'atlas-desktop-7f3a91',
      productName: 'Atlas Desktop',
      serial: 1,
      issuedAt: '2026-08-22T10:00:00.000Z',
      expiresAt: '2026-08-22T22:00:00.000Z',
      entitledChannels: ['stable'],
      carries: [],
      releases: [],
      deltaCapable: true,
    };
    const signed = {
      manifest: manifest as unknown as Manifest,
      signature: signCanonical(manifest, privateKey),
      keyId: keyIdOf(publicKeyOf(privateKey)),
    };
    expect(verifyManifestSignature(signed, publicKey).ok).toBe(true);
  });

  it('does not excuse a document that is missing a field it must have', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const { version, ...withoutVersion } = descriptor();
    void version;
    const signed = {
      descriptor: withoutVersion as unknown as ReleaseDescriptor,
      signature: signCanonical(withoutVersion, privateKey),
      keyId: keyIdOf(publicKeyOf(privateKey)),
    };
    expect(verifyDescriptor(signed, publicKey)).toMatchObject({ ok: false });
  });
});
