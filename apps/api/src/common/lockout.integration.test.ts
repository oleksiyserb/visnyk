import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { loginAttempts } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { LockoutService } from './lockout.js';

const KEY = 'ada|198.51.100.7';

let db: TestDatabase;
let lockout: LockoutService;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);
beforeEach(async () => {
  await resetTestDb();
  lockout = new LockoutService(db);
});

const failTimes = async (n: number) => {
  for (let i = 0; i < n; i += 1) await lockout.recordFailure(KEY);
};

describe('backing off a guesser', () => {
  it('lets the first few through, because people mistype', async () => {
    await failTimes(3);
    expect(await lockout.retryAfter(KEY)).toBe(0);
  });

  it('starts charging after that', async () => {
    await failTimes(4);
    expect(await lockout.retryAfter(KEY)).toBeGreaterThan(0);
  });

  it('doubles the wait with each further attempt', async () => {
    await failTimes(4);
    const first = await lockout.retryAfter(KEY);
    await lockout.recordFailure(KEY);
    const second = await lockout.retryAfter(KEY);

    expect(second).toBeGreaterThan(first * 1.5);
  });

  it('stops doubling somewhere short of forever', async () => {
    await failTimes(40);
    // Without a ceiling this is 2^36 seconds, longer than the instance will exist. The
    // margin is clock skew: the deadline is Postgres' now(), the remaining is measured
    // against the application's, and the two are not the same clock.
    expect(await lockout.retryAfter(KEY)).toBeLessThan(15 * 60_000 + 60_000);
  });

  it('keeps one key from delaying another', async () => {
    await failTimes(10);
    expect(await lockout.retryAfter('bohdan|198.51.100.7')).toBe(0);
  });
});

describe('surviving a restart', () => {
  it('remembers the block through a new service instance', async () => {
    // The whole point of #5: a fresh process is what a deploy produces, and a deploy is
    // exactly when the counters guarding an unpatched window must not reset.
    await failTimes(6);
    const before = await lockout.retryAfter(KEY);
    expect(before).toBeGreaterThan(0);

    const afterRestart = new LockoutService(db);
    expect(await afterRestart.retryAfter(KEY)).toBeGreaterThan(0);
  });
});

describe('clearing', () => {
  it('forgets a key once somebody signs in', async () => {
    await failTimes(6);
    await lockout.recordSuccess(KEY);

    expect(await lockout.retryAfter(KEY)).toBe(0);
    expect(await db.select().from(loginAttempts).where(eq(loginAttempts.key, KEY))).toEqual([]);
  });

  it('lets a block expire on its own', async () => {
    await failTimes(4);
    await db
      .update(loginAttempts)
      .set({ blockedUntil: sql`now() - interval '1 second'` })
      .where(eq(loginAttempts.key, KEY));

    expect(await lockout.retryAfter(KEY)).toBe(0);
  });

  it('sweeps away a key nobody has touched in an hour', async () => {
    await failTimes(1);
    await db.update(loginAttempts).set({ lastSeenAt: sql`now() - interval '2 hours'` });

    expect(await lockout.forgetOld()).toBe(1);
    expect(await db.select().from(loginAttempts)).toEqual([]);
  });

  it('leaves a recent key alone when sweeping', async () => {
    await failTimes(1);
    expect(await lockout.forgetOld()).toBe(0);
  });
});
