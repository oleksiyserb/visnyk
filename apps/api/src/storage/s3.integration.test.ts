import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { S3Storage } from './s3.driver.js';

/**
 * Against a real S3-compatible server, because the only thing worth knowing about a
 * signer is whether the other side agrees with it. SeaweedFS by default -- one of the
 * free self-hosted targets this exists for. Skipped when nothing is listening.
 *
 *   docker run -d -p 8333:8333 chrislusf/seaweedfs server -s3 -s3.port=8333 -dir=/data
 */
const ENDPOINT = process.env['TEST_S3_ENDPOINT'] ?? 'http://localhost:8333';
const BUCKET = `visnyk-test-${randomBytes(4).toString('hex')}`;

const storage = new S3Storage({
  endpoint: ENDPOINT,
  bucket: BUCKET,
  region: 'us-east-1',
  // SeaweedFS accepts anything when it is started without a configured identity.
  accessKeyId: process.env['TEST_S3_ACCESS_KEY'] ?? 'visnyk',
  secretAccessKey: process.env['TEST_S3_SECRET_KEY'] ?? 'visnyk-secret',
});

/**
 * Probed at module load, not in `beforeAll`: `skipIf` is read while tests are collected,
 * which happens first -- a flag set later is always still false, and every case silently
 * skips while looking like it ran.
 */
const reachable = await (async () => {
  try {
    await fetch(ENDPOINT, { signal: AbortSignal.timeout(3000) });
  } catch {
    return false;
  }
  // Through the driver, so a server that verifies signatures is exercised from the first
  // request. If the signer were wrong this would fail here rather than skip.
  await storage.ensureBucket();
  return true;
})();

afterAll(async () => {
  if (!reachable) return;
  for await (const key of storage.list()) await storage.remove(key);
  await storage.remove('').catch(() => undefined);
});

const bytes = randomBytes(64 * 1024);
const sha256 = createHash('sha256').update(bytes).digest('hex');

describe('object storage, against a real server', () => {
  it.skipIf(!reachable)('stores bytes and reads back exactly what went in', async () => {
    await storage.put('firmware/sensor.bin', bytes, bytes.byteLength);

    expect(await storage.size('firmware/sensor.bin')).toBe(bytes.byteLength);
    expect(await storage.digest('firmware/sensor.bin')).toBe(sha256);
  });

  it.skipIf(!reachable)('takes a stream without buffering it', async () => {
    await storage.put('firmware/streamed.bin', Readable.from(bytes), bytes.byteLength);
    expect(await storage.digest('firmware/streamed.bin')).toBe(sha256);
  });

  /** The five characters encodeURIComponent leaves bare, in a real key against a real server. */
  it.skipIf(!reachable)('handles a key with characters the encoder likes to miss', async () => {
    const key = "firmware/sensor (rev-2)!'*.bin";
    await storage.put(key, bytes, bytes.byteLength);

    expect(await storage.digest(key)).toBe(sha256);
    const response = await fetch(storage.downloadUrl(key, 300));
    expect(response.ok, `presigned GET returned ${response.status}`).toBe(true);
  });

  it.skipIf(!reachable)('reports nothing for a key that was never written', async () => {
    expect(await storage.size('firmware/absent.bin')).toBe(0);
  });

  it.skipIf(!reachable)('moves server-side, leaving nothing behind', async () => {
    await storage.put('incoming/staged.bin', bytes, bytes.byteLength);
    await storage.move('incoming/staged.bin', 'firmware/moved.bin');

    expect(await storage.digest('firmware/moved.bin')).toBe(sha256);
    expect(await storage.size('incoming/staged.bin')).toBe(0);
  });

  it.skipIf(!reachable)('lists what is under a prefix, and nothing above it', async () => {
    await storage.put('a/one.bin', bytes, bytes.byteLength);
    await storage.put('b/two.bin', bytes, bytes.byteLength);

    const found: string[] = [];
    for await (const key of storage.list('a/')) found.push(key);
    expect(found).toEqual(['a/one.bin']);
  });

  it.skipIf(!reachable)('deletes, and does not complain about deleting twice', async () => {
    await storage.put('gone.bin', bytes, bytes.byteLength);
    await storage.remove('gone.bin');
    await expect(storage.remove('gone.bin')).resolves.toBeUndefined();
    expect(await storage.size('gone.bin')).toBe(0);
  });

  /** The presigned URL is the whole point: it must work with no credentials attached. */
  it.skipIf(!reachable)('hands out a URL an unauthenticated client can fetch', async () => {
    await storage.put('firmware/public.bin', bytes, bytes.byteLength);
    const url = storage.downloadUrl('firmware/public.bin', 300);

    const response = await fetch(url);
    expect(response.ok, `presigned GET returned ${response.status}`).toBe(true);
    const body = Buffer.from(await response.arrayBuffer());
    expect(createHash('sha256').update(body).digest('hex')).toBe(sha256);
  });

  it.skipIf(!reachable)('refuses a URL whose signature was edited', async () => {
    await storage.put('firmware/tampered.bin', bytes, bytes.byteLength);
    const url = storage.downloadUrl('firmware/tampered.bin', 300).replace(/.$/, '0');

    expect((await fetch(url)).ok).toBe(false);
  });
});
