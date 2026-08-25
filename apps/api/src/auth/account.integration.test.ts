import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import { sessions, users } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeSession, makeUser } from '../test/factories.js';
import { UpdateBody } from './account.controller.js';
import { AccountService } from './account.service.js';
import { hashPassword } from './password.js';
import { currentTotpCode } from './totp.js';

let db: TestDatabase;
let service: AccountService;
let me: { id: string };
let sessionId: string;

const PASSWORD = 'correct horse battery';

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);
beforeEach(async () => {
  await resetTestDb();
  service = new AccountService(db);
  me = await makeUser(db, { identifier: 'oleksii', isServerAdmin: true });
  await db
    .update(users)
    .set({ passwordHash: await hashPassword(PASSWORD) })
    .where(eq(users.id, me.id));
  sessionId = (await makeSession(db, me.id)).id;
});

const liveSessions = async () =>
  db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.userId, me.id), isNull(sessions.revokedAt)));

describe('changing my own details', () => {
  it('keeps what was not sent', async () => {
    await service.update(me.id, { fullName: 'Oleksii Serb' });
    const after = await service.update(me.id, { company: 'Halo Robotics' });

    expect(after).toMatchObject({ fullName: 'Oleksii Serb', company: 'Halo Robotics' });
  });

  it('clears a field that is sent empty', async () => {
    await service.update(me.id, { phone: '+380 44 000 0000' });
    expect((await service.update(me.id, { phone: null })).phone).toBeNull();
  });

  it('lowercases a new login, so it cannot collide by case with an existing one', async () => {
    await makeUser(db, { identifier: 'dana.k' });
    await expect(service.update(me.id, { identifier: 'Dana.K' })).rejects.toMatchObject({
      code: 'user.exists',
    });
  });

  it('lets me keep my own login while changing something else', async () => {
    // The uniqueness check must not count the account making the change.
    await expect(service.update(me.id, { identifier: 'oleksii' })).resolves.toBeDefined();
  });

  it('refuses an address another account already holds', async () => {
    await makeUser(db, { identifier: 'dana.k', email: 'dana@example.test' });
    await expect(service.update(me.id, { email: 'DANA@example.test' })).rejects.toMatchObject({
      code: 'user.exists',
    });
  });
});

describe('changing my password', () => {
  it('insists on the current one', async () => {
    await expect(
      service.changePassword(me.id, sessionId, 'not my password', 'a longer new one'),
    ).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
  });

  it('refuses the one already set', async () => {
    await expect(
      service.changePassword(me.id, sessionId, PASSWORD, PASSWORD),
    ).rejects.toMatchObject({ code: 'auth.password_unchanged' });
  });

  /** A changed password should end every session that was opened with the old one. */
  it('drops the other sessions and keeps this one', async () => {
    const other = await makeSession(db, me.id);
    expect(await liveSessions()).toHaveLength(2);

    await service.changePassword(me.id, sessionId, PASSWORD, 'a longer new one');

    const live = await liveSessions();
    expect(live.map((s) => s.id)).toEqual([sessionId]);
    expect(live.map((s) => s.id)).not.toContain(other.id);
  });
});

describe('replacing my authenticator', () => {
  it('leaves the old secret working until the new one is confirmed', async () => {
    const existing = 'JBSWY3DPEHPK3PXP';
    await db
      .update(users)
      .set({ totpSecret: existing, totpConfirmedAt: new Date() })
      .where(eq(users.id, me.id));

    const enrolment = await service.beginTotpChange(me.id);
    expect(enrolment.secret).not.toBe(existing);

    const [midway] = await db.select().from(users).where(eq(users.id, me.id));
    expect(midway?.totpSecret, 'the old secret must still be the live one').toBe(existing);
    expect(midway?.pendingTotpSecret).toBe(enrolment.secret);

    await service.confirmTotpChange(me.id, currentTotpCode(enrolment.secret));

    const [after] = await db.select().from(users).where(eq(users.id, me.id));
    expect(after?.totpSecret).toBe(enrolment.secret);
    expect(after?.pendingTotpSecret).toBeNull();
  });

  it('refuses a code that does not match the new secret', async () => {
    await service.beginTotpChange(me.id);
    await expect(service.confirmTotpChange(me.id, '000000')).rejects.toMatchObject({
      code: 'auth.totp_invalid',
    });
  });

  it('has nothing to confirm when no change was started', async () => {
    await expect(service.confirmTotpChange(me.id, '123456')).rejects.toMatchObject({
      code: 'auth.totp_required',
    });
  });
});

/**
 * The rule the form applies and the rule the server applies are the same object, so a
 * number that is really prose is refused on both sides rather than only the far one.
 */
describe('the shape of a telephone number', () => {
  const body = (phone: string) => UpdateBody.safeParse({ phone });

  it('takes a number written the way people write them', () => {
    expect(body('+380 44 123 45 67').success).toBe(true);
    expect(body('(044) 123-45-67').success).toBe(true);
  });

  it('refuses prose', () => {
    expect(body('call me on tuesday').success).toBe(false);
    expect(body('просто текст').success).toBe(false);
  });

  it('treats an empty field as nothing filled in, not as wrong', () => {
    const parsed = body('');
    expect(parsed.success && parsed.data.phone).toBeNull();
  });

  it('still bounds the length', () => {
    expect(body('+'.repeat(33)).success).toBe(false);
  });
});
