import { Inject, Injectable } from '@nestjs/common';
import { eq, lt, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../db/client.js';
import { loginAttempts } from '../db/schema/index.js';

const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 15 * 60_000;
const FREE_ATTEMPTS = 3;
const FORGET_AFTER_MS = 60 * 60_000;

/**
 * Counters live in the database, not in the process. In memory they were sufficient on
 * the reasoning that Visnyk is a single instance (ADR-0001) with nginx limiting per IP in
 * front — but a restart cleared them, and the restart most likely to happen during an
 * attack is the deploy of the fix for it.
 *
 * The cost is two statements on a path only administrators walk.
 */
@Injectable()
export class LockoutService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Milliseconds the caller must wait, or 0 if they may proceed. */
  async retryAfter(key: string, now = new Date()): Promise<number> {
    const [entry] = await this.db
      .select({ blockedUntil: loginAttempts.blockedUntil })
      .from(loginAttempts)
      .where(eq(loginAttempts.key, key))
      .limit(1);

    const until = entry?.blockedUntil?.getTime() ?? 0;
    return until > now.getTime() ? until - now.getTime() : 0;
  }

  /**
   * The backoff is computed in SQL so two attempts arriving together cannot both read the
   * same count and write the same delay.
   */
  async recordFailure(key: string): Promise<void> {
    await this.db
      .insert(loginAttempts)
      .values({ key, count: 1, lastSeenAt: sql`now()` })
      .onConflictDoUpdate({
        target: loginAttempts.key,
        set: {
          count: sql`${loginAttempts.count} + 1`,
          lastSeenAt: sql`now()`,
          blockedUntil: sql`case
            when ${loginAttempts.count} + 1 > ${FREE_ATTEMPTS}
            then now() + least(
              ${BASE_DELAY_MS} * power(2, ${loginAttempts.count} + 1 - ${FREE_ATTEMPTS} - 1),
              ${MAX_DELAY_MS}
            ) * interval '1 millisecond'
            else null
          end`,
        },
      });
  }

  async recordSuccess(key: string): Promise<void> {
    await this.db.delete(loginAttempts).where(eq(loginAttempts.key, key));
  }

  /** Run on a schedule; nothing here is correctness-critical, only tidiness. */
  async forgetOld(): Promise<number> {
    const removed = await this.db
      .delete(loginAttempts)
      .where(lt(loginAttempts.lastSeenAt, sql`now() - ${FORGET_AFTER_MS} * interval '1 millisecond'`))
      .returning({ key: loginAttempts.key });
    return removed.length;
  }
}
