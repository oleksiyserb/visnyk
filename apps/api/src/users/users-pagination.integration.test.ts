import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { users } from '../db/schema/index.js';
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
