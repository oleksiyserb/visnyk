import { Readable } from 'node:stream';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RELEASE_DESCRIPTOR_SCHEMA, type ReleaseDescriptor } from '@visnyk/schemas';
import { generateKeyPair, signCanonical, signDescriptor } from '@visnyk/manifest';
import type { Config } from '../config.js';
import { productSigningKeys, releases } from '../db/schema/index.js';
import { FilesystemStorage } from '../storage/storage.driver.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeUser } from '../test/factories.js';
import { PublishService } from './publish.service.js';

const ci = generateKeyPair();
let db: TestDatabase;
let publish: PublishService;
let storageDir: string;
let product: { id: string; slug: string };

beforeAll(async () => {
  db = await testDb();
  storageDir = await mkdtemp(join(tmpdir(), 'visnyk-platform-'));
});
afterAll(async () => {
  await closeTestDb();
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDb();
  publish = new PublishService(
    db,
    new FilesystemStorage({ VISNYK_STORAGE_DIR: storageDir } as Config),
  );
  product = await makeProduct(db);
  await db
    .insert(productSigningKeys)
    .values({ productId: product.id, keyId: ci.keyId, publicKey: ci.publicKey, label: 'ci' });
});

const BYTES = randomBytes(1024);
const sha256 = createHash('sha256').update(BYTES).digest('hex');

const descriptor = (artifacts: ReleaseDescriptor['artifacts']): ReleaseDescriptor => ({
  schema: RELEASE_DESCRIPTOR_SCHEMA,
  productSlug: product.slug,
  versioning: 'semver',
  channel: 'stable',
  version: '1.4.2',
  releasedAt: new Date().toISOString(),
  artifacts,
});

const windows = {
  target: 'windows-x64',
  filename: 'Setup.exe',
  sizeBytes: BYTES.byteLength,
  sha256,
};

async function upload() {
  const { uploadId } = await publish.startUpload(
    product.id,
    { userId: (await makeUser(db)).id },
    windows,
  );
  await publish.appendChunk(product.id, uploadId, 0, Readable.from(BYTES));
  return uploadId;
}

/**
 * A release nobody can install is not a release. The rule holds in more than one place on
 * purpose -- the signer will not make one, and the server will not take one even if
 * somebody signs it by hand with the schemas out of the way.
 */
describe('a release has to carry a build for at least one platform', () => {
  it('cannot be signed with no platform at all', () => {
    expect(() => signDescriptor(descriptor([]), ci.privateKey)).toThrow();
  });

  it('is refused even when signed by hand, going around the signer', () => {
    // What the CLI would not produce, written out and signed directly.
    const document = { ...descriptor([]), artifacts: [] };
    const signed = {
      descriptor: document,
      signature: signCanonical(document, ci.privateKey),
      keyId: ci.keyId,
    };

    return expect(
      publish.publish(product.id, product.slug, null, null, signed, {}),
    ).rejects.toMatchObject({ code: 'validation.failed' });
  });

  it('is refused when it names a platform whose bytes were never sent', async () => {
    const signed = signDescriptor(descriptor([windows]), ci.privateKey);

    await expect(
      publish.publish(product.id, product.slug, null, null, signed, {}),
    ).rejects.toMatchObject({
      code: 'artifact.missing_for_target',
      details: { target: 'windows-x64' },
    });
  });

  it('is refused when one of two platforms is missing, not published half-way', async () => {
    const both = descriptor([
      windows,
      { target: 'linux-x64', filename: 'app.AppImage', sizeBytes: BYTES.byteLength, sha256 },
    ]);
    const signed = signDescriptor(both, ci.privateKey);

    await expect(
      publish.publish(product.id, product.slug, null, null, signed, {
        'windows-x64': await upload(),
      }),
    ).rejects.toMatchObject({
      code: 'artifact.missing_for_target',
      details: { target: 'linux-x64' },
    });

    // Nothing half-written: the refusal leaves no release behind.
    expect(await db.select().from(releases)).toHaveLength(0);
  });

  it('goes through with one platform, which is the whole requirement', async () => {
    const signed = signDescriptor(descriptor([windows]), ci.privateKey);

    const release = await publish.publish(product.id, product.slug, null, null, signed, {
      'windows-x64': await upload(),
    });
    expect(release.version).toBe('1.4.2');
  });
});
