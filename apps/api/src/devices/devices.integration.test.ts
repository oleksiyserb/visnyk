import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { AuthService } from '../auth/auth.service.js';
import { LockoutService } from '../common/lockout.js';
import { deviceProvisioningKeys, devices, loginAttempts } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct } from '../test/factories.js';
import { ProductAccessService } from '../products/product-access.service.js';
import { DevicesService } from './devices.service.js';

let db: TestDatabase;
let service: DevicesService;
let auth: AuthService;
let access: ProductAccessService;
let product: { id: string; slug: string };
let key: string;

const CAMERA = 'aa:bb:cc:dd:ee:01';
const OTHER = 'aa:bb:cc:dd:ee:02';

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);

beforeEach(async () => {
  await resetTestDb();
  service = new DevicesService(db, new LockoutService(db));
  auth = new AuthService(db);
  access = new ProductAccessService(db);
  product = await makeProduct(db, { kind: 'firmware', versioning: 'date' });
  key = (await service.createProvisioningKey(product.id, 'factory image', null)).key;
});

const provision = (hardwareId: string, over: Partial<{ provisioningKey: string }> = {}) =>
  service.provision(product.slug, '203.0.113.7', {
    provisioningKey: key,
    hardwareId,
    target: 'esp32',
    ...over,
  });

describe('a board reaching Visnyk for the first time', () => {
  it('exchanges the shared key for a credential of its own', async () => {
    const result = await provision(CAMERA);

    expect(result.token.startsWith('vsnk_d_')).toBe(true);
    expect(result.channel).toBe('stable');
    expect(result.replaced).toBe(false);

    const principal = await auth.resolve(result.token);
    expect(principal).toMatchObject({ kind: 'device', productId: product.id, hardwareId: CAMERA });
  });

  it('gives two boards two different credentials', async () => {
    const first = await provision(CAMERA);
    const second = await provision(OTHER);

    expect(first.token).not.toBe(second.token);
    expect(first.deviceId).not.toBe(second.deviceId);
  });

  it('is a member of its own Product and a stranger to every other', async () => {
    const elsewhere = await makeProduct(db, { kind: 'firmware' });
    const principal = (await auth.resolve((await provision(CAMERA)).token))!;

    expect(await access.authorityFor(principal, product.id)).toBe('member');
    expect(await access.authorityFor(principal, elsewhere.id)).toBe('none');
  });
});

/**
 * The shared key is in every image, so anyone holding a board can claim any hardware id.
 * If that rotated the credential, one board could knock the camera next to it offline.
 */
describe('a hardware id that has already been claimed', () => {
  it('is refused, and the refusal is counted where an admin can see it', async () => {
    await provision(CAMERA);

    await expect(provision(CAMERA)).rejects.toMatchObject({ code: 'device.already_provisioned' });

    const [row] = await db.select().from(devices).where(eq(devices.hardwareId, CAMERA));
    expect(row?.refusedProvisions).toBe(1);
  });

  it('leaves the working board credential alone', async () => {
    const original = await provision(CAMERA);
    await expect(provision(CAMERA)).rejects.toMatchObject({ code: 'device.already_provisioned' });

    expect(await auth.resolve(original.token)).toMatchObject({ kind: 'device' });
  });

  it('provisions again once an administrator unlocks that one board', async () => {
    const original = await provision(CAMERA);
    await service.allowReprovision(product.id, original.deviceId);

    const replacement = await provision(CAMERA);
    expect(replacement.replaced).toBe(true);
    expect(replacement.deviceId).toBe(original.deviceId);

    // One board, one credential: the old one is gone, not merely additional.
    expect(await auth.resolve(original.token)).toBeNull();
    expect(await auth.resolve(replacement.token)).toMatchObject({ kind: 'device' });
  });

  it('closes the unlock behind itself, so it is one reflash and not a standing permission', async () => {
    const original = await provision(CAMERA);
    await service.allowReprovision(product.id, original.deviceId);
    await provision(CAMERA);

    await expect(provision(CAMERA)).rejects.toMatchObject({ code: 'device.already_provisioned' });
  });
});

describe('the provisioning key', () => {
  it('refuses a board that presents the wrong one', async () => {
    await expect(
      provision(CAMERA, { provisioningKey: 'vsnk_p_' + 'a'.repeat(43) }),
    ).rejects.toMatchObject({ code: 'device.provisioning_key_invalid' });
    expect(await db.select().from(devices)).toHaveLength(0);
  });

  it('refuses a key belonging to another Product', async () => {
    const elsewhere = await makeProduct(db, { kind: 'firmware' });
    const theirs = await service.createProvisioningKey(elsewhere.id, 'theirs', null);

    await expect(provision(CAMERA, { provisioningKey: theirs.key })).rejects.toMatchObject({
      code: 'device.provisioning_key_invalid',
    });
  });

  it('slows down a caller guessing at it', async () => {
    const wrong = { provisioningKey: 'vsnk_p_' + 'b'.repeat(43) };
    for (let attempt = 0; attempt < 4; attempt++) {
      await provision(CAMERA, wrong).catch(() => undefined);
    }

    await expect(provision(CAMERA, wrong)).rejects.toMatchObject({ code: 'auth.rate_limited' });
  });

  it('stops provisioning new boards once retired, and leaves provisioned ones alone', async () => {
    const provisioned = await provision(CAMERA);
    const [row] = await db.select().from(deviceProvisioningKeys);
    await service.retireProvisioningKey(product.id, row!.id);

    await expect(provision(OTHER)).rejects.toMatchObject({
      code: 'device.provisioning_key_invalid',
    });
    expect(await auth.resolve(provisioned.token)).toMatchObject({ kind: 'device' });
  });

  /** It is an argument to one endpoint. Accepting it as a bearer token would make it a login. */
  it('is not a credential in its own right', async () => {
    expect(await auth.resolve(key)).toBeNull();
  });

  it('is recorded as used, so a key nobody uses is visible as one', async () => {
    await provision(CAMERA);
    const [row] = await db.select().from(deviceProvisioningKeys);
    expect(row?.lastUsedAt).not.toBeNull();
  });
});

describe('cutting off one board', () => {
  it('stops a revoked board immediately', async () => {
    const camera = await provision(CAMERA);
    await service.setStatus(product.id, camera.deviceId, 'revoked');

    expect(await auth.resolve(camera.token)).toBeNull();
  });

  it('does not let a revoked board provision its way back in', async () => {
    const camera = await provision(CAMERA);
    await service.setStatus(product.id, camera.deviceId, 'revoked');

    await expect(provision(CAMERA)).rejects.toMatchObject({ code: 'device.revoked' });
  });

  it('leaves every other board running', async () => {
    const camera = await provision(CAMERA);
    const other = await provision(OTHER);
    await service.setStatus(product.id, camera.deviceId, 'revoked');

    expect(await auth.resolve(other.token)).toMatchObject({ kind: 'device' });
  });

  it('restores a suspended board with the credential it already had', async () => {
    const camera = await provision(CAMERA);
    await service.setStatus(product.id, camera.deviceId, 'suspended');
    expect(await auth.resolve(camera.token)).toBeNull();

    await service.setStatus(product.id, camera.deviceId, 'active');
    expect(await auth.resolve(camera.token)).toMatchObject({ kind: 'device' });
  });

  it('will not unlock a revoked board for reprovisioning', async () => {
    const camera = await provision(CAMERA);
    await service.setStatus(product.id, camera.deviceId, 'revoked');

    await expect(service.allowReprovision(product.id, camera.deviceId)).rejects.toMatchObject({
      code: 'device.not_found',
    });
  });

  it('refuses to touch a board belonging to another Product', async () => {
    const elsewhere = await makeProduct(db, { kind: 'firmware' });
    const camera = await provision(CAMERA);

    await expect(service.setStatus(elsewhere.id, camera.deviceId, 'revoked')).rejects.toMatchObject(
      { code: 'device.not_found' },
    );
  });
});

describe('entitlement', () => {
  it('starts a board on stable, whatever anyone asks for', async () => {
    const camera = await provision(CAMERA);
    expect(await auth.resolve(camera.token)).toMatchObject({ channel: 'stable' });
  });

  it('moves one board to beta without moving the fleet', async () => {
    const camera = await provision(CAMERA);
    const other = await provision(OTHER);
    await service.setChannel(product.id, camera.deviceId, 'beta');

    expect(await auth.resolve(camera.token)).toMatchObject({ channel: 'beta' });
    expect(await auth.resolve(other.token)).toMatchObject({ channel: 'stable' });
  });
});

describe('the fleet view', () => {
  it('lists boards with what they last reported', async () => {
    await provision(CAMERA);
    await provision(OTHER);
    await db
      .update(devices)
      .set({ currentVersion: '2026.08.20' })
      .where(eq(devices.hardwareId, CAMERA));

    const list = await service.list(product.id);
    expect(list).toHaveLength(2);
    expect(list.find((d) => d.hardwareId === CAMERA)?.currentVersion).toBe('2026.08.20');
  });

  it('shows no board from another Product', async () => {
    const elsewhere = await makeProduct(db, { kind: 'firmware' });
    await provision(CAMERA);

    expect(await service.list(elsewhere.id)).toHaveLength(0);
  });

  it('never returns anything a credential could be rebuilt from', async () => {
    await provision(CAMERA);
    const [row] = await service.list(product.id);

    expect(row).not.toHaveProperty('tokenHash');
    expect(JSON.stringify(row)).not.toContain('vsnk_d_');
  });
});

describe('rate limiting bookkeeping', () => {
  it('forgets the failures once a board gets in, so one typo does not lock a factory out', async () => {
    await provision(CAMERA, { provisioningKey: 'vsnk_p_' + 'c'.repeat(43) }).catch(() => undefined);
    await provision(CAMERA);

    expect(await db.select().from(loginAttempts)).toHaveLength(0);
  });
});
