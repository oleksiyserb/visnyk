import { Inject, Injectable } from '@nestjs/common';
import { and, eq, ne, sql } from 'drizzle-orm';
import { ApiException } from '../common/api-exception.js';
import { DATABASE, type Database } from '../db/client.js';
import { sessions, users } from '../db/schema/index.js';
import { hashPassword, verifyPassword } from './password.js';
import { createTotpEnrolment, verifyTotp, type TotpEnrolment } from './totp.js';

export interface AccountDetails {
  identifier: string;
  email: string | null;
  fullName: string | null;
  company: string | null;
  phone: string | null;
  totpEnrolled: boolean;
  lastLoginAt: string | null;
}

/**
 * What an administrator may change about themselves. Everything here is about the person
 * signed in; nothing reaches another account, which is what keeps it apart from the user
 * directory even though both write the same table.
 */
@Injectable()
export class AccountService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async details(userId: string): Promise<AccountDetails> {
    const [row] = await this.db
      .select({
        identifier: users.identifier,
        email: users.email,
        fullName: users.fullName,
        company: users.company,
        phone: users.phone,
        totpEnrolled: sql<boolean>`${users.totpConfirmedAt} is not null`,
        lastLoginAt: sql<string | null>`to_char(${users.lastLoginAt}, 'YYYY-MM-DD"T"HH24:MI:SSZ')`,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!row) throw ApiException.notFound('product.not_found');
    return row;
  }

  async update(
    userId: string,
    patch: {
      identifier?: string | undefined;
      email?: string | null | undefined;
      fullName?: string | null | undefined;
      company?: string | null | undefined;
      phone?: string | null | undefined;
    },
  ): Promise<AccountDetails> {
    if (patch.identifier !== undefined) await this.checkIdentifierIsFree(userId, patch.identifier);
    if (patch.email) await this.checkEmailIsFree(userId, patch.email);

    await this.db
      .update(users)
      .set({
        ...(patch.identifier !== undefined ? { identifier: patch.identifier.toLowerCase() } : {}),
        ...(patch.email !== undefined
          ? { email: patch.email === null ? null : patch.email.toLowerCase() }
          : {}),
        ...(patch.fullName !== undefined ? { fullName: patch.fullName } : {}),
        ...(patch.company !== undefined ? { company: patch.company } : {}),
        ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(users.id, userId));

    return this.details(userId);
  }

  /**
   * The current password is required even though the session is already elevated: a
   * borrowed screen is the case this exists for, and elevation is minutes old by then.
   * Every other session is dropped, because a changed password should end them.
   */
  async changePassword(
    userId: string,
    sessionId: string,
    current: string,
    next: string,
  ): Promise<void> {
    const [account] = await this.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const matches = account?.passwordHash
      ? await verifyPassword(account.passwordHash, current)
      : false;
    if (!matches) throw ApiException.unauthorized('auth.invalid_credentials');
    if (current === next) throw ApiException.badRequest('auth.password_unchanged');

    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash: await hashPassword(next), updatedAt: sql`now()` })
        .where(eq(users.id, userId));

      await tx
        .update(sessions)
        .set({ revokedAt: sql`now()` })
        .where(and(eq(sessions.userId, userId), ne(sessions.id, sessionId)));
    });
  }

  /** Issues a fresh secret. The old one keeps working until the new one is confirmed. */
  async beginTotpChange(userId: string): Promise<TotpEnrolment> {
    const [account] = await this.db
      .select({ identifier: users.identifier })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!account) throw ApiException.notFound('product.not_found');

    const enrolment = createTotpEnrolment(account.identifier);
    await this.db
      .update(users)
      .set({ pendingTotpSecret: enrolment.secret, updatedAt: sql`now()` })
      .where(eq(users.id, userId));
    return enrolment;
  }

  async confirmTotpChange(userId: string, code: string): Promise<void> {
    const [account] = await this.db
      .select({ pending: users.pendingTotpSecret })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!account?.pending) throw ApiException.badRequest('auth.totp_required');
    const step = verifyTotp(account.pending, code);
    if (step === null) throw ApiException.unauthorized('auth.totp_invalid');

    await this.db
      .update(users)
      .set({
        totpSecret: account.pending,
        totpConfirmedAt: sql`now()`,
        pendingTotpSecret: null,
        // The new authenticator starts from this step, so its first code is spent.
        lastTotpStep: step,
        updatedAt: sql`now()`,
      })
      .where(eq(users.id, userId));
  }

  private async checkIdentifierIsFree(userId: string, identifier: string): Promise<void> {
    const [taken] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(sql`lower(${users.identifier}) = lower(${identifier})`, ne(users.id, userId)))
      .limit(1);
    if (taken) throw ApiException.conflict('user.exists', { identifier });
  }

  private async checkEmailIsFree(userId: string, email: string): Promise<void> {
    const [taken] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(sql`lower(${users.email}) = lower(${email})`, ne(users.id, userId)))
      .limit(1);
    if (taken) throw ApiException.conflict('user.exists', { email });
  }
}
