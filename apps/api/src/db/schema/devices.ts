import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  inet,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { channelEnum, deviceStatusEnum } from './enums.js';
import { products } from './products.js';

const now = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/**
 * The shared key an unprovisioned board carries in its firmware image. It buys one thing
 * once — a credential of the board's own — and is rotatable for the day it leaks.
 * See ADR-0017.
 */
export const deviceProvisioningKeys = pgTable(
  'device_provisioning_keys',
  {
    id: uuid().primaryKey().defaultRandom(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    keyHash: text().notNull(),
    /** Safe to show: identifies a key in a list without revealing it. */
    prefix: text().notNull(),
    label: text().notNull(),
    lastUsedAt: timestamp({ withTimezone: true }),
    retiredAt: timestamp({ withTimezone: true }),
    createdBy: uuid(),
    createdAt: now(),
  },
  (t) => [
    uniqueIndex('device_provisioning_keys_hash_key').on(t.keyHash),
    index('device_provisioning_keys_product_id_idx').on(t.productId),
  ],
);

/**
 * One board. `hardwareId` is what the part was born with — an ESP32 eFuse MAC, an STM32
 * UID — so a Device survives a reflash without anything being written at manufacture.
 * It identifies and does not authenticate; the credential below does that.
 */
export const devices = pgTable(
  'devices',
  {
    id: uuid().primaryKey().defaultRandom(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    hardwareId: text().notNull(),
    tokenHash: text().notNull(),
    tokenPrefix: text().notNull(),
    label: text(),
    target: text(),
    currentVersion: text(),
    /** Highest manifest serial this Device has acknowledged. */
    lastSerial: bigint({ mode: 'number' }),
    trustedServerKeys: text().array(),
    channel: channelEnum().notNull().default('stable'),
    status: deviceStatusEnum().notNull().default('active'),
    /**
     * A claimed hardware id provisions once, or anyone holding the shared key could knock
     * a working board offline by claiming its id. An administrator opens this for a board
     * that has genuinely been reflashed.
     */
    reprovisionAllowed: boolean().notNull().default(false),
    /** Refused attempts on this id: a board that needs unlocking, or somebody trying it. */
    refusedProvisions: bigint({ mode: 'number' }).notNull().default(0),
    provisionedAt: now(),
    lastSeenAt: timestamp({ withTimezone: true }),
    lastIp: inet(),
    createdAt: now(),
  },
  (t) => [
    uniqueIndex('devices_product_hardware_key').on(t.productId, t.hardwareId),
    uniqueIndex('devices_token_hash_key').on(t.tokenHash),
    index('devices_product_id_idx').on(t.productId),
    index('devices_version_idx').on(t.currentVersion),
  ],
);

export const devicesRelations = relations(devices, ({ one }) => ({
  product: one(products, { fields: [devices.productId], references: [products.id] }),
}));

export const deviceProvisioningKeysRelations = relations(deviceProvisioningKeys, ({ one }) => ({
  product: one(products, {
    fields: [deviceProvisioningKeys.productId],
    references: [products.id],
  }),
}));
