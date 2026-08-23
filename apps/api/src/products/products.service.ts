import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, getTableColumns, isNull, sql } from 'drizzle-orm';
import {
  DEFAULT_ENROLLMENT_POLICY,
  EnrollmentPolicy,
  type Audience,
  type EnrollmentPolicy as Policy,
} from '@visnyk/schemas';
import { keyIdOf, publicKeyOf } from '@visnyk/manifest';
import { issueToken } from '../auth/tokens.js';
import { ApiException } from '../common/api-exception.js';
import { DATABASE, type Database } from '../db/client.js';
import {
  components,
  productAdmins,
  productSigningKeys,
  products,
  publishers,
  users,
} from '../db/schema/index.js';

const SLUG_ENTROPY_BYTES = 6;

/** Name-derived but unguessable: the readable half aids operators, the suffix hides it. */
export function buildSlug(name: string): string {
  const readable = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const suffix = randomBytes(SLUG_ENTROPY_BYTES).toString('hex');
  return readable.length >= 3 ? `${readable}-${suffix}` : `product-${suffix}`;
}

export interface CreateProductInput {
  name: string;
  description?: string | undefined;
  audience: Audience;
  enrollmentPolicy?: Policy | undefined;
}

@Injectable()
export class ProductsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * A Product is created with one Component, because publishing needs one and a Product
   * that cannot be published to is not a Product. A single-Component Product behaves as
   * if Components did not exist, which is the point of ADR-0011.
   */
  async create(input: CreateProductInput) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(products)
        .values({
          slug: buildSlug(input.name),
          name: input.name,
          ...(input.description ? { description: input.description } : {}),
          audience: input.audience,
          enrollmentPolicy: input.enrollmentPolicy ?? DEFAULT_ENROLLMENT_POLICY,
        })
        .returning();
      await tx.insert(components).values({ productId: row!.id, name: 'default', label: 'Default' });
      return row!;
    });
  }

  listComponents(productId: string) {
    return this.db
      .select({
        id: components.id,
        name: components.name,
        label: components.label,
        versioning: components.versioning,
        createdAt: components.createdAt,
        releaseCount: sql<number>`(
          select count(*)::int from "releases" where "releases"."component_id" = "components"."id"
        )`,
      })
      .from(components)
      .where(eq(components.productId, productId))
      .orderBy(components.name);
  }

  async addComponent(
    productId: string,
    input: { name: string; label?: string | undefined; versioning: 'semver' | 'date' },
  ) {
    const [row] = await this.db
      .insert(components)
      .values({
        productId,
        name: input.name,
        ...(input.label ? { label: input.label } : {}),
        versioning: input.versioning,
      })
      .onConflictDoNothing()
      .returning({ id: components.id });
    if (!row) throw ApiException.conflict('release.component_exists', { name: input.name });
    return row;
  }

  async findById(productId: string) {
    const [row] = await this.db.select().from(products).where(eq(products.id, productId)).limit(1);
    return row ?? null;
  }

  /**
   * Ordered by publication rather than by version: a Product with several Components has
   * no single version line, and comparing a build date against a semver is not a question.
   */
  private readonly latestPublished = {
    currentVersion: sql<string | null>`(
      select "releases"."version" from "releases"
      where "releases"."product_id" = "products"."id"
        and "releases"."status" = 'published'
        and "releases"."yanked_at" is null
        and "releases"."channel" = 'stable'
      order by "releases"."published_at" desc
      limit 1
    )`,
    currentPublishedAt: sql<string | null>`(
      select "releases"."published_at" from "releases"
      where "releases"."product_id" = "products"."id"
        and "releases"."status" = 'published'
        and "releases"."yanked_at" is null
        and "releases"."channel" = 'stable'
      order by "releases"."published_at" desc
      limit 1
    )`,
  };

  listAll() {
    return this.db
      .select({ ...getTableColumns(products), ...this.latestPublished })
      .from(products)
      .where(isNull(products.archivedAt))
      .orderBy(desc(products.createdAt));
  }

  listAdministeredBy(userId: string) {
    return this.db
      .select({ ...getTableColumns(products), ...this.latestPublished })
      .from(productAdmins)
      .innerJoin(products, eq(products.id, productAdmins.productId))
      .where(and(eq(productAdmins.userId, userId), isNull(products.archivedAt)))
      .orderBy(desc(products.createdAt));
  }

  async update(
    productId: string,
    patch: {
      name?: string | undefined;
      description?: string | undefined;
      audience?: Audience | undefined;
      enrollmentPolicy?: unknown;
    },
  ) {
    const [row] = await this.db
      .update(products)
      .set({
        updatedAt: sql`now()`,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.audience !== undefined ? { audience: patch.audience } : {}),
        ...(patch.enrollmentPolicy !== undefined
          ? { enrollmentPolicy: this.parsePolicy(patch.enrollmentPolicy) }
          : {}),
      })
      .where(eq(products.id, productId))
      .returning();
    return row!;
  }

  private parsePolicy(value: unknown): Policy {
    const parsed = EnrollmentPolicy.safeParse(value);
    if (!parsed.success) {
      throw ApiException.badRequest('validation.failed', {
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })),
      });
    }
    return parsed.data;
  }

  async archive(productId: string): Promise<void> {
    await this.db
      .update(products)
      .set({ archivedAt: sql`now()`, updatedAt: sql`now()` })
      .where(eq(products.id, productId));
  }

  listAdmins(productId: string) {
    return this.db
      .select({
        userId: users.id,
        identifier: users.identifier,
        email: users.email,
        since: productAdmins.createdAt,
      })
      .from(productAdmins)
      .innerJoin(users, eq(users.id, productAdmins.userId))
      .where(eq(productAdmins.productId, productId));
  }

  async addAdmin(productId: string, userId: string, grantedBy: string): Promise<void> {
    await this.db
      .insert(productAdmins)
      .values({ productId, userId, grantedBy })
      .onConflictDoNothing();
  }

  async removeAdmin(productId: string, userId: string): Promise<void> {
    await this.db
      .delete(productAdmins)
      .where(and(eq(productAdmins.productId, productId), eq(productAdmins.userId, userId)));
  }

  listSigningKeys(productId: string) {
    return this.db
      .select({
        keyId: productSigningKeys.keyId,
        publicKey: productSigningKeys.publicKey,
        label: productSigningKeys.label,
        retiredAt: productSigningKeys.retiredAt,
        createdAt: productSigningKeys.createdAt,
      })
      .from(productSigningKeys)
      .where(eq(productSigningKeys.productId, productId));
  }

  async addSigningKey(
    productId: string,
    publicKey: string,
    label: string | undefined,
    addedBy: string,
  ) {
    const keyId = keyIdOf(publicKey);
    const [row] = await this.db
      .insert(productSigningKeys)
      .values({ productId, keyId, publicKey, ...(label ? { label } : {}), addedBy })
      .onConflictDoNothing()
      .returning({ keyId: productSigningKeys.keyId });
    if (!row) throw ApiException.conflict('release.signing_key_exists', { keyId });
    return { keyId };
  }

  async retireSigningKey(productId: string, keyId: string): Promise<void> {
    await this.db
      .update(productSigningKeys)
      .set({ retiredAt: sql`now()` })
      .where(and(eq(productSigningKeys.productId, productId), eq(productSigningKeys.keyId, keyId)));
  }

  /** Everything a developer needs to wire a client, gathered in one place. */
  async integrationFor(productId: string, slug: string, publicUrl: string, manifestKey: string) {
    const keys = await this.db
      .select({ keyId: productSigningKeys.keyId, publicKey: productSigningKeys.publicKey })
      .from(productSigningKeys)
      .where(
        and(eq(productSigningKeys.productId, productId), isNull(productSigningKeys.retiredAt)),
      );

    const [product] = await this.db
      .select({ policy: products.enrollmentPolicy })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);

    return {
      productSlug: slug,
      serverUrl: publicUrl,
      // Keyed like releaseKeys, so a client pins a set and rotation is possible.
      serverKeys: { [keyIdOf(publicKeyOf(manifestKey))]: publicKeyOf(manifestKey) },
      releaseKeys: Object.fromEntries(keys.map((k) => [k.keyId, k.publicKey])),
      endpoints: {
        policy: `${publicUrl}/enroll/${slug}/policy`,
        register: `${publicUrl}/enroll/${slug}/register`,
        activate: `${publicUrl}/enroll/${slug}/activate`,
        manifest: `${publicUrl}/d/${slug}/manifest.json`,
        publish: `${publicUrl}/ci/${slug}/releases`,
      },
      policy: product?.policy ?? null,
    };
  }

  listPublishers(productId: string) {
    return this.db
      .select({
        id: publishers.id,
        name: publishers.name,
        tokenPrefix: publishers.tokenPrefix,
        lastUsedAt: publishers.lastUsedAt,
        expiresAt: publishers.expiresAt,
        revokedAt: publishers.revokedAt,
        createdAt: publishers.createdAt,
      })
      .from(publishers)
      .where(eq(publishers.productId, productId));
  }

  /** The only moment the credential exists in clear — it is never recoverable later. */
  async createPublisher(productId: string, name: string, createdBy: string, expiresAt?: Date) {
    const issued = issueToken('publisher');
    const [row] = await this.db
      .insert(publishers)
      .values({
        productId,
        name,
        tokenHash: issued.hash,
        tokenPrefix: issued.prefix,
        createdBy,
        ...(expiresAt ? { expiresAt } : {}),
      })
      .returning({ id: publishers.id, name: publishers.name });
    return { ...row!, token: issued.token };
  }

  async revokePublisher(productId: string, publisherId: string): Promise<void> {
    await this.db
      .update(publishers)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(publishers.productId, productId), eq(publishers.id, publisherId)));
  }
}
