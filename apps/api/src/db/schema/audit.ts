import { index, inet, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { actorTypeEnum } from './enums.js';
import { products } from './products.js';

/**
 * Append-only. No update or delete path exists in application code, and the migration
 * grants the application role INSERT and SELECT only.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid().primaryKey().defaultRandom(),
    actorType: actorTypeEnum().notNull(),
    actorId: uuid(),
    /** Who the actor was at the time, kept readable after the account is deleted. */
    actorLabel: text(),
    productId: uuid().references(() => products.id, { onDelete: 'set null' }),
    action: text().notNull(),
    targetType: text(),
    targetId: text(),
    metadata: jsonb().$type<Record<string, unknown>>(),
    ip: inet(),
    requestId: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_product_created_idx').on(t.productId, t.createdAt),
    index('audit_log_actor_idx').on(t.actorType, t.actorId),
    index('audit_log_action_idx').on(t.action),
  ],
);
