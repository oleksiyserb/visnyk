import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  index,
  inet,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { CollectedFields } from '@visnyk/schemas';
import { channelEnum, enrollmentStatusEnum, installationStatusEnum } from './enums.js';
import { users } from './identity.js';
import { products } from './products.js';

const now = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/**
 * Access lives here, never on the user: revoking one Product leaves the others intact.
 */
export const enrollments = pgTable(
  'enrollments',
  {
    id: uuid().primaryKey().defaultRandom(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: enrollmentStatusEnum().notNull().default('pending'),
    channel: channelEnum().notNull().default('stable'),
    collectedFields: jsonb().$type<CollectedFields>().notNull().default({}),
    /**
     * Hash of a secret the client generated locally at registration. Only the machine
     * that applied can collect the token once an admin approves — see ADR-0007.
     */
    claimSecretHash: text(),
    claimExpiresAt: timestamp({ withTimezone: true }),
    /** When this request was included in a notification. Null means still unannounced. */
    notifiedAt: timestamp({ withTimezone: true }),
    decidedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp({ withTimezone: true }),
    revocationReason: text(),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [
    uniqueIndex('enrollments_product_user_key').on(t.productId, t.userId),
    index('enrollments_pending_idx')
      .on(t.productId)
      .where(sql`${t.status} = 'pending'`),
    index('enrollments_user_id_idx').on(t.userId),
  ],
);

/**
 * One running copy. Each holds its own credential, so revoking a lost laptop does not
 * lock the person out of their other machines.
 */
export const installations = pgTable(
  'installations',
  {
    id: uuid().primaryKey().defaultRandom(),
    enrollmentId: uuid()
      .notNull()
      .references(() => enrollments.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull(),
    label: text(),
    target: text(),
    currentVersion: text(),
    /** Highest manifest serial this Installation has acknowledged. */
    lastSerial: bigint({ mode: 'number' }),
    /**
     * Server manifest key ids this build accepts. Null means a client too old to say,
     * which is why it cannot be assumed safe during a rotation — see ADR-0009.
     */
    trustedServerKeys: text().array(),
    status: installationStatusEnum().notNull().default('active'),
    lastSeenAt: timestamp({ withTimezone: true }),
    lastIp: inet(),
    createdAt: now(),
  },
  (t) => [
    uniqueIndex('installations_token_hash_key').on(t.tokenHash),
    index('installations_enrollment_id_idx').on(t.enrollmentId),
    index('installations_version_idx').on(t.currentVersion),
  ],
);

export const enrollmentsRelations = relations(enrollments, ({ one, many }) => ({
  product: one(products, { fields: [enrollments.productId], references: [products.id] }),
  user: one(users, { fields: [enrollments.userId], references: [users.id] }),
  installations: many(installations),
}));

export const installationsRelations = relations(installations, ({ one }) => ({
  enrollment: one(enrollments, {
    fields: [installations.enrollmentId],
    references: [enrollments.id],
  }),
}));
