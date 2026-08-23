import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { generateKeyPair } from '@visnyk/manifest';
import { components, releases } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeComponent, makeProduct, makeRelease } from '../test/factories.js';
import { ProductsService } from '../products/products.service.js';

let db: TestDatabase;
let products: ProductsService;
let signingSeed: string;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);
beforeEach(async () => {
  await resetTestDb();
  products = new ProductsService(db);
  signingSeed = generateKeyPair().privateKey;
});

describe('a new product', () => {
  it('arrives with a component, because publishing needs one', async () => {
    // A Product nobody can publish to is not a Product, and only the migration creates
    // components for the ones that existed before.
    const product = await products.create({ name: 'Atlas Desktop', audience: 'external' });

    const rows = await products.listComponents(product.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'default', versioning: 'semver', releaseCount: 0 });
  });

  it('refuses a second component under the same name', async () => {
    const product = await products.create({ name: 'Atlas', audience: 'external' });
    await products.addComponent(product.id, { name: 'esp32', versioning: 'date' });

    await expect(
      products.addComponent(product.id, { name: 'esp32', versioning: 'date' }),
    ).rejects.toMatchObject({ code: 'release.component_exists' });
  });

  it('lets the same name live under two products', async () => {
    const a = await products.create({ name: 'One', audience: 'external' });
    const b = await products.create({ name: 'Two', audience: 'external' });

    await expect(
      products.addComponent(b.id, { name: 'default', versioning: 'semver' }),
    ).rejects.toMatchObject({ code: 'release.component_exists' });
    await expect(products.addComponent(a.id, { name: 'esp32', versioning: 'date' })).resolves
      .toBeDefined();
  });
});

describe('version lines are separate', () => {
  it('lets two components hold the same version number', async () => {
    // The whole point: the desktop build and the firmware both at 1.0.0, independently.
    const product = await makeProduct(db);
    await makeRelease(db, product.id, {
      productSlug: product.slug,
      version: '1.0.0',
      signingSeed,
      component: 'desktop',
    });
    await makeRelease(db, product.id, {
      productSlug: product.slug,
      version: '1.0.0',
      signingSeed,
      component: 'esp32',
    });

    const rows = await db.select().from(releases).where(eq(releases.productId, product.id));
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.componentId)).size).toBe(2);
  });

  it('stores a date version with its own sort key and canonical form', async () => {
    const product = await makeProduct(db);
    await makeRelease(db, product.id, {
      productSlug: product.slug,
      version: '2026-08-23-2',
      signingSeed,
      component: 'esp32',
      versioning: 'date',
    });

    const [row] = await db.select().from(releases).where(eq(releases.productId, product.id));

    expect(row).toMatchObject({
      version: '2026-08-23-2',
      // Written with dashes, keyed with dots: one spelling per build.
      versionKey: '2026.08.23.2',
      sortMajor: 2026,
      sortMinor: 8,
      sortPatch: 23,
      sortBuild: 2,
    });
  });

  it('treats the two spellings of one build date as the same release', async () => {
    const product = await makeProduct(db);
    const component = await makeComponent(db, product.id, 'esp32', 'date');

    await makeRelease(db, product.id, {
      productSlug: product.slug,
      version: '2026.08.23',
      signingSeed,
      component: 'esp32',
      versioning: 'date',
    });

    // Same build, other separator. The unique index is on the key, so this collides.
    await expect(
      makeRelease(db, product.id, {
        productSlug: product.slug,
        version: '2026-08-23',
        signingSeed,
        component: 'esp32',
        versioning: 'date',
      }),
    ).rejects.toThrow();

    const rows = await db.select().from(releases).where(eq(releases.componentId, component.id));
    expect(rows).toHaveLength(1);
  });
});

describe('the migration default', () => {
  it('names the component something an administrator can rename', async () => {
    const product = await products.create({ name: 'Atlas', audience: 'external' });
    const [row] = await db.select().from(components).where(eq(components.productId, product.id));
    expect(row?.name).toBe('default');
    expect(row?.label).toBe('Default');
  });
});
