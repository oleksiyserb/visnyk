import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Readable } from 'node:stream';
import { parseVersion, type SignedReleaseDescriptor, type Target } from '@visnyk/schemas';
import { verifyDescriptor } from '@visnyk/manifest';
import { ApiException } from '../common/api-exception.js';
import { DATABASE, type Database } from '../db/client.js';
import {
  artifacts,
  productSigningKeys,
  products,
  releases,
  uploadSessions,
} from '../db/schema/index.js';
import { STORAGE, type StorageDriver } from '../storage/storage.driver.js';

const UPLOAD_TTL_HOURS = 12;
const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024 * 1024;

export interface StartUploadInput {
  target: Target;
  filename: string;
  sizeBytes: number;
  sha256: string;
}

@Injectable()
export class PublishService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  async startUpload(
    productId: string,
    publisherId: string,
    input: StartUploadInput,
  ): Promise<{ uploadId: string; receivedBytes: number }> {
    if (input.sizeBytes > MAX_ARTIFACT_BYTES) throw ApiException.badRequest('upload.too_large');

    const [row] = await this.db
      .insert(uploadSessions)
      .values({
        productId,
        target: input.target,
        filename: input.filename,
        declaredSize: input.sizeBytes,
        declaredSha256: input.sha256,
        storageKey: `incoming/${productId}/${crypto.randomUUID()}`,
        createdByPublisher: publisherId,
        expiresAt: new Date(Date.now() + UPLOAD_TTL_HOURS * 3_600_000),
      })
      .returning({ id: uploadSessions.id });

    return { uploadId: row!.id, receivedBytes: 0 };
  }

  /** Idempotent on replay: a chunk that starts where the file already ends is accepted. */
  async appendChunk(
    productId: string,
    uploadId: string,
    offset: number,
    data: Readable,
  ): Promise<{ receivedBytes: number; complete: boolean }> {
    const session = await this.openSession(productId, uploadId);

    let received: number;
    try {
      received = await this.storage.append(session.storageKey, offset, data);
    } catch {
      throw ApiException.badRequest('upload.chunk_out_of_order', {
        expectedOffset: session.receivedBytes,
      });
    }

    if (received > session.declaredSize) {
      await this.abort(productId, uploadId);
      throw ApiException.badRequest('upload.too_large');
    }

    await this.db
      .update(uploadSessions)
      .set({ receivedBytes: received })
      .where(eq(uploadSessions.id, uploadId));

    return { receivedBytes: received, complete: received === session.declaredSize };
  }

  async abort(productId: string, uploadId: string): Promise<void> {
    const [session] = await this.db
      .update(uploadSessions)
      .set({ status: 'aborted' })
      .where(and(eq(uploadSessions.productId, productId), eq(uploadSessions.id, uploadId)))
      .returning({ storageKey: uploadSessions.storageKey });
    if (session) await this.storage.remove(session.storageKey);
  }

  /**
   * The integrity gate. A Release enters the database only if its CI signature verifies
   * against a key registered for this Product and every uploaded byte hashes to what the
   * signed descriptor claims. See ADR-0002.
   */
  async publish(
    productId: string,
    productSlug: string,
    publisherId: string | null,
    userId: string | null,
    signed: SignedReleaseDescriptor,
    uploads: Record<string, string>,
  ) {
    const descriptor = signed.descriptor;
    if (descriptor.productSlug !== productSlug) {
      throw ApiException.badRequest('release.descriptor_mismatch', {
        productSlug: descriptor.productSlug,
      });
    }

    const [key] = await this.db
      .select({ publicKey: productSigningKeys.publicKey })
      .from(productSigningKeys)
      .where(
        and(
          eq(productSigningKeys.productId, productId),
          eq(productSigningKeys.keyId, signed.keyId),
          isNull(productSigningKeys.retiredAt),
        ),
      )
      .limit(1);
    if (!key) throw ApiException.badRequest('release.unknown_signing_key', { keyId: signed.keyId });

    const verified = verifyDescriptor(signed, key.publicKey);
    if (!verified.ok) throw ApiException.badRequest(verified.code, verified.details);

    const [clash] = await this.db
      .select({ id: releases.id })
      .from(releases)
      .where(and(eq(releases.productId, productId), eq(releases.version, descriptor.version)))
      .limit(1);
    if (clash) throw ApiException.conflict('release.version_exists', { version: descriptor.version });

    const staged = await this.stageArtifacts(productId, descriptor, uploads);
    const parsed = parseVersion(descriptor.version);

    return this.db.transaction(async (tx) => {
      const [release] = await tx
        .insert(releases)
        .values({
          productId,
          version: descriptor.version,
          channel: descriptor.channel,
          status: 'published',
          descriptor,
          signature: signed.signature,
          keyId: signed.keyId,
          sortMajor: parsed.major,
          sortMinor: parsed.minor,
          sortPatch: parsed.patch,
          sortPrerelease: parsed.prerelease.join('.'),
          publishedAt: sql`now()`,
          ...(publisherId ? { publishedByPublisher: publisherId } : {}),
          ...(userId ? { publishedByUser: userId } : {}),
        })
        .returning({ id: releases.id });

      await tx.insert(artifacts).values(
        staged.map((item) => ({
          releaseId: release!.id,
          target: item.target,
          filename: item.filename,
          sizeBytes: item.sizeBytes,
          sha256: item.sha256,
          storageKey: item.storageKey,
        })),
      );

      await tx
        .update(uploadSessions)
        .set({ status: 'completed' })
        .where(eq(uploadSessions.productId, productId));

      await tx
        .update(products)
        .set({ manifestSerial: sql`${products.manifestSerial} + 1`, updatedAt: sql`now()` })
        .where(eq(products.id, productId));

      return { id: release!.id, version: descriptor.version, channel: descriptor.channel };
    });
  }

  private async stageArtifacts(
    productId: string,
    descriptor: SignedReleaseDescriptor['descriptor'],
    uploads: Record<string, string>,
  ) {
    const staged: {
      target: string;
      filename: string;
      sizeBytes: number;
      sha256: string;
      storageKey: string;
    }[] = [];

    for (const artifact of descriptor.artifacts) {
      const uploadId = uploads[artifact.target];
      if (!uploadId) {
        throw ApiException.badRequest('artifact.missing_for_target', { target: artifact.target });
      }

      const session = await this.openSession(productId, uploadId);
      if (session.receivedBytes !== artifact.sizeBytes) {
        throw ApiException.badRequest('artifact.size_mismatch', {
          target: artifact.target,
          expected: artifact.sizeBytes,
          received: session.receivedBytes,
        });
      }

      const digest = await this.storage.digest(session.storageKey);
      if (digest !== artifact.sha256) {
        throw ApiException.badRequest('artifact.hash_mismatch', { target: artifact.target });
      }

      const storageKey = `${productId}/${descriptor.version}/${artifact.target}/${artifact.filename}`;
      await this.storage.move(session.storageKey, storageKey);
      staged.push({ ...artifact, storageKey });
    }

    return staged;
  }

  private async openSession(productId: string, uploadId: string) {
    const [session] = await this.db
      .select()
      .from(uploadSessions)
      .where(and(eq(uploadSessions.productId, productId), eq(uploadSessions.id, uploadId)))
      .limit(1);

    if (!session || session.status !== 'open' || session.expiresAt.getTime() < Date.now()) {
      throw ApiException.badRequest('upload.session_expired');
    }
    return session;
  }
}
