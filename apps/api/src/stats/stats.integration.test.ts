import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { generateKeyPair } from '@visnyk/manifest';
import { artifactDownloadsDaily, artifacts, releases } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import {
  makeEnrollment,
  makeInstallation,
  makeProduct,
  makeRelease,
  makeUser,
} from '../test/factories.js';
import { StatsService } from './stats.service.js';

let db: TestDatabase;
let service: StatsService;
let product: { id: string; slug: string };
let signingSeed: string;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);

beforeEach(async () => {
  await resetTestDb();
  service = new StatsService(db);
  product = await makeProduct(db);
  signingSeed = generateKeyPair().privateKey;
});

const release = (version: string, targets?: string[]) =>
  makeRelease(db, product.id, {
    productSlug: product.slug,
    version,
    signingSeed,
    ...(targets ? { targets } : {}),
  });

/** Records `count` downloads of one target on a day `daysAgo` in the past. */
async function downloaded(version: string, target: string, count: number, daysAgo = 0) {
  const [artifact] = await db
    .select({ id: artifacts.id })
    .from(artifacts)
    .innerJoin(releases, eq(releases.id, artifacts.releaseId))
    .where(and(eq(releases.version, version), eq(artifacts.target, target)))
    .limit(1);

  await db.insert(artifactDownloadsDaily).values({
    artifactId: artifact!.id,
    day: sql`current_date - cast(${daysAgo} as int)`,
    count,
  });
  await db
    .update(artifacts)
    .set({ downloadCount: sql`${artifacts.downloadCount} + ${count}` })
    .where(eq(artifacts.id, artifact!.id));
}

async function installed(version: string | null, target = 'windows-x64') {
  const user = await makeUser(db);
  const enrollment = await makeEnrollment(db, product.id, user.id);
  await makeInstallation(db, enrollment.id, {
    ...(version ? { currentVersion: version } : {}),
    target,
  });
}

describe('what was downloaded', () => {
  beforeEach(async () => {
    await release('1.0.0', ['windows-x64', 'esp32']);
    await release('1.1.0', ['windows-x64']);
  });

  it('splits a total by target and by version', async () => {
    await downloaded('1.0.0', 'windows-x64', 5);
    await downloaded('1.0.0', 'esp32', 3);
    await downloaded('1.1.0', 'windows-x64', 12);

    const stats = await service.forProduct(product.id);

    expect(stats.totalDownloads).toBe(20);
    expect(stats.downloadsByTarget).toEqual([
      { label: 'windows-x64', count: 17 },
      { label: 'esp32', count: 3 },
    ]);
    expect(stats.downloadsByVersion).toEqual([
      { label: '1.1.0', count: 12 },
      { label: '1.0.0', count: 8 },
    ]);
  });

  it('returns days in order, oldest first', async () => {
    await downloaded('1.0.0', 'windows-x64', 2, 3);
    await downloaded('1.1.0', 'windows-x64', 7, 1);

    const days = (await service.forProduct(product.id)).downloadsByDay;

    expect(days.map((d) => d.count)).toEqual([2, 7]);
    expect(days[0]!.day < days[1]!.day).toBe(true);
  });

  it('adds up several artifacts downloaded on the same day', async () => {
    await downloaded('1.0.0', 'windows-x64', 4);
    await downloaded('1.0.0', 'esp32', 6);

    const days = (await service.forProduct(product.id)).downloadsByDay;
    expect(days).toHaveLength(1);
    expect(days[0]!.count).toBe(10);
  });

  it('forgets what fell outside the window', async () => {
    await downloaded('1.0.0', 'windows-x64', 9, 200);
    const stats = await service.forProduct(product.id);

    expect(stats.downloadsByDay).toEqual([]);
    // The lifetime tally is not windowed, so the two must disagree here.
    expect(stats.totalDownloads).toBe(9);
  });

  it('counts nothing belonging to another product', async () => {
    const other = await makeProduct(db);
    const otherService = new StatsService(db);
    await downloaded('1.0.0', 'windows-x64', 5);

    expect((await otherService.forProduct(other.id)).totalDownloads).toBe(0);
  });
});

describe('what is installed', () => {
  it('counts installations per reported version', async () => {
    await installed('1.0.0');
    await installed('1.0.0');
    await installed('1.1.0');

    const stats = await service.forProduct(product.id);

    expect(stats.installedVersions).toEqual([
      { label: '1.0.0', count: 2 },
      { label: '1.1.0', count: 1 },
    ]);
    expect(stats.installationsReporting).toBe(3);
  });

  it('leaves out an installation that has never said what it runs', async () => {
    await installed('1.0.0');
    await installed(null);

    const stats = await service.forProduct(product.id);
    expect(stats.installationsReporting).toBe(1);
  });

  it('measures adoption against the newest published version', async () => {
    await release('1.0.0');
    await release('1.2.0');
    await installed('1.0.0');
    await installed('1.2.0');
    await installed('1.2.0');

    const stats = await service.forProduct(product.id);

    expect(stats.latestVersion).toBe('1.2.0');
    expect(stats.onLatest).toBe(2);
  });

  it('does not treat a draft as the newest version', async () => {
    await release('1.0.0');
    await makeRelease(db, product.id, {
      productSlug: product.slug,
      version: '2.0.0',
      signingSeed,
      status: 'draft',
    });

    expect((await service.forProduct(product.id)).latestVersion).toBe('1.0.0');
  });
});

describe('who was let in and never came', () => {
  it('counts approved members with no installation at all', async () => {
    const arrived = await makeUser(db);
    const enrollment = await makeEnrollment(db, product.id, arrived.id);
    await makeInstallation(db, enrollment.id, { currentVersion: '1.0.0' });

    const absent = await makeUser(db);
    await makeEnrollment(db, product.id, absent.id, { status: 'approved' });

    expect((await service.forProduct(product.id)).approvedNeverInstalled).toBe(1);
  });

  it('ignores somebody still waiting for a decision', async () => {
    const waiting = await makeUser(db);
    await makeEnrollment(db, product.id, waiting.id, { status: 'pending' });

    expect((await service.forProduct(product.id)).approvedNeverInstalled).toBe(0);
  });
});
