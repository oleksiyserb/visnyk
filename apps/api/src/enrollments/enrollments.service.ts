import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, ne, or, sql } from 'drizzle-orm';
import type { Channel, EnrollmentStatus } from '@visnyk/schemas';
import { keyIdOf, publicKeyOf } from '@visnyk/manifest';
import { ApiException } from '../common/api-exception.js';
import { CONFIG, type Config } from '../config.js';
import { DATABASE, type Database } from '../db/client.js';
import { enrollments, installations, users } from '../db/schema/index.js';

export interface EnrollmentFilter {
  status?: EnrollmentStatus | undefined;
  /** Whether the person can install right now, rather than what their record says. */
  access?: 'granted' | 'denied' | undefined;
  channel?: Channel | undefined;
  /** A platform somebody actually runs, matched against their Installations. */
  target?: string | undefined;
  q?: string | undefined;
}

@Injectable()
export class EnrollmentsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** Only what somebody is running: an empty list means the filter has nothing to offer. */
  async targets(productId: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ target: installations.target })
      .from(installations)
      .innerJoin(enrollments, eq(enrollments.id, installations.enrollmentId))
      .where(and(eq(enrollments.productId, productId), eq(installations.status, 'active')))
      .orderBy(installations.target);
    return rows.map((row) => row.target).filter((target): target is string => target !== null);
  }

  /**
   * `access` is the question an administrator actually asks, and it is not the same as
   * `status`: an approved Member whose account is suspended holds a grant that admits
   * them to nothing, so they count as denied.
   */
  list(productId: string, filter: EnrollmentFilter = {}) {
    const search = filter.q?.trim();
    const admitted = and(eq(enrollments.status, 'approved'), eq(users.status, 'active'));

    const conditions = [
      eq(enrollments.productId, productId),
      filter.status ? eq(enrollments.status, filter.status) : undefined,
      filter.access === 'granted' ? admitted : undefined,
      filter.access === 'denied'
        ? or(ne(enrollments.status, 'approved'), ne(users.status, 'active'))
        : undefined,
      filter.channel ? eq(enrollments.channel, filter.channel) : undefined,
      filter.target
        ? sql`exists (
            select 1 from "installations"
            where "installations"."enrollment_id" = "enrollments"."id"
              and "installations"."status" = 'active'
              and "installations"."target" = ${filter.target}
          )`
        : undefined,
      search
        ? or(ilike(users.identifier, `%${search}%`), ilike(users.email, `%${search}%`))
        : undefined,
    ].filter((c) => c !== undefined);

    return this.db
      .select({
        id: enrollments.id,
        status: enrollments.status,
        channel: enrollments.channel,
        collectedFields: enrollments.collectedFields,
        decidedAt: enrollments.decidedAt,
        revocationReason: enrollments.revocationReason,
        createdAt: enrollments.createdAt,
        userId: users.id,
        identifier: users.identifier,
        email: users.email,
        userStatus: users.status,
      })
      .from(enrollments)
      .innerJoin(users, eq(users.id, enrollments.userId))
      .where(and(...conditions))
      .orderBy(desc(enrollments.createdAt));
  }

  approve(productId: string, enrollmentId: string, decidedBy: string) {
    return this.decide(productId, enrollmentId, 'approved', decidedBy, undefined);
  }

  suspend(productId: string, enrollmentId: string, decidedBy: string, reason?: string) {
    return this.decide(productId, enrollmentId, 'suspended', decidedBy, reason);
  }

  revoke(productId: string, enrollmentId: string, decidedBy: string, reason?: string) {
    return this.decide(productId, enrollmentId, 'revoked', decidedBy, reason);
  }

  /** Beta access is granted here, per person — see CONTEXT.md on Enrollment. */
  async setChannel(productId: string, enrollmentId: string, channel: Channel): Promise<void> {
    const updated = await this.db
      .update(enrollments)
      .set({ channel, updatedAt: sql`now()` })
      .where(and(eq(enrollments.productId, productId), eq(enrollments.id, enrollmentId)))
      .returning({ id: enrollments.id });
    if (updated.length === 0) throw ApiException.notFound('product.not_found');
  }

  /**
   * `trustsCurrentKey` is a verdict, not the key set: a Product Admin needs to know
   * whether their fleet would survive a rotation without being shown server key material.
   */
  async listInstallations(productId: string) {
    const activeKeyId = keyIdOf(publicKeyOf(this.config.VISNYK_MANIFEST_KEY));

    const rows = await this.db
      .select({
        id: installations.id,
        label: installations.label,
        target: installations.target,
        currentVersion: installations.currentVersion,
        status: installations.status,
        lastSeenAt: installations.lastSeenAt,
        createdAt: installations.createdAt,
        enrollmentId: enrollments.id,
        channel: enrollments.channel,
        identifier: users.identifier,
        trustedServerKeys: installations.trustedServerKeys,
      })
      .from(installations)
      .innerJoin(enrollments, eq(enrollments.id, installations.enrollmentId))
      .innerJoin(users, eq(users.id, enrollments.userId))
      .where(eq(enrollments.productId, productId))
      .orderBy(desc(installations.lastSeenAt));

    return rows.map(({ trustedServerKeys, ...row }) => ({
      ...row,
      // null means the client is too old to say, which ADR-0009 refuses to read as safe.
      trustsCurrentKey:
        trustedServerKeys === null || trustedServerKeys.length === 0
          ? null
          : trustedServerKeys.includes(activeKeyId),
    }));
  }

  async revokeInstallation(productId: string, installationId: string): Promise<void> {
    const target = this.db
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(eq(enrollments.productId, productId));

    const updated = await this.db
      .update(installations)
      .set({ status: 'revoked' })
      .where(
        and(eq(installations.id, installationId), sql`${installations.enrollmentId} in ${target}`),
      )
      .returning({ id: installations.id });
    if (updated.length === 0) throw ApiException.notFound('product.not_found');
  }

  private async decide(
    productId: string,
    enrollmentId: string,
    status: EnrollmentStatus,
    decidedBy: string,
    reason: string | undefined,
  ): Promise<void> {
    const updated = await this.db
      .update(enrollments)
      .set({
        status,
        decidedBy,
        decidedAt: sql`now()`,
        updatedAt: sql`now()`,
        // A decision closes the claim window; a re-approved enrollment gets a fresh one.
        claimSecretHash: status === 'approved' ? undefined : null,
        revocationReason: reason ?? null,
      })
      .where(and(eq(enrollments.productId, productId), eq(enrollments.id, enrollmentId)))
      .returning({ id: enrollments.id });
    if (updated.length === 0) throw ApiException.notFound('product.not_found');
  }
}
