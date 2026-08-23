import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair, keyIdOf, publicKeyOf } from '@visnyk/manifest';
import type { Config } from '../config.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeEnrollment, makeInstallation, makeProduct, makeUser } from '../test/factories.js';
import { RotationService } from './rotation.service.js';

let db: TestDatabase;
let service: RotationService;
let activeKeyId: string;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);

beforeEach(async () => {
  await resetTestDb();
  const { privateKey } = generateKeyPair();
  activeKeyId = keyIdOf(publicKeyOf(privateKey));
  service = new RotationService(db, { VISNYK_MANIFEST_KEY: privateKey } as Config);
});

async function installOn(product: { id: string }, trustedServerKeys: string[] | null) {
  const user = await makeUser(db);
  const enrollment = await makeEnrollment(db, product.id, user.id);
  await makeInstallation(db, enrollment.id, {
    ...(trustedServerKeys ? { trustedServerKeys } : {}),
  });
}

describe('whether the key may be changed', () => {
  it('is safe only when every installation has said so', async () => {
    const product = await makeProduct(db);
    await installOn(product, [activeKeyId]);
    await installOn(product, ['older-key-aaaaaa', activeKeyId]);

    const state = await service.readiness();

    expect(state).toMatchObject({ total: 2, ready: 2, stale: 0, unknown: 0, safeToRotate: true });
    expect(state.blockers).toEqual([]);
  });

  it('refuses to call silence readiness', async () => {
    // An installation that reports nothing is a client too old to say, not a safe one.
    const product = await makeProduct(db);
    await installOn(product, [activeKeyId]);
    await installOn(product, null);

    const state = await service.readiness();

    expect(state).toMatchObject({ ready: 1, unknown: 1, safeToRotate: false });
  });

  it('treats an empty key list as silence rather than as an answer', async () => {
    const product = await makeProduct(db);
    await installOn(product, []);
    expect(await service.readiness()).toMatchObject({ unknown: 1, safeToRotate: false });
  });

  it('is not safe when nothing has reported at all', async () => {
    // An empty fleet is not a ready one, and this is the reading that would break it.
    expect(await service.readiness()).toMatchObject({ total: 0, safeToRotate: false });
  });
});

describe('who is blocking', () => {
  it('groups by product and names no individual', async () => {
    const atlas = await makeProduct(db, { name: 'Atlas Desktop' });
    const beacon = await makeProduct(db, { name: 'Beacon Gateway' });
    await installOn(atlas, ['older-key-aaaaaa']);
    await installOn(atlas, null);
    await installOn(beacon, ['older-key-aaaaaa']);
    await installOn(beacon, [activeKeyId]);

    const { blockers } = await service.readiness();

    expect(blockers).toEqual([
      { productSlug: atlas.slug, product: 'Atlas Desktop', stale: 1, unknown: 1 },
      { productSlug: beacon.slug, product: 'Beacon Gateway', stale: 1, unknown: 0 },
    ]);
    expect(JSON.stringify(blockers)).not.toContain('user-');
  });

  it('lists the worst product first', async () => {
    const quiet = await makeProduct(db, { name: 'Quiet' });
    const loud = await makeProduct(db, { name: 'Loud' });
    await installOn(quiet, ['older-key-aaaaaa']);
    for (let i = 0; i < 3; i += 1) await installOn(loud, ['older-key-aaaaaa']);

    const { blockers } = await service.readiness();
    expect(blockers.map((b) => b.product)).toEqual(['Loud', 'Quiet']);
  });

  it('never truncates, because a partial list is what breaks a rotation', async () => {
    for (let i = 0; i < 12; i += 1) {
      await installOn(await makeProduct(db, { name: `Product ${i}` }), null);
    }
    expect((await service.readiness()).blockers).toHaveLength(12);
  });
});
