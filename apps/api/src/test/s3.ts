import { randomBytes } from 'node:crypto';
import { S3Storage } from '../storage/s3.driver.js';

/**
 *   docker run -d -p 8333:8333 -p 9333:9333 -v /tmp/seaweed:/data chrislusf/seaweedfs \
 *     server -s3 -s3.port=8333 -s3.config=/data/s3.json -dir=/data
 *
 * With an identity in `s3.json`. Started without one it accepts anything, and the tests
 * then pass while proving nothing about the signature.
 */
export const S3_ENDPOINT = process.env['TEST_S3_ENDPOINT'] ?? 'http://localhost:8333';

export function testStore(prefix: string): S3Storage {
  return new S3Storage({
    endpoint: S3_ENDPOINT,
    bucket: `${prefix}-${randomBytes(4).toString('hex')}`,
    region: process.env['TEST_S3_REGION'] ?? 'us-east-1',
    accessKeyId: process.env['TEST_S3_ACCESS_KEY'] ?? 'visnyk',
    secretAccessKey: process.env['TEST_S3_SECRET_KEY'] ?? 'visnyk-secret',
  });
}

/**
 * Waits for a store that can actually take a write: the port answers, and even hands out
 * file ids, well before a PUT will succeed. Call at module load rather than in a hook --
 * `skipIf` is read while tests are collected, so a flag set later is always still false
 * and every case skips while the file looks like it ran.
 *
 * Skipping is for a developer who has not started one. In CI it is a failure, or the
 * suite quietly stops testing the thing it exists to test.
 */
export async function reachableStore(store: S3Storage): Promise<boolean> {
  const deadline = Date.now() + 60_000;
  let last = 'never attempted';

  while (Date.now() < deadline) {
    try {
      await store.ensureBucket();
      await store.put('probe', Buffer.from('ready'), 5);
      await store.remove('probe');
      return true;
    } catch (error) {
      last = String(error);
      // Nothing listening at all: a local run without the container, not a slow start.
      if (last.includes('fetch failed') && !process.env['CI']) return false;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  if (process.env['CI']) throw new Error(`object storage never became writable: ${last}`);
  return false;
}
