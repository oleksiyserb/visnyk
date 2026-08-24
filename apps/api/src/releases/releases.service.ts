import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { ApiException } from '../common/api-exception.js';
import { DATABASE, type Database } from '../db/client.js';
import { artifacts, products, releases } from '../db/schema/index.js';

@Injectable()
export class ReleasesService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  list(productId: string) {
    return (
      this.db
        .select({
          id: releases.id,
          versioning: products.versioning,
          version: releases.version,
          channel: releases.channel,
          status: releases.status,
          keyId: releases.keyId,
          publishedAt: releases.publishedAt,
          yankedAt: releases.yankedAt,
          yankReason: releases.yankReason,
          createdAt: releases.createdAt,
        })
        .from(releases)
        .innerJoin(products, eq(products.id, releases.productId))
        .where(eq(releases.productId, productId))
        // Empty sorts last in descending order, which puts a release above its prereleases.
        .orderBy(
          desc(releases.sortMajor),
          desc(releases.sortMinor),
          desc(releases.sortPatch),
          desc(sql`${releases.sortPrerelease} = ''`),
          desc(releases.sortPrerelease),
        )
    );
  }

  /**
   * What a person on each Target would be offered right now, per Channel. The releases
   * table answers this only by reading down it and checking each build for a Target, which
   * is the question the page exists to answer rather than a question it should pose.
   */
  currentByTarget(productId: string) {
    return (
      this.db
        .selectDistinctOn([artifacts.target, releases.channel], {
          target: artifacts.target,
          channel: releases.channel,
          version: releases.version,
          publishedAt: releases.publishedAt,
        })
        .from(artifacts)
        .innerJoin(releases, eq(releases.id, artifacts.releaseId))
        .where(
          and(
            eq(releases.productId, productId),
            eq(releases.status, 'published'),
            isNull(releases.yankedAt),
          ),
        )
        // Empty sorts last descending, so a finished build outranks its own prereleases.
        .orderBy(
          artifacts.target,
          releases.channel,
          desc(releases.sortMajor),
          desc(releases.sortMinor),
          desc(releases.sortPatch),
          desc(sql`${releases.sortPrerelease} = ''`),
          desc(releases.sortPrerelease),
        )
    );
  }

  async detail(productId: string, version: string) {
    const [release] = await this.db
      .select()
      .from(releases)
      .where(and(eq(releases.productId, productId), eq(releases.version, version)))
      .limit(1);
    if (!release) throw ApiException.notFound('product.not_found');

    const files = await this.db
      .select({
        id: artifacts.id,
        target: artifacts.target,
        filename: artifacts.filename,
        sizeBytes: artifacts.sizeBytes,
        sha256: artifacts.sha256,
        downloadCount: artifacts.downloadCount,
      })
      .from(artifacts)
      .where(eq(artifacts.releaseId, release.id));

    return { ...release, artifacts: files };
  }

  /**
   * Withdraws a Release. Bumping the Product's serial in the same transaction is what
   * makes clients notice: an old manifest now carries a serial below the current one.
   */
  async yank(productId: string, version: string, reason: string | undefined): Promise<void> {
    await this.setStatus(productId, version, 'yanked', reason);
  }

  async unyank(productId: string, version: string): Promise<void> {
    await this.setStatus(productId, version, 'published', undefined);
  }

  private async setStatus(
    productId: string,
    version: string,
    status: 'published' | 'yanked',
    reason: string | undefined,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(releases)
        .set({
          status,
          ...(status === 'yanked'
            ? { yankedAt: sql`now()`, yankReason: reason ?? null }
            : { yankedAt: null, yankReason: null }),
        })
        .where(and(eq(releases.productId, productId), eq(releases.version, version)))
        .returning({ id: releases.id });
      if (updated.length === 0) throw ApiException.notFound('product.not_found');

      await tx
        .update(products)
        .set({ manifestSerial: sql`${products.manifestSerial} + 1`, updatedAt: sql`now()` })
        .where(eq(products.id, productId));
    });
  }
}
