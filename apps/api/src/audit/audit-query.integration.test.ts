import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { UserPrincipal } from '../auth/principal.js';
import { sql } from 'drizzle-orm';
import { auditLog } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { grantProductAdmin, makeProduct, makeUser } from '../test/factories.js';
import { AuditQueryService } from './audit-query.service.js';
import { AuditService } from './audit.service.js';

let db: TestDatabase;
let query: AuditQueryService;
let writer: AuditService;

beforeAll(async () => {
  db = await testDb();
  query = new AuditQueryService(db);
  writer = new AuditService(db);
});
afterAll(closeTestDb);
beforeEach(resetTestDb);

const asUser = (userId: string, isServerAdmin = false): UserPrincipal => ({
  kind: 'user',
  userId,
  identifier: 'someone',
  isServerAdmin,
  sessionId: 'session',
  elevatedUntil: null,
});

describe('scope', () => {
  it('shows a Server Admin everything, including server-wide entries', async () => {
    const admin = await makeUser(db, { isServerAdmin: true });
    const a = await makeProduct(db);
    const b = await makeProduct(db);

    await writer.record(asUser(admin.id, true), { action: 'product.created', productId: a.id });
    await writer.record(asUser(admin.id, true), { action: 'product.created', productId: b.id });
    await writer.recordAnonymous({ action: 'auth.login_failed', actorLabel: 'mallory' });

    const { entries } = await query.list(asUser(admin.id, true), {});
    expect(entries.map((e) => e.action).sort()).toEqual([
      'auth.login_failed',
      'product.created',
      'product.created',
    ]);
  });

  it('confines a Product Admin to their own Products', async () => {
    const admin = await makeUser(db);
    const mine = await makeProduct(db);
    const theirs = await makeProduct(db);
    await grantProductAdmin(db, mine.id, admin.id);

    await writer.record(asUser(admin.id), { action: 'release.published', productId: mine.id });
    await writer.record(asUser(admin.id), { action: 'release.yanked', productId: theirs.id });

    const { entries } = await query.list(asUser(admin.id), {});
    expect(entries.map((e) => e.productSlug)).toEqual([mine.slug]);
  });

  it('hides server-wide entries from a Product Admin', async () => {
    const admin = await makeUser(db);
    const product = await makeProduct(db);
    await grantProductAdmin(db, product.id, admin.id);
    await writer.recordAnonymous({ action: 'auth.login_failed', actorLabel: 'mallory' });

    const { entries } = await query.list(asUser(admin.id), {});
    expect(entries).toHaveLength(0);
  });

  it('still shows a Product Admin their own actions', async () => {
    const admin = await makeUser(db);
    await writer.record(asUser(admin.id), { action: 'auth.elevated' });

    const { entries } = await query.list(asUser(admin.id), {});
    expect(entries.map((e) => e.action)).toEqual(['auth.elevated']);
  });
});

describe('filters and paging', () => {
  it('filters by action and by product', async () => {
    const admin = await makeUser(db, { isServerAdmin: true });
    const product = await makeProduct(db);
    await writer.record(asUser(admin.id, true), { action: 'release.published', productId: product.id });
    await writer.record(asUser(admin.id, true), { action: 'release.yanked', productId: product.id });

    expect((await query.list(asUser(admin.id, true), { action: 'release.yanked' })).entries).toHaveLength(1);
    expect((await query.list(asUser(admin.id, true), { productId: product.id })).entries).toHaveLength(2);
  });

  it('returns newest first', async () => {
    const admin = await makeUser(db, { isServerAdmin: true });
    for (const action of ['first', 'second', 'third']) {
      await writer.record(asUser(admin.id, true), { action });
    }
    const { entries } = await query.list(asUser(admin.id, true), {});
    expect(entries[0]?.action).toBe('third');
  });

  it('pages with a cursor rather than an offset', async () => {
    const admin = await makeUser(db, { isServerAdmin: true });
    for (let i = 0; i < 105; i += 1) {
      await writer.record(asUser(admin.id, true), { action: `event-${i}` });
    }

    const first = await query.list(asUser(admin.id, true), {});
    expect(first.entries).toHaveLength(100);
    expect(first.nextBefore).not.toBeNull();

    const second = await query.list(asUser(admin.id, true), { before: first.nextBefore! });
    expect(second.entries.length).toBeGreaterThan(0);
    expect(second.nextBefore).toBeNull();

    const seen = new Set([...first.entries, ...second.entries].map((e) => e.id));
    expect(seen.size).toBe(105);
  });

  it('does not drop entries that share a timestamp', async () => {
    // The failure this pins: rows written in the same millisecond are common, and a
    // cursor keyed on time alone loses all but one of them at a page boundary.
    const admin = await makeUser(db, { isServerAdmin: true });
    const at = new Date('2026-08-22T12:00:00.000Z');
    await db.insert(auditLog).values(
      Array.from({ length: 250 }, (_, i) => ({
        actorType: 'user' as const,
        actorId: admin.id,
        actorLabel: 'someone',
        action: `same-instant-${i}`,
        createdAt: at,
      })),
    );

    const seen = new Set<string>();
    let cursor: string | null | undefined;
    do {
      const page = await query.list(asUser(admin.id, true), {
        ...(cursor ? { before: cursor } : {}),
      });
      for (const entry of page.entries) seen.add(entry.id);
      cursor = page.nextBefore;
    } while (cursor);

    expect(seen.size).toBe(250);
  });

  it('does not lose rows whose timestamps differ only by microseconds', async () => {
    // Postgres timestamptz keeps microseconds; a cursor built from a JS Date keeps
    // milliseconds. Every row inside the truncated microsecond vanished at the boundary,
    // and only on a machine fast enough to write several rows within one millisecond.
    const admin = await makeUser(db, { isServerAdmin: true });
    await db.execute(sql`
      insert into audit_log (actor_type, actor_id, actor_label, action, created_at)
      select 'user', ${admin.id}::uuid, 'someone', 'micro-' || i,
             timestamptz '2026-08-22T12:00:00Z' + (i || ' microseconds')::interval
      from generate_series(1, 250) as i
    `);

    const seen = new Set<string>();
    let cursor: string | null | undefined;
    do {
      const page = await query.list(asUser(admin.id, true), {
        ...(cursor ? { before: cursor } : {}),
      });
      for (const entry of page.entries) seen.add(entry.id);
      cursor = page.nextBefore;
    } while (cursor);

    expect(seen.size).toBe(250);
  });

  it('lists only actions that actually occurred', async () => {
    const admin = await makeUser(db, { isServerAdmin: true });
    await writer.record(asUser(admin.id, true), { action: 'product.created' });
    await writer.record(asUser(admin.id, true), { action: 'product.created' });
    expect(await query.actions(asUser(admin.id, true))).toEqual(['product.created']);
  });
});

describe('durability', () => {
  it('records who the actor was even after their account is gone', async () => {
    const admin = await makeUser(db, { isServerAdmin: true, identifier: 'departing-admin' });
    await writer.record(asUser(admin.id, true), { action: 'product.created' });

    const { entries } = await query.list(asUser(admin.id, true), {});
    expect(entries[0]?.actorLabel).toBe('someone');
    expect(entries[0]?.actorType).toBe('user');
  });
});
