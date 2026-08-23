import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  MANIFEST_SCHEMA,
  entitledChannels,
  type Channel,
  type Download,
  type Manifest,
  type ManifestRelease,
  type SignedManifest,
  type Target,
} from '@visnyk/schemas';
import { signManifest } from '@visnyk/manifest';
import { CONFIG, type Config } from '../config.js';
import { DATABASE, type Database } from '../db/client.js';
import { artifacts, products, releases } from '../db/schema/index.js';
import { buildDownloadUrl } from '../storage/download-url.js';

/**
 * Per Component, per Channel. Enough history that a Target missing from the newest build
 * is still reachable, without the array growing with the number of Components.
 */
const RELEASES_PER_COMPONENT = 3;

export interface ManifestRequest {
  productId: string;
  /** The channel the Enrollment is subscribed to; beta additionally yields stable. */
  channel: Channel;
  /** Whoever the download URLs will be bound to — an Installation or a session user. */
  subjectId: string;
}

@Injectable()
export class ManifestService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async build(request: ManifestRequest): Promise<SignedManifest | null> {
    const [product] = await this.db
      .select({
        slug: products.slug,
        name: products.name,
        serial: products.manifestSerial,
        policy: products.enrollmentPolicy,
      })
      .from(products)
      .where(eq(products.id, request.productId))
      .limit(1);
    if (!product) return null;

    const channels = entitledChannels(request.channel);
    const rows = (
      await Promise.all(channels.map((channel) => this.recentReleases(request.productId, channel)))
    ).flat();

    const files = rows.length > 0 ? await this.artifactsFor(rows.map((r) => r.id)) : [];
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + product.policy.manifestTtlMinutes * 60_000);
    const downloadExpiry = Math.floor(
      (issuedAt.getTime() + this.config.VISNYK_DOWNLOAD_TTL_SECONDS * 1000) / 1000,
    );

    const manifestReleases: ManifestRelease[] = rows.map((row) => ({
      descriptor: row.descriptor,
      signature: row.signature,
      keyId: row.keyId,
      downloads: Object.fromEntries(
        files
          .filter((file) => file.releaseId === row.id)
          .map((file): [Target, Download] => [
            file.target,
            {
              url: buildDownloadUrl(
                this.config.VISNYK_PUBLIC_URL,
                product.slug,
                {
                  artifactId: file.id,
                  subjectId: request.subjectId,
                  expiresAt: downloadExpiry,
                },
                // A download link is signed for this server only, so it uses the internal
                // secret and survives a manifest key rotation untouched.
                this.config.VISNYK_SECRET_KEY,
              ),
              expiresAt: new Date(downloadExpiry * 1000).toISOString(),
            },
          ]),
      ),
    }));

    const manifest: Manifest = {
      schema: MANIFEST_SCHEMA,
      productSlug: product.slug,
      productName: product.name,
      serial: product.serial,
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      entitledChannels: [...channels],
      releases: manifestReleases,
    };

    return signManifest(manifest, this.config.VISNYK_MANIFEST_KEY);
  }

  /**
   * The newest Releases of every Component on one Channel. Ranked in SQL rather than
   * fetched and trimmed in Node: a Product with many Components would otherwise have the
   * older ones pushed out of the page by whichever Component happened to publish most.
   */
  private async recentReleases(productId: string, channel: Channel) {
    const ranked = this.db
      .select({
        id: releases.id,
        descriptor: releases.descriptor,
        signature: releases.signature,
        keyId: releases.keyId,
        rank: sql<number>`row_number() over (
          partition by ${releases.componentId}
          order by ${releases.sortMajor} desc, ${releases.sortMinor} desc,
                   ${releases.sortPatch} desc, ${releases.sortBuild} desc
        )`.as('rank'),
      })
      .from(releases)
      .where(
        and(
          eq(releases.productId, productId),
          eq(releases.channel, channel),
          eq(releases.status, 'published'),
        ),
      )
      .as('ranked');

    return this.db
      .select({
        id: ranked.id,
        descriptor: ranked.descriptor,
        signature: ranked.signature,
        keyId: ranked.keyId,
      })
      .from(ranked)
      .where(lte(ranked.rank, RELEASES_PER_COMPONENT));
  }

  private artifactsFor(releaseIds: string[]) {
    return this.db
      .select({
        id: artifacts.id,
        releaseId: artifacts.releaseId,
        target: artifacts.target,
      })
      .from(artifacts)
      .where(inArray(artifacts.releaseId, releaseIds));
  }
}
