import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { productAdmins, users } from '../db/schema/index.js';
import { makeProduct } from '../test/factories.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { UsersService } from './users.service.js';

const PAGE_SIZE = 100;

let db: TestDatabase;
let service: UsersService;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);
beforeEach(async () => {
  await resetTestDb();
  service = new UsersService(db);
});

/** Bulk insert, because the boundary only shows itself past a full page. */
async function seed(count: number, options: { sameInstant?: boolean } = {}) {
  await db.insert(users).values(
    Array.from({ length: count }, (_, i) => ({
      identifier: `person-${String(i).padStart(4, '0')}`,
      ...(options.sameInstant
        ? { createdAt: new Date('2026-08-23T10:00:00.000Z') }
        : { createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000) }),
    })),
  );
}

/** Walks every page and returns the identifiers in the order they were served. */
async function walk(filter: Parameters<UsersService['list']>[0] = {}) {
  const seen: string[] = [];
  let before: string | undefined;
  let pages = 0;

  do {
    const page = await service.list({ ...filter, ...(before ? { before } : {}) });
    seen.push(...page.users.map((u) => u.identifier));
    before = page.nextBefore ?? undefined;
    pages += 1;
    if (pages > 20) throw new Error('pagination did not terminate');
  } while (before);

  return { seen, pages };
}

describe('paging through the directory', () => {
  it('offers a cursor only while there is more', async () => {
    await seed(PAGE_SIZE);
    const page = await service.list({});

    expect(page.users).toHaveLength(PAGE_SIZE);
    expect(page.nextBefore).toBeNull();
  });

  it('reaches everybody past the old two hundred', async () => {
    await seed(250);
    const { seen, pages } = await walk();

    expect(seen).toHaveLength(250);
    expect(new Set(seen).size).toBe(250);
    expect(pages).toBe(3);
  });

  it('loses nobody when a whole page shares one timestamp', async () => {
    // A seeded or bulk-imported directory does exactly this, and ordering on time alone
    // drops every row but one at the boundary.
    await seed(150, { sameInstant: true });
    const { seen } = await walk();

    expect(new Set(seen).size).toBe(150);
  });

  it('carries the filter across pages', async () => {
    await seed(250);
    const { seen, pages } = await walk({ q: 'person-01' });

    // person-0100 through person-0199: more than one page, and nothing outside the match.
    expect(seen).toHaveLength(100);
    expect(pages).toBe(1);
    expect(seen.every((id) => id.startsWith('person-01'))).toBe(true);
  });

  it('serves newest first, and keeps doing so across the boundary', async () => {
    await seed(120);
    const { seen } = await walk();

    expect(seen[0]).toBe('person-0119');
    expect(seen[seen.length - 1]).toBe('person-0000');
  });

  it('ignores a cursor that is not one', async () => {
    await seed(3);
    const page = await service.list({ before: 'not-a-cursor' });
    expect(page.users).toHaveLength(3);
  });
});

describe('the cursor itself', () => {
  it('survives a timestamp Date would have truncated', async () => {
    // timestamptz holds microseconds; toISOString does not. A cursor built from a Date
    // silently skips every row inside the truncated microsecond.
    await db.insert(users).values({ identifier: 'precise' });
    await db.execute(
      sql`update users set created_at = timestamptz '2026-08-23 10:00:00.123456+00'`,
    );

    const page = await service.list({});
    const next = await service.list({ before: page.nextBefore ?? undefined });
    expect(next.users).toHaveLength(1);
  });
});

describe('who holds a role', () => {
  it('lists nobody when nobody does', async () => {
    await seed(3);
    expect((await service.list({ role: 'any' })).users).toEqual([]);
  });

  it('finds a server admin and a product admin, and nobody else', async () => {
    await seed(3);
    const [a, b] = (await service.list({})).users;
    await db.update(users).set({ isServerAdmin: true }).where(eq(users.id, a!.id));
    const product = await makeProduct(db);
    await db.insert(productAdmins).values({ productId: product.id, userId: b!.id });

    const held = (await service.list({ role: 'any' })).users.map((u) => u.identifier).sort();
    expect(held).toEqual([a!.identifier, b!.identifier].sort());
    expect((await service.list({ role: 'server' })).users).toHaveLength(1);
    expect((await service.list({ role: 'product' })).users).toHaveLength(1);
  });
});

describe('opening an account', () => {
  it('lowercases the login, so uniqueness is not case sensitive', async () => {
    await service.create({ identifier: 'Dana.K' });
    await expect(service.create({ identifier: 'dana.k' })).rejects.toMatchObject({
      code: 'user.exists',
    });
  });

  it('grants nothing beyond existing', async () => {
    const created = await service.create({ identifier: 'dana.k' });
    const [row] = await db.select().from(users).where(eq(users.id, created.id));
    expect(row).toMatchObject({ isServerAdmin: false, passwordHash: null, totpSecret: null });
  });
});
