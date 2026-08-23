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

function entry(
  version: string,
  channel: 'stable' | 'beta',
  targets = ['windows-x64'],
  component = 'desktop',
  versioning: 'semver' | 'date' = 'semver',
): ManifestRelease {
  const descriptor: ReleaseDescriptor = {
    schema: RELEASE_DESCRIPTOR_SCHEMA,
    productSlug: SLUG,
    component,
    versioning,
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
    const found = pickUpdate(m, { component: 'desktop', currentVersion: '1.4.0', target: 'windows-x64', subscribedChannel: 'stable' });
    expect(found?.descriptor.version).toBe('1.4.2');
  });

  it('offers a beta subscriber the newest of either channel', () => {
    const found = pickUpdate(m, { component: 'desktop', currentVersion: '1.4.0', target: 'windows-x64', subscribedChannel: 'beta' });
    expect(found?.descriptor.version).toBe('1.5.0');
  });

  it('ignores releases that have no artifact for this target', () => {
    const found = pickUpdate(m, { component: 'desktop', currentVersion: '1.4.0', target: 'linux-x64', subscribedChannel: 'stable' });
    expect(found?.descriptor.version).toBe('1.4.9');
  });

  it('returns nothing when the installed version is already current', () => {
    expect(
      pickUpdate(m, { component: 'desktop', currentVersion: '1.4.2', target: 'windows-x64', subscribedChannel: 'stable' }),
    ).toBeNull();
  });

  it('never offers a downgrade', () => {
    expect(
      pickUpdate(m, { component: 'desktop', currentVersion: '2.0.0', target: 'windows-x64', subscribedChannel: 'beta' }),
    ).toBeNull();
  });
});

describe('pickUpdate across components', () => {
  const mixed = manifest({
    entitledChannels: ['stable'],
    releases: [
      entry('1.4.2', 'stable'),
      entry('2026.08.23', 'stable', ['esp32-s3'], 'esp32', 'date'),
      entry('2026.08.23.2', 'stable', ['esp32-s3'], 'esp32', 'date'),
    ],
  });

  it('never offers one component as an update to another', () => {
    // Two Components on the *same* target, which is the only case where the component
    // filter does any work: when they differ, the target check already separates them,
    // and a test built that way passes with the filter deleted.
    const sameTarget = manifest({
      entitledChannels: ['stable'],
      releases: [
        entry('1.4.2', 'stable', ['windows-x64'], 'desktop'),
        entry('9.9.9', 'stable', ['windows-x64'], 'updater'),
      ],
    });

    const found = pickUpdate(sameTarget, {
      component: 'desktop',
      currentVersion: '1.4.0',
      target: 'windows-x64',
      subscribedChannel: 'stable',
    });

    // 9.9.9 is the higher number and belongs to something else entirely.
    expect(found?.descriptor.version).toBe('1.4.2');
  });

  it('does not compare a build date against a semantic version', () => {
    // Both on one target, different schemes. Without the component filter the comparison
    // is reached at all, and comparing 2026.08.23 as a semver is meaningless at best.
    const clash = manifest({
      entitledChannels: ['stable'],
      releases: [
        entry('1.4.2', 'stable', ['esp32'], 'desktop'),
        entry('2026.08.23', 'stable', ['esp32'], 'esp32', 'date'),
      ],
    });

    const found = pickUpdate(clash, {
      component: 'esp32',
      currentVersion: '2026.08.22',
      target: 'esp32',
      subscribedChannel: 'stable',
    });
    expect(found?.descriptor.version).toBe('2026.08.23');
  });

  it('orders build dates by their own rules', () => {
    const found = pickUpdate(mixed, {
      component: 'esp32',
      currentVersion: '2026.08.22',
      target: 'esp32-s3',
      subscribedChannel: 'stable',
    });
    expect(found?.descriptor.version).toBe('2026.08.23.2');
  });

  it('offers nothing when the installed build date is already the newest', () => {
    const found = pickUpdate(mixed, {
      component: 'esp32',
      currentVersion: '2026.08.23.2',
      target: 'esp32-s3',
      subscribedChannel: 'stable',
    });
    expect(found).toBeNull();
  });

  it('is silent about a component the manifest does not carry', () => {
    const found = pickUpdate(mixed, {
      component: 'stm32',
      currentVersion: '2026.01.01',
      target: 'stm32f411',
      subscribedChannel: 'stable',
    });
    expect(found).toBeNull();
  });
});
