import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { Ed25519Signature, Filename, KeyId, Sha256Hex, Target } from '@visnyk/schemas';
import { AuditService } from '../audit/audit.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import {
  AllowPrincipals,
  CurrentPrincipal,
  CurrentProduct,
  RequireProduct,
  type AuthenticatedRequest,
} from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { ProductGuard } from '../auth/product.guard.js';
import { ApiException } from '../common/api-exception.js';
import { zod } from '../common/zod.pipe.js';
import { PublishService } from './publish.service.js';

const StartBody = z.object({
  target: Target,
  filename: Filename,
  sizeBytes: z.int().positive(),
  sha256: Sha256Hex,
});

const PublishBody = z.object({
  /**
   * The descriptor is left exactly as CI sent it and validated where its signature is
   * checked. Narrowing it here would drop any field this server predates and turn a
   * good signature into a bad one. See ADR-0016.
   */
  release: z.object({
    descriptor: z.unknown(),
    signature: Ed25519Signature,
    keyId: KeyId,
  }),
  uploads: z.record(Target, z.uuid()),
});

const OffsetQuery = z.object({ offset: z.coerce.number().int().nonnegative().default(0) });

/** Only these two reach this controller; anything else is a guard that stopped working. */
const uploader = (principal: Principal): { publisherId: string } | { userId: string } => {
  if (principal.kind === 'publisher') return { publisherId: principal.publisherId };
  if (principal.kind === 'user') return { userId: principal.userId };
  throw ApiException.forbidden();
};

/**
 * Reached by CI with a `vsnk_ci_` credential, and by an admin doing a manual upload.
 * Both need `publish` authority on this Product and nothing more.
 */
@Controller('ci/:productSlug')
@UseGuards(AuthGuard, ProductGuard)
@AllowPrincipals('publisher', 'user')
@RequireProduct('publish')
export class PublishController {
  constructor(
    private readonly service: PublishService,
    private readonly audit: AuditService,
  ) {}

  @Post('uploads')
  startUpload(
    @CurrentPrincipal() principal: Principal,
    @CurrentProduct() product: { id: string },
    @Body(zod(StartBody)) body: z.infer<typeof StartBody>,
  ) {
    return this.service.startUpload(product.id, uploader(principal), body);
  }

  @Put('uploads/:uploadId')
  @HttpCode(200)
  async appendChunk(
    @CurrentProduct() product: { id: string },
    @Param('uploadId', zod(z.uuid())) uploadId: string,
    @Query(zod(OffsetQuery)) query: z.infer<typeof OffsetQuery>,
    @Req() request: AuthenticatedRequest,
  ) {
    // The body is the raw stream: a 2 GB installer must never be buffered in memory.
    return this.service.appendChunk(product.id, uploadId, query.offset, request.raw);
  }

  @Delete('uploads/:uploadId')
  @HttpCode(204)
  abortUpload(
    @CurrentProduct() product: { id: string },
    @Param('uploadId', zod(z.uuid())) uploadId: string,
  ): Promise<void> {
    return this.service.abort(product.id, uploadId);
  }

  @Post('releases')
  @HttpCode(201)
  async publish(
    @CurrentPrincipal() principal: Principal,
    @CurrentProduct() product: { id: string; slug: string },
    @Body(zod(PublishBody)) body: z.infer<typeof PublishBody>,
    @Req() request: AuthenticatedRequest,
  ) {
    const release = await this.service.publish(
      product.id,
      product.slug,
      principal.kind === 'publisher' ? principal.publisherId : null,
      principal.kind === 'user' ? principal.userId : null,
      body.release,
      body.uploads as Record<string, string>,
    );

    await this.audit.record(principal, {
      action: 'release.published',
      productId: product.id,
      targetType: 'release',
      targetId: release.version,
      metadata: { channel: release.channel, keyId: body.release.keyId },
      ip: request.ip,
      requestId: request.id,
    });
    return release;
  }
}
