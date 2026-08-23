import { Inject, Injectable } from '@nestjs/common';
import { desc, eq, isNotNull } from 'drizzle-orm';
import { keyIdOf, publicKeyOf } from '@visnyk/manifest';
import { CONFIG, type Config } from '../config.js';
import { DATABASE, type Database } from '../db/client.js';
import { enrollments, installations, products } from '../db/schema/index.js';

/**
 * Grouped by Product, not by person. Rotation is one decision about the whole instance,
 * and the per-installation detail belongs on the Product that owns it.
 */
export interface RotationBlockerGroup {
  productSlug: string;
  product: string;
  stale: number;
  unknown: number;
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
  blockers: RotationBlockerGroup[];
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
        productSlug: products.slug,
      })
      .from(installations)
      .innerJoin(enrollments, eq(enrollments.id, installations.enrollmentId))
      .innerJoin(products, eq(products.id, enrollments.productId))
      .where(eq(installations.status, 'active'))
      .orderBy(desc(installations.lastSeenAt));

    const groups = new Map<string, RotationBlockerGroup>();
    let ready = 0;
    let stale = 0;
    let unknown = 0;

    for (const row of rows) {
      const keys = row.trustedServerKeys;
      if (keys !== null && keys.length > 0 && keys.includes(activeKeyId)) {
        ready += 1;
        continue;
      }

      const group = groups.get(row.productSlug) ?? {
        productSlug: row.productSlug,
        product: row.product,
        stale: 0,
        unknown: 0,
      };
      if (keys === null || keys.length === 0) {
        unknown += 1;
        group.unknown += 1;
      } else {
        stale += 1;
        group.stale += 1;
      }
      groups.set(row.productSlug, group);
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
      // Every Product with a blocker, never truncated: a rotation decided from a partial
      // list is exactly the mistake this page exists to prevent.
      blockers: [...groups.values()].sort((a, b) => b.stale + b.unknown - (a.stale + a.unknown)),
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
