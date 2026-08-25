import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import type { StorageDriver } from './storage.driver.js';
import type { S3Storage } from './s3.driver.js';

/** Where an upload lives while it is still arriving. Set by `PublishService.startUpload`. */
export const STAGING_PREFIX = 'incoming/';

/**
 * Chunks land on local disk; a finished artifact lives in object storage. S3 has no
 * append, and a resumable upload is exactly a sequence of appends, so the two halves are
 * served by the two drivers that can each do their half. See ADR-0014.
 *
 * The prefix is the whole rule: `incoming/` is local, everything else is remote.
 */
export class StagedStorage implements StorageDriver {
  constructor(
    private readonly staging: StorageDriver,
    private readonly durable: S3Storage,
    private readonly stagingDir: string,
  ) {}

  private isStaged(key: string): boolean {
    return key.startsWith(STAGING_PREFIX);
  }

  private driverFor(key: string): StorageDriver {
    return this.isStaged(key) ? this.staging : this.durable;
  }

  append(key: string, offset: number, data: Parameters<StorageDriver['append']>[2], limit: number) {
    if (!this.isStaged(key)) throw new Error(`cannot append to a stored object: ${key}`);
    return this.staging.append(key, offset, data, limit);
  }

  size(key: string): Promise<number> {
    return this.driverFor(key).size(key);
  }

  digest(key: string): Promise<string> {
    return this.driverFor(key).digest(key);
  }

  /**
   * The one crossing. A staged file is uploaded and then dropped; anything already stored
   * is copied server-side, without the bytes coming back through this process.
   */
  async move(from: string, to: string): Promise<void> {
    if (!this.isStaged(from)) return this.durable.move(from, to);

    const sizeBytes = await this.staging.size(from);
    await this.durable.put(to, createReadStream(join(this.stagingDir, from)), sizeBytes);
    await this.staging.remove(from);
  }

  remove(key: string): Promise<void> {
    return this.driverFor(key).remove(key);
  }

  list(prefix = ''): AsyncIterable<string> {
    return this.driverFor(prefix).list(prefix);
  }

  /** A link the client fetches straight from object storage, bypassing this server. */
  downloadUrl(key: string, expiresInSeconds: number): string {
    return this.durable.downloadUrl(key, expiresInSeconds);
  }
}
