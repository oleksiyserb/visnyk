import { Readable } from 'node:stream';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Config } from '../config.js';
import { uploadSessions } from '../db/schema/index.js';
import { FilesystemStorage, TooLarge } from '../storage/storage.driver.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeUser } from '../test/factories.js';
import { PublishService } from './publish.service.js';

let db: TestDatabase;
let publish: PublishService;
let storageDir: string;
let product: { id: string; slug: string };
let user: { id: string };

beforeAll(async () => {
  db = await testDb();
  storageDir = await mkdtemp(join(tmpdir(), 'visnyk-limits-'));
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
  user = await makeUser(db);
});

const DECLARED = 1024;
const bytes = randomBytes(DECLARED);
const sha256 = createHash('sha256').update(bytes).digest('hex');

const start = async (sizeBytes = DECLARED) =>
  (
    await publish.startUpload(
      product.id,
      { userId: user.id },
      { target: 'windows-x64', filename: 'Setup.exe', sizeBytes, sha256 },
    )
  ).uploadId;

const sizeOnDisk = async (uploadId: string): Promise<number> => {
  const [session] = await db
    .select({ key: uploadSessions.storageKey })
    .from(uploadSessions)
    .where(eq(uploadSessions.id, uploadId));
  try {
    return (await stat(join(storageDir, session!.key))).size;
  } catch {
    return 0;
  }
};

/**
 * The size check used to run after the bytes had been written, so a session that declared
 * a kilobyte could be sent a hundred gigabytes: all of it landed on the disk, and only
 * then was the session aborted and the file removed. A publisher publishes to one Product
 * and should not be able to take the server down.
 */
describe('an upload larger than it declared', () => {
  it('is refused', async () => {
    const uploadId = await start();

    await expect(
      publish.appendChunk(product.id, uploadId, 0, Readable.from(randomBytes(DECLARED * 8))),
    ).rejects.toMatchObject({ code: 'upload.too_large' });
  });

  it('does not leave the bytes behind', async () => {
    const uploadId = await start();
    await publish
      .appendChunk(product.id, uploadId, 0, Readable.from(randomBytes(DECLARED * 8)))
      .catch(() => undefined);

    expect(await sizeOnDisk(uploadId)).toBe(0);
  });

  it('stops at the declared size rather than after it', async () => {
    const uploadId = await start();
    // One chunk of ten megabytes against a declared kilobyte: the cut has to happen while
    // it streams, or the difference is on the disk before anyone checks.
    const huge = Readable.from(randomBytes(10 * 1024 * 1024));

    await expect(publish.appendChunk(product.id, uploadId, 0, huge)).rejects.toMatchObject({
      code: 'upload.too_large',
    });
    expect(await sizeOnDisk(uploadId)).toBeLessThanOrEqual(DECLARED);
  });

  it('is told apart from a chunk that arrives out of order', async () => {
    const uploadId = await start();

    await expect(
      publish.appendChunk(product.id, uploadId, 512, Readable.from(bytes)),
    ).rejects.toMatchObject({ code: 'upload.chunk_out_of_order' });
  });
});

/**
 * The publish path aborts the session on refusal, which removes the file -- so watching
 * it there cannot tell "cut while streaming" from "written, then deleted". This looks at
 * the driver, where the file is still on the disk when the failure arrives.
 */
describe('the driver itself', () => {
  it('stops writing at the limit rather than after it', async () => {
    const storage = new FilesystemStorage({ VISNYK_STORAGE_DIR: storageDir } as Config);
    const key = `limit-check/${Date.now()}.bin`;

    await expect(
      storage.append(key, 0, Readable.from(randomBytes(10 * 1024 * 1024)), DECLARED),
    ).rejects.toBeInstanceOf(TooLarge);

    // A little over is unavoidable -- the cut happens on a chunk boundary -- but not ten
    // megabytes of it.
    const written = (await stat(join(storageDir, key))).size;
    expect(written).toBeLessThan(DECLARED * 100);
  });
});

describe('an upload that fits', () => {
  it('goes through whole', async () => {
    const uploadId = await start();
    const result = await publish.appendChunk(product.id, uploadId, 0, Readable.from(bytes));

    expect(result).toEqual({ receivedBytes: DECLARED, complete: true });
    expect(await sizeOnDisk(uploadId)).toBe(DECLARED);
  });

  it('goes through in pieces, each one measured against what is left', async () => {
    const uploadId = await start();
    await publish.appendChunk(product.id, uploadId, 0, Readable.from(bytes.subarray(0, 600)));
    const result = await publish.appendChunk(
      product.id,
      uploadId,
      600,
      Readable.from(bytes.subarray(600)),
    );

    expect(result).toEqual({ receivedBytes: DECLARED, complete: true });
  });

  it('refuses a second piece that overshoots what is left', async () => {
    const uploadId = await start();
    await publish.appendChunk(product.id, uploadId, 0, Readable.from(bytes.subarray(0, 600)));

    await expect(
      publish.appendChunk(product.id, uploadId, 600, Readable.from(randomBytes(900))),
    ).rejects.toMatchObject({ code: 'upload.too_large' });
  });
});
