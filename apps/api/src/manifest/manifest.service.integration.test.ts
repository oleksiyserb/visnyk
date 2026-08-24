import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair, pickUpdate, verifySignedManifest } from '@visnyk/manifest';
import type { Config } from '../config.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct, makeRelease } from '../test/factories.js';
import { verifyDownload } from '../storage/download-url.js';
import { ManifestService } from './manifest.service.js';

const ci = generateKeyPair();
const server = generateKeyPair();

const SECRET = 'test-secret-key-at-least-thirty-two-chars';

const config = {
  VISNYK_PUBLIC_URL: 'https://updates.example.com',
  VISNYK_MANIFEST_KEY: server.privateKey,
  VISNYK_SECRET_KEY: SECRET,
  VISNYK_DOWNLOAD_TTL_SECONDS: 300,
} as Config;

let db: TestDatabase;
let manifests: ManifestService;

beforeAll(async () => {
  db = await testDb();
  manifests = new ManifestService(db, config);
});
afterAll(closeTestDb);
beforeEach(resetTestDb);

const anchors = {
  releaseKeys: { [ci.keyId]: ci.publicKey },
  serverKeys: { [server.keyId]: server.publicKey },
};

describe('ManifestService.build', () => {
  it('produces a manifest that survives the full client verification chain', async () => {
    const product = await makeProduct(db, { name: 'Atlas Desktop' });
    await makeRelease(db, product.id, {
      productSlug: product.slug,
      version: '1.4.2',
      signingSeed: ci.privateKey,
      targets: ['windows-x64', 'linux-x64'],
    });

    const signed = await manifests.build({
      productId: product.id,
      channel: 'stable',
      subjectId: 'installation-1',
    });
    expect(signed).not.toBeNull();

    const verified = verifySignedManifest(signed!, anchors);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;

    expect(verified.value.manifest.productName).toBe('Atlas Desktop');
    expect(verified.value.manifest.releases).toHaveLength(1);
    expect(Object.keys(verified.value.manifest.releases[0]!.downloads).sort()).toEqual([
      'linux-x64',
      'windows-x64',
    ]);
  });

  it('is rejected by a client pinning a different release key', async () => {
    const product = await makeProduct(db);
    await makeRelease(db, product.id, {
      productSlug: product.slug,
      version: '1.0.0',
      signingSeed: generateKeyPair().privateKey,
    });

    const signed = await manifests.build({
      productId: product.id,
      channel: 'stable',
      subjectId: 's',
    });
    const verified = verifySignedManifest(signed!, anchors);

    // Unknown key: skipped rather than fatal, so a rotation in progress is survivable.
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.value.manifest.releases).toHaveLength(0);
      expect(verified.value.skipped).toHaveLength(1);
    }
  });

  it('never shows beta to a stable subscriber', async () => {
    const product = await makeProduct(db);
    const common = { productSlug: product.slug, signingSeed: ci.privateKey };
    await makeRelease(db, product.id, { ...common, version: '1.4.2', channel: 'stable' });
    await makeRelease(db, product.id, { ...common, version: '1.5.0', channel: 'beta' });

    const stable = await manifests.build({
      productId: product.id,
      channel: 'stable',
      subjectId: 's',
    });
    const versions = stable!.manifest.releases.map((r) => r.descriptor.version);
    expect(versions).toEqual(['1.4.2']);
  });

  it('offers a beta subscriber both channels, newest first', async () => {
    const product = await makeProduct(db);
    const common = { productSlug: product.slug, signingSeed: ci.privateKey };
    await makeRelease(db, product.id, { ...common, version: '1.4.2', channel: 'stable' });
    await makeRelease(db, product.id, { ...common, version: '1.5.0', channel: 'beta' });

    const signed = await manifests.build({
      productId: product.id,
      channel: 'beta',
      subjectId: 's',
    });
    const verified = verifySignedManifest(signed!, anchors);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;

    const chosen = pickUpdate(verified.value.manifest, {
      productSlug: product.slug,
      currentVersion: '1.4.0',
      target: 'windows-x64',
      subscribedChannel: 'beta',
    });
    expect(chosen?.descriptor.version).toBe('1.5.0');
  });

  it.each(['draft', 'yanked'] as const)('excludes a %s release', async (status) => {
    const product = await makeProduct(db);
    const common = { productSlug: product.slug, signingSeed: ci.privateKey };
    await makeRelease(db, product.id, { ...common, version: '1.0.0' });
    await makeRelease(db, product.id, { ...common, version: '2.0.0', status });

    const signed = await manifests.build({
      productId: product.id,
      channel: 'stable',
      subjectId: 's',
    });
    expect(signed!.manifest.releases.map((r) => r.descriptor.version)).toEqual(['1.0.0']);
  });

  it('reaches back past a release that lacks the requested target', async () => {
    const product = await makeProduct(db);
    const common = { productSlug: product.slug, signingSeed: ci.privateKey };
    await makeRelease(db, product.id, { ...common, version: '1.0.0', targets: ['esp32'] });
    await makeRelease(db, product.id, { ...common, version: '1.1.0', targets: ['windows-x64'] });

    const signed = await manifests.build({
      productId: product.id,
      channel: 'stable',
      subjectId: 's',
    });
    const verified = verifySignedManifest(signed!, anchors);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;

    expect(
      pickUpdate(verified.value.manifest, {
        productSlug: product.slug,
        currentVersion: '0.9.0',
        target: 'esp32',
        subscribedChannel: 'stable',
      })?.descriptor.version,
    ).toBe('1.0.0');
  });

  it('binds every download URL to the requesting subject', async () => {
    const product = await makeProduct(db);
    await makeRelease(db, product.id, {
      productSlug: product.slug,
      version: '1.0.0',
      signingSeed: ci.privateKey,
    });

    const signed = await manifests.build({
      productId: product.id,
      channel: 'stable',
      subjectId: 'installation-alpha',
    });
    const url = new URL(signed!.manifest.releases[0]!.downloads['windows-x64']!.url);
    const artifactId = url.pathname.split('/').pop()!;
    const grant = {
      artifactId,
      subjectId: url.searchParams.get('sub')!,
      expiresAt: Number(url.searchParams.get('exp')),
    };
    const signature = url.searchParams.get('sig')!;

    expect(grant.subjectId).toBe('installation-alpha');
    // Download links are signed with the internal secret, not the manifest key.
    expect(verifyDownload(grant, signature, SECRET).ok).toBe(true);
    expect(verifyDownload({ ...grant, subjectId: 'installation-beta' }, signature, SECRET).ok).toBe(
      false,
    );
  });

  it('returns null for a Product that does not exist', async () => {
    const missing = await manifests.build({
      productId: '00000000-0000-0000-0000-000000000000',
      channel: 'stable',
      subjectId: 's',
    });
    expect(missing).toBeNull();
  });
});
