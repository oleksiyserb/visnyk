import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, type Dirent } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, normalize, relative, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type Config } from '../config.js';

export const STORAGE = Symbol('visnyk.storage');

export interface StorageDriver {
  /** Appends at `offset`, refusing anything that would leave a hole. Returns the new size. */
  append(key: string, offset: number, data: Readable): Promise<number>;
  size(key: string): Promise<number>;
  digest(key: string): Promise<string>;
  move(from: string, to: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Every key under a prefix. Used to find files no database row points at. */
  list(prefix?: string): AsyncIterable<string>;
}

@Injectable()
export class FilesystemStorage implements StorageDriver {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  async append(key: string, offset: number, data: Readable): Promise<number> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });

    const current = await this.size(key);
    if (offset !== current) {
      throw new Error(`chunk offset ${offset} does not continue from ${current}`);
    }

    await pipeline(data, createWriteStream(path, { flags: offset === 0 ? 'w' : 'a' }));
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
