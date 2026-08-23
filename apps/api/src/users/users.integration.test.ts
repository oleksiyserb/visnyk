import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { AuthService } from '../auth/auth.service.js';
import { users } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import {
  grantProductAdmin,
  makeEnrollment,
  makeProduct,
  makeSession,
  makeUser,
} from '../test/factories.js';
import { UsersService } from './users.service.js';

let db: TestDatabase;
let service: UsersService;
let auth: AuthService;

beforeAll(async () => {
  db = await testDb();
  service = new UsersService(db);
  auth = new AuthService(db);
});
afterAll(closeTestDb);
beforeEach(resetTestDb);

/** The rows alone: list() returns a page envelope, and every case here is about content. */
const listed = async (filter: Parameters<UsersService['list']>[0]) =>
  (await service.list(filter)).users;

const statusOf = async (id: string) =>
  (await db.select({ status: users.status }).from(users).where(eq(users.id, id)))[0]?.status;

describe('list', () => {
  it('finds people by identifier, email or name', async () => {
    await makeUser(db, { identifier: 'ada-lovelace', email: 'ada@company.com', fullName: 'Ada L' });
    await makeUser(db, { identifier: 'bob-smith', email: 'bob@other.com' });

    expect((await listed({ q: 'lovelace' })).map((u) => u.identifier)).toEqual([
      'ada-lovelace',
    ]);
    expect((await listed({ q: 'other.com' })).map((u) => u.identifier)).toEqual([
      'bob-smith',
    ]);
    expect((await listed({ q: 'Ada L' })).map((u) => u.identifier)).toEqual(['ada-lovelace']);
  });

  it('is case-insensitive', async () => {
    await makeUser(db, { identifier: 'ada-lovelace' });
    expect(await listed({ q: 'LOVELACE' })).toHaveLength(1);
  });

  it('filters by status', async () => {
    await makeUser(db, { identifier: 'active-one' });
    await makeUser(db, { identifier: 'suspended-one', status: 'suspended' });

    expect((await listed({ status: 'suspended' })).map((u) => u.identifier)).toEqual([
      'suspended-one',
    ]);
  });

  it('counts the products a person belongs to and administers', async () => {
    const user = await makeUser(db);
    const a = await makeProduct(db);
    const b = await makeProduct(db);
    await makeEnrollment(db, a.id, user.id);
    await makeEnrollment(db, b.id, user.id);
    await grantProductAdmin(db, a.id, user.id);

    const [row] = await listed({ q: user.identifier });
    expect(row?.productCount).toBe(2);
    expect(row?.adminOfCount).toBe(1);
  });

  it('counts zero for somebody with no access at all', async () => {
    const user = await makeUser(db);
    const [row] = await listed({ q: user.identifier });
    expect(row?.productCount).toBe(0);
    expect(row?.adminOfCount).toBe(0);
  });

  it('never returns password hashes or TOTP secrets', async () => {
    await makeUser(db, { passwordHash: 'secret-hash', totpSecret: 'SECRETBASE32' });
    const [row] = await listed({});
    const serialised = JSON.stringify(row);
    expect(serialised).not.toContain('secret-hash');
    expect(serialised).not.toContain('SECRETBASE32');
    expect(row).toHaveProperty('totpEnrolled');
  });
});

describe('setStatus', () => {
  it('suspending kills every live session at once', async () => {
    const actor = await makeUser(db, { isServerAdmin: true });
    const victim = await makeUser(db);
    const laptop = await makeSession(db, victim.id);
    const desktop = await makeSession(db, victim.id);

    await service.setStatus(actor.id, victim.id, 'suspended');

    expect(await statusOf(victim.id)).toBe('suspended');
    expect(await auth.resolve(laptop.token)).toBeNull();
    expect(await auth.resolve(desktop.token)).toBeNull();
  });

  it('reactivating restores the account but not the old sessions', async () => {
    const actor = await makeUser(db, { isServerAdmin: true });
    const victim = await makeUser(db);
    const session = await makeSession(db, victim.id);

    await service.setStatus(actor.id, victim.id, 'suspended');
    await service.setStatus(actor.id, victim.id, 'active');

    expect(await statusOf(victim.id)).toBe('active');
    expect(await auth.resolve(session.token)).toBeNull();
  });

  it('refuses to let an admin suspend themselves', async () => {
    const actor = await makeUser(db, { isServerAdmin: true });
    await expect(service.setStatus(actor.id, actor.id, 'suspended')).rejects.toMatchObject({
      code: 'access.forbidden',
    });
    expect(await statusOf(actor.id)).toBe('active');
  });

  it('reports a missing account rather than silently doing nothing', async () => {
    const actor = await makeUser(db, { isServerAdmin: true });
    await expect(
      service.setStatus(actor.id, '00000000-0000-0000-0000-000000000000', 'suspended'),
    ).rejects.toMatchObject({ code: 'product.not_found' });
  });
});

describe('setServerAdmin', () => {
  it('grants and revokes', async () => {
    const actor = await makeUser(db, { isServerAdmin: true });
    const other = await makeUser(db);

    await service.setServerAdmin(actor.id, other.id, true);
    expect((await listed({ q: other.identifier }))[0]?.isServerAdmin).toBe(true);

    await service.setServerAdmin(actor.id, other.id, false);
    expect((await listed({ q: other.identifier }))[0]?.isServerAdmin).toBe(false);
  });

  it('refuses to let an admin drop their own rights', async () => {
    const actor = await makeUser(db, { isServerAdmin: true });
    await makeUser(db, { isServerAdmin: true });
    await expect(service.setServerAdmin(actor.id, actor.id, false)).rejects.toMatchObject({
      code: 'access.forbidden',
    });
  });

  it('refuses to remove the last server admin, which would lock the instance out', async () => {
    const only = await makeUser(db, { isServerAdmin: true });
    const other = await makeUser(db, { isServerAdmin: true });

    // Two exist, so one may go.
    await service.setServerAdmin(only.id, other.id, false);
    // Now only one remains, and nobody may remove them.
    await expect(service.setServerAdmin(other.id, only.id, false)).rejects.toMatchObject({
      code: 'access.forbidden',
    });
    expect((await listed({ q: only.identifier }))[0]?.isServerAdmin).toBe(true);
  });
});

describe('resetTotp', () => {
  it('clears the factor and signs the person out everywhere', async () => {
    const victim = await makeUser(db, {
      totpSecret: 'SECRETBASE32',
      totpConfirmedAt: new Date(),
    });
    const session = await makeSession(db, victim.id);

    await service.resetTotp(victim.id);

    const [row] = await db
      .select({ secret: users.totpSecret, confirmed: users.totpConfirmedAt })
      .from(users)
      .where(eq(users.id, victim.id));
    expect(row?.secret).toBeNull();
    expect(row?.confirmed).toBeNull();
    expect(await auth.resolve(session.token)).toBeNull();
  });
});
