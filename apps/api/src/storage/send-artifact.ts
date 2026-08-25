import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import type { FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import { isRemote } from './storage.provider.js';
import type { StorageDriver } from './storage.driver.js';

export interface SendableArtifact {
  filename: string;
  storageKey: string;
  contentType: string;
  sizeBytes: number;
}

/**
 * The three ways bytes leave this server, in one place. It was written twice -- once for
 * the signed public URL and once for the administrator's download -- and only the first
 * copy learned about object storage, so an administrator downloading a build from an S3
 * deployment was sent to a path nginx has nothing behind.
 *
 * Who is allowed to ask is decided before this; nothing here checks anything.
 */
export function sendArtifact(
  reply: FastifyReply,
  file: SendableArtifact,
  storage: StorageDriver,
  config: Config,
): void {
  void reply
    .header('Content-Type', file.contentType)
    // `Filename` admits no quotes and no line breaks, so this cannot escape the header.
    .header('Content-Disposition', `attachment; filename="${file.filename}"`)
    .header('X-Content-Type-Options', 'nosniff');

  if (isRemote(storage)) {
    /**
     * There is no X-Accel-Redirect for object storage. The client is sent to a URL signed
     * for this one object and this one moment, and fetches the bytes from there without
     * ever touching this process. See ADR-0014.
     */
    void reply.redirect(
      storage.downloadUrl(file.storageKey, config.VISNYK_DOWNLOAD_TTL_SECONDS),
      302,
    );
    return;
  }

  if (config.isProduction) {
    // nginx streams the bytes; the application never touches them. See ADR-0003.
    void reply.header('X-Accel-Redirect', `${config.VISNYK_XACCEL_PREFIX}${file.storageKey}`);
    void reply.send();
    return;
  }

  void reply
    .header('Content-Length', String(file.sizeBytes))
    .send(createReadStream(join(config.VISNYK_STORAGE_DIR, file.storageKey)));
}
