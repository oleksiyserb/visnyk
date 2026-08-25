import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
  DEFAULT_ENROLLMENT_POLICY,
  RELEASE_DESCRIPTOR_SCHEMA,
  sortKey,
  versionKey,
  type Channel,
  type EnrollmentStatus,
  type ReleaseDescriptor,
  type VersionScheme,
} from '@visnyk/schemas';
import { signDescriptor } from '@visnyk/manifest';
import { issueToken } from '../auth/tokens.js';
import {
  artifacts,
  enrollments,
  installations,
  productAdmins,
  products,
  publishers,
  releases,
  sessions,
  users,
} from '../db/schema/index.js';
import type { TestDatabase } from './db.js';

const unique = () => randomBytes(6).toString('hex');
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000);

export async function makeUser(
  db: TestDatabase,
  over: Partial<typeof users.$inferInsert> = {},
): Promise<{ id: string; identifier: string }> {
  const [row] = await db
    .insert(users)
    .values({ identifier: `user-${unique()}`, ...over })
    .returning({ id: users.id, identifier: users.identifier });
  return row!;
}

export async function makeProduct(
  db: TestDatabase,
  over: Partial<typeof products.$inferInsert> = {},
): Promise<{ id: string; slug: string }> {
  const [row] = await db
    .insert(products)
    .values({
      slug: `product-${unique()}-${unique()}`,
      name: 'Test Product',
      enrollmentPolicy: DEFAULT_ENROLLMENT_POLICY,
      ...over,
    })
    .returning({ id: products.id, slug: products.slug });
  return row!;
}

export async function makeSession(
  db: TestDatabase,
  userId: string,
  over: Partial<typeof sessions.$inferInsert> = {},
): Promise<{ token: string; id: string }> {
  const issued = issueToken('session');
  const [row] = await db
    .insert(sessions)
    .values({ userId, tokenHash: issued.hash, expiresAt: inHours(12), ...over })
    .returning({ id: sessions.id });
  return { token: issued.token, id: row!.id };
}

export async function makeEnrollment(
  db: TestDatabase,
  productId: string,
  userId: string,
  over: { status?: EnrollmentStatus; channel?: Channel } = {},
): Promise<{ id: string }> {
  const [row] = await db
    .insert(enrollments)
    .values({
      productId,
      userId,
      status: over.status ?? 'approved',
      channel: over.channel ?? 'stable',
    })
    .returning({ id: enrollments.id });
  return row!;
}

export async function makeInstallation(
  db: TestDatabase,
  enrollmentId: string,
  over: Partial<typeof installations.$inferInsert> = {},
): Promise<{ token: string; id: string }> {
  const issued = issueToken('installation');
  const [row] = await db
    .insert(installations)
    .values({ enrollmentId, tokenHash: issued.hash, ...over })
    .returning({ id: installations.id });
  return { token: issued.token, id: row!.id };
}

export async function makePublisher(
  db: TestDatabase,
  productId: string,
  over: Partial<typeof publishers.$inferInsert> = {},
): Promise<{ token: string; id: string }> {
  const issued = issueToken('publisher');
  const [row] = await db
    .insert(publishers)
    .values({
      productId,
      name: `ci-${unique()}`,
      tokenHash: issued.hash,
      tokenPrefix: issued.prefix,
      ...over,
    })
    .returning({ id: publishers.id });
  return { token: issued.token, id: row!.id };
}

export async function grantProductAdmin(
  db: TestDatabase,
  productId: string,
  userId: string,
): Promise<void> {
  await db.insert(productAdmins).values({ productId, userId });
}

export interface MakeReleaseOptions {
  version: string;
  channel?: Channel;
  status?: 'draft' | 'published' | 'yanked';
  targets?: string[];
  signingSeed: string;
  productSlug: string;
  versioning?: VersionScheme;
  /** The Firmware versions this build was made against. See ADR-0018. */
  firmware?: { productSlug: string; version: string }[];
}

export async function makeRelease(
  db: TestDatabase,
  productId: string,
  options: MakeReleaseOptions,
): Promise<{ id: string; descriptor: ReleaseDescriptor }> {
  const targets = options.targets ?? ['windows-x64'];
  const versioning = options.versioning ?? 'semver';
  // The scheme lives on the Product now, so a date-numbered fixture has to say so there.
  if (versioning !== 'semver') {
    await db.update(products).set({ versioning }).where(eq(products.id, productId));
  }
  const descriptor: ReleaseDescriptor = {
    schema: RELEASE_DESCRIPTOR_SCHEMA,
    productSlug: options.productSlug,
    versioning,
    channel: options.channel ?? 'stable',
    version: options.version,
    releasedAt: new Date().toISOString(),
    artifacts: targets.map((target) => ({
      target,
      filename: `app-${target}.bin`,
      sizeBytes: 4096,
      sha256: createHash('sha256').update(`${options.version}:${target}`).digest('hex'),
    })),
    ...(options.firmware ? { firmware: options.firmware } : {}),
  };
  const signed = signDescriptor(descriptor, options.signingSeed);
  const sort = sortKey(versioning, options.version);

  const [release] = await db
    .insert(releases)
    .values({
      productId,
      version: options.version,
      versionKey: versionKey(versioning, options.version),
      channel: descriptor.channel,
      status: options.status ?? 'published',
      descriptor: signed.descriptor,
      signature: signed.signature,
      keyId: signed.keyId,
      sortMajor: sort.major,
      sortMinor: sort.minor,
      sortPatch: sort.patch,
      sortPrerelease: sort.prerelease,
      publishedAt: new Date(),
    })
    .returning({ id: releases.id });

  await db.insert(artifacts).values(
    descriptor.artifacts.map((a) => ({
      releaseId: release!.id,
      target: a.target,
      filename: a.filename,
      sizeBytes: a.sizeBytes,
      sha256: a.sha256,
      storageKey: `${productId}/${options.version}/${a.target}.bin`,
    })),
  );

  return { id: release!.id, descriptor: signed.descriptor };
}

export { inHours };
