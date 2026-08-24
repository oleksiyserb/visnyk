import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { generateKeyPair, pickUpdate, verifySignedManifest } from '@visnyk/manifest';
import type { Config } from '../config.js';
import { products } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeRelease } from '../test/factories.js';
import { ManifestService } from '../manifest/manifest.service.js';
import { ProductsService } from '../products/products.service.js';

const ci = generateKeyPair();
const server = generateKeyPair();

const config = {
  VISNYK_PUBLIC_URL: 'https://updates.example.com',
  VISNYK_MANIFEST_KEY: server.privateKey,
  VISNYK_SECRET_KEY: 'test-secret-key-at-least-thirty-two-chars',
  VISNYK_DOWNLOAD_TTL_SECONDS: 300,
} as Config;

let db: TestDatabase;
let manifests: ManifestService;
let service: ProductsService;

beforeAll(async () => {
  db = await testDb();
  manifests = new ManifestService(db, config);
});
afterAll(closeTestDb);
beforeEach(async () => {
  await resetTestDb();
  service = new ProductsService(db);
});

const anchors = {
  releaseKeys: { [ci.keyId]: ci.publicKey },
  serverKeys: { [server.keyId]: server.publicKey },
};

/** An Application and the Firmware it flashes, linked as ADR-0013 has them. */
async function flasherWithFirmware() {
  const app = await makeProduct(db, { name: 'Atlas Flasher' });
  const firmware = await makeProduct(db, { name: 'Sensor FW', kind: 'firmware' });
  await service.addDependency(app.id, firmware.slug);

  await makeRelease(db, app.id, {
    productSlug: app.slug,
    version: '2.3.0',
    signingSeed: ci.privateKey,
    targets: ['windows-x64'],
  });
  await makeRelease(db, firmware.id, {
    productSlug: firmware.slug,
    version: '2026.08.19',
    versioning: 'date',
    signingSeed: ci.privateKey,
    targets: ['esp32'],
  });

  return { app, firmware };
}

describe('an application that carries firmware', () => {
  it('answers for both in the one request the client already made', async () => {
    const { app, firmware } = await flasherWithFirmware();

    const signed = await manifests.build({
      productId: app.id,
      channel: 'stable',
      subjectId: 'installation-1',
    });
    expect(signed).not.toBeNull();

    const result = verifySignedManifest(signed!, anchors);
    expect(result.ok, 'a carried firmware must survive full client verification').toBe(true);
    if (!result.ok) return;

    expect(result.value.manifest.carries).toEqual([firmware.slug]);
    expect(result.value.manifest.releases.map((r) => r.descriptor.productSlug).sort()).toEqual(
      [app.slug, firmware.slug].sort(),
    );
  });

  it('offers the firmware to a client asking about the firmware', async () => {
    const { app, firmware } = await flasherWithFirmware();
    const signed = await manifests.build({
      productId: app.id,
      channel: 'stable',
      subjectId: 'installation-1',
    });
    const result = verifySignedManifest(signed!, anchors);
    if (!result.ok) throw new Error(result.code);

    const update = pickUpdate(result.value.manifest, {
      productSlug: firmware.slug,
      currentVersion: '2026.08.01',
      target: 'esp32',
      subscribedChannel: 'stable',
    });
    expect(update?.descriptor.version).toBe('2026.08.19');
  });

  it('never offers the firmware as an update to the application', async () => {
    const { app } = await flasherWithFirmware();
    const signed = await manifests.build({
      productId: app.id,
      channel: 'stable',
      subjectId: 'installation-1',
    });
    const result = verifySignedManifest(signed!, anchors);
    if (!result.ok) throw new Error(result.code);

    const update = pickUpdate(result.value.manifest, {
      productSlug: app.slug,
      currentVersion: '2.3.0',
      target: 'windows-x64',
      subscribedChannel: 'stable',
    });
    expect(update).toBeNull();
  });

  it('leaves a firmware manifest able to stand on its own', async () => {
    const { firmware } = await flasherWithFirmware();
    const signed = await manifests.build({
      productId: firmware.id,
      channel: 'stable',
      subjectId: 'device-1',
    });
    const result = verifySignedManifest(signed!, anchors);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.manifest.carries).toEqual([]);
  });
});

describe('what may be carried', () => {
  it('refuses to carry something that is not firmware', async () => {
    const app = await makeProduct(db, { name: 'Atlas Flasher' });
    const other = await makeProduct(db, { name: 'Atlas Studio' });

    await expect(service.addDependency(app.id, other.slug)).rejects.toMatchObject({
      code: 'product.not_firmware',
    });
  });

  it('lets two applications carry one firmware', async () => {
    const first = await makeProduct(db, { name: 'Atlas Flasher' });
    const second = await makeProduct(db, { name: 'Atlas Studio' });
    const firmware = await makeProduct(db, { name: 'Sensor FW', kind: 'firmware' });

    await service.addDependency(first.id, firmware.slug);
    await service.addDependency(second.id, firmware.slug);

    expect(await service.carriedBy(firmware.id)).toHaveLength(2);
  });

  it('drops the link without touching the firmware', async () => {
    const { app, firmware } = await flasherWithFirmware();
    await service.removeDependency(app.id, firmware.id);

    expect(await service.carries(app.id)).toEqual([]);
    const [row] = await db.select().from(products).where(eq(products.id, firmware.id));
    expect(row).toBeDefined();
  });
});
