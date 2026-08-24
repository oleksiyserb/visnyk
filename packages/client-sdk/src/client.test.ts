import { describe, expect, it } from 'vitest';
import {
  MANIFEST_SCHEMA,
  RELEASE_DESCRIPTOR_SCHEMA,
  type Manifest,
  type ReleaseDescriptor,
} from '@visnyk/schemas';
import { generateKeyPair, signCanonical, signDescriptor, signManifest } from '@visnyk/manifest';
import { VisnykClient } from './client.js';
import { memoryStorage } from './file-storage.js';
import type { StoredState } from './types.js';

const SLUG = 'atlas-desktop-abc123';
const release = generateKeyPair();
const server = generateKeyPair();

function manifest(over: Partial<Manifest> = {}): Manifest {
  const descriptor: ReleaseDescriptor = {
    schema: RELEASE_DESCRIPTOR_SCHEMA,
    productSlug: SLUG,
    versioning: 'semver',
    channel: 'stable',
    version: '1.5.0',
    releasedAt: '2026-08-01T00:00:00.000Z',
    artifacts: [
      { target: 'windows-x64', filename: 'Setup.exe', sizeBytes: 4, sha256: 'a'.repeat(64) },
    ],
  };
  const signedDescriptor = signDescriptor(descriptor, release.privateKey);

  return {
    schema: MANIFEST_SCHEMA,
    productSlug: SLUG,
    productName: 'Atlas Desktop',
    serial: 10,
    issuedAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    entitledChannels: ['stable'],
    carries: [],
    releases: [
      {
        ...signedDescriptor,
        downloads: {
          'windows-x64': {
            url: 'https://updates.example.com/d/x/artifact/1',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          },
        },
      },
    ],
    ...over,
  };
}

interface Scenario {
  state?: Partial<StoredState>;
  manifest?: Manifest;
  offline?: boolean;
}

function clientFor({ state, manifest: served, offline }: Scenario) {
  const storage = memoryStorage({
    identifier: 'ada',
    installationToken: 'vsnk_i_test',
    channel: 'stable',
    ...state,
  });

  const fetchImpl = (async () => {
    if (offline) throw new Error('offline');
    return new Response(JSON.stringify(signManifest(served ?? manifest(), server.privateKey)), {
      status: 200,
    });
  }) as unknown as typeof globalThis.fetch;

  const client = new VisnykClient({
    server: 'https://updates.example.com',
    productSlug: SLUG,
    releaseKeys: { [release.keyId]: release.publicKey },
    serverKeys: { [server.keyId]: server.publicKey },
    storage,
    target: 'windows-x64',
    currentVersion: '1.4.0',
    fetch: fetchImpl,
  });

  return { client, storage };
}

describe('checkForUpdate', () => {
  it('offers a newer release and reports what was signed', async () => {
    const { client } = clientFor({});
    const update = await client.checkForUpdate();
    expect(update).toMatchObject({ version: '1.5.0', channel: 'stable', sha256: 'a'.repeat(64) });
  });

  it('offers nothing when the installed version is already current', async () => {
    const { client } = clientFor({ manifest: manifest({ releases: [] }) });
    expect(await client.checkForUpdate()).toBeNull();
  });

  it('remembers the serial it accepted, which is what blocks a later rollback', async () => {
    const { client, storage } = clientFor({});
    await client.checkForUpdate();
    expect((await storage.read())?.lastSerial).toBe(10);
  });

  it('refuses a manifest replayed with an older serial', async () => {
    const { client } = clientFor({
      state: { lastSerial: 11 },
      manifest: manifest({ serial: 10 }),
    });
    await expect(client.checkForUpdate()).rejects.toMatchObject({ code: 'manifest.untrusted' });
  });

  it('refuses a manifest signed by anyone but the server', async () => {
    const impostor = generateKeyPair();
    const storage = memoryStorage({ identifier: 'ada', installationToken: 'vsnk_i_test' });
    const client = new VisnykClient({
      server: 'https://updates.example.com',
      productSlug: SLUG,
      releaseKeys: { [release.keyId]: release.publicKey },
      serverKeys: { [server.keyId]: server.publicKey },
      storage,
      target: 'windows-x64',
      currentVersion: '1.4.0',
      fetch: (async () =>
        new Response(JSON.stringify(signManifest(manifest(), impostor.privateKey)), {
          status: 200,
        })) as unknown as typeof globalThis.fetch,
    });
    await expect(client.checkForUpdate()).rejects.toMatchObject({ code: 'manifest.untrusted' });
  });

  it('falls back to the cached manifest when the server is unreachable', async () => {
    const cached = signManifest(manifest(), server.privateKey);
    const { client } = clientFor({ offline: true, state: { cachedManifest: cached } });
    const update = await client.checkForUpdate();
    expect(update?.version).toBe('1.5.0');
  });

  it('fails rather than trusting a cached manifest that has expired', async () => {
    const stale = signManifest(
      manifest({
        issuedAt: '2026-01-01T00:00:00.000Z',
        expiresAt: '2026-01-02T00:00:00.000Z',
      }),
      server.privateKey,
    );
    const { client } = clientFor({ offline: true, state: { cachedManifest: stale } });
    await expect(client.checkForUpdate()).rejects.toBeDefined();
  });

  it('refuses to work at all without a credential', async () => {
    const { client } = clientFor({ state: { installationToken: undefined } });
    await expect(client.checkForUpdate()).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
  });
});

describe('download', () => {
  const update = {
    version: '1.5.0',
    channel: 'stable' as const,
    sizeBytes: 4,
    sha256: '',
    downloadUrl: 'https://updates.example.com/d/x/artifact/1',
    release: manifest().releases[0]!,
  };

  const clientWithBody = (body: Uint8Array) =>
    new VisnykClient({
      server: 'https://updates.example.com',
      productSlug: SLUG,
      releaseKeys: { [release.keyId]: release.publicKey },
      storage: memoryStorage(),
      target: 'windows-x64',
      currentVersion: '1.4.0',
      fetch: (async () =>
        new Response(body, { status: 200 })) as unknown as typeof globalThis.fetch,
    });

  it('rejects bytes whose hash is not what was signed', async () => {
    const client = clientWithBody(new Uint8Array([1, 2, 3, 4]));
    await expect(client.download({ ...update, sha256: 'f'.repeat(64) })).rejects.toMatchObject({
      code: 'artifact.hash_mismatch',
    });
  });

  it('rejects a truncated download before hashing it', async () => {
    const client = clientWithBody(new Uint8Array([1, 2]));
    await expect(client.download({ ...update, sha256: 'f'.repeat(64) })).rejects.toMatchObject({
      code: 'artifact.size_mismatch',
    });
  });
});

/**
 * A build shipped today must keep working when the server starts sending a field that
 * did not exist when it was compiled -- otherwise nothing is ever really optional and
 * every addition strands the installed fleet. See ADR-0016.
 */
describe('a server that grew a field since this build shipped', () => {
  it('still verifies and offers the update', async () => {
    const future = manifest();
    (future as Record<string, unknown>).deltasAvailable = true;
    (future.releases[0]!.descriptor as Record<string, unknown>).patches = [
      { target: 'windows-x64', from: '1.4.0', sha256: 'd'.repeat(64) },
    ];
    // Re-signed by the release key, since the descriptor changed.
    future.releases[0]!.signature = signCanonical(
      future.releases[0]!.descriptor,
      release.privateKey,
    );

    const { client } = clientFor({ manifest: future });
    expect(await client.checkForUpdate()).toMatchObject({ version: '1.5.0' });
  });
});
