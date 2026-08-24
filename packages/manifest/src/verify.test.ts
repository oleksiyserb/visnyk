import { describe, expect, it } from 'vitest';
import {
  MANIFEST_SCHEMA,
  RELEASE_DESCRIPTOR_SCHEMA,
  type Manifest,
  type ManifestRelease,
  type ReleaseDescriptor,
} from '@visnyk/schemas';
import { generateKeyPair, keyIdOf, publicKeyOf } from './keys.js';
import { signCanonical, signDescriptor, signManifest } from './sign.js';
import { pickUpdate, verifySignedManifest, type TrustAnchors } from './verify.js';

const SLUG = 'atlas-desktop-7f3a91';
const FIRMWARE = 'sensor-firmware-91b2c4';
const NOW = new Date('2026-08-22T12:00:00.000Z');
const release = generateKeyPair();
const server = generateKeyPair();

function entry(
  version: string,
  channel: 'stable' | 'beta',
  targets = ['windows-x64'],
  productSlug = SLUG,
  versioning: 'semver' | 'date' = 'semver',
): ManifestRelease {
  const descriptor: ReleaseDescriptor = {
    schema: RELEASE_DESCRIPTOR_SCHEMA,
    productSlug,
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
      targets.map((t) => [
        t,
        {
          url: `https://v.example/d/${SLUG}/${version}/${t}`,
          expiresAt: '2026-08-22T12:05:00.000Z',
        },
      ]),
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
    carries: [],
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
        versioning: 'semver',
        channel: 'stable',
        version: '2.0.0',
        releasedAt: '2026-08-20T00:00:00.000Z',
        artifacts: [
          { target: 'windows-x64', filename: 'n.exe', sizeBytes: 1, sha256: 'd'.repeat(64) },
        ],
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
        versioning: 'semver',
        channel: 'stable',
        version: '5.0.0',
        releasedAt: '2026-08-20T00:00:00.000Z',
        artifacts: [
          { target: 'windows-x64', filename: 'x.exe', sizeBytes: 1, sha256: 'e'.repeat(64) },
        ],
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
    const found = pickUpdate(m, {
      productSlug: SLUG,
      currentVersion: '1.4.0',
      target: 'windows-x64',
      subscribedChannel: 'stable',
    });
    expect(found?.descriptor.version).toBe('1.4.2');
  });

  it('offers a beta subscriber the newest of either channel', () => {
    const found = pickUpdate(m, {
      productSlug: SLUG,
      currentVersion: '1.4.0',
      target: 'windows-x64',
      subscribedChannel: 'beta',
    });
    expect(found?.descriptor.version).toBe('1.5.0');
  });

  it('ignores releases that have no artifact for this target', () => {
    const found = pickUpdate(m, {
      productSlug: SLUG,
      currentVersion: '1.4.0',
      target: 'linux-x64',
      subscribedChannel: 'stable',
    });
    expect(found?.descriptor.version).toBe('1.4.9');
  });

  it('returns nothing when the installed version is already current', () => {
    expect(
      pickUpdate(m, {
        productSlug: SLUG,
        currentVersion: '1.4.2',
        target: 'windows-x64',
        subscribedChannel: 'stable',
      }),
    ).toBeNull();
  });

  it('never offers a downgrade', () => {
    expect(
      pickUpdate(m, {
        productSlug: SLUG,
        currentVersion: '2.0.0',
        target: 'windows-x64',
        subscribedChannel: 'beta',
      }),
    ).toBeNull();
  });
});

describe('pickUpdate across carried firmware', () => {
  const mixed = manifest({
    entitledChannels: ['stable'],
    carries: [FIRMWARE],
    releases: [
      entry('1.4.2', 'stable'),
      entry('2026.08.23', 'stable', ['esp32-s3'], FIRMWARE, 'date'),
      entry('2026.08.24', 'stable', ['esp32-s3'], FIRMWARE, 'date'),
    ],
  });

  it('never offers a firmware as an update to the application', () => {
    // Both on the *same* target, which is the only case where the Product filter does any
    // work: when the targets differ, the target check already separates them, and a test
    // built that way passes with the filter deleted.
    const sameTarget = manifest({
      entitledChannels: ['stable'],
      carries: [FIRMWARE],
      releases: [
        entry('1.4.2', 'stable', ['windows-x64'], SLUG),
        entry('9.9.9', 'stable', ['windows-x64'], FIRMWARE),
      ],
    });

    const found = pickUpdate(sameTarget, {
      productSlug: SLUG,
      currentVersion: '1.4.0',
      target: 'windows-x64',
      subscribedChannel: 'stable',
    });

    // 9.9.9 is the higher number and belongs to something else entirely.
    expect(found?.descriptor.version).toBe('1.4.2');
  });

  it('does not compare a build date against a semantic version', () => {
    // Both on one target, different schemes. Without the Product filter the comparison is
    // reached at all, and reading 2026.08.23 as a semver is meaningless at best.
    const clash = manifest({
      entitledChannels: ['stable'],
      carries: [FIRMWARE],
      releases: [
        entry('1.4.2', 'stable', ['esp32'], SLUG),
        entry('2026.08.23', 'stable', ['esp32'], FIRMWARE, 'date'),
      ],
    });

    const found = pickUpdate(clash, {
      productSlug: FIRMWARE,
      currentVersion: '2026.08.22',
      target: 'esp32',
      subscribedChannel: 'stable',
    });
    expect(found?.descriptor.version).toBe('2026.08.23');
  });

  it('orders build dates by their own rules', () => {
    const found = pickUpdate(mixed, {
      productSlug: FIRMWARE,
      currentVersion: '2026.08.22',
      target: 'esp32-s3',
      subscribedChannel: 'stable',
    });
    expect(found?.descriptor.version).toBe('2026.08.24');
  });

  it('offers nothing when the installed build date is already the newest', () => {
    const found = pickUpdate(mixed, {
      productSlug: FIRMWARE,
      currentVersion: '2026.08.24',
      target: 'esp32-s3',
      subscribedChannel: 'stable',
    });
    expect(found).toBeNull();
  });

  it('is silent about a firmware the manifest does not carry', () => {
    const found = pickUpdate(mixed, {
      productSlug: 'motor-firmware-000003',
      currentVersion: '2026.01.01',
      target: 'stm32f411',
      subscribedChannel: 'stable',
    });
    expect(found).toBeNull();
  });

  it('keeps a carried firmware entry that a bare product manifest would refuse', () => {
    const signed = signManifest(mixed, server.privateKey);
    const result = verifySignedManifest(signed, anchors());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.manifest.releases).toHaveLength(3);
  });

  it('still refuses a firmware the manifest did not declare', () => {
    const undeclared = manifest({
      carries: [],
      releases: [entry('2026.08.23', 'stable', ['esp32'], FIRMWARE, 'date')],
    });
    expect(
      verifySignedManifest(signManifest(undeclared, server.privateKey), anchors()),
    ).toMatchObject({ ok: false, code: 'release.descriptor_mismatch' });
  });
});

/**
 * The whole point of an optional field: a server that starts sending one must not lock
 * out every client built before it existed. Over the wire, so the JSON round trip is
 * part of what is being proven. See ADR-0016.
 */
describe('a manifest carrying fields this build does not know', () => {
  const overTheWire = () => {
    const descriptor = {
      schema: RELEASE_DESCRIPTOR_SCHEMA,
      productSlug: SLUG,
      versioning: 'semver',
      channel: 'stable',
      version: '1.4.3',
      releasedAt: '2026-08-01T00:00:00.000Z',
      artifacts: [
        {
          target: 'windows-x64',
          filename: 'Setup.exe',
          sizeBytes: 2048,
          sha256: 'c'.repeat(64),
          // a field added to the artifact after this build shipped
          compression: 'zstd',
        },
      ],
      patches: [{ target: 'windows-x64', from: '1.4.2' }],
    };
    const body = {
      ...manifest({
        releases: [
          {
            descriptor,
            signature: signCanonical(descriptor, release.privateKey),
            keyId: keyIdOf(publicKeyOf(release.privateKey)),
            downloads: {
              'windows-x64': {
                url: 'https://v.example/d/x',
                expiresAt: '2026-08-22T12:05:00.000Z',
              },
            },
          } as unknown as ManifestRelease,
        ],
      }),
      deltasAvailable: true,
    } as unknown as Manifest;

    return JSON.parse(JSON.stringify(signManifest(body, server.privateKey)));
  };

  it('verifies, and keeps the release', () => {
    const result = verifySignedManifest(overTheWire(), anchors());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.manifest.releases).toHaveLength(1);
  });

  it('still catches an edit to a field it does know', () => {
    const wire = overTheWire();
    wire.manifest.releases[0].descriptor.version = '9.9.9';
    expect(verifySignedManifest(wire, anchors())).toMatchObject({ ok: false });
  });

  it('still catches an edit to the field it does not know', () => {
    const wire = overTheWire();
    wire.manifest.releases[0].descriptor.patches[0].from = '1.0.0';
    expect(verifySignedManifest(wire, anchors())).toMatchObject({ ok: false });
  });
});
