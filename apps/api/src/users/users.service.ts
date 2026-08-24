import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, ilike, isNull, ne, or, sql } from 'drizzle-orm';
import { ApiException } from '../common/api-exception.js';
import { decodeCursor, encodeCursor } from '../common/keyset.js';
import { DATABASE, type Database } from '../db/client.js';
import { sessions, users } from '../db/schema/index.js';

export interface UserFilter {
  q?: string | undefined;
  status?: 'active' | 'suspended' | undefined;
  serverAdmin?: 'true' | undefined;
  /** Anybody holding a role, rather than everybody with an account. */
  role?: 'any' | 'server' | 'product' | undefined;
  /** Opaque cursor from a previous page's `nextBefore`. */
  before?: string | undefined;
}

const PAGE_SIZE = 100;

const administersSomething = sql`exists (
  select 1 from "product_admins" where "product_admins"."user_id" = "users"."id"
)`;

/** Who holds something, as opposed to who merely has an account. */
function roleCondition(role: 'any' | 'server' | 'product') {
  if (role === 'server') return eq(users.isServerAdmin, true);
  if (role === 'product') return administersSomething;
  return or(eq(users.isServerAdmin, true), administersSomething);
}

@Injectable()
export class UsersService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Paginated rather than capped. The previous `.limit(200)` was applied after filtering,
   * so a search matching more than that returned a page and called it the answer.
   */
  async list(filter: UserFilter) {
    const search = filter.q?.trim();
    const cursor = decodeCursor(filter.before);
    const conditions = [
      filter.status ? eq(users.status, filter.status) : undefined,
      filter.serverAdmin ? eq(users.isServerAdmin, true) : undefined,
      filter.role ? roleCondition(filter.role) : undefined,
      search
        ? or(
            ilike(users.identifier, `%${search}%`),
            ilike(users.email, `%${search}%`),
            ilike(users.fullName, `%${search}%`),
          )
        : undefined,
      cursor
        ? sql`(${users.createdAt}, ${users.id}) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
        : undefined,
    ].filter((c) => c !== undefined);

    const rows = await this.db
      .select({
        id: users.id,
        identifier: users.identifier,
        email: users.email,
        fullName: users.fullName,
        company: users.company,
        isServerAdmin: users.isServerAdmin,
        status: users.status,
        totpEnrolled: sql<boolean>`${users.totpConfirmedAt} is not null`,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
        // The exact text Postgres holds, for a cursor that loses no precision.
        cursorAt: sql<string>`${users.createdAt}::text`,
        // Column names are written out: Drizzle renders an embedded column unqualified,
        // and inside a correlated subquery "id" then binds to the inner table, not users.
        productCount: sql<number>`(
          select count(*)::int from "enrollments" where "enrollments"."user_id" = "users"."id"
        )`,
        adminOfCount: sql<number>`(
          select count(*)::int from "product_admins" where "product_admins"."user_id" = "users"."id"
        )`,
      })
      .from(users)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      // id breaks the tie: seeding or a bulk import gives rows the same timestamp, and
      // ordering by time alone drops all but one of them at a page boundary.
      .orderBy(desc(users.createdAt), desc(users.id))
      .limit(PAGE_SIZE + 1);

    const hasMore = rows.length > PAGE_SIZE;
    const page = hasMore ? rows.slice(0, PAGE_SIZE) : rows;
    const last = page[page.length - 1];
    return {
      users: page.map(({ cursorAt, ...user }) => {
        void cursorAt;
        return user;
      }),
      nextBefore: hasMore && last ? encodeCursor(last.cursorAt, last.id) : null,
    };
  }

  /**
   * Created by an administrator rather than by the person. They still hold no credential
   * until they enrol or one is set for them -- this only opens the account.
   */
  async create(input: {
    identifier: string;
    email?: string | undefined;
    fullName?: string | undefined;
  }) {
    const [row] = await this.db
      .insert(users)
      .values({
        identifier: input.identifier.toLowerCase(),
        ...(input.email ? { email: input.email.toLowerCase() } : {}),
        ...(input.fullName ? { fullName: input.fullName } : {}),
      })
      .onConflictDoNothing()
      .returning({ id: users.id, identifier: users.identifier });
    if (!row) throw ApiException.conflict('user.exists', { identifier: input.identifier });
    return row;
  }

  /**
   * Suspending stops every credential the person holds at once — sessions, installations
   * and enrolments all check it. Their access grants stay in place for when they return.
   */
  async setStatus(actorId: string, userId: string, status: 'active' | 'suspended'): Promise<void> {
    if (actorId === userId && status === 'suspended') {
      throw ApiException.badRequest('access.forbidden', { reason: 'cannot suspend yourself' });
    }

    const [row] = await this.db
      .update(users)
      .set({ status, updatedAt: sql`now()` })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (!row) throw ApiException.notFound('product.not_found');

    if (status === 'suspended') await this.revokeSessions(userId);
  }

  async setServerAdmin(actorId: string, userId: string, isServerAdmin: boolean): Promise<void> {
    if (actorId === userId && !isServerAdmin) {
      throw ApiException.badRequest('access.forbidden', {
        reason: 'cannot remove your own server admin rights',
      });
    }

    if (!isServerAdmin) {
      // Refusing to remove the last one is what stops an instance being locked out.
      const [remaining] = await this.db
        .select({ total: count() })
        .from(users)
        .where(and(eq(users.isServerAdmin, true), ne(users.id, userId)));
      if ((remaining?.total ?? 0) === 0) {
        throw ApiException.badRequest('access.forbidden', {
          reason: 'the last server admin cannot be removed',
        });
      }
    }

    const [row] = await this.db
      .update(users)
      .set({ isServerAdmin, updatedAt: sql`now()` })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (!row) throw ApiException.notFound('product.not_found');
  }

  async revokeSessions(userId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  /** Reset a lost second factor. The person enrols again at their next sign-in. */
  async resetTotp(userId: string): Promise<void> {
    const [row] = await this.db
      .update(users)
      .set({ totpSecret: null, totpConfirmedAt: null, updatedAt: sql`now()` })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (!row) throw ApiException.notFound('product.not_found');
    await this.revokeSessions(userId);
  }
}
