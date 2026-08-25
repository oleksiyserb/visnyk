import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Config } from '../config.js';
import { LockoutService } from '../common/lockout.js';
import { users } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { grantProductAdmin, makeProduct, makeSession, makeUser } from '../test/factories.js';
import { AuthService } from './auth.service.js';
import { hashPassword } from './password.js';
import { SessionService } from './session.service.js';
import { currentTotpCode, totpCodeAt, NEXT_STEP_MS } from './totp.js';

const PASSWORD = 'a-very-long-admin-password';
// Sessions only ever touch the internal secret; the manifest key is here to prove it.
const config = {
  VISNYK_MANIFEST_KEY: randomBytes(32).toString('base64url'),
  VISNYK_SECRET_KEY: randomBytes(32).toString('base64url'),
} as Config;

let db: TestDatabase;
let sessions: SessionService;
let auth: AuthService;

beforeAll(async () => {
  db = await testDb();
  auth = new AuthService(db);
});
afterAll(closeTestDb);
beforeEach(async () => {
  await resetTestDb();
  sessions = new SessionService(db, config, new LockoutService(db));
  await sessions.onModuleInit();
});

async function makeServerAdmin() {
  return makeUser(db, { isServerAdmin: true, passwordHash: await hashPassword(PASSWORD) });
}

/** Walks a fresh admin through mandatory TOTP enrolment and returns the session token. */
async function enrol(userId: string, identifier: string): Promise<string> {
  const login = await sessions.login(identifier, PASSWORD);
  expect(login.status).toBe('totp_enrolment_required');
  const { secret } = await sessions.beginTotpEnrolment(login.challenge);
  const session = await sessions.confirmTotpEnrolment(login.challenge, currentTotpCode(secret), {});
  expect(userId).toBeTruthy();
  return session.token;
}

describe('login', () => {
  it('demands TOTP enrolment from an admin who has none — ADR-0006', async () => {
    const admin = await makeServerAdmin();
    expect((await sessions.login(admin.identifier, PASSWORD)).status).toBe(
      'totp_enrolment_required',
    );
  });

  it('demands a TOTP code once enrolment is complete', async () => {
    const admin = await makeServerAdmin();
    await enrol(admin.id, admin.identifier);
    expect((await sessions.login(admin.identifier, PASSWORD)).status).toBe('totp_required');
  });

  it('is case-insensitive on the identifier', async () => {
    const admin = await makeServerAdmin();
    await expect(sessions.login(admin.identifier.toUpperCase(), PASSWORD)).resolves.toBeDefined();
  });

  it('rejects the wrong password', async () => {
    const admin = await makeServerAdmin();
    await expect(sessions.login(admin.identifier, 'wrong-password')).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
  });

  it('answers an unknown identifier exactly as it answers a wrong password', async () => {
    const admin = await makeServerAdmin();
    const unknown = await sessions.login('nobody-here', PASSWORD).catch((e) => e);
    const wrong = await sessions.login(admin.identifier, 'nope').catch((e) => e);
    expect(unknown.code).toBe(wrong.code);
    expect(unknown.getStatus()).toBe(wrong.getStatus());
  });

  it('refuses a non-staff account even with the right password', async () => {
    const member = await makeUser(db, { passwordHash: await hashPassword(PASSWORD) });
    await expect(sessions.login(member.identifier, PASSWORD)).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
  });

  it('admits a Product Admin, who is staff without being a Server Admin', async () => {
    const user = await makeUser(db, { passwordHash: await hashPassword(PASSWORD) });
    const product = await makeProduct(db);
    await grantProductAdmin(db, product.id, user.id);
    await expect(sessions.login(user.identifier, PASSWORD)).resolves.toBeDefined();
  });

  it('refuses a suspended admin', async () => {
    const admin = await makeUser(db, {
      isServerAdmin: true,
      status: 'suspended',
      passwordHash: await hashPassword(PASSWORD),
    });
    await expect(sessions.login(admin.identifier, PASSWORD)).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
  });

  it('refuses an admin who has no password set at all', async () => {
    const admin = await makeUser(db, { isServerAdmin: true });
    await expect(sessions.login(admin.identifier, '')).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
  });

  it('locks out after repeated failures, then reports rate limiting', async () => {
    const admin = await makeServerAdmin();
    for (let i = 0; i < 4; i += 1) {
      await sessions.login(admin.identifier, 'wrong').catch(() => undefined);
    }
    await expect(sessions.login(admin.identifier, PASSWORD)).rejects.toMatchObject({
      code: 'auth.rate_limited',
    });
  });
});

describe('TOTP enrolment and sign-in', () => {
  it('issues a session token that AuthService accepts', async () => {
    const admin = await makeServerAdmin();
    const token = await enrol(admin.id, admin.identifier);
    expect(await auth.resolve(token)).toMatchObject({ kind: 'user', userId: admin.id });
  });

  it('refuses to hand out a session on a wrong enrolment code', async () => {
    const admin = await makeServerAdmin();
    const login = await sessions.login(admin.identifier, PASSWORD);
    await sessions.beginTotpEnrolment(login.challenge);
    await expect(
      sessions.confirmTotpEnrolment(login.challenge, '000000', {}),
    ).rejects.toMatchObject({ code: 'auth.totp_invalid' });
  });

  it('will not re-enrol an account that already confirmed a factor', async () => {
    const admin = await makeServerAdmin();
    await enrol(admin.id, admin.identifier);
    const login = await sessions.login(admin.identifier, PASSWORD);
    await expect(sessions.beginTotpEnrolment(login.challenge)).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
  });

  it('completes a normal sign-in with the right code', async () => {
    const admin = await makeServerAdmin();
    await enrol(admin.id, admin.identifier);
    const [row] = await db
      .select({ secret: users.totpSecret })
      .from(users)
      .where(eq(users.id, admin.id));

    const login = await sessions.login(admin.identifier, PASSWORD);
    // The code that finished enrolment is spent, so signing in needs the next one.
    const session = await sessions.completeTotp(
      login.challenge,
      totpCodeAt(row!.secret!, Date.now() + NEXT_STEP_MS),
      {},
    );
    expect(await auth.resolve(session.token)).toMatchObject({ userId: admin.id });
  });

  it('rejects a wrong code at sign-in', async () => {
    const admin = await makeServerAdmin();
    await enrol(admin.id, admin.identifier);
    const login = await sessions.login(admin.identifier, PASSWORD);
    await expect(sessions.completeTotp(login.challenge, '000000', {})).rejects.toMatchObject({
      code: 'auth.totp_invalid',
    });
  });

  it('rejects a challenge minted for enrolment when used to sign in', async () => {
    const admin = await makeServerAdmin();
    const login = await sessions.login(admin.identifier, PASSWORD);
    await expect(sessions.completeTotp(login.challenge, '123456', {})).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
  });
});

describe('elevation and logout', () => {
  it('opens a re-authentication window on the right password and code', async () => {
    const admin = await makeServerAdmin();
    const token = await enrol(admin.id, admin.identifier);
    const principal = await auth.resolve(token);
    expect(principal?.kind).toBe('user');
    if (principal?.kind !== 'user') return;

    expect(principal.elevatedUntil).toBeNull();
    const [row] = await db
      .select({ secret: users.totpSecret })
      .from(users)
      .where(eq(users.id, admin.id));
    await sessions.elevate(
      principal,
      PASSWORD,
      totpCodeAt(row!.secret!, Date.now() + NEXT_STEP_MS),
    );

    const after = await auth.resolve(token);
    expect(after?.kind === 'user' && after.elevatedUntil).toBeInstanceOf(Date);
  });

  it('refuses elevation on a wrong password', async () => {
    const admin = await makeServerAdmin();
    const token = await enrol(admin.id, admin.identifier);
    const principal = await auth.resolve(token);
    if (principal?.kind !== 'user') throw new Error('expected a user principal');
    await expect(sessions.elevate(principal, 'wrong', '000000')).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
  });

  it('makes a token unusable the moment it is logged out', async () => {
    const admin = await makeServerAdmin();
    const token = await enrol(admin.id, admin.identifier);
    const principal = await auth.resolve(token);
    if (principal?.kind !== 'user') throw new Error('expected a user principal');

    await sessions.logout(principal.sessionId);
    expect(await auth.resolve(token)).toBeNull();
  });

  it('revokes every session a user holds at once', async () => {
    const admin = await makeServerAdmin();
    const a = await makeSession(db, admin.id);
    const b = await makeSession(db, admin.id);

    await sessions.revokeAllForUser(admin.id);
    expect(await auth.resolve(a.token)).toBeNull();
    expect(await auth.resolve(b.token)).toBeNull();
  });
});
