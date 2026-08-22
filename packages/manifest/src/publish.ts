import { createReadStream } from 'node:fs';
import type { SignedReleaseDescriptor } from '@visnyk/schemas';
import { digestFile } from './hash.js';

/** 8 MiB keeps a dropped connection cheap to retry without making requests chatty. */
const CHUNK_BYTES = 8 * 1024 * 1024;
const RETRIES = 3;

export interface PublishOptions {
  server: string;
  token: string;
  productSlug: string;
  release: SignedReleaseDescriptor;
  /** Local path for each target named in the descriptor. */
  files: Record<string, string>;
  onProgress?: (message: string) => void;
}

interface ApiFailure {
  code?: string;
  details?: unknown;
  requestId?: string;
}

async function call<T>(
  options: Pick<PublishOptions, 'server' | 'token'>,
  method: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(new URL(path, options.server), {
    method,
    ...init,
    headers: { authorization: `Bearer ${options.token}`, ...(init.headers ?? {}) },
  });

  const text = await response.text();
  if (!response.ok) {
    const failure = (text ? JSON.parse(text) : {}) as ApiFailure;
    throw new Error(
      `${method} ${path} failed: ${response.status} ${failure.code ?? 'unknown'}` +
        (failure.details ? ` ${JSON.stringify(failure.details)}` : ''),
    );
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

async function uploadOne(options: PublishOptions, target: string, path: string): Promise<string> {
  const { sha256, sizeBytes } = await digestFile(path);
  const { uploadId } = await call<{ uploadId: string }>(options, 'POST', `/ci/${options.productSlug}/uploads`, {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target, filename: path.split(/[/\\]/).pop(), sizeBytes, sha256 }),
  });

  let offset = 0;
  while (offset < sizeBytes) {
    const end = Math.min(offset + CHUNK_BYTES, sizeBytes) - 1;
    let attempt = 0;

    for (;;) {
      // Node's fetch streams this; the whole artifact is never held in memory.
      const chunk = createReadStream(path, { start: offset, end });
      try {
        const result = await call<{ receivedBytes: number }>(
          options,
          'PUT',
          `/ci/${options.productSlug}/uploads/${uploadId}?offset=${offset}`,
          {
            headers: { 'content-type': 'application/octet-stream' },
            body: chunk as unknown as RequestInit['body'],
            duplex: 'half',
          } as RequestInit,
        );
        offset = result.receivedBytes;
        break;
      } catch (error) {
        // A half-read stream left open crashes the Windows event loop on exit.
        chunk.destroy();
        attempt += 1;
        if (attempt >= RETRIES) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      }
    }

    options.onProgress?.(
      `${target}: ${Math.round((offset / sizeBytes) * 100)}% (${offset}/${sizeBytes})`,
    );
  }

  return uploadId;
}

export async function publishRelease(options: PublishOptions): Promise<{ version: string }> {
  const uploads: Record<string, string> = {};

  for (const artifact of options.release.descriptor.artifacts) {
    const path = options.files[artifact.target];
    if (!path) throw new Error(`no file given for target "${artifact.target}"`);
    uploads[artifact.target] = await uploadOne(options, artifact.target, path);
  }

  return call<{ version: string }>(options, 'POST', `/ci/${options.productSlug}/releases`, {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ release: options.release, uploads }),
  });
}
