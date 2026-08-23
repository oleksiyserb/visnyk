import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { ReleaseDescriptor } from '@visnyk/schemas';
import { channelEnum, releaseStatusEnum, uploadStatusEnum, versionSchemeEnum } from './enums.js';
import { users } from './identity.js';
import { products, publishers } from './products.js';

const now = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/**
 * A separately versioned thing inside a Product. A Product with one Component behaves as
 * it did before Components existed. See ADR-0011.
 */
export const components = pgTable(
  'components',
  {
    id: uuid().primaryKey().defaultRandom(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    label: text(),
    /** How this Component's versions are written and ordered. See ADR-0012. */
    versioning: versionSchemeEnum().notNull().default('semver'),
    createdAt: now(),
  },
  (t) => [uniqueIndex('components_product_name_key').on(t.productId, t.name)],
);

export const componentsRelations = relations(components, ({ one, many }) => ({
  product: one(products, { fields: [components.productId], references: [products.id] }),
  releases: many(releases),
}));

export const releases = pgTable(
  'releases',
  {
    id: uuid().primaryKey().defaultRandom(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    componentId: uuid()
      .notNull()
      .references(() => components.id, { onDelete: 'cascade' }),
    version: text().notNull(),
    /**
     * One spelling per build, so `2026.08.23` and `2026-08-23` collide as the duplicate
     * they are. The server cannot normalise `version` itself -- CI signed those bytes.
     */
    versionKey: text().notNull(),
    channel: channelEnum().notNull(),
    status: releaseStatusEnum().notNull().default('draft'),
    /** Stored verbatim: the bytes the signature covers must survive a round trip. */
    descriptor: jsonb().$type<ReleaseDescriptor>().notNull(),
    signature: text().notNull(),
    keyId: text().notNull(),
    /** Denormalised from the descriptor so ordering happens in SQL, not in Node. */
    sortMajor: integer().notNull(),
    sortMinor: integer().notNull(),
    sortPatch: integer().notNull(),
    /** The build within a day for the date scheme; always 0 for semver. */
    sortBuild: integer().notNull().default(0),
    /** Empty string sorts after any prerelease tag, matching semver precedence. */
    sortPrerelease: text().notNull().default(''),
    publishedAt: timestamp({ withTimezone: true }),
    publishedByUser: uuid().references(() => users.id, { onDelete: 'set null' }),
    publishedByPublisher: uuid().references(() => publishers.id, { onDelete: 'set null' }),
    yankedAt: timestamp({ withTimezone: true }),
    yankReason: text(),
    createdAt: now(),
  },
  (t) => [
    uniqueIndex('releases_component_version_key').on(t.componentId, t.versionKey),
    index('releases_published_idx')
      .on(t.componentId, t.channel, t.sortMajor, t.sortMinor, t.sortPatch, t.sortBuild)
      .where(sql`${t.status} = 'published'`),
  ],
);

export const artifacts = pgTable(
  'artifacts',
  {
    id: uuid().primaryKey().defaultRandom(),
    releaseId: uuid()
      .notNull()
      .references(() => releases.id, { onDelete: 'cascade' }),
    target: text().notNull(),
    filename: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    sha256: text().notNull(),
    /** Path inside the StorageDriver, never exposed to clients. See ADR-0003. */
    storageKey: text().notNull(),
    contentType: text().notNull().default('application/octet-stream'),
    downloadCount: bigint({ mode: 'number' }).notNull().default(0),
    createdAt: now(),
  },
  (t) => [
    uniqueIndex('artifacts_release_target_key').on(t.releaseId, t.target),
    index('artifacts_sha256_idx').on(t.sha256),
  ],
);

/** Resumable uploads: a 2 GB installer must survive a dropped connection. */
export const uploadSessions = pgTable(
  'upload_sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    target: text().notNull(),
    filename: text().notNull(),
    declaredSize: bigint({ mode: 'number' }).notNull(),
    declaredSha256: text().notNull(),
    receivedBytes: bigint({ mode: 'number' }).notNull().default(0),
    storageKey: text().notNull(),
    status: uploadStatusEnum().notNull().default('open'),
    createdByUser: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdByPublisher: uuid().references(() => publishers.id, { onDelete: 'set null' }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: now(),
  },
  (t) => [index('upload_sessions_product_idx').on(t.productId, t.status)],
);

export const releasesRelations = relations(releases, ({ one, many }) => ({
  product: one(products, { fields: [releases.productId], references: [products.id] }),
  component: one(components, { fields: [releases.componentId], references: [components.id] }),
  artifacts: many(artifacts),
}));

export const artifactsRelations = relations(artifacts, ({ one }) => ({
  release: one(releases, { fields: [artifacts.releaseId], references: [releases.id] }),
}));

/**
 * A daily rollup rather than one row per download. It answers every question the console
 * asks, and unlike an event log it is bounded by artifacts times days, so it needs no
 * retention policy and no cleanup job anybody has to remember.
 */
export const artifactDownloadsDaily = pgTable(
  'artifact_downloads_daily',
  {
    artifactId: uuid()
      .notNull()
      .references(() => artifacts.id, { onDelete: 'cascade' }),
    day: date({ mode: 'string' }).notNull(),
    count: bigint({ mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.artifactId, t.day] }), index('downloads_day_idx').on(t.day)],
);
