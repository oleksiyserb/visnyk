import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { Controller, Get, Inject, Param, Req, Res, UseGuards } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import {
  AllowPrincipals,
  CurrentPrincipal,
  CurrentProduct,
  RequireProduct,
  type AuthenticatedRequest,
} from '../auth/decorators.js';
import type { UserPrincipal } from '../auth/principal.js';
import { ProductGuard } from '../auth/product.guard.js';
import { ApiException } from '../common/api-exception.js';
import { zod } from '../common/zod.pipe.js';
import { CONFIG, type Config } from '../config.js';
import { DATABASE, type Database } from '../db/client.js';
import { artifacts, releases } from '../db/schema/index.js';

/**
 * Admin-side download. Unlike the public route it needs no signed URL — the session
 * cookie is already proof — and it serves drafts and yanked builds too, because an admin
 * hands those out deliberately. Every download is audited.
 */
@Controller('admin/products/:productSlug')
@UseGuards(AuthGuard, ProductGuard)
@AllowPrincipals('user')
@RequireProduct('admin')
export class ArtifactDownloadController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: Config,
    private readonly audit: AuditService,
  ) {}

  @Get('artifacts/:artifactId/download')
  async download(
    @CurrentPrincipal() principal: UserPrincipal,
    @CurrentProduct() product: { id: string },
    @Param('artifactId', zod(z.uuid())) artifactId: string,
    @Req() request: AuthenticatedRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const [file] = await this.db
      .select({
        filename: artifacts.filename,
        storageKey: artifacts.storageKey,
        contentType: artifacts.contentType,
        sizeBytes: artifacts.sizeBytes,
        target: artifacts.target,
        version: releases.version,
        status: releases.status,
      })
      .from(artifacts)
      .innerJoin(releases, eq(releases.id, artifacts.releaseId))
      .where(and(eq(artifacts.id, artifactId), eq(releases.productId, product.id)))
      .limit(1);
    if (!file) throw ApiException.notFound('artifact.missing_for_target');

    await this.audit.record(principal, {
      action: 'artifact.downloaded_by_admin',
      productId: product.id,
      targetType: 'artifact',
      targetId: artifactId,
      metadata: { version: file.version, target: file.target, status: file.status },
      ip: request.ip,
      requestId: request.id,
    });

    void reply
      .header('Content-Type', file.contentType)
      .header('Content-Disposition', `attachment; filename="${file.filename}"`)
      .header('X-Content-Type-Options', 'nosniff');

    if (this.config.isProduction) {
      void reply.header('X-Accel-Redirect', `${this.config.VISNYK_XACCEL_PREFIX}${file.storageKey}`);
      void reply.send();
      return;
    }

    void reply
      .header('Content-Length', String(file.sizeBytes))
      .send(createReadStream(join(this.config.VISNYK_STORAGE_DIR, file.storageKey)));
  }
}
