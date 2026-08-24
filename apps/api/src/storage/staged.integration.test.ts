import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RELEASE_DESCRIPTOR_SCHEMA, type ReleaseDescriptor } from '@visnyk/schemas';
import { generateKeyPair, signDescriptor } from '@visnyk/manifest';
import type { Config } from '../config.js';
import { productSigningKeys } from '../db/schema/index.js';
import { PublishService } from '../releases/publish.service.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeUser } from '../test/factories.js';
import { S3Storage } from './s3.driver.js';
import { STAGING_PREFIX, StagedStorage } from './staged.driver.js';
import { FilesystemStorage } from './storage.driver.js';

const ENDPOINT = process.env['TEST_S3_ENDPOINT'] ?? 'http://localhost:8333';
const BUCKET = `visnyk-staged-${randomBytes(4).toString('hex')}`;

let stagingDir: string;
let db: TestDatabase;

const s3 = new S3Storage({
  endpoint: ENDPOINT,
  bucket: BUCKET,
  region: 'us-east-1',
  accessKeyId: process.env['TEST_S3_ACCESS_KEY'] ?? 'visnyk',
  secretAccessKey: process.env['TEST_S3_SECRET_KEY'] ?? 'visnyk-secret',
});

/** Probed at load: `skipIf` is read while tests are collected, before any hook runs. */
const reachable = await (async () => {
  try {
    await fetch(ENDPOINT, { signal: AbortSignal.timeout(3000) });
  } catch {
    return false;
  }
  await s3.ensureBucket();
  return true;
})();

beforeAll(async () => {
  db = await testDb();
  stagingDir = await mkdtemp(join(tmpdir(), 'visnyk-staged-'));
});
afterAll(async () => {
  await closeTestDb();
  await rm(stagingDir, { recursive: true, force: true });
  if (!reachable) return;
  for await (const key of s3.list()) await s3.remove(key);
});

const FIRMWARE = randomBytes(32 * 1024);
const sha256 = createHash('sha256').update(FIRMWARE).digest('hex');

describe.skipIf(!reachable)('publishing with artifacts kept in object storage', () => {
  it('leaves the finished artifact remote and the staged copy gone', async () => {
    await resetTestDb();
    const staging = new FilesystemStorage({ VISNYK_STORAGE_DIR: stagingDir } as Config);
    const storage = new StagedStorage(staging, s3, stagingDir);
    const service = new PublishService(db, storage);

    const product = await makeProduct(db, { versioning: 'date' });
    const user = await makeUser(db);
    const ci = generateKeyPair();
    await db.insert(productSigningKeys).values({
      productId: product.id,
      keyId: ci.keyId,
      publicKey: ci.publicKey,
      label: 'bench key',
    });

    const { uploadId } = await service.startUpload(
      product.id,
      { userId: user.id },
      { target: 'esp32', filename: 'sensor.bin', sizeBytes: FIRMWARE.byteLength, sha256 },
    );
    // Two chunks, so the resumable path is the one being exercised.
    const half = FIRMWARE.byteLength / 2;
    await service.appendChunk(product.id, uploadId, 0, Readable.from(FIRMWARE.subarray(0, half)));
    await service.appendChunk(product.id, uploadId, half, Readable.from(FIRMWARE.subarray(half)));

    const descriptor: ReleaseDescriptor = {
      schema: RELEASE_DESCRIPTOR_SCHEMA,
      productSlug: product.slug,
      versioning: 'date',
      channel: 'stable',
      version: '2026.08.23',
      releasedAt: new Date().toISOString(),
      artifacts: [
        { target: 'esp32', filename: 'sensor.bin', sizeBytes: FIRMWARE.byteLength, sha256 },
      ],
    };

    const release = await service.publish(
      product.id,
      product.slug,
      null,
      user.id,
      signDescriptor(descriptor, ci.privateKey),
      { esp32: uploadId },
    );
    expect(release.version).toBe('2026.08.23');

    // The bytes are in the bucket, byte for byte, and nothing is left staged.
    const stored: string[] = [];
    for await (const key of s3.list()) stored.push(key);
    expect(stored).toHaveLength(1);
    expect(await s3.digest(stored[0]!)).toBe(sha256);

    const staged: string[] = [];
    for await (const key of staging.list(STAGING_PREFIX)) staged.push(key);
    expect(staged).toEqual([]);
  });

  it('hands out a link that fetches the artifact from object storage', async () => {
    const storage = new StagedStorage(
      new FilesystemStorage({ VISNYK_STORAGE_DIR: stagingDir } as Config),
      s3,
      stagingDir,
    );
    await s3.put('published/direct.bin', FIRMWARE, FIRMWARE.byteLength);

    const response = await fetch(storage.downloadUrl('published/direct.bin', 300));
    expect(response.ok, `presigned GET returned ${response.status}`).toBe(true);
    const body = Buffer.from(await response.arrayBuffer());
    expect(createHash('sha256').update(body).digest('hex')).toBe(sha256);
  });

  it('refuses to append to something already stored', () => {
    const storage = new StagedStorage(
      new FilesystemStorage({ VISNYK_STORAGE_DIR: stagingDir } as Config),
      s3,
      stagingDir,
    );
    expect(() => storage.append('published/x.bin', 0, Readable.from(FIRMWARE))).toThrow();
  });
});
