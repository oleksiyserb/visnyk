import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { generateKeyPair } from '@visnyk/manifest';
import type { Config } from '../config.js';
import { artifacts } from '../db/schema/index.js';
import { FilesystemStorage } from '../storage/storage.driver.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeRelease } from '../test/factories.js';
import { StorageCheckService, isRestorable } from './storage-check.service.js';

const ci = generateKeyPair();

let db: TestDatabase;
let root: string;
let service: StorageCheckService;
let storage: FilesystemStorage;

beforeAll(async () => {
  db = await testDb();
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDb();
  await rm(root ?? '', { recursive: true, force: true }).catch(() => undefined);
  root = await mkdtemp(join(tmpdir(), 'visnyk-store-'));
  storage = new FilesystemStorage({ VISNYK_STORAGE_DIR: root } as Config);
  service = new StorageCheckService(db, storage);
});

/** Writes the bytes a release's artifacts claim, so the pair starts out consistent. */
async function materialise(productId: string, version: string, bytes = 4096): Promise<string[]> {
  const rows = await db
    .select({ id: artifacts.id, key: artifacts.storageKey, size: artifacts.sizeBytes })
    .from(artifacts);

  const written: string[] = [];
  for (const row of rows) {
    const path = join(root, row.key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, Buffer.alloc(row.size));
    written.push(row.key);
  }
  expect(productId).toBeTruthy();
  expect(version).toBeTruthy();
  expect(bytes).toBeGreaterThan(0);
  return written;
}

async function seedRelease(version = '1.0.0', targets = ['windows-x64']) {
  const product = await makeProduct(db);
  await makeRelease(db, product.id, {
    productSlug: product.slug,
    version,
    signingSeed: ci.privateKey,
    targets,
  });
  await materialise(product.id, version);
  return product;
}

describe('a store that matches the database', () => {
  it('reports agreement', async () => {
    await seedRelease();
    const report = await service.run();

    expect(report.checkedArtifacts).toBe(1);
    expect(report.dangling).toEqual([]);
    expect(report.orphaned).toEqual([]);
    expect(isRestorable(report)).toBe(true);
  });

  it('counts every target of a multi-platform release', async () => {
    await seedRelease('2.0.0', ['windows-x64', 'linux-x64', 'esp32']);
    const report = await service.run();
    expect(report.checkedArtifacts).toBe(3);
    expect(isRestorable(report)).toBe(true);
  });
});

describe('rows the store cannot satisfy', () => {
  it('catches a file that is simply gone', async () => {
    await seedRelease();
    const [row] = await db.select({ key: artifacts.storageKey }).from(artifacts);
    await rm(join(root, row!.key));

    const report = await service.run();
    expect(report.dangling).toHaveLength(1);
    expect(report.dangling[0]?.reason).toBe('missing');
    expect(isRestorable(report)).toBe(false);
  });

  it('catches a truncated file, which a size check finds and an existence check does not', async () => {
    await seedRelease();
    const [row] = await db.select({ key: artifacts.storageKey }).from(artifacts);
    await writeFile(join(root, row!.key), Buffer.alloc(10));

    const report = await service.run();
    expect(report.dangling[0]?.reason).toBe('wrong-size');
    expect(report.dangling[0]?.actualBytes).toBe(10);
  });

  it('names the release so an operator knows what to restore or yank', async () => {
    const product = await seedRelease('3.1.4', ['linux-x64']);
    const [row] = await db.select({ key: artifacts.storageKey }).from(artifacts);
    await rm(join(root, row!.key));

    const [dangling] = (await service.run()).dangling;
    expect(dangling).toMatchObject({ version: '3.1.4', target: 'linux-x64' });
    expect(dangling?.product).toBeTruthy();
    expect(product.id).toBeTruthy();
  });

  it('only re-hashes when asked, and then catches silent corruption', async () => {
    await seedRelease();
    const [row] = await db
      .select({ key: artifacts.storageKey, size: artifacts.sizeBytes })
      .from(artifacts);
    // Same length, different bytes: invisible to every check but the hash.
    await writeFile(join(root, row!.key), Buffer.alloc(row!.size, 0xff));

    expect((await service.run(false)).dangling).toEqual([]);
    const deep = await service.run(true);
    expect(deep.dangling[0]?.reason).toBe('wrong-hash');
    expect(deep.deep).toBe(true);
  });
});

describe('files the database does not claim', () => {
  it('reports an orphan, which is what a publish overlapping a backup leaves behind', async () => {
    await seedRelease();
    await mkdir(join(root, 'stray'), { recursive: true });
    await writeFile(join(root, 'stray/leftover.bin'), Buffer.alloc(512));

    const report = await service.run();
    expect(report.orphaned).toEqual([{ key: 'stray/leftover.bin', bytes: 512 }]);
    expect(report.orphanedBytes).toBe(512);
    // An orphan is untidy, never broken: a restore with one still works.
    expect(isRestorable(report)).toBe(true);
  });

  it('does not count half-finished uploads as orphans', async () => {
    await seedRelease();
    await mkdir(join(root, 'incoming/some-product'), { recursive: true });
    await writeFile(join(root, 'incoming/some-product/abc'), Buffer.alloc(99));

    const report = await service.run();
    expect(report.orphaned).toEqual([]);
    expect(report.incomingFiles).toBe(1);
  });
});

describe('an empty instance', () => {
  it('is consistent rather than an error', async () => {
    const report = await service.run();
    expect(report).toMatchObject({ checkedArtifacts: 0, dangling: [], orphaned: [] });
    expect(isRestorable(report)).toBe(true);
  });
});
