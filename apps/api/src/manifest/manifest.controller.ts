import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  isValidVersion,
  Target,
  type Channel,
  type SignedManifest,
  type VersionScheme,
} from '@visnyk/schemas';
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
import { devices, enrollments, installations } from '../db/schema/index.js';
import { ManifestService } from './manifest.service.js';

const KeyId = z.string().regex(/^[A-Za-z0-9_-]{16}$/);

export const ManifestQuery = z.object({
  /**
   * Bounded here and read against the Product's own scheme below. Demanding a semantic
   * version turned every date-numbered firmware client's report into a 400, which took
   * the update with it -- and firmware is exactly what build dates are for.
   */
  version: z.string().min(1).max(64).optional(),
  target: Target.optional(),
  /** Server key ids this build accepts, so a rotation can be judged. See ADR-0009. */
  serverKeys: z
    .string()
    .max(200)
    .transform((value) => value.split(',').filter(Boolean))
    .pipe(z.array(KeyId).max(8))
    .optional(),
});

/**
 * What a client says about itself, which is reported and never trusted. A version written
 * to another scheme is dropped rather than refused: it would be wrong in the console, and
 * refusing it would deny the update over a display string.
 */
export function reportedBy(
  scheme: VersionScheme,
  query: z.infer<typeof ManifestQuery>,
): z.infer<typeof ManifestQuery> {
  if (query.version === undefined || isValidVersion(scheme, query.version)) return query;
  const { version, ...rest } = query;
  void version;
  return rest;
}

@Controller('d/:productSlug')
@UseGuards(AuthGuard, ProductGuard)
export class ManifestController {
  constructor(
    private readonly manifests: ManifestService,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  @Get('manifest.json')
  @AllowPrincipals('installation', 'user', 'device')
  @RequireProduct('member')
  async manifest(
    @CurrentPrincipal() principal: Principal,
    @CurrentProduct() product: { id: string; versioning: VersionScheme },
    @Query() query: unknown,
  ): Promise<SignedManifest> {
    const parsed = ManifestQuery.safeParse(query);
    if (!parsed.success) {
      throw ApiException.badRequest('validation.failed', { issues: parsed.error.issues });
    }

    // A Publisher cannot reach this route, but narrowing here keeps that a type fact.
    if (principal.kind === 'publisher') throw ApiException.forbidden();

    const reported = reportedBy(product.versioning, parsed.data);

    let channel: Channel;
    let subjectId: string;
    if (principal.kind === 'installation') {
      channel = principal.channel;
      subjectId = principal.installationId;
      await this.recordReported(installations, principal.installationId, reported);
    } else if (principal.kind === 'device') {
      // A board that fetches for itself is a subject of this Product like any other,
      // and reports the same three things so the fleet view is real. See ADR-0017.
      channel = principal.channel;
      subjectId = principal.deviceId;
      await this.recordReported(devices, principal.deviceId, reported);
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

  /** Installations and Devices report the same three columns, so this serves both. */
  private async recordReported(
    table: typeof installations | typeof devices,
    subjectId: string,
    reported: {
      version?: string | undefined;
      target?: string | undefined;
      serverKeys?: string[] | undefined;
    },
  ): Promise<void> {
    if (!reported.version && !reported.target && !reported.serverKeys) return;
    await this.db
      .update(table)
      .set({
        ...(reported.version ? { currentVersion: reported.version } : {}),
        ...(reported.target ? { target: reported.target } : {}),
        ...(reported.serverKeys ? { trustedServerKeys: reported.serverKeys } : {}),
      })
      .where(eq(table.id, subjectId));
  }
}
