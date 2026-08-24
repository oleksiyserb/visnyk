import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { generateKeyPair } from '@visnyk/manifest';
import { releases } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeRelease } from '../test/factories.js';
import { ReleasesService } from './releases.service.js';

let db: TestDatabase;
let service: ReleasesService;
let signingSeed: string;
let product: { id: string; slug: string };

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);
beforeEach(async () => {
  await resetTestDb();
  service = new ReleasesService(db);
  signingSeed = generateKeyPair().privateKey;
  product = await makeProduct(db);
});

const publish = (version: string, targets: string[], channel: 'stable' | 'beta' = 'stable') =>
  makeRelease(db, product.id, {
    productSlug: product.slug,
    version,
    channel,
    targets,
    signingSeed,
  });

/** `target@channel -> version`, which is the shape the question is asked in. */
async function current() {
  const rows = await service.currentByTarget(product.id);
  return Object.fromEntries(rows.map((row) => [`${row.target}@${row.channel}`, row.version]));
}

describe('what is current for each platform', () => {
  it('answers per target, not per release', async () => {
    await publish('1.0.0', ['windows-x64', 'linux-x64']);
    await publish('1.1.0', ['windows-x64']);

    // 1.1.0 skipped Linux, so a Linux reader is still on 1.0.0 -- which is exactly the
    // fact the releases table makes you read down the list to work out.
    expect(await current()).toEqual({
      'windows-x64@stable': '1.1.0',
      'linux-x64@stable': '1.0.0',
    });
  });

  it('keeps the channels apart', async () => {
    await publish('1.0.0', ['windows-x64']);
    await publish('1.1.0-rc.1', ['windows-x64'], 'beta');

    expect(await current()).toEqual({
      'windows-x64@stable': '1.0.0',
      'windows-x64@beta': '1.1.0-rc.1',
    });
  });

  it('puts a finished build above its own prereleases', async () => {
    await publish('2.0.0-rc.1', ['windows-x64']);
    await publish('2.0.0', ['windows-x64']);

    expect(await current()).toEqual({ 'windows-x64@stable': '2.0.0' });
  });

  it('falls back to the last good build when the newest is pulled', async () => {
    await publish('1.0.0', ['windows-x64']);
    const bad = await publish('1.1.0', ['windows-x64']);
    await db.update(releases).set({ yankedAt: new Date() }).where(eq(releases.id, bad.id));

    expect(await current()).toEqual({ 'windows-x64@stable': '1.0.0' });
  });

  it('says nothing about a target nothing was ever built for', async () => {
    await publish('1.0.0', ['windows-x64']);
    expect(await current()).not.toHaveProperty('macos-arm64@stable');
  });
});
