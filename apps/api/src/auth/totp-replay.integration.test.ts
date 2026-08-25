import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { DEFAULT_ENROLLMENT_POLICY } from '@visnyk/schemas';
import { LockoutService } from '../common/lockout.js';
import type { Config } from '../config.js';
import { productAdmins, products, users } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeUser } from '../test/factories.js';
import { hashPassword } from './password.js';
import { SessionService } from './session.service.js';
import type { UserPrincipal } from './principal.js';
import {
  createTotpEnrolment,
  currentTotpCode,
  isReplay,
  NEXT_STEP_MS,
  totpCodeAt,
  verifyTotp,
} from './totp.js';

const PASSWORD = 'a-real-password-nobody-guesses';
const config = { VISNYK_SECRET_KEY: 'test-secret-key-at-least-thirty-two-chars' } as Config;

let db: TestDatabase;
let sessions: SessionService;
let staff: { id: string; identifier: string };
let secret: string;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);

beforeEach(async () => {
  await resetTestDb();
  sessions = new SessionService(db, config, new LockoutService(db));
  await sessions.onModuleInit();

  staff = await makeUser(db);
  secret = createTotpEnrolment('admin').secret;
  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(PASSWORD),
      totpSecret: secret,
      totpConfirmedAt: new Date(),
    })
    .where(eq(users.id, staff.id));

  const [product] = await db
    .insert(products)
    .values({
      slug: `product-${staff.id.slice(0, 12)}`,
      name: 'Anything',
      enrollmentPolicy: DEFAULT_ENROLLMENT_POLICY,
    })
    .returning({ id: products.id });
  await db.insert(productAdmins).values({ productId: product!.id, userId: staff.id });
});

const challenge = async (): Promise<string> => {
  const outcome = await sessions.login(staff.identifier, PASSWORD, '203.0.113.9');
  if (outcome.status !== 'totp_required') throw new Error(`unexpected: ${outcome.status}`);
  return outcome.challenge;
};

/**
 * A code is arithmetically valid for its own thirty-second step and one either side, so
 * without a record of what has been spent the same six digits work for up to ninety
 * seconds. That is the difference between a second factor and a second password for
 * anyone who reads one over a shoulder or relays one through a phishing page.
 */
describe('a code that has already been used', () => {
  it('signs in once', async () => {
    const code = currentTotpCode(secret);
    await expect(sessions.completeTotp(await challenge(), code, {})).resolves.toMatchObject({
      token: expect.stringContaining('vsnk_s_'),
    });
  });

  it('is refused the second time, while it is still in its window', async () => {
    const code = currentTotpCode(secret);
    await sessions.completeTotp(await challenge(), code, {});

    await expect(sessions.completeTotp(await challenge(), code, {})).rejects.toMatchObject({
      // Told apart from a wrong code: the person is waiting, not mistyping.
      code: 'auth.totp_reused',
    });
  });

  it('is refused for elevation too, so signing in does not open the destructive routes', async () => {
    const code = currentTotpCode(secret);
    const session = await sessions.completeTotp(await challenge(), code, {});
    const principal = { userId: staff.id, sessionId: session.sessionId } as UserPrincipal;

    await expect(sessions.elevate(principal, PASSWORD, code)).rejects.toMatchObject({
      code: 'auth.totp_reused',
    });
    // The next code opens it, so this is a wait rather than a wall.
    await expect(
      sessions.elevate(principal, PASSWORD, totpCodeAt(secret, Date.now() + NEXT_STEP_MS)),
    ).resolves.toBeInstanceOf(Date);
  });

  it('records the step it spent, which is what the refusal is made of', async () => {
    const before = await db.select().from(users).where(eq(users.id, staff.id));
    expect(before[0]?.lastTotpStep).toBeNull();

    await sessions.completeTotp(await challenge(), currentTotpCode(secret), {});

    const after = await db.select().from(users).where(eq(users.id, staff.id));
    expect(after[0]?.lastTotpStep).toBe(Math.floor(Date.now() / 1000 / 30));
  });
});

describe('the arithmetic underneath', () => {
  it('reports which step a code belongs to, not merely that it is valid', () => {
    expect(verifyTotp(secret, currentTotpCode(secret))).toBe(Math.floor(Date.now() / 1000 / 30));
  });

  it('reports nothing for a code from another secret', () => {
    expect(verifyTotp(secret, currentTotpCode(createTotpEnrolment('x').secret))).toBeNull();
  });

  it('calls a step at or below the last spent one a replay, and a later one fresh', () => {
    expect(isReplay(100, 100)).toBe(true);
    expect(isReplay(99, 100)).toBe(true);
    expect(isReplay(101, 100)).toBe(false);
    // Nothing spent yet is not a replay.
    expect(isReplay(1, null)).toBe(false);
  });
});
