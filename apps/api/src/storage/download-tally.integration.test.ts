import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { generateKeyPair } from '@visnyk/manifest';
import { artifactDownloadsDaily, artifacts } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeRelease } from '../test/factories.js';
import { DownloadTally } from './download-tally.service.js';

let db: TestDatabase;
let tally: DownloadTally;
let artifactId: string;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);

beforeEach(async () => {
  await resetTestDb();
  tally = new DownloadTally(db);
  const product = await makeProduct(db);
  await makeRelease(db, product.id, {
    productSlug: product.slug,
    version: '1.0.0',
    signingSeed: generateKeyPair().privateKey,
  });
  const [row] = await db.select({ id: artifacts.id }).from(artifacts).limit(1);
  artifactId = row!.id;
});

const lifetime = async () =>
  (
    await db
      .select({ n: artifacts.downloadCount })
      .from(artifacts)
      .where(eq(artifacts.id, artifactId))
  )[0]!.n;

const days = () => db.select().from(artifactDownloadsDaily);

describe('counting a download', () => {
  it('moves both tallies together', async () => {
    await tally.record(artifactId);

    expect(await lifetime()).toBe(1);
    expect(await days()).toEqual([{ artifactId, day: expect.any(String), count: 1 }]);
  });

  it('adds to the same day rather than making a second row', async () => {
    // This is what the daily rollup buys over an event log, and the upsert is the part
    // that goes wrong: a plain insert would fail on the primary key the second time.
    for (let i = 0; i < 5; i += 1) await tally.record(artifactId);

    expect(await lifetime()).toBe(5);
    const rows = await days();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.count).toBe(5);
  });

  it('keeps a different day apart', async () => {
    await db.insert(artifactDownloadsDaily).values({
      artifactId,
      day: sql`current_date - cast(1 as int)`,
      count: 4,
    });

    await tally.record(artifactId);

    const rows = await days();
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.count).sort()).toEqual([1, 4]);
  });

  it('survives an artifact that no longer exists', async () => {
    // The download route resolves the artifact first, but a deletion can land between the
    // two, and a tally must never turn a served file into an error.
    await expect(tally.record('00000000-0000-0000-0000-000000000000')).resolves.toBeUndefined();
  });
});
