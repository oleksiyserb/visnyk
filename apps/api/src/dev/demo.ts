import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { RELEASE_DESCRIPTOR_SCHEMA, sortKey, versionKey } from '@visnyk/schemas';
import type { Channel, ReleaseDescriptor, VersionScheme } from '@visnyk/schemas';
import { digestFile, generateKeyPair, signDescriptor } from '@visnyk/manifest';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { loadConfig } from '../config.js';
import * as schema from '../db/schema/index.js';

/**
 * Development convenience only: fills an existing Product with enough history to exercise
 * the console -- both version schemes, several targets, downloads over weeks, and enough
 * people that the filters are worth using. Safe to re-run; existing rows are left alone.
 */
const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const db = drizzle(pool, { schema, casing: 'snake_case' });

const wanted = process.argv[2];
const products = await db
  .select({ id: schema.products.id, slug: schema.products.slug, name: schema.products.name })
  .from(schema.products);

const product = wanted ? products.find((p) => p.slug === wanted) : products[0];
if (!product) {
  const have = products.map((p) => p.slug).join(', ');
  process.stderr.write(`no such product: ${wanted ?? '(none seeded)'}\nhave: ${have}\n`);
  process.exit(1);
}

const signing = generateKeyPair();
await db.insert(schema.productSigningKeys).values({
  productId: product.id,
  keyId: signing.keyId,
  publicKey: signing.publicKey,
  label: 'demo key',
});

interface Plan {
  component: string;
  label: string;
  versioning: VersionScheme;
  targets: string[];
  filename: (version: string, target: string) => string;
  releases: [version: string, channel: Channel][];
}

const plans: Plan[] = [
  {
    component: 'desktop',
    label: 'Desktop application',
    versioning: 'semver',
    targets: ['windows-x64', 'linux-x64', 'macos-arm64'],
    filename: (_version, target) =>
      target === 'windows-x64' ? 'AtlasSetup.exe' : `atlas-${target}.tar.gz`,
    releases: [
      ['2.2.0', 'stable'],
      ['2.3.0', 'stable'],
      ['2.4.0-rc.1', 'beta'],
    ],
  },
  {
    component: 'esp32',
    label: 'Sensor board firmware',
    versioning: 'date',
    targets: ['esp32', 'esp32-s3'],
    filename: (version, target) => `sensor-${target}-${version}.bin`,
    releases: [
      ['2026.07.14', 'stable'],
      ['2026.08.19', 'stable'],
      ['2026.08.19.2', 'stable'],
      ['2026.08.21', 'beta'],
    ],
  },
  {
    component: 'stm32',
    label: 'Motor controller firmware',
    versioning: 'date',
    targets: ['stm32f4'],
    filename: (version) => `motor-${version}.bin`,
    releases: [
      ['2026-06-30', 'stable'],
      ['2026-08-18', 'stable'],
    ],
  },
];

const dayString = (daysBack: number): string =>
  new Date(Date.now() - daysBack * 86_400_000).toISOString().slice(0, 10);

const publishedBuilds: { version: string; target: string }[] = [];
let releasesAdded = 0;

for (const plan of plans) {
  const [component] = await db
    .insert(schema.components)
    .values({
      productId: product.id,
      name: plan.component,
      label: plan.label,
      versioning: plan.versioning,
    })
    .onConflictDoUpdate({
      target: [schema.components.productId, schema.components.name],
      set: { label: plan.label },
    })
    .returning({ id: schema.components.id });

  for (const [index, [version, channel]] of plan.releases.entries()) {
    const key = versionKey(plan.versioning, version);
    const existing = await db
      .select({ id: schema.releases.id })
      .from(schema.releases)
      .where(
        and(eq(schema.releases.componentId, component!.id), eq(schema.releases.versionKey, key)),
      )
      .limit(1);
    if (existing.length > 0) continue;

    const artifacts: ReleaseDescriptor['artifacts'] = [];
    const stored: { target: string; storageKey: string; filename: string }[] = [];

    for (const target of plan.targets) {
      const storageKey = `${product.id}/${plan.component}/${key}/${target}.bin`;
      const path = join(config.VISNYK_STORAGE_DIR, storageKey);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, randomBytes(48 * 1024));
      const { sha256, sizeBytes } = await digestFile(path);
      const filename = plan.filename(version, target);
      artifacts.push({ target, filename, sizeBytes, sha256 });
      stored.push({ target, storageKey, filename });
    }

    // Oldest release first, so the download history below has room to taper.
    const ageDays = (plan.releases.length - index) * 12;
    const releasedAt = new Date(Date.now() - ageDays * 86_400_000);

    const descriptor: ReleaseDescriptor = {
      schema: RELEASE_DESCRIPTOR_SCHEMA,
      productSlug: product.slug,
      component: plan.component,
      versioning: plan.versioning,
      channel,
      version,
      releasedAt: releasedAt.toISOString(),
      notes: `Demo ${channel} build of ${plan.component}.`,
      artifacts,
    };
    const signed = signDescriptor(descriptor, signing.privateKey);
    const order = sortKey(plan.versioning, version);
    const prerelease = plan.versioning === 'semver' ? (version.split('-')[1] ?? '') : '';

    const [release] = await db
      .insert(schema.releases)
      .values({
        productId: product.id,
        componentId: component!.id,
        version,
        versionKey: key,
        channel,
        status: 'published',
        descriptor: signed.descriptor,
        signature: signed.signature,
        keyId: signed.keyId,
        sortMajor: order.major,
        sortMinor: order.minor,
        sortPatch: order.patch,
        sortBuild: order.build,
        sortPrerelease: prerelease,
        publishedAt: releasedAt,
      })
      .returning({ id: schema.releases.id });
    releasesAdded += 1;

    for (const [artifactIndex, entry] of stored.entries()) {
      const artifact = artifacts[artifactIndex]!;
      const [row] = await db
        .insert(schema.artifacts)
        .values({
          releaseId: release!.id,
          target: entry.target,
          filename: entry.filename,
          sizeBytes: artifact.sizeBytes,
          sha256: artifact.sha256,
          storageKey: entry.storageKey,
        })
        .returning({ id: schema.artifacts.id });

      // Interest decays as the next build lands, which is the shape the chart should show.
      let total = 0;
      const history: { artifactId: string; day: string; count: number }[] = [];
      for (let back = Math.min(ageDays, 60); back >= 0; back -= 1) {
        const freshness = Math.max(0, 1 - (ageDays - back) / Math.max(ageDays, 1));
        const weight = artifactIndex === 0 ? 2 : 1;
        const count = Math.round((4 + Math.random() * 30) * freshness * weight);
        if (count === 0) continue;
        history.push({ artifactId: row!.id, day: dayString(back), count });
        total += count;
      }
      if (history.length > 0) {
        await db.insert(schema.artifactDownloadsDaily).values(history).onConflictDoNothing();
        await db
          .update(schema.artifacts)
          .set({ downloadCount: total })
          .where(eq(schema.artifacts.id, row!.id));
      }
      if (channel === 'stable') publishedBuilds.push({ version, target: entry.target });
    }
  }
}

const people = [
  ['dana.k', 'Dana Kovalenko', 'Halo Robotics'],
  ['m.petrov', 'Mykhailo Petrov', 'Halo Robotics'],
  ['s.novak', 'Sara Novak', 'Novak Instruments'],
  ['jj.lind', 'Johan Lindqvist', 'Nordwerk AB'],
  ['a.ivanic', 'Ana Ivanic', 'Delta Sensors'],
  ['t.mueller', 'Thomas Mueller', 'Delta Sensors'],
  ['o.bondar', 'Olena Bondar', 'Halo Robotics'],
  ['r.singh', 'Ravi Singh', 'Meridian Labs'],
  ['k.jansen', 'Kim Jansen', 'Meridian Labs'],
  ['p.rossi', 'Paolo Rossi', 'Rossi Automazione'],
  ['n.horvat', 'Nikola Horvat', 'Adriatic Marine'],
  ['e.dubois', 'Elise Dubois', 'Atelier Voltage'],
  ['y.tkachuk', 'Yuriy Tkachuk', 'Halo Robotics'],
  ['b.novotny', 'Barbora Novotna', 'Vltava Systems'],
  ['g.papas', 'Georgios Papas', 'Aegean Controls'],
] as const;

const statuses = ['approved', 'approved', 'approved', 'pending', 'suspended', 'revoked'] as const;
let peopleAdded = 0;
let adminsAdded = 0;

for (const [index, [identifier, fullName, company]] of people.entries()) {
  const domain = company.toLowerCase().replace(/[^a-z]+/g, '');
  const [user] = await db
    .insert(schema.users)
    .values({ identifier, fullName, company, email: `${identifier}@${domain}.example` })
    .onConflictDoNothing()
    .returning({ id: schema.users.id });
  if (!user) continue;
  peopleAdded += 1;

  const status = statuses[index % statuses.length]!;
  const [enrollment] = await db
    .insert(schema.enrollments)
    .values({
      productId: product.id,
      userId: user.id,
      status,
      channel: index % 4 === 0 ? 'beta' : 'stable',
      collectedFields: { email: `${identifier}@${domain}.example`, company },
      decidedAt: status === 'pending' ? null : new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: schema.enrollments.id });

  if (enrollment && status === 'approved' && publishedBuilds.length > 0) {
    const build = publishedBuilds[index % publishedBuilds.length]!;
    await db.insert(schema.installations).values({
      enrollmentId: enrollment.id,
      tokenHash: randomBytes(32).toString('hex'),
      label: `${fullName.split(' ')[0]}-workstation`,
      target: build.target,
      currentVersion: build.version,
      lastSeenAt: new Date(Date.now() - index * 7 * 3_600_000),
    });
  }

  if (index % 3 === 0) {
    await db
      .insert(schema.productAdmins)
      .values({ productId: product.id, userId: user.id })
      .onConflictDoNothing();
    adminsAdded += 1;
  }
}

const [totals] = await db
  .select({ downloads: sql<number>`coalesce(sum(count), 0)::int` })
  .from(schema.artifactDownloadsDaily);

process.stdout.write(
  [
    `product: ${product.name} (${product.slug})`,
    `releases added: ${releasesAdded}`,
    `people added: ${peopleAdded} (${adminsAdded} of them product admins)`,
    `downloads recorded: ${totals?.downloads ?? 0}`,
    `release public key: ${signing.publicKey}`,
    '',
  ].join('\n'),
);

await pool.end();
