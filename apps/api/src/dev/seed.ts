import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DEFAULT_ENROLLMENT_POLICY, RELEASE_DESCRIPTOR_SCHEMA, parseVersion } from '@visnyk/schemas';
import type { ReleaseDescriptor } from '@visnyk/schemas';
import { digestFile, generateKeyPair, signDescriptor } from '@visnyk/manifest';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { issueToken } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import * as schema from '../db/schema/index.js';

/** Development convenience only: fabricates one Product with a signed Release. */
const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const db = drizzle(pool, { schema, casing: 'snake_case' });

const slug = `atlas-desktop-${randomBytes(4).toString('hex')}`;
const ci = generateKeyPair();

const [admin] = await db
  .insert(schema.users)
  .values({ identifier: `admin-${randomBytes(3).toString('hex')}`, isServerAdmin: true })
  .returning({ id: schema.users.id, identifier: schema.users.identifier });

const [product] = await db
  .insert(schema.products)
  .values({
    slug,
    name: 'Atlas Desktop',
    audience: 'internal',
    enrollmentPolicy: DEFAULT_ENROLLMENT_POLICY,
    manifestSerial: 1,
  })
  .returning({ id: schema.products.id });

const [component] = await db
  .insert(schema.components)
  .values({ productId: product!.id, name: 'desktop', label: 'Desktop application' })
  .returning({ id: schema.components.id });

await db.insert(schema.productSigningKeys).values({
  productId: product!.id,
  keyId: ci.keyId,
  publicKey: ci.publicKey,
  label: 'seed key',
});

const [enrollment] = await db
  .insert(schema.enrollments)
  .values({ productId: product!.id, userId: admin!.id, status: 'approved', channel: 'beta' })
  .returning({ id: schema.enrollments.id });

const installationToken = issueToken('installation');
await db.insert(schema.installations).values({
  enrollmentId: enrollment!.id,
  tokenHash: installationToken.hash,
  label: 'seed machine',
});

for (const [version, channel] of [
  ['1.4.2', 'stable'],
  ['1.5.0-rc.1', 'beta'],
] as const) {
  const storageKey = `${product!.id}/${version}/windows-x64.bin`;
  const path = join(config.VISNYK_STORAGE_DIR, storageKey);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, randomBytes(64 * 1024));
  const { sha256, sizeBytes } = await digestFile(path);

  const descriptor: ReleaseDescriptor = {
    schema: RELEASE_DESCRIPTOR_SCHEMA,
    productSlug: slug,
    component: 'desktop',
    versioning: 'semver',
    channel,
    version,
    releasedAt: new Date().toISOString(),
    notes: `Seeded ${channel} build.`,
    artifacts: [{ target: 'windows-x64', filename: 'AtlasSetup.exe', sizeBytes, sha256 }],
  };
  const signed = signDescriptor(descriptor, ci.privateKey);
  const parsed = parseVersion(version);

  const [release] = await db
    .insert(schema.releases)
    .values({
      productId: product!.id,
      componentId: component!.id,
      version,
      versionKey: version,
      channel,
      status: 'published',
      descriptor: signed.descriptor,
      signature: signed.signature,
      keyId: signed.keyId,
      sortMajor: parsed.major,
      sortMinor: parsed.minor,
      sortPatch: parsed.patch,
      sortPrerelease: parsed.prerelease.join('.'),
      publishedAt: new Date(),
    })
    .returning({ id: schema.releases.id });

  await db.insert(schema.artifacts).values({
    releaseId: release!.id,
    target: 'windows-x64',
    filename: 'AtlasSetup.exe',
    sizeBytes,
    sha256,
    storageKey,
  });
}

process.stdout.write(
  [
    `PRODUCT_SLUG=${slug}`,
    `INSTALLATION_TOKEN=${installationToken.token}`,
    `RELEASE_PUBLIC_KEY=${ci.publicKey}`,
    `RELEASE_KEY_ID=${ci.keyId}`,
    '',
  ].join('\n'),
);

await pool.end();
