import { describe, expect, it } from 'vitest';
import {
  MANIFEST_SCHEMA,
  RELEASE_DESCRIPTOR_SCHEMA,
  type Manifest,
  type ManifestRelease,
  type ReleaseDescriptor,
} from '@visnyk/schemas';
import { generateKeyPair } from './keys.js';
import { signDescriptor, signManifest } from './sign.js';
import { pickUpdate, verifySignedManifest, type TrustAnchors } from './verify.js';

const SLUG = 'atlas-desktop-7f3a91';
const NOW = new Date('2026-08-22T12:00:00.000Z');
const release = generateKeyPair();
const server = generateKeyPair();

function entry(version: string, channel: 'stable' | 'beta', targets = ['windows-x64']): ManifestRelease {
  const descriptor: ReleaseDescriptor = {
    schema: RELEASE_DESCRIPTOR_SCHEMA,
    productSlug: SLUG,
    component: 'desktop',
    versioning: 'semver',
    channel,
    version,
    releasedAt: '2026-08-01T00:00:00.000Z',
    artifacts: targets.map((target) => ({
      target,
      filename: `app-${target}.bin`,
      sizeBytes: 2048,
      sha256: 'c'.repeat(64),
    })),
  };
  const signed = signDescriptor(descriptor, release.privateKey);
  return {
    ...signed,
    downloads: Object.fromEntries(
      targets.map((t) => [t, { url: `https://v.example/d/${SLUG}/${version}/${t}`, expiresAt: '2026-08-22T12:05:00.000Z' }]),
    ),
  };
}

function manifest(over: Partial<Manifest> = {}): Manifest {
  return {
    schema: MANIFEST_SCHEMA,
    productSlug: SLUG,
    productName: 'Atlas Desktop',
    serial: 42,
    issuedAt: '2026-08-22T11:55:00.000Z',
    expiresAt: '2026-08-22T23:55:00.000Z',
    entitledChannels: ['stable'],
    releases: [entry('1.4.2', 'stable')],
    ...over,
  };
}

const anchors = (over: Partial<TrustAnchors> = {}): TrustAnchors => ({
  releaseKeys: { [release.keyId]: release.publicKey },
  serverKeys: { [server.keyId]: server.publicKey },
  now: NOW,
  ...over,
});

describe('verifySignedManifest', () => {
  it('accepts a well-formed manifest', () => {
    const signed = signManifest(manifest(), server.privateKey);
    const result = verifySignedManifest(signed, anchors());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.manifest.releases).toHaveLength(1);
  });

  it('rejects a manifest signed by anyone but the server', () => {
    const impostor = generateKeyPair();
    const signed = signManifest(manifest(), impostor.privateKey);
    expect(verifySignedManifest(signed, anchors())).toMatchObject({ ok: false });
  });

  it('rejects an expired manifest, so a stalled client stops trusting it', () => {
    const signed = signManifest(
      manifest({ issuedAt: '2026-08-01T00:00:00.000Z', expiresAt: '2026-08-02T00:00:00.000Z' }),
      server.privateKey,
    );
    expect(verifySignedManifest(signed, anchors())).toMatchObject({
      ok: false,
      code: 'auth.token_expired',
    });
  });

  it('rejects a replayed manifest with a lower serial', () => {
    const signed = signManifest(manifest({ serial: 41 }), server.privateKey);
    expect(verifySignedManifest(signed, anchors({ lastAcceptedSerial: 42 }))).toMatchObject({
      ok: false,
      code: 'release.descriptor_mismatch',
    });
  });

  it('accepts an equal serial, since a manifest is reissued on every request', () => {
    const signed = signManifest(manifest({ serial: 42 }), server.privateKey);
    expect(verifySignedManifest(signed, anchors({ lastAcceptedSerial: 42 })).ok).toBe(true);
  });

  it('skips releases signed by an unknown key instead of failing the whole document', () => {
    const rotated = generateKeyPair();
    const stray = signDescriptor(
      {
        schema: RELEASE_DESCRIPTOR_SCHEMA,
        productSlug: SLUG,
        component: 'desktop',
        versioning: 'semver',
        channel: 'stable',
        version: '2.0.0',
        releasedAt: '2026-08-20T00:00:00.000Z',
        artifacts: [{ target: 'windows-x64', filename: 'n.exe', sizeBytes: 1, sha256: 'd'.repeat(64) }],
      },
      rotated.privateKey,
    );
    const signed = signManifest(
      manifest({ releases: [entry('1.4.2', 'stable'), { ...stray, downloads: {} }] }),
      server.privateKey,
    );
    const result = verifySignedManifest(signed, anchors());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.manifest.releases).toHaveLength(1);
      expect(result.value.skipped).toEqual([{ version: '2.0.0', keyId: rotated.keyId }]);
    }
  });

  it('rejects the whole manifest when a trusted key produced a bad signature', () => {
    const tampered = manifest();
    tampered.releases[0]!.descriptor.version = '9.9.9';
    const signed = signManifest(tampered, server.privateKey);
    expect(verifySignedManifest(signed, anchors())).toMatchObject({
      ok: false,
      code: 'release.signature_invalid',
    });
  });

  it('rejects a release smuggled in from another Product', () => {
    const foreign = signDescriptor(
      {
        schema: RELEASE_DESCRIPTOR_SCHEMA,
        productSlug: 'other-product-000001',
        component: 'desktop',
        versioning: 'semver',
        channel: 'stable',
        version: '5.0.0',
        releasedAt: '2026-08-20T00:00:00.000Z',
        artifacts: [{ target: 'windows-x64', filename: 'x.exe', sizeBytes: 1, sha256: 'e'.repeat(64) }],
      },
      release.privateKey,
    );
    const signed = signManifest(
      manifest({ releases: [{ ...foreign, downloads: {} }] }),
      server.privateKey,
    );
    expect(verifySignedManifest(signed, anchors())).toMatchObject({
      ok: false,
      code: 'release.descriptor_mismatch',
    });
  });
});

describe('pickUpdate', () => {
  const m = manifest({
    entitledChannels: ['stable', 'beta'],
    releases: [
      entry('1.4.2', 'stable'),
      entry('1.5.0', 'beta'),
      entry('1.4.9', 'stable', ['linux-x64']),
    ],
  });

  it('offers a stable subscriber only stable releases', () => {
    const found = pickUpdate(m, { currentVersion: '1.4.0', target: 'windows-x64', subscribedChannel: 'stable' });
    expect(found?.descriptor.version).toBe('1.4.2');
  });

  it('offers a beta subscriber the newest of either channel', () => {
    const found = pickUpdate(m, { currentVersion: '1.4.0', target: 'windows-x64', subscribedChannel: 'beta' });
    expect(found?.descriptor.version).toBe('1.5.0');
  });

  it('ignores releases that have no artifact for this target', () => {
    const found = pickUpdate(m, { currentVersion: '1.4.0', target: 'linux-x64', subscribedChannel: 'stable' });
    expect(found?.descriptor.version).toBe('1.4.9');
  });

  it('returns nothing when the installed version is already current', () => {
    expect(
      pickUpdate(m, { currentVersion: '1.4.2', target: 'windows-x64', subscribedChannel: 'stable' }),
    ).toBeNull();
  });

  it('never offers a downgrade', () => {
    expect(
      pickUpdate(m, { currentVersion: '2.0.0', target: 'windows-x64', subscribedChannel: 'beta' }),
    ).toBeNull();
  });
});
