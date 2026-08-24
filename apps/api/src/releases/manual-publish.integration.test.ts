import { Readable } from 'node:stream';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { RELEASE_DESCRIPTOR_SCHEMA, type ReleaseDescriptor } from '@visnyk/schemas';
import { generateKeyPair, signCanonical, signDescriptor } from '@visnyk/manifest';
import type { Config } from '../config.js';
import { productSigningKeys, releases, uploadSessions } from '../db/schema/index.js';
import { FilesystemStorage } from '../storage/storage.driver.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeUser } from '../test/factories.js';
import { PublishService } from './publish.service.js';

let db: TestDatabase;
let service: PublishService;
let storageDir: string;
let product: { id: string; slug: string };
let ci: ReturnType<typeof generateKeyPair>;

beforeAll(async () => {
  db = await testDb();
  storageDir = await mkdtemp(join(tmpdir(), 'visnyk-manual-'));
});
afterAll(async () => {
  await closeTestDb();
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDb();
  service = new PublishService(
    db,
    new FilesystemStorage({ VISNYK_STORAGE_DIR: storageDir } as Config),
  );
  // Firmware numbered by build date, which is the case this exists for.
  product = await makeProduct(db, { versioning: 'date' });
  ci = generateKeyPair();
  await db.insert(productSigningKeys).values({
    productId: product.id,
    keyId: ci.keyId,
    publicKey: ci.publicKey,
    label: 'bench key',
  });
});

const FIRMWARE = randomBytes(4096);
const sha256 = createHash('sha256').update(FIRMWARE).digest('hex');

/** The whole manual path: start an upload, send the bytes, publish the signed descriptor. */
async function publishByHand(userId: string, version = '2026.08.23') {
  const { uploadId } = await service.startUpload(
    product.id,
    { userId },
    { target: 'esp32', filename: 'sensor.bin', sizeBytes: FIRMWARE.byteLength, sha256 },
  );
  await service.appendChunk(product.id, uploadId, 0, Readable.from(FIRMWARE));

  const descriptor: ReleaseDescriptor = {
    schema: RELEASE_DESCRIPTOR_SCHEMA,
    productSlug: product.slug,
    versioning: 'date',
    channel: 'stable',
    version,
    releasedAt: new Date().toISOString(),
    artifacts: [
      { target: 'esp32', filename: 'sensor.bin', sizeBytes: FIRMWARE.byteLength, sha256 },
    ],
  };
  const signed = signDescriptor(descriptor, ci.privateKey);
  return { uploadId, signed };
}

describe('an administrator uploading firmware by hand', () => {
  it('publishes it, and records who did', async () => {
    const user = await makeUser(db);
    const { uploadId, signed } = await publishByHand(user.id);

    const release = await service.publish(product.id, product.slug, null, user.id, signed, {
      esp32: uploadId,
    });

    expect(release.version).toBe('2026.08.23');
    const [row] = await db.select().from(releases).where(eq(releases.id, release.id));
    expect(row?.publishedByUser).toBe(user.id);
    expect(row?.publishedByPublisher).toBeNull();
  });

  /** `''` is not a uuid, and writing it into the publisher column failed at the database. */
  it('does not write the person into the publisher column', async () => {
    const user = await makeUser(db);
    const { uploadId } = await publishByHand(user.id);

    const [session] = await db.select().from(uploadSessions).where(eq(uploadSessions.id, uploadId));
    expect(session?.createdByUser).toBe(user.id);
    expect(session?.createdByPublisher).toBeNull();
  });

  it('refuses bytes that are not the ones signed for', async () => {
    const user = await makeUser(db);
    const { uploadId } = await service.startUpload(
      product.id,
      { userId: user.id },
      { target: 'esp32', filename: 'sensor.bin', sizeBytes: 4096, sha256 },
    );
    await service.appendChunk(product.id, uploadId, 0, Readable.from(randomBytes(4096)));

    const { signed } = await publishByHand(user.id, '2026.08.24');
    await expect(
      service.publish(product.id, product.slug, null, user.id, signed, { esp32: uploadId }),
    ).rejects.toMatchObject({ code: 'artifact.hash_mismatch' });
  });
});

/**
 * CI can be newer than the server it publishes to. What it signed has to survive storage
 * byte for byte, or the descriptor served back to clients is not the one signed. ADR-0016.
 */
describe('a descriptor carrying a field this server does not know', () => {
  const withExtra = async (user: { id: string }, extra: unknown) => {
    const { uploadId, signed } = await publishByHand(user.id);
    const descriptor = { ...signed.descriptor, patches: extra };
    return {
      uploadId,
      signed: {
        descriptor,
        signature: signCanonical(descriptor, ci.privateKey),
        keyId: signed.keyId,
      },
    };
  };

  it('is stored exactly as it arrived', async () => {
    const user = await makeUser(db);
    const patches = [{ target: 'esp32', from: '2026.08.22', sha256: 'e'.repeat(64) }];
    const { uploadId, signed } = await withExtra(user, patches);

    const release = await service.publish(product.id, product.slug, null, user.id, signed, {
      esp32: uploadId,
    });

    const [row] = await db.select().from(releases).where(eq(releases.id, release.id));
    expect((row?.descriptor as Record<string, unknown>).patches).toEqual(patches);
  });

  it('is refused when it is large enough to bloat every manifest', async () => {
    const user = await makeUser(db);
    const { uploadId, signed } = await withExtra(user, 'x'.repeat(70_000));

    await expect(
      service.publish(product.id, product.slug, null, user.id, signed, { esp32: uploadId }),
    ).rejects.toMatchObject({ code: 'validation.failed' });
  });
});
