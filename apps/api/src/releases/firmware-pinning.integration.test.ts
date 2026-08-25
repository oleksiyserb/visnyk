import { Readable } from 'node:stream';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RELEASE_DESCRIPTOR_SCHEMA, type ReleaseDescriptor } from '@visnyk/schemas';
import { generateKeyPair, signDescriptor, verifySignedManifest } from '@visnyk/manifest';
import type { Config } from '../config.js';
import { productSigningKeys } from '../db/schema/index.js';
import { FilesystemStorage } from '../storage/storage.driver.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeRelease, makeUser } from '../test/factories.js';
import { ManifestService } from '../manifest/manifest.service.js';
import { ProductsService } from '../products/products.service.js';
import { PublishService } from './publish.service.js';

const ci = generateKeyPair();
const server = generateKeyPair();
const config = {
  VISNYK_PUBLIC_URL: 'https://updates.example.com',
  VISNYK_MANIFEST_KEY: server.privateKey,
  VISNYK_SECRET_KEY: 'test-secret-key-at-least-thirty-two-chars',
  VISNYK_DOWNLOAD_TTL_SECONDS: 300,
} as Config;
const anchors = {
  releaseKeys: { [ci.keyId]: ci.publicKey },
  serverKeys: { [server.keyId]: server.publicKey },
};

let db: TestDatabase;
let manifests: ManifestService;
let products: ProductsService;
let publish: PublishService;
let storageDir: string;

let app: { id: string; slug: string };
let firmware: { id: string; slug: string };

beforeAll(async () => {
  db = await testDb();
  storageDir = await mkdtemp(join(tmpdir(), 'visnyk-pins-'));
  manifests = new ManifestService(db, config);
});
afterAll(async () => {
  await closeTestDb();
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDb();
  products = new ProductsService(db);
  publish = new PublishService(
    db,
    new FilesystemStorage({ VISNYK_STORAGE_DIR: storageDir } as Config),
  );

  app = await makeProduct(db, { name: 'Atlas Flasher' });
  firmware = await makeProduct(db, { name: 'Sensor FW', kind: 'firmware', versioning: 'date' });
  await products.addDependency(app.id, firmware.slug);
  await db.insert(productSigningKeys).values({
    productId: app.id,
    keyId: ci.keyId,
    publicKey: ci.publicKey,
    label: 'ci',
  });
});

const BYTES = randomBytes(2048);
const sha256 = createHash('sha256').update(BYTES).digest('hex');

/** The whole publish path, so the refusal is the one CI would actually meet. */
async function publishApp(version: string, pins?: { productSlug: string; version: string }[]) {
  const { uploadId } = await publish.startUpload(
    app.id,
    { userId: (await makeUser(db)).id },
    { target: 'windows-x64', filename: 'Setup.exe', sizeBytes: BYTES.byteLength, sha256 },
  );
  await publish.appendChunk(app.id, uploadId, 0, Readable.from(BYTES));

  const descriptor: ReleaseDescriptor = {
    schema: RELEASE_DESCRIPTOR_SCHEMA,
    productSlug: app.slug,
    versioning: 'semver',
    channel: 'stable',
    version,
    releasedAt: new Date().toISOString(),
    artifacts: [
      { target: 'windows-x64', filename: 'Setup.exe', sizeBytes: BYTES.byteLength, sha256 },
    ],
    ...(pins ? { firmware: pins } : {}),
  };
  return publish.publish(app.id, app.slug, null, null, signDescriptor(descriptor, ci.privateKey), {
    'windows-x64': uploadId,
  });
}

const firmwareRelease = (version: string, status: 'published' | 'yanked' = 'published') =>
  makeRelease(db, firmware.id, {
    productSlug: firmware.slug,
    version,
    versioning: 'date',
    signingSeed: ci.privateKey,
    targets: ['esp32'],
    status,
  });

/**
 * An application released last year was handed whatever firmware was published this
 * morning, which it was never built against. A build says which firmware it ships.
 */
describe('publishing an application that carries firmware', () => {
  it('is refused when it names no firmware version at all', async () => {
    await firmwareRelease('2026.08.19');

    await expect(publishApp('2.3.0')).rejects.toMatchObject({
      code: 'release.firmware_not_pinned',
    });
  });

  it('is refused when it names some of the firmware but not all of it', async () => {
    const second = await makeProduct(db, {
      name: 'Motor FW',
      kind: 'firmware',
      versioning: 'date',
    });
    await products.addDependency(app.id, second.slug);
    await firmwareRelease('2026.08.19');

    await expect(
      publishApp('2.3.0', [{ productSlug: firmware.slug, version: '2026.08.19' }]),
    ).rejects.toMatchObject({ code: 'release.firmware_not_pinned' });
  });

  it('is refused when the version it names was never published', async () => {
    await firmwareRelease('2026.08.19');

    await expect(
      publishApp('2.3.0', [{ productSlug: firmware.slug, version: '2026.09.30' }]),
    ).rejects.toMatchObject({ code: 'release.firmware_version_missing' });
  });

  it('is refused when the version it names was withdrawn', async () => {
    await firmwareRelease('2026.08.19', 'yanked');

    await expect(
      publishApp('2.3.0', [{ productSlug: firmware.slug, version: '2026.08.19' }]),
    ).rejects.toMatchObject({ code: 'release.firmware_version_missing' });
  });

  it('is refused when it names firmware this Product does not carry', async () => {
    const stranger = await makeProduct(db, { kind: 'firmware', versioning: 'date' });
    await firmwareRelease('2026.08.19');
    await makeRelease(db, stranger.id, {
      productSlug: stranger.slug,
      version: '2026.08.19',
      versioning: 'date',
      signingSeed: ci.privateKey,
      targets: ['esp32'],
    });

    await expect(
      publishApp('2.3.0', [
        { productSlug: firmware.slug, version: '2026.08.19' },
        { productSlug: stranger.slug, version: '2026.08.19' },
      ]),
    ).rejects.toMatchObject({ code: 'release.firmware_not_carried' });
  });

  it('goes through when every carried firmware has a version', async () => {
    await firmwareRelease('2026.08.19');

    const release = await publishApp('2.3.0', [
      { productSlug: firmware.slug, version: '2026.08.19' },
    ]);
    expect(release.version).toBe('2.3.0');
  });
});

describe('publishing an application that carries nothing', () => {
  it('needs no firmware, and is not asked for any', async () => {
    const plain = await makeProduct(db, { name: 'Atlas Desktop' });
    await db.insert(productSigningKeys).values({
      productId: plain.id,
      keyId: ci.keyId,
      publicKey: ci.publicKey,
      label: 'ci',
    });
    app = plain;

    const release = await publishApp('1.0.0');
    expect(release.version).toBe('1.0.0');
  });
});

describe('what a flasher is offered', () => {
  const build = async () => {
    const signed = await manifests.build({
      productId: app.id,
      channel: 'stable',
      subjectId: '00000000-0000-0000-0000-000000000000',
    });
    const verified = verifySignedManifest(signed, anchors);
    if (!verified.ok) throw new Error(`manifest rejected: ${verified.code}`);
    return verified.value.manifest;
  };

  const firmwareVersions = (manifest: Awaited<ReturnType<typeof build>>) =>
    manifest.releases
      .filter((r) => r.descriptor.productSlug === firmware.slug)
      .map((r) => r.descriptor.version)
      .sort();

  it('is the version its build named, not the one published this morning', async () => {
    await firmwareRelease('2026.08.19');
    await firmwareRelease('2026.09.30');
    await makeRelease(db, app.id, {
      productSlug: app.slug,
      version: '2.3.0',
      signingSeed: ci.privateKey,
      firmware: [{ productSlug: firmware.slug, version: '2026.08.19' }],
    });

    expect(firmwareVersions(await build())).toEqual(['2026.08.19']);
  });

  /**
   * Releases published before pinning existed have nothing to say, so they keep the old
   * answer exactly: the last few, with the client choosing. One behaviour per release.
   */
  it('is the recent few when the build named nothing, as it always was', async () => {
    await firmwareRelease('2026.08.19');
    await firmwareRelease('2026.09.30');
    await makeRelease(db, app.id, {
      productSlug: app.slug,
      version: '2.3.0',
      signingSeed: ci.privateKey,
    });

    expect(firmwareVersions(await build())).toEqual(['2026.08.19', '2026.09.30']);
  });

  it('carries the pin inside the signature, so a server cannot swap it', async () => {
    await firmwareRelease('2026.08.19');
    const { descriptor } = await makeRelease(db, app.id, {
      productSlug: app.slug,
      version: '2.3.0',
      signingSeed: ci.privateKey,
      firmware: [{ productSlug: firmware.slug, version: '2026.08.19' }],
    });

    expect(descriptor.firmware).toEqual([{ productSlug: firmware.slug, version: '2026.08.19' }]);

    const manifest = await build();
    const entry = manifest.releases.find((r) => r.descriptor.productSlug === app.slug)!;
    (entry.descriptor as ReleaseDescriptor).firmware = [
      { productSlug: firmware.slug, version: '2026.09.30' },
    ];
    expect(verifySignedManifest({ ...manifest, releases: manifest.releases }, anchors).ok).toBe(
      false,
    );
  });
});
