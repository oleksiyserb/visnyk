import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config.js';
import { DATABASE, type Database } from '../db/client.js';
import { enrollments, productAdmins, products, users } from '../db/schema/index.js';
import { Mailer } from './mailer.js';

export interface PendingBatch {
  productId: string;
  productSlug: string;
  productName: string;
  requests: { enrollmentId: string; identifier: string; email: string | null }[];
  recipients: string[];
}

@Injectable()
export class AccessRequestsService {
  private readonly logger = new Logger('AccessRequests');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: Config,
    private readonly mailer: Mailer,
  ) {}

  /**
   * Everything still waiting that nobody has been told about, grouped by Product.
   *
   * The marker lives in the database rather than in a timer, so a restart mid-burst loses
   * nothing and a burst of registrations still becomes one message per Product.
   */
  async pending(): Promise<PendingBatch[]> {
    const rows = await this.db
      .select({
        enrollmentId: enrollments.id,
        identifier: users.identifier,
        email: users.email,
        productId: products.id,
        productSlug: products.slug,
        productName: products.name,
      })
      .from(enrollments)
      .innerJoin(users, eq(users.id, enrollments.userId))
      .innerJoin(products, eq(products.id, enrollments.productId))
      .where(and(eq(enrollments.status, 'pending'), isNull(enrollments.notifiedAt)))
      .orderBy(enrollments.createdAt);

    const byProduct = new Map<string, PendingBatch>();
    for (const row of rows) {
      const batch = byProduct.get(row.productId) ?? {
        productId: row.productId,
        productSlug: row.productSlug,
        productName: row.productName,
        requests: [],
        recipients: [],
      };
      batch.requests.push({
        enrollmentId: row.enrollmentId,
        identifier: row.identifier,
        email: row.email,
      });
      byProduct.set(row.productId, batch);
    }

    for (const batch of byProduct.values()) {
      batch.recipients = await this.recipientsFor(batch.productId);
    }
    return [...byProduct.values()];
  }

  /**
   * Product Admins first; Server Admins only when a Product has none of its own, so a
   * large instance does not send every request to the same handful of people.
   */
  private async recipientsFor(productId: string): Promise<string[]> {
    const admins = await this.db
      .select({ email: users.email })
      .from(productAdmins)
      .innerJoin(users, eq(users.id, productAdmins.userId))
      .where(
        and(
          eq(productAdmins.productId, productId),
          eq(users.status, 'active'),
          isNotNull(users.email),
        ),
      );

    if (admins.length > 0) {
      return admins.map((row) => row.email!).filter(Boolean);
    }

    const fallback = await this.db
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.isServerAdmin, true), eq(users.status, 'active'), isNotNull(users.email)));
    return fallback.map((row) => row.email!).filter(Boolean);
  }

  compose(batch: PendingBatch): { subject: string; text: string } {
    const count = batch.requests.length;
    const subject =
      count === 1
        ? `${batch.productName}: someone is waiting for access`
        : `${batch.productName}: ${count} people are waiting for access`;

    const who = batch.requests
      .map((r) => `  ${r.identifier}${r.email ? ` <${r.email}>` : ''}`)
      .join('\n');

    const text = [
      count === 1
        ? `One person has asked for access to ${batch.productName} and is waiting for a decision.`
        : `${count} people have asked for access to ${batch.productName} and are waiting for a decision.`,
      '',
      who,
      '',
      'Approve or refuse them here:',
      `${this.config.VISNYK_PUBLIC_URL}/products/${batch.productSlug}?tab=enrollments`,
      '',
      'Until somebody decides, they cannot install anything.',
    ].join('\n');

    return { subject, text };
  }

  /**
   * Sends one message per Product and marks what it covered. Requests are only marked once
   * the message is away, so a mail server that is down means a later retry rather than a
   * request nobody ever hears about.
   */
  async notify(): Promise<{ products: number; requests: number; skipped: number }> {
    if (!this.mailer.enabled) return { products: 0, requests: 0, skipped: 0 };

    let sentProducts = 0;
    let sentRequests = 0;
    let skipped = 0;

    for (const batch of await this.pending()) {
      if (batch.recipients.length === 0) {
        // Nobody to tell. Leave it unmarked: an admin with an address may appear later.
        this.logger.warn(`${batch.productName} has ${batch.requests.length} request(s) and no admin with an email`);
        skipped += batch.requests.length;
        continue;
      }

      const { subject, text } = this.compose(batch);
      const delivered = await this.mailer.send({ to: batch.recipients, subject, text });
      if (!delivered) continue;

      await this.db
        .update(enrollments)
        .set({ notifiedAt: sql`now()` })
        .where(
          inArray(
            enrollments.id,
            batch.requests.map((r) => r.enrollmentId),
          ),
        );

      sentProducts += 1;
      sentRequests += batch.requests.length;
    }

    return { products: sentProducts, requests: sentRequests, skipped };
  }
}
