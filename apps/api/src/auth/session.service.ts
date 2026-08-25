import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config.js';
import { ApiException } from '../common/api-exception.js';
import { LockoutService } from '../common/lockout.js';
import { DATABASE, type Database } from '../db/client.js';
import { productAdmins, sessions, users } from '../db/schema/index.js';
import { issueChallenge, readChallenge } from './challenge.js';
import { hashPassword, verifyPassword } from './password.js';
import type { UserPrincipal } from './principal.js';
import { issueToken } from './tokens.js';
import { createTotpEnrolment, isReplay, verifyTotp, type TotpEnrolment } from './totp.js';

const SESSION_TTL_HOURS = 12;
const ELEVATION_MINUTES = 5;

export type LoginOutcome =
  | { status: 'totp_required'; challenge: string }
  | { status: 'totp_enrolment_required'; challenge: string };

export interface SessionContext {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

@Injectable()
export class SessionService implements OnModuleInit {
  /** Compared against when no account matched, so timing does not reveal existence. */
  private decoyHash = '';

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: Config,
    private readonly lockout: LockoutService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.decoyHash = await hashPassword(`decoy-${this.config.VISNYK_SECRET_KEY}`);
  }

  async login(identifier: string, password: string, ip?: string): Promise<LoginOutcome> {
    // Two counters: this address, and this account whatever address it is attacked from.
    const keys = {
      perAddress: `${identifier.toLowerCase()}|${ip ?? '-'}`,
      perAccount: `account|${identifier.toLowerCase()}`,
    };
    const wait = await this.lockout.retryAfterAny([keys.perAddress, keys.perAccount]);
    if (wait > 0) {
      throw new ApiException('auth.rate_limited', 429, { retryAfterMs: wait });
    }

    const account = await this.findStaffAccount(identifier);
    const matches = await verifyPassword(account?.passwordHash ?? this.decoyHash, password);

    if (!account || !matches) {
      await this.lockout.recordFailureFor(keys);
      throw ApiException.unauthorized('auth.invalid_credentials');
    }
    await this.lockout.recordSuccessFor([keys.perAddress, keys.perAccount]);

    // TOTP is not optional for staff; an account without it must enrol before proceeding.
    return account.totpConfirmedAt === null
      ? {
          status: 'totp_enrolment_required',
          challenge: issueChallenge(account.id, 'totp-enrolment', this.config.VISNYK_SECRET_KEY),
        }
      : {
          status: 'totp_required',
          challenge: issueChallenge(account.id, 'totp', this.config.VISNYK_SECRET_KEY),
        };
  }

  async completeTotp(
    challenge: string,
    code: string,
    context: SessionContext,
  ): Promise<{ token: string; expiresAt: Date }> {
    const claim = readChallenge(challenge, 'totp', this.config.VISNYK_SECRET_KEY);
    if (!claim) throw ApiException.unauthorized('auth.invalid_credentials');

    const [account] = await this.db
      .select({
        id: users.id,
        secret: users.totpSecret,
        confirmed: users.totpConfirmedAt,
        lastTotpStep: users.lastTotpStep,
      })
      .from(users)
      .where(and(eq(users.id, claim.userId), eq(users.status, 'active')))
      .limit(1);

    if (!account?.secret || account.confirmed === null) {
      throw ApiException.unauthorized('auth.invalid_credentials');
    }
    const step = verifyTotp(account.secret, code);
    // A code is spent once. Without this the same digits work for up to ninety seconds.
    if (step === null || isReplay(step, account.lastTotpStep)) {
      await this.lockout.recordFailure(`totp|${account.id}`);
      // Told apart so a person waiting for the next code is not hunting a typo.
      throw ApiException.unauthorized(step === null ? 'auth.totp_invalid' : 'auth.totp_reused');
    }
    await this.spendTotpStep(account.id, step);

    return this.createSession(account.id, context);
  }

  async beginTotpEnrolment(challenge: string): Promise<TotpEnrolment> {
    const claim = readChallenge(challenge, 'totp-enrolment', this.config.VISNYK_SECRET_KEY);
    if (!claim) throw ApiException.unauthorized('auth.invalid_credentials');

    const [account] = await this.db
      .select({ identifier: users.identifier, confirmed: users.totpConfirmedAt })
      .from(users)
      .where(and(eq(users.id, claim.userId), eq(users.status, 'active')))
      .limit(1);
    if (!account || account.confirmed !== null) {
      throw ApiException.unauthorized('auth.invalid_credentials');
    }

    const enrolment = createTotpEnrolment(account.identifier);
    await this.db
      .update(users)
      .set({ totpSecret: enrolment.secret, updatedAt: sql`now()` })
      .where(eq(users.id, claim.userId));
    return enrolment;
  }

  async confirmTotpEnrolment(
    challenge: string,
    code: string,
    context: SessionContext,
  ): Promise<{ token: string; expiresAt: Date; userId: string; identifier: string }> {
    const claim = readChallenge(challenge, 'totp-enrolment', this.config.VISNYK_SECRET_KEY);
    if (!claim) throw ApiException.unauthorized('auth.invalid_credentials');

    const [account] = await this.db
      .select({
        secret: users.totpSecret,
        confirmed: users.totpConfirmedAt,
        identifier: users.identifier,
      })
      .from(users)
      .where(and(eq(users.id, claim.userId), eq(users.status, 'active')))
      .limit(1);
    if (!account?.secret || account.confirmed !== null) {
      throw ApiException.unauthorized('auth.invalid_credentials');
    }
    const step = verifyTotp(account.secret, code);
    if (step === null) throw ApiException.unauthorized('auth.totp_invalid');

    await this.db
      .update(users)
      .set({ totpConfirmedAt: sql`now()`, lastTotpStep: step, updatedAt: sql`now()` })
      .where(eq(users.id, claim.userId));

    const session = await this.createSession(claim.userId, context);
    return { ...session, userId: claim.userId, identifier: account.identifier };
  }

  /** Opens the re-authentication window that destructive actions require (ADR-0006). */
  async elevate(principal: UserPrincipal, password: string, code: string): Promise<Date> {
    const [account] = await this.db
      .select({
        passwordHash: users.passwordHash,
        secret: users.totpSecret,
        lastTotpStep: users.lastTotpStep,
      })
      .from(users)
      .where(eq(users.id, principal.userId))
      .limit(1);

    const matches = await verifyPassword(account?.passwordHash ?? this.decoyHash, password);
    if (!account || !matches) throw ApiException.unauthorized('auth.invalid_credentials');

    const step = account.secret ? verifyTotp(account.secret, code) : null;
    // Elevation is the second lock on everything destructive, so a spent code is refused
    // here as well -- otherwise the code used to sign in opens it again minutes later.
    if (step === null || isReplay(step, account.lastTotpStep)) {
      throw ApiException.unauthorized(step === null ? 'auth.totp_invalid' : 'auth.totp_reused');
    }
    await this.spendTotpStep(principal.userId, step);

    const until = new Date(Date.now() + ELEVATION_MINUTES * 60_000);
    await this.db
      .update(sessions)
      .set({ elevatedUntil: until })
      .where(eq(sessions.id, principal.sessionId));
    return until;
  }

  async logout(sessionId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  private async findStaffAccount(identifier: string) {
    const [row] = await this.db
      .select({
        id: users.id,
        passwordHash: users.passwordHash,
        totpConfirmedAt: users.totpConfirmedAt,
      })
      .from(users)
      .leftJoin(productAdmins, eq(productAdmins.userId, users.id))
      .where(
        and(
          sql`lower(${users.identifier}) = lower(${identifier})`,
          eq(users.status, 'active'),
          // Only staff may hold an admin session at all.
          or(eq(users.isServerAdmin, true), sql`${productAdmins.userId} is not null`),
        ),
      )
      .limit(1);
    return row?.passwordHash ? row : null;
  }

  /** Marks the step as spent, so the same code cannot be presented again. */
  private async spendTotpStep(userId: string, step: number): Promise<void> {
    await this.db.update(users).set({ lastTotpStep: step }).where(eq(users.id, userId));
  }

  private async createSession(
    userId: string,
    context: SessionContext,
  ): Promise<{ token: string; expiresAt: Date }> {
    const issued = issueToken('session');
    const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3_600_000);
    await this.db.insert(sessions).values({
      userId,
      tokenHash: issued.hash,
      expiresAt,
      ...(context.ip ? { ip: context.ip } : {}),
      ...(context.userAgent ? { userAgent: context.userAgent } : {}),
    });
    await this.db
      .update(users)
      .set({ lastLoginAt: sql`now()` })
      .where(eq(users.id, userId));
    return { token: issued.token, expiresAt };
  }
}
