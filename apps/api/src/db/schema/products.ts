import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { EnrollmentPolicy } from '@visnyk/schemas';
import { audienceEnum } from './enums.js';
import { users } from './identity.js';

const now = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const products = pgTable(
  'products',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Unguessable, so Products cannot be enumerated. It authorises nothing on its own. */
    slug: text().notNull(),
    name: text().notNull(),
    description: text(),
    audience: audienceEnum().notNull().default('internal'),
    enrollmentPolicy: jsonb().$type<EnrollmentPolicy>().notNull(),
    /** Monotonic; bumped whenever the served set of Releases changes. See ADR-0002. */
    manifestSerial: bigint({ mode: 'number' }).notNull().default(0),
    archivedAt: timestamp({ withTimezone: true }),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [uniqueIndex('products_slug_key').on(t.slug)],
);

export const productAdmins = pgTable(
  'product_admins',
  {
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    grantedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: now(),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.userId] }),
    index('product_admins_user_id_idx').on(t.userId),
  ],
);

/**
 * Public halves of the release signing keys. Several may be active at once so a key can
 * be rotated without a flag day; the private halves live only in CI.
 */
export const productSigningKeys = pgTable(
  'product_signing_keys',
  {
    id: uuid().primaryKey().defaultRandom(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    keyId: text().notNull(),
    publicKey: text().notNull(),
    label: text(),
    addedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    retiredAt: timestamp({ withTimezone: true }),
    createdAt: now(),
  },
  (t) => [
    uniqueIndex('product_signing_keys_product_key').on(t.productId, t.keyId),
    index('product_signing_keys_active_idx')
      .on(t.productId)
      .where(sql`${t.retiredAt} is null`),
  ],
);

export const publishers = pgTable(
  'publishers',
  {
    id: uuid().primaryKey().defaultRandom(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    tokenHash: text().notNull(),
    /** Shown in the admin UI so a credential can be recognised without revealing it. */
    tokenPrefix: text().notNull(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    lastUsedAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: now(),
  },
  (t) => [
    uniqueIndex('publishers_token_hash_key').on(t.tokenHash),
    index('publishers_product_id_idx').on(t.productId),
  ],
);

export const productsRelations = relations(products, ({ many }) => ({
  admins: many(productAdmins),
  signingKeys: many(productSigningKeys),
  publishers: many(publishers),
}));

export const productAdminsRelations = relations(productAdmins, ({ one }) => ({
  product: one(products, { fields: [productAdmins.productId], references: [products.id] }),
  user: one(users, { fields: [productAdmins.userId], references: [users.id] }),
}));

export const productSigningKeysRelations = relations(productSigningKeys, ({ one }) => ({
  product: one(products, { fields: [productSigningKeys.productId], references: [products.id] }),
}));

export const publishersRelations = relations(publishers, ({ one }) => ({
  product: one(products, { fields: [publishers.productId], references: [products.id] }),
}));
