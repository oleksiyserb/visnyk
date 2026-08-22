import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { SemVer, Target, type Channel, type SignedManifest } from '@visnyk/schemas';
import { AuthGuard } from '../auth/auth.guard.js';
import {
  AllowPrincipals,
  CurrentPrincipal,
  CurrentProduct,
  RequireProduct,
} from '../auth/decorators.js';
import type { Principal, UserPrincipal } from '../auth/principal.js';
import { ProductGuard } from '../auth/product.guard.js';
import { ApiException } from '../common/api-exception.js';
import { DATABASE, type Database } from '../db/client.js';
import { enrollments, installations } from '../db/schema/index.js';
import { ManifestService } from './manifest.service.js';

const KeyId = z.string().regex(/^[A-Za-z0-9_-]{16}$/);

const ManifestQuery = z.object({
  version: SemVer.optional(),
  target: Target.optional(),
  /** Server key ids this build accepts, so a rotation can be judged. See ADR-0009. */
  serverKeys: z
    .string()
    .max(200)
    .transform((value) => value.split(',').filter(Boolean))
    .pipe(z.array(KeyId).max(8))
    .optional(),
});

@Controller('d/:productSlug')
@UseGuards(AuthGuard, ProductGuard)
export class ManifestController {
  constructor(
    private readonly manifests: ManifestService,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  @Get('manifest.json')
  @AllowPrincipals('installation', 'user')
  @RequireProduct('member')
  async manifest(
    @CurrentPrincipal() principal: Principal,
    @CurrentProduct() product: { id: string },
    @Query() query: unknown,
  ): Promise<SignedManifest> {
    const parsed = ManifestQuery.safeParse(query);
    if (!parsed.success) {
      throw ApiException.badRequest('validation.failed', { issues: parsed.error.issues });
    }

    // A Publisher cannot reach this route, but narrowing here keeps that a type fact.
    if (principal.kind === 'publisher') throw ApiException.forbidden();

    let channel: Channel;
    let subjectId: string;
    if (principal.kind === 'installation') {
      channel = principal.channel;
      subjectId = principal.installationId;
      await this.recordReported(principal.installationId, parsed.data);
    } else {
      channel = await this.channelForUser(product.id, principal);
      subjectId = principal.userId;
    }

    const manifest = await this.manifests.build({ productId: product.id, channel, subjectId });
    if (!manifest) throw ApiException.notFound('product.not_found');
    return manifest;
  }

  /** Beta is granted per Enrollment, so it must be looked up for this exact person. */
  private async channelForUser(productId: string, principal: UserPrincipal): Promise<Channel> {
    const [row] = await this.db
      .select({ channel: enrollments.channel })
      .from(enrollments)
      .where(
        and(
          eq(enrollments.productId, productId),
          eq(enrollments.userId, principal.userId),
          eq(enrollments.status, 'approved'),
        ),
      )
      .limit(1);
    return row?.channel ?? 'stable';
  }

  private async recordReported(
    installationId: string,
    reported: {
      version?: string | undefined;
      target?: string | undefined;
      serverKeys?: string[] | undefined;
    },
  ): Promise<void> {
    if (!reported.version && !reported.target && !reported.serverKeys) return;
    await this.db
      .update(installations)
      .set({
        ...(reported.version ? { currentVersion: reported.version } : {}),
        ...(reported.target ? { target: reported.target } : {}),
        ...(reported.serverKeys ? { trustedServerKeys: reported.serverKeys } : {}),
      })
      .where(eq(installations.id, installationId));
  }
}
