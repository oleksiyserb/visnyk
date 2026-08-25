import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  validateAgainstPolicy,
  type Channel,
  type CollectedFields,
  type EnrollmentPolicy,
} from '@visnyk/schemas';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { issueToken } from '../auth/tokens.js';
import { ApiException } from '../common/api-exception.js';
import { DATABASE, type Database } from '../db/client.js';
import { enrollments, installations, products, users } from '../db/schema/index.js';
import { OidcProvider } from '../auth/oidc/provider.js';

const CLAIM_WINDOW_DAYS = 30;

/** Same shape as a token hash: the claim secret is 256-bit random, so SHA-256 suffices. */
const hashClaim = (secret: string): string => createHash('sha256').update(secret).digest('hex');

export interface PublicPolicy {
  productName: string;
  collectFields: string[];
  requiredFields: string[];
  requiresPassword: boolean;
  requiresApproval: boolean;
  allowSelfEnrollment: boolean;
  /** Present only when this Product offers it and the server has a provider configured. */
  oidc: {
    issuer: string;
    clientId: string;
    authorizationEndpoint: string | null;
    tokenEndpoint: string | null;
  } | null;
}

export interface RegisterInput {
  identifier: string;
  claimSecret: string;
  password?: string | undefined;
  fields: CollectedFields;
}

export interface ActivateInput {
  identifier: string;
  claimSecret?: string | undefined;
  password?: string | undefined;
  label?: string | undefined;
  target?: string | undefined;
}

@Injectable()
export class EnrollmentPublicService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly oidc: OidcProvider,
  ) {}

  async policyFor(slug: string): Promise<PublicPolicy> {
    const product = await this.product(slug);
    const policy = product.enrollmentPolicy;
    return {
      productName: product.name,
      collectFields: policy.collectFields,
      requiredFields: policy.requiredFields,
      requiresPassword: policy.requiresPassword,
      requiresApproval: policy.requiresApproval,
      allowSelfEnrollment: policy.allowSelfEnrollment,
      oidc: policy.allowOidc ? await this.oidc.publicConfiguration() : null,
    };
  }

  async register(
    slug: string,
    input: RegisterInput,
  ): Promise<{ status: 'pending' | 'approved'; productId: string }> {
    const product = await this.product(slug);
    const policy = product.enrollmentPolicy;
    if (!policy.allowSelfEnrollment) throw ApiException.forbidden('enrollment.closed');
    if (policy.requiresPassword && !input.password) {
      throw ApiException.badRequest('enrollment.missing_required_fields', {
        missing: ['password'],
      });
    }

    const validated = validateAgainstPolicy(policy, input.fields);
    if (!validated.ok) {
      throw ApiException.badRequest('enrollment.missing_required_fields', {
        missing: validated.missing,
      });
    }

    const autoApprove = this.autoApproves(policy, validated.value.email);
    const status = policy.requiresApproval && !autoApprove ? 'pending' : 'approved';

    await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: users.id, passwordHash: users.passwordHash })
        .from(users)
        .where(sql`lower(${users.identifier}) = lower(${input.identifier})`)
        .limit(1);

      // An identifier already in use cannot be claimed by a stranger, whatever the policy.
      // Proving ownership is done by matching the account's password, so an account that
      // holds no password can never be claimed this way -- otherwise a stranger enrolling
      // with a password against a passwordless account (one opened by an admin or via
      // single sign-on) would attach an Enrollment to somebody else's identity.
      if (existing && (!policy.requiresPassword || !input.password || !existing.passwordHash)) {
        throw ApiException.conflict('enrollment.identifier_taken');
      }
      if (existing?.passwordHash && input.password) {
        const matches = await verifyPassword(existing.passwordHash, input.password);
        if (!matches) throw ApiException.conflict('enrollment.identifier_taken');
      }

      const userId =
        existing?.id ??
        (
          await tx
            .insert(users)
            .values({
              identifier: input.identifier,
              ...(validated.value.email ? { email: validated.value.email } : {}),
              ...(validated.value.company ? { company: validated.value.company } : {}),
              ...(validated.value.phone ? { phone: validated.value.phone } : {}),
              ...(input.password ? { passwordHash: await hashPassword(input.password) } : {}),
            })
            .returning({ id: users.id })
        )[0]!.id;

      await tx
        .insert(enrollments)
        .values({
          productId: product.id,
          userId,
          status,
          channel: policy.defaultChannel,
          collectedFields: validated.value,
          claimSecretHash: hashClaim(input.claimSecret),
          claimExpiresAt: new Date(Date.now() + CLAIM_WINDOW_DAYS * 86_400_000),
          ...(status === 'approved' ? { decidedAt: sql`now()` } : {}),
        })
        .onConflictDoUpdate({
          target: [enrollments.productId, enrollments.userId],
          // Re-registering from a new machine replaces the claim, never the decision.
          set: {
            claimSecretHash: hashClaim(input.claimSecret),
            claimExpiresAt: new Date(Date.now() + CLAIM_WINDOW_DAYS * 86_400_000),
            updatedAt: sql`now()`,
          },
        });
    });

    return { status, productId: product.id };
  }

  /**
   * Exchanges proof of the original registration for an Installation credential. Only the
   * machine that registered holds the claim secret — see ADR-0007.
   */
  async activate(
    slug: string,
    input: ActivateInput,
  ): Promise<{ token: string; channel: Channel; offlineGraceDays: number; productId: string }> {
    const product = await this.product(slug);
    const policy = product.enrollmentPolicy;

    const [row] = await this.db
      .select({
        enrollmentId: enrollments.id,
        status: enrollments.status,
        channel: enrollments.channel,
        claimSecretHash: enrollments.claimSecretHash,
        claimExpiresAt: enrollments.claimExpiresAt,
        passwordHash: users.passwordHash,
        userStatus: users.status,
      })
      .from(enrollments)
      .innerJoin(users, eq(users.id, enrollments.userId))
      .where(
        and(
          eq(enrollments.productId, product.id),
          sql`lower(${users.identifier}) = lower(${input.identifier})`,
        ),
      )
      .limit(1);

    if (!row || row.userStatus !== 'active') {
      throw ApiException.unauthorized('auth.invalid_credentials');
    }
    if (row.status === 'pending') throw ApiException.forbidden('enrollment.pending_approval');
    if (row.status === 'suspended') throw ApiException.forbidden('enrollment.suspended');
    if (row.status === 'revoked') throw ApiException.forbidden('enrollment.revoked');

    await this.checkProof(policy, row, input);

    const issued = issueToken('installation');
    await this.db.insert(installations).values({
      enrollmentId: row.enrollmentId,
      tokenHash: issued.hash,
      ...(input.label ? { label: input.label } : {}),
      ...(input.target ? { target: input.target } : {}),
    });

    return {
      token: issued.token,
      channel: row.channel,
      offlineGraceDays: policy.offlineGraceDays,
      productId: product.id,
    };
  }

  private async checkProof(
    policy: EnrollmentPolicy,
    row: {
      claimSecretHash: string | null;
      claimExpiresAt: Date | null;
      passwordHash: string | null;
    },
    input: ActivateInput,
  ): Promise<void> {
    if (policy.requiresPassword) {
      const matches =
        input.password !== undefined &&
        row.passwordHash !== null &&
        (await verifyPassword(row.passwordHash, input.password));
      if (!matches) throw ApiException.unauthorized('auth.invalid_credentials');
      return;
    }

    if (!input.claimSecret || !row.claimSecretHash) {
      throw ApiException.unauthorized('enrollment.claim_invalid');
    }
    if (row.claimExpiresAt && row.claimExpiresAt.getTime() < Date.now()) {
      throw ApiException.unauthorized('enrollment.claim_invalid');
    }
    const expected = Buffer.from(row.claimSecretHash, 'utf8');
    const actual = Buffer.from(hashClaim(input.claimSecret), 'utf8');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw ApiException.unauthorized('enrollment.claim_invalid');
    }
  }

  private autoApproves(policy: EnrollmentPolicy, email: string | undefined): boolean {
    if (!email || policy.autoApproveEmailDomains.length === 0) return false;
    const domain = email.split('@')[1]?.toLowerCase();
    return domain !== undefined && policy.autoApproveEmailDomains.includes(domain);
  }

  private async product(slug: string) {
    const [row] = await this.db
      .select({
        id: products.id,
        name: products.name,
        enrollmentPolicy: products.enrollmentPolicy,
      })
      .from(products)
      .where(and(eq(products.slug, slug), sql`${products.archivedAt} is null`))
      .limit(1);
    if (!row) throw ApiException.notFound('product.not_found');
    return row;
  }
}
