import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { generateKeyPair } from '@visnyk/manifest';
import { releases } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeRelease } from '../test/factories.js';
import { ProductsService } from './products.service.js';

let db: TestDatabase;
let service: ProductsService;
let signingSeed: string;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);
beforeEach(async () => {
  await resetTestDb();
  service = new ProductsService(db as never);
  signingSeed = generateKeyPair().privateKey;
});

/** The factory stamps every release with `now()`, and this asks about ordering. */
async function publishedAt(releaseId: string, when: string) {
  await db
    .update(releases)
    .set({ publishedAt: new Date(when) })
    .where(eq(releases.id, releaseId));
}

async function currentOf(slug: string) {
  const rows = await service.listAll();
  return rows.find((row) => row.slug === slug)?.currentVersion;
}

describe('what the catalogue says is current', () => {
  it('names the newest published release', async () => {
    const product = await makeProduct(db);
    const old = await makeRelease(db, product.id, {
      version: '1.0.0',
      signingSeed,
      productSlug: product.slug,
    });
    const recent = await makeRelease(db, product.id, {
      version: '1.1.0',
      signingSeed,
      productSlug: product.slug,
    });
    await publishedAt(old.id, '2026-01-01T00:00:00Z');
    await publishedAt(recent.id, '2026-06-01T00:00:00Z');

    expect(await currentOf(product.slug)).toBe('1.1.0');
  });

  it('says nothing is current when nothing has been published', async () => {
    const product = await makeProduct(db);
    expect(await currentOf(product.slug)).toBeNull();
  });

  it('ignores a draft', async () => {
    const product = await makeProduct(db);
    await makeRelease(db, product.id, {
      version: '2.0.0',
      status: 'draft',
      signingSeed,
      productSlug: product.slug,
    });
    expect(await currentOf(product.slug)).toBeNull();
  });

  it('ignores a release that was pulled back', async () => {
    const product = await makeProduct(db);
    const good = await makeRelease(db, product.id, {
      version: '1.0.0',
      signingSeed,
      productSlug: product.slug,
    });
    const bad = await makeRelease(db, product.id, {
      version: '1.1.0',
      signingSeed,
      productSlug: product.slug,
    });
    await publishedAt(good.id, '2026-01-01T00:00:00Z');
    await publishedAt(bad.id, '2026-06-01T00:00:00Z');
    await db.update(releases).set({ yankedAt: new Date() }).where(eq(releases.id, bad.id));

    expect(await currentOf(product.slug)).toBe('1.0.0');
  });

  it('does not offer a beta as what everyone is on', async () => {
    const product = await makeProduct(db);
    const stable = await makeRelease(db, product.id, {
      version: '1.0.0',
      signingSeed,
      productSlug: product.slug,
    });
    const beta = await makeRelease(db, product.id, {
      version: '1.1.0-rc.1',
      channel: 'beta',
      signingSeed,
      productSlug: product.slug,
    });
    await publishedAt(stable.id, '2026-01-01T00:00:00Z');
    await publishedAt(beta.id, '2026-06-01T00:00:00Z');

    expect(await currentOf(product.slug)).toBe('1.0.0');
  });

  it('answers across Components, where no single version line exists', async () => {
    const product = await makeProduct(db);
    const app = await makeRelease(db, product.id, {
      version: '3.2.0',
      component: 'desktop',
      signingSeed,
      productSlug: product.slug,
    });
    const firmware = await makeRelease(db, product.id, {
      version: '2026.08.19',
      component: 'esp32',
      versioning: 'date',
      signingSeed,
      productSlug: product.slug,
    });
    await publishedAt(app.id, '2026-08-01T00:00:00Z');
    await publishedAt(firmware.id, '2026-08-19T00:00:00Z');

    expect(await currentOf(product.slug)).toBe('2026.08.19');
  });
});
