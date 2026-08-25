import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, type Dirent } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type Config } from '../config.js';

export const STORAGE = Symbol('visnyk.storage');

export interface StorageDriver {
  /**
   * Appends at `offset`, refusing anything that would leave a hole. Returns the new size.
   * `limit` is how many more bytes this object may take: without it a session that
   * declared one byte could be sent a hundred gigabytes, because the check afterwards
   * only ever found out once they were already on the disk.
   */
  append(key: string, offset: number, data: Readable, limit: number): Promise<number>;
  size(key: string): Promise<number>;
  digest(key: string): Promise<string>;
  move(from: string, to: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Every key under a prefix. Used to find files no database row points at. */
  list(prefix?: string): AsyncIterable<string>;
}

/**
 * Fails the stream the moment it goes past what was declared, so the bytes never reach
 * the disk. Thrown as `TooLarge` because the caller answers differently to a chunk that
 * is out of order.
 */
export class TooLarge extends Error {
  constructor() {
    super('upload exceeds the declared size');
  }
}

function stopAfter(limit: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      seen += chunk.byteLength;
      if (seen > limit) {
        done(new TooLarge());
        return;
      }
      done(null, chunk);
    },
  });
}

@Injectable()
export class FilesystemStorage implements StorageDriver {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  async append(key: string, offset: number, data: Readable, limit: number): Promise<number> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });

    const current = await this.size(key);
    if (offset !== current) {
      throw new Error(`chunk offset ${offset} does not continue from ${current}`);
    }

    await pipeline(
      data,
      stopAfter(limit),
      createWriteStream(path, { flags: offset === 0 ? 'w' : 'a' }),
    );
    return this.size(key);
  }

  async size(key: string): Promise<number> {
    try {
      return (await stat(this.pathFor(key))).size;
    } catch {
      return 0;
    }
  }

  async digest(key: string): Promise<string> {
    const hash = createHash('sha256');
    // Chunked rather than piped into the Hash: see digestFile in @visnyk/manifest.
    for await (const chunk of createReadStream(this.pathFor(key))) {
      hash.update(chunk as Buffer);
    }
    return hash.digest('hex');
  }

  async move(from: string, to: string): Promise<void> {
    const target = this.pathFor(to);
    await mkdir(dirname(target), { recursive: true });
    await rename(this.pathFor(from), target);
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  async *list(prefix = ''): AsyncIterable<string> {
    const root = this.pathFor(prefix);
    let entries: Dirent[];
    try {
      entries = await readdir(root, { withFileTypes: true, recursive: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      // parentPath is absolute; keys are always relative to the storage root.
      const absolute = join(entry.parentPath, entry.name);
      yield relative(this.config.VISNYK_STORAGE_DIR, absolute).split(sep).join('/');
    }
  }

  /** Keys come from request data, so escaping the storage root must be impossible. */
  private pathFor(key: string): string {
    const clean = normalize(key).replace(/^([.][.][/\\])+/, '');
    if (clean.startsWith('..') || clean.includes(`..${sep}`)) {
      throw new Error(`unsafe storage key: ${key}`);
    }
    return join(this.config.VISNYK_STORAGE_DIR, clean);
  }
}
