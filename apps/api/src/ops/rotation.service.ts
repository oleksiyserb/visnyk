import { Inject, Injectable } from '@nestjs/common';
import { desc, eq, isNotNull } from 'drizzle-orm';
import { keyIdOf, publicKeyOf } from '@visnyk/manifest';
import { CONFIG, type Config } from '../config.js';
import { DATABASE, type Database } from '../db/client.js';
import { enrollments, installations, products, users } from '../db/schema/index.js';

export interface RotationBlocker {
  installationId: string;
  label: string | null;
  product: string;
  member: string;
  currentVersion: string | null;
  trustedServerKeys: string[] | null;
  lastSeenAt: string | null;
}

export interface RotationReadiness {
  activeKeyId: string;
  activePublicKey: string;
  total: number;
  ready: number;
  /** Reported a key set that does not include the active key. */
  stale: number;
  /** Too old to report anything. Cannot be assumed safe — see ADR-0009. */
  unknown: number;
  safeToRotate: boolean;
  blockers: RotationBlocker[];
}

@Injectable()
export class RotationService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /**
   * Answers "may I change VISNYK_MANIFEST_KEY yet" from what installations report,
   * rather than from how long ago a client build shipped.
   */
  async readiness(): Promise<RotationReadiness> {
    const activePublicKey = publicKeyOf(this.config.VISNYK_MANIFEST_KEY);
    const activeKeyId = keyIdOf(activePublicKey);

    const rows = await this.db
      .select({
        installationId: installations.id,
        label: installations.label,
        currentVersion: installations.currentVersion,
        trustedServerKeys: installations.trustedServerKeys,
        lastSeenAt: installations.lastSeenAt,
        product: products.name,
        member: users.identifier,
      })
      .from(installations)
      .innerJoin(enrollments, eq(enrollments.id, installations.enrollmentId))
      .innerJoin(products, eq(products.id, enrollments.productId))
      .innerJoin(users, eq(users.id, enrollments.userId))
      .where(eq(installations.status, 'active'))
      .orderBy(desc(installations.lastSeenAt));

    const blockers: RotationBlocker[] = [];
    let ready = 0;
    let stale = 0;
    let unknown = 0;

    for (const row of rows) {
      const keys = row.trustedServerKeys;
      if (keys === null || keys.length === 0) {
        unknown += 1;
      } else if (keys.includes(activeKeyId)) {
        ready += 1;
        continue;
      } else {
        stale += 1;
      }
      blockers.push({
        ...row,
        lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
      });
    }

    return {
      activeKeyId,
      activePublicKey,
      total: rows.length,
      ready,
      stale,
      unknown,
      // An installation that never said what it trusts is not evidence of anything.
      safeToRotate: rows.length > 0 && stale === 0 && unknown === 0,
      blockers: blockers.slice(0, 100),
    };
  }

  /** Every key set currently in the field, for spotting a rollout that stalled. */
  async reportedKeySets(): Promise<{ keys: string[]; installations: number }[]> {
    const rows = await this.db
      .select({ trustedServerKeys: installations.trustedServerKeys })
      .from(installations)
      .where(isNotNull(installations.trustedServerKeys));

    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = [...(row.trustedServerKeys ?? [])].sort().join(',');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return [...counts.entries()]
      .map(([keys, count]) => ({ keys: keys.split(','), installations: count }))
      .sort((a, b) => b.installations - a.installations);
  }
}
