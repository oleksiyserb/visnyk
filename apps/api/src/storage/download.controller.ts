import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { Controller, Get, Inject, Param, Query, Res } from '@nestjs/common';
import { and, eq, or, sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CONFIG, type Config } from '../config.js';
import { ApiException } from '../common/api-exception.js';
import { DATABASE, type Database } from '../db/client.js';
import { artifacts, products, releases } from '../db/schema/index.js';
import { DownloadTally } from './download-tally.service.js';
import { isRemote } from './storage.provider.js';
import { STORAGE, type StorageDriver } from './storage.driver.js';
import { verifyDownload } from './download-url.js';

const DownloadQuery = z.object({
  exp: z.coerce.number().int().positive(),
  sub: z.string().min(1).max(64),
  sig: z.string().min(1).max(128),
});

/**
 * The signed URL is the credential here — no bearer token, because the caller may be an
 * installer or a bootloader that never saw one.
 */
@Controller('d/:productSlug')
export class DownloadController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: Config,
    private readonly tally: DownloadTally,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  @Get('artifact/:artifactId')
  async download(
    @Param('productSlug') productSlug: string,
    @Param('artifactId') artifactId: string,
    @Query() query: unknown,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const parsed = DownloadQuery.safeParse(query);
    if (!parsed.success) throw ApiException.badRequest('validation.failed');

    const check = verifyDownload(
      { artifactId, subjectId: parsed.data.sub, expiresAt: parsed.data.exp },
      parsed.data.sig,
      this.config.VISNYK_SECRET_KEY,
    );
    if (!check.ok) {
      throw ApiException.unauthorized(
        check.reason === 'expired' ? 'auth.token_expired' : 'auth.invalid_credentials',
      );
    }

    const [file] = await this.db
      .select({
        filename: artifacts.filename,
        storageKey: artifacts.storageKey,
        contentType: artifacts.contentType,
        sizeBytes: artifacts.sizeBytes,
      })
      .from(artifacts)
      .innerJoin(releases, eq(releases.id, artifacts.releaseId))
      .innerJoin(products, eq(products.id, releases.productId))
      .where(
        and(
          eq(artifacts.id, artifactId),
          /**
           * The Product named in the URL, or a Firmware it carries. This is where derived
           * access is enforced: a Firmware has no Members of its own, so the only thing
           * that admits anybody to it is an Application that ships it. See ADR-0013.
           */
          or(
            eq(products.slug, productSlug),
            sql`exists (
              select 1 from "product_dependencies" d
              join "products" carrier on carrier."id" = d."product_id"
              where d."depends_on_id" = ${releases.productId} and carrier."slug" = ${productSlug}
            )`,
          ),
          // A yanked Release stops being downloadable even through a live signed URL.
          eq(releases.status, 'published'),
        ),
      )
      .limit(1);
    if (!file) throw ApiException.notFound('artifact.missing_for_target');

    await this.tally.record(artifactId);

    void reply
      .header('Content-Type', file.contentType)
      .header('Content-Disposition', `attachment; filename="${file.filename}"`)
      .header('X-Content-Type-Options', 'nosniff');

    if (isRemote(this.storage)) {
      /**
       * There is no X-Accel-Redirect for object storage. The client is sent to a URL
       * signed for this one object and this one moment, and fetches the bytes from there
       * without ever touching this process. See ADR-0014.
       */
      void reply.redirect(
        this.storage.downloadUrl(file.storageKey, this.config.VISNYK_DOWNLOAD_TTL_SECONDS),
        302,
      );
      return;
    }

    if (this.config.isProduction) {
      // nginx streams the bytes; the application never touches them. See ADR-0003.
      void reply.header(
        'X-Accel-Redirect',
        `${this.config.VISNYK_XACCEL_PREFIX}${file.storageKey}`,
      );
      void reply.send();
      return;
    }

    void reply
      .header('Content-Length', String(file.sizeBytes))
      .send(createReadStream(join(this.config.VISNYK_STORAGE_DIR, file.storageKey)));
  }
}
