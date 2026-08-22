import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { satisfies } from '../auth/principal.js';
import type { Principal } from '../auth/principal.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import {
  grantProductAdmin,
  makeEnrollment,
  makeProduct,
  makeUser,
} from '../test/factories.js';
import { ProductAccessService } from './product-access.service.js';

let db: TestDatabase;
let access: ProductAccessService;

beforeAll(async () => {
  db = await testDb();
  access = new ProductAccessService(db);
});
afterAll(closeTestDb);
beforeEach(resetTestDb);

const asUser = (userId: string, isServerAdmin = false): Principal => ({
  kind: 'user',
  userId,
  identifier: 'someone',
  isServerAdmin,
  sessionId: 'session',
  elevatedUntil: null,
});

describe('findBySlug', () => {
  it('finds a live Product and misses an archived one', async () => {
    const live = await makeProduct(db);
    const archived = await makeProduct(db, { archivedAt: new Date() });

    expect(await access.findBySlug(live.slug)).toMatchObject({ id: live.id, slug: live.slug });
    expect(await access.findBySlug(archived.slug)).toBeNull();
    expect(await access.findBySlug('no-such-product-slug')).toBeNull();
  });
});

describe('authorityFor — users', () => {
  it('gives a Server Admin authority over every Product', async () => {
    const admin = await makeUser(db, { isServerAdmin: true });
    const a = await makeProduct(db);
    const b = await makeProduct(db);

    expect(await access.authorityFor(asUser(admin.id, true), a.id)).toBe('admin');
    expect(await access.authorityFor(asUser(admin.id, true), b.id)).toBe('admin');
  });

  it('confines a Product Admin to their own Product', async () => {
    const user = await makeUser(db);
    const mine = await makeProduct(db);
    const theirs = await makeProduct(db);
    await grantProductAdmin(db, mine.id, user.id);

    expect(await access.authorityFor(asUser(user.id), mine.id)).toBe('admin');
    expect(await access.authorityFor(asUser(user.id), theirs.id)).toBe('none');
  });

  it('treats an approved Enrollment as membership', async () => {
    const user = await makeUser(db);
    const product = await makeProduct(db);
    await makeEnrollment(db, product.id, user.id, { status: 'approved' });
    expect(await access.authorityFor(asUser(user.id), product.id)).toBe('member');
  });

  it.each(['pending', 'suspended', 'revoked'] as const)(
    'grants nothing while an Enrollment is %s',
    async (status) => {
      const user = await makeUser(db);
      const product = await makeProduct(db);
      await makeEnrollment(db, product.id, user.id, { status });
      expect(await access.authorityFor(asUser(user.id), product.id)).toBe('none');
    },
  );

  it('grants nothing to a stranger', async () => {
    const user = await makeUser(db);
    const product = await makeProduct(db);
    expect(await access.authorityFor(asUser(user.id), product.id)).toBe('none');
  });

  it('keeps a person administering one Product and merely using another', async () => {
    const user = await makeUser(db);
    const administered = await makeProduct(db);
    const consumed = await makeProduct(db);
    await grantProductAdmin(db, administered.id, user.id);
    await makeEnrollment(db, consumed.id, user.id, { status: 'approved' });

    expect(await access.authorityFor(asUser(user.id), administered.id)).toBe('admin');
    expect(await access.authorityFor(asUser(user.id), consumed.id)).toBe('member');
  });
});

describe('authorityFor — non-human principals', () => {
  it('lets a Publisher publish to its own Product and nothing else', async () => {
    const mine = await makeProduct(db);
    const theirs = await makeProduct(db);
    const publisher: Principal = {
      kind: 'publisher',
      publisherId: 'pub',
      productId: mine.id,
      name: 'ci',
    };

    expect(await access.authorityFor(publisher, mine.id)).toBe('publish');
    expect(await access.authorityFor(publisher, theirs.id)).toBe('none');
  });

  it('never lets a Publisher administer, only publish', async () => {
    const product = await makeProduct(db);
    const publisher: Principal = {
      kind: 'publisher',
      publisherId: 'pub',
      productId: product.id,
      name: 'ci',
    };
    const authority = await access.authorityFor(publisher, product.id);
    expect(satisfies(authority, 'publish')).toBe(true);
    expect(satisfies(authority, 'admin')).toBe(false);
  });

  it('gives an Installation membership of its own Product only', async () => {
    const mine = await makeProduct(db);
    const theirs = await makeProduct(db);
    const installation: Principal = {
      kind: 'installation',
      installationId: 'i',
      enrollmentId: 'e',
      productId: mine.id,
      userId: 'u',
      channel: 'stable',
    };

    expect(await access.authorityFor(installation, mine.id)).toBe('member');
    expect(await access.authorityFor(installation, theirs.id)).toBe('none');
    expect(satisfies(await access.authorityFor(installation, mine.id), 'publish')).toBe(false);
  });
});
