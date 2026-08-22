import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../db/client.js';
import { auditLog, productAdmins, products } from '../db/schema/index.js';
import type { UserPrincipal } from '../auth/principal.js';

const PAGE_SIZE = 100;

interface Cursor {
  /** Postgres' own text, never a JS Date — see encodeCursor. */
  createdAt: string;
  id: string;
}

/**
 * `createdAt` must be what Postgres printed. timestamptz holds microseconds and
 * Date.toISOString truncates to milliseconds, which silently drops every row inside the
 * truncated microsecond at each page boundary.
 */
const encodeCursor = (createdAt: string, id: string): string =>
  Buffer.from(`${createdAt}|${id}`, 'utf8').toString('base64url');

function decodeCursor(value: string | undefined): Cursor | null {
  if (!value) return null;
  const decoded = Buffer.from(value, 'base64url').toString('utf8');
  const at = decoded.lastIndexOf('|');
  if (at <= 0) return null;
  const createdAt = decoded.slice(0, at);
  const id = decoded.slice(at + 1);
  return createdAt && id ? { createdAt, id } : null;
}

export interface AuditFilter {
  productId?: string | undefined;
  action?: string | undefined;
  actorId?: string | undefined;
  /** Opaque cursor from a previous page's `nextBefore`. */
  before?: string | undefined;
}

@Injectable()
export class AuditQueryService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * A Server Admin sees everything. A Product Admin sees only their own Products, and
   * never the entries that belong to no Product — those are server-wide events.
   */
  async list(principal: UserPrincipal, filter: AuditFilter) {
    const scope = principal.isServerAdmin
      ? undefined
      : or(
          inArray(
            auditLog.productId,
            this.db
              .select({ id: productAdmins.productId })
              .from(productAdmins)
              .where(eq(productAdmins.userId, principal.userId)),
          ),
          // Their own server-wide actions, such as elevating. Deliberately not "any entry
          // they authored": that would leak Products they do not administer.
          and(isNull(auditLog.productId), eq(auditLog.actorId, principal.userId)),
        );

    const cursor = decodeCursor(filter.before);
    const conditions = [
      scope,
      filter.productId ? eq(auditLog.productId, filter.productId) : undefined,
      filter.action ? eq(auditLog.action, filter.action) : undefined,
      filter.actorId ? eq(auditLog.actorId, filter.actorId) : undefined,
      cursor
        ? sql`(${auditLog.createdAt}, ${auditLog.id}) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
        : undefined,
    ].filter((c) => c !== undefined);

    const rows = await this.db
      .select({
        id: auditLog.id,
        actorType: auditLog.actorType,
        actorLabel: auditLog.actorLabel,
        action: auditLog.action,
        targetType: auditLog.targetType,
        targetId: auditLog.targetId,
        metadata: auditLog.metadata,
        ip: auditLog.ip,
        createdAt: auditLog.createdAt,
        // The exact text Postgres holds, for a cursor that loses no precision.
        cursorAt: sql<string>`${auditLog.createdAt}::text`,
        productSlug: products.slug,
        productName: products.name,
      })
      .from(auditLog)
      .leftJoin(products, eq(products.id, auditLog.productId))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      // id breaks the tie: several entries routinely share a timestamp, and ordering
      // by time alone silently drops all but one of them at a page boundary.
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(PAGE_SIZE + 1);

    const hasMore = rows.length > PAGE_SIZE;
    const page = hasMore ? rows.slice(0, PAGE_SIZE) : rows;
    const last = page[page.length - 1];
    return {
      entries: page.map(({ cursorAt, ...entry }) => {
        void cursorAt;
        return entry;
      }),
      nextBefore: hasMore && last ? encodeCursor(last.cursorAt, last.id) : null,
    };
  }

  /** The distinct actions actually present, so the filter offers real choices only. */
  async actions(principal: UserPrincipal): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ action: auditLog.action })
      .from(auditLog)
      .where(
        principal.isServerAdmin
          ? undefined
          : inArray(
              auditLog.productId,
              this.db
                .select({ id: productAdmins.productId })
                .from(productAdmins)
                .where(eq(productAdmins.userId, principal.userId)),
            ),
      )
      .orderBy(sql`1`);
    return rows.map((row) => row.action);
  }
}
