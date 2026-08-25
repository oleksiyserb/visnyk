import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { LockoutService } from '../common/lockout.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeUser } from '../test/factories.js';
import { productAdmins, products, users } from '../db/schema/index.js';
import { DEFAULT_ENROLLMENT_POLICY } from '@visnyk/schemas';
import { hashPassword } from './password.js';
import { SessionService } from './session.service.js';
import type { Config } from '../config.js';

let db: TestDatabase;
let sessions: SessionService;
let staff: { id: string; identifier: string };

const config = {
  VISNYK_SECRET_KEY: 'test-secret-key-at-least-thirty-two-chars',
  VISNYK_SESSION_HOURS: 12,
  VISNYK_ELEVATION_MINUTES: 10,
} as Config;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);

beforeEach(async () => {
  await resetTestDb();
  sessions = new SessionService(db, config, new LockoutService(db));
  await sessions.onModuleInit();

  staff = await makeUser(db);
  await db
    .update(users)
    .set({ passwordHash: await hashPassword('a-real-password-nobody-guesses') })
    .where(eq(users.id, staff.id));

  const [product] = await db
    .insert(products)
    .values({
      slug: `product-${staff.id.slice(0, 12)}`,
      name: 'Anything',
      enrollmentPolicy: DEFAULT_ENROLLMENT_POLICY,
    })
    .returning({ id: products.id });
  // Only staff may hold a session at all, so the account has to administer something.
  await db.insert(productAdmins).values({ productId: product!.id, userId: staff.id });
});

const wrongPassword = (ip: string) =>
  sessions.login(staff.identifier, 'wrong', ip).then(
    () => 'accepted',
    (error: { code?: string }) => error.code ?? 'unknown',
  );

/**
 * `trustProxy: true` took the leftmost entry of X-Forwarded-For, which the client wrote,
 * and nginx appends rather than replaces -- so the address the counter was keyed on was
 * the attacker's to choose. Twelve attempts from twelve invented addresses never tripped
 * it. The address is resolved properly now, and the account counts its own attempts
 * regardless, which is the floor if a proxy is ever configured wrongly again.
 */
describe('guessing a staff password', () => {
  it('is slowed down when the attempts come from one address', async () => {
    const outcomes = [];
    for (let attempt = 0; attempt < 8; attempt++) {
      outcomes.push(await wrongPassword('203.0.113.9'));
    }
    expect(outcomes).toContain('auth.rate_limited');
  });

  it('is slowed down even when every attempt claims a different address', async () => {
    const outcomes = [];
    for (let attempt = 0; attempt < 30; attempt++) {
      outcomes.push(await wrongPassword(`198.51.100.${attempt}`));
    }
    expect(outcomes).toContain('auth.rate_limited');
  });

  it('lets the real password through while the account is still under its allowance', async () => {
    await wrongPassword('203.0.113.9');
    const outcome = await sessions.login(
      staff.identifier,
      'a-real-password-nobody-guesses',
      '203.0.113.10',
    );
    expect(outcome.status).toBe('totp_enrolment_required');
  });

  it('forgets both counters once the right password arrives', async () => {
    for (let attempt = 0; attempt < 3; attempt++) await wrongPassword('203.0.113.9');
    await sessions.login(staff.identifier, 'a-real-password-nobody-guesses', '203.0.113.9');

    // The address counter was cleared, so the next mistake starts from nothing again.
    expect(await wrongPassword('203.0.113.9')).toBe('auth.invalid_credentials');
  });
});
