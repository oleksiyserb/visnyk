import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DATABASE, type Database } from '../db/client.js';
import { enrollments, productAdmins, products } from '../db/schema/index.js';
import type { VersionScheme } from '@visnyk/schemas';
import type { Principal, ProductAuthority } from '../auth/principal.js';

export interface ProductRef {
  id: string;
  slug: string;
  name: string;
  /** How this Product's versions are written, so a route can read what a client reports. */
  versioning: VersionScheme;
}

@Injectable()
export class ProductAccessService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async findBySlug(slug: string): Promise<ProductRef | null> {
    const [row] = await this.db
      .select({
        id: products.id,
        slug: products.slug,
        name: products.name,
        versioning: products.versioning,
      })
      .from(products)
      .where(and(eq(products.slug, slug), isNull(products.archivedAt)))
      .limit(1);
    return row ?? null;
  }

  /**
   * The single answer to "what may this caller do to this Product". Every route that
   * touches a Product goes through here, so there is one place to audit.
   */
  async authorityFor(principal: Principal, productId: string): Promise<ProductAuthority> {
    switch (principal.kind) {
      case 'publisher':
        return principal.productId === productId ? 'publish' : 'none';

      case 'installation':
      case 'device':
        return principal.productId === productId ? 'member' : 'none';

      case 'user': {
        if (principal.isServerAdmin) return 'admin';

        const [admin] = await this.db
          .select({ userId: productAdmins.userId })
          .from(productAdmins)
          .where(
            and(eq(productAdmins.productId, productId), eq(productAdmins.userId, principal.userId)),
          )
          .limit(1);
        if (admin) return 'admin';

        const [enrollment] = await this.db
          .select({ status: enrollments.status })
          .from(enrollments)
          .where(
            and(eq(enrollments.productId, productId), eq(enrollments.userId, principal.userId)),
          )
          .limit(1);
        return enrollment?.status === 'approved' ? 'member' : 'none';
      }
    }
  }
}
