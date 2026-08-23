import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, isNotNull, isNull, sql, sum } from 'drizzle-orm';
import { DATABASE, type Database } from '../db/client.js';
import {
  artifactDownloadsDaily,
  artifacts,
  enrollments,
  installations,
  releases,
} from '../db/schema/index.js';

export interface Tally {
  label: string;
  count: number;
}

export interface ProductStats {
  /** One entry per day that saw a download; days with none are absent, not zero. */
  downloadsByDay: { day: string; count: number }[];
  downloadsByTarget: Tally[];
  downloadsByVersion: Tally[];
  totalDownloads: number;
  installedVersions: Tally[];
  installedTargets: Tally[];
  latestVersion: string | null;
  onLatest: number;
  installationsReporting: number;
  approvedNeverInstalled: number;
}

const DAYS = 90;

@Injectable()
export class StatsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async forProduct(productId: string): Promise<ProductStats> {
    const [byDay, byTarget, byVersion, versions, targets, latest, never] = await Promise.all([
      this.downloadsByDay(productId),
      this.downloadsGroupedBy(productId, artifacts.target),
      this.downloadsGroupedBy(productId, releases.version),
      this.installedGroupedBy(productId, installations.currentVersion),
      this.installedGroupedBy(productId, installations.target),
      this.latestPublished(productId),
      this.approvedNeverInstalled(productId),
    ]);

    const installationsReporting = versions.reduce((total, row) => total + row.count, 0);

    return {
      downloadsByDay: byDay,
      downloadsByTarget: byTarget,
      downloadsByVersion: byVersion,
      totalDownloads: byTarget.reduce((total, row) => total + row.count, 0),
      installedVersions: versions,
      installedTargets: targets,
      latestVersion: latest,
      onLatest: latest ? (versions.find((row) => row.label === latest)?.count ?? 0) : 0,
      installationsReporting,
      approvedNeverInstalled: never,
    };
  }

  private async downloadsByDay(productId: string) {
    const rows = await this.db
      .select({
        day: artifactDownloadsDaily.day,
        count: sum(artifactDownloadsDaily.count).mapWith(Number),
      })
      .from(artifactDownloadsDaily)
      .innerJoin(artifacts, eq(artifacts.id, artifactDownloadsDaily.artifactId))
      .innerJoin(releases, eq(releases.id, artifacts.releaseId))
      .where(
        and(
          eq(releases.productId, productId),
          gte(artifactDownloadsDaily.day, sql`current_date - cast(${DAYS} as int)`),
        ),
      )
      .groupBy(artifactDownloadsDaily.day)
      .orderBy(artifactDownloadsDaily.day);
    return rows.map((row) => ({ day: row.day, count: row.count ?? 0 }));
  }

  /** `column` is whatever the tally is grouped by — the artifact's target, or its version. */
  private async downloadsGroupedBy(
    productId: string,
    column: typeof artifacts.target | typeof releases.version,
  ): Promise<Tally[]> {
    const rows = await this.db
      .select({ label: column, count: sum(artifactDownloadsDaily.count).mapWith(Number) })
      .from(artifactDownloadsDaily)
      .innerJoin(artifacts, eq(artifacts.id, artifactDownloadsDaily.artifactId))
      .innerJoin(releases, eq(releases.id, artifacts.releaseId))
      .where(eq(releases.productId, productId))
      .groupBy(column)
      .orderBy(desc(sum(artifactDownloadsDaily.count)));
    return rows.map((row) => ({ label: row.label, count: row.count ?? 0 }));
  }

  private async installedGroupedBy(
    productId: string,
    column: typeof installations.currentVersion | typeof installations.target,
  ): Promise<Tally[]> {
    const rows = await this.db
      .select({ label: column, count: sql<number>`count(*)::int` })
      .from(installations)
      .innerJoin(enrollments, eq(enrollments.id, installations.enrollmentId))
      .where(
        and(
          eq(enrollments.productId, productId),
          eq(installations.status, 'active'),
          isNotNull(column),
        ),
      )
      .groupBy(column)
      .orderBy(desc(sql`count(*)`));
    return rows.map((row) => ({ label: row.label ?? '', count: row.count }));
  }

  /** Newest published version by semver order, which is what the manifest would offer. */
  private async latestPublished(productId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ version: releases.version })
      .from(releases)
      .where(and(eq(releases.productId, productId), eq(releases.status, 'published')))
      .orderBy(desc(releases.sortMajor), desc(releases.sortMinor), desc(releases.sortPatch))
      .limit(1);
    return row?.version ?? null;
  }

  /**
   * Approved and then never seen. A number that stays high says the client cannot get in,
   * which no download count would ever reveal.
   */
  private async approvedNeverInstalled(productId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(enrollments)
      .leftJoin(installations, eq(installations.enrollmentId, enrollments.id))
      .where(
        and(
          eq(enrollments.productId, productId),
          eq(enrollments.status, 'approved'),
          isNull(installations.id),
        ),
      );
    return row?.total ?? 0;
  }
}
