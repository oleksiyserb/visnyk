import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export interface FileDigest {
  sha256: string;
  sizeBytes: number;
}

/**
 * Reads in chunks rather than piping into a Hash stream: artifacts reach gigabytes and
 * must never be buffered, and a Hash used as a stream destination leaves a libuv handle
 * that aborts the process on exit under Windows.
 */
export async function digestFile(path: string): Promise<FileDigest> {
  const hash = createHash('sha256');
  let sizeBytes = 0;

  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
    sizeBytes += (chunk as Buffer).length;
  }

  return { sha256: hash.digest('hex'), sizeBytes };
}
