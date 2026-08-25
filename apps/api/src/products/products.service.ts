import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, getTableColumns, isNull, sql } from 'drizzle-orm';
import {
  DEFAULT_ENROLLMENT_POLICY,
  EnrollmentPolicy,
  type Audience,
  type EnrollmentPolicy as Policy,
  type ProductKind,
  type VersionScheme,
} from '@visnyk/schemas';
import { keyIdOf, publicKeyOf } from '@visnyk/manifest';
import { issueToken } from '../auth/tokens.js';
import { ApiException } from '../common/api-exception.js';
import { DATABASE, type Database } from '../db/client.js';
import {
  productAdmins,
  productDependencies,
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
  kind?: ProductKind | undefined;
  versioning?: VersionScheme | undefined;
  enrollmentPolicy?: Policy | undefined;
}

@Injectable()
export class ProductsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async create(input: CreateProductInput) {
    const [row] = await this.db
      .insert(products)
      .values({
        slug: buildSlug(input.name),
        name: input.name,
        ...(input.description ? { description: input.description } : {}),
        audience: input.audience,
        kind: input.kind ?? 'application',
        versioning: input.versioning ?? 'semver',
        enrollmentPolicy: input.enrollmentPolicy ?? DEFAULT_ENROLLMENT_POLICY,
      })
      .returning();
    return row!;
  }

  /** The Firmware this Product carries, with enough to render the row. See ADR-0013. */
  carries(productId: string) {
    return this.db
      .select({
        id: products.id,
        slug: products.slug,
        name: products.name,
        versioning: products.versioning,
        releaseCount: sql<number>`(
          select count(*)::int from "releases" where "releases"."product_id" = "products"."id"
        )`,
      })
      .from(productDependencies)
      .innerJoin(products, eq(products.id, productDependencies.dependsOnId))
      .where(eq(productDependencies.productId, productId))
      .orderBy(products.name);
  }

  /** The Applications that carry this Firmware, which is how anybody reaches it at all. */
  carriedBy(productId: string) {
    return this.db
      .select({ id: products.id, slug: products.slug, name: products.name })
      .from(productDependencies)
      .innerJoin(products, eq(products.id, productDependencies.productId))
      .where(eq(productDependencies.dependsOnId, productId))
      .orderBy(products.name);
  }

  async addDependency(productId: string, firmwareSlug: string) {
    const [firmware] = await this.db
      .select({ id: products.id, kind: products.kind })
      .from(products)
      .where(and(eq(products.slug, firmwareSlug), isNull(products.archivedAt)))
      .limit(1);
    if (!firmware) throw ApiException.notFound('product.not_found');
    if (firmware.kind !== 'firmware') {
      throw ApiException.badRequest('product.not_firmware', { slug: firmwareSlug });
    }
    if (firmware.id === productId) throw ApiException.badRequest('product.not_firmware');

    await this.db
      .insert(productDependencies)
      .values({ productId, dependsOnId: firmware.id })
      .onConflictDoNothing();
    return { id: firmware.id };
  }

  async removeDependency(productId: string, firmwareId: string): Promise<void> {
    await this.db
      .delete(productDependencies)
      .where(
        and(
          eq(productDependencies.productId, productId),
          eq(productDependencies.dependsOnId, firmwareId),
        ),
      );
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

    // What a build of this Product must name a version for, so the snippet can say so.
    const carries = await this.db
      .select({ slug: products.slug })
      .from(productDependencies)
      .innerJoin(products, eq(products.id, productDependencies.dependsOnId))
      .where(eq(productDependencies.productId, productId))
      .orderBy(products.slug);

    return {
      productSlug: slug,
      carries: carries.map((item) => item.slug),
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
