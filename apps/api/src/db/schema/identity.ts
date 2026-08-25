import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  inet,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { userStatusEnum } from './enums.js';

const now = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/**
 * One row per person, whatever roles they hold. A Server Admin who also receives a
 * Product's updates is one account, not two.
 */
export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** The login. Lowercased on write so uniqueness is case-insensitive. */
    identifier: text().notNull(),
    email: text(),
    fullName: text(),
    company: text(),
    phone: text(),
    passwordHash: text(),
    totpSecret: text(),
    /** A replacement being set up. The current one keeps working until this is confirmed. */
    pendingTotpSecret: text(),
    /**
     * The last TOTP step this account spent. A code stays arithmetically valid for up to
     * ninety seconds, so without this the same six digits are accepted twice.
     */
    lastTotpStep: bigint({ mode: 'number' }),
    totpConfirmedAt: timestamp({ withTimezone: true }),
    isServerAdmin: boolean().notNull().default(false),
    status: userStatusEnum().notNull().default('active'),
    lastLoginAt: timestamp({ withTimezone: true }),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [
    uniqueIndex('users_identifier_key').on(sql`lower(${t.identifier})`),
    uniqueIndex('users_email_key')
      .on(sql`lower(${t.email})`)
      .where(sql`${t.email} is not null`),
  ],
);

/**
 * Tokens are 256-bit random, so a plain SHA-256 is the right hash here: there is no
 * low-entropy secret for an attacker to grind, and lookups happen on every request.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull(),
    /** Admin sessions re-authenticate for destructive actions — see ADR-0006. */
    elevatedUntil: timestamp({ withTimezone: true }),
    userAgent: text(),
    ip: inet(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastUsedAt: now(),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: now(),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_key').on(t.tokenHash),
    index('sessions_user_id_idx').on(t.userId),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

/**
 * Failed sign-in attempts, keyed by identifier and IP. In the database rather than in
 * memory so a restart does not hand an attacker a fresh set of attempts: a deploy applying
 * a security fix would otherwise clear the counters guarding the window it closes.
 */
export const loginAttempts = pgTable(
  'login_attempts',
  {
    key: text().primaryKey(),
    count: integer().notNull().default(0),
    blockedUntil: timestamp({ withTimezone: true }),
    lastSeenAt: now(),
  },
  (t) => [index('login_attempts_last_seen_idx').on(t.lastSeenAt)],
);
