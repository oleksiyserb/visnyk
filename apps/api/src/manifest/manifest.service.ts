import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  MANIFEST_SCHEMA,
  entitledChannels,
  type Channel,
  type Download,
  type Manifest,
  type ManifestRelease,
  type ReleaseDescriptor,
  type SignedManifest,
  type Target,
} from '@visnyk/schemas';
import { signManifest } from '@visnyk/manifest';
import { CONFIG, type Config } from '../config.js';
import { DATABASE, type Database } from '../db/client.js';
import { artifacts, productDependencies, products, releases } from '../db/schema/index.js';
import { buildDownloadUrl } from '../storage/download-url.js';

/** One release as it comes out of the database, before download links are attached. */
interface ManifestRow {
  id: string;
  descriptor: ReleaseDescriptor;
  signature: string;
  keyId: string;
}

/**
 * Per Product, per Channel. Enough history that a Target missing from the newest build is
 * still reachable, without the array growing with the number of Firmware carried.
 */
const RELEASES_PER_PRODUCT = 3;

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
    // The Firmware this Product carries rides along in the same document, so a flasher
    // learns about every part it manages in the one request it already made. ADR-0013.
    const carried = await this.carriedBy(request.productId);

    const own = (
      await Promise.all(channels.map((channel) => this.recentReleases(request.productId, channel)))
    ).flat();
    const rows = [...own, ...(await this.firmwareFor(own, carried, channels))];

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
      carries: carried.map((c) => c.slug),
      releases: manifestReleases,
    };

    return signManifest(manifest, this.config.VISNYK_MANIFEST_KEY);
  }

  /**
   * The Firmware that goes with these builds: the versions they pinned, not whatever was
   * published most recently. A release from before pinning existed has nothing to say, so
   * for those the newest is still the answer -- one behaviour per release, never a mix.
   * See ADR-0018.
   */
  private async firmwareFor(
    own: ManifestRow[],
    carried: { id: string; slug: string }[],
    channels: readonly Channel[],
  ): Promise<ManifestRow[]> {
    if (carried.length === 0) return [];

    const wanted = new Map<string, Set<string>>();
    let anyUnpinned = false;
    for (const row of own) {
      const pins = row.descriptor.firmware;
      if (pins === undefined || pins.length === 0) {
        anyUnpinned = true;
        continue;
      }
      for (const pin of pins) {
        const versions = wanted.get(pin.productSlug) ?? new Set<string>();
        versions.add(pin.version);
        wanted.set(pin.productSlug, versions);
      }
    }

    const found = await Promise.all(
      carried.map(async (firmware) => {
        const versions = wanted.get(firmware.slug);
        if (versions !== undefined && versions.size > 0) {
          return this.releasesByVersion(firmware.id, [...versions]);
        }
        if (!anyUnpinned) return [];
        const newest = await Promise.all(
          channels.map((channel) => this.recentReleases(firmware.id, channel)),
        );
        return newest.flat();
      }),
    );
    return found.flat();
  }

  /** Exactly these versions of one Product, whatever channel they were published on. */
  private releasesByVersion(productId: string, versions: string[]) {
    return this.db
      .select({
        id: releases.id,
        descriptor: releases.descriptor,
        signature: releases.signature,
        keyId: releases.keyId,
      })
      .from(releases)
      .where(
        and(
          eq(releases.productId, productId),
          inArray(releases.version, versions),
          eq(releases.status, 'published'),
        ),
      );
  }

  /** The Firmware Products this one carries, in a stable order so the document is stable. */
  private carriedBy(productId: string) {
    return this.db
      .select({ id: products.id, slug: products.slug })
      .from(productDependencies)
      .innerJoin(products, eq(products.id, productDependencies.dependsOnId))
      .where(eq(productDependencies.productId, productId))
      .orderBy(products.slug);
  }

  /**
   * The newest Releases of one Product on one Channel. Ranked in SQL rather than fetched
   * and trimmed in Node, so a Firmware that publishes often cannot push the Application's
   * own older builds out of the document.
   */
  private async recentReleases(productId: string, channel: Channel) {
    const ranked = this.db
      .select({
        id: releases.id,
        descriptor: releases.descriptor,
        signature: releases.signature,
        keyId: releases.keyId,
        rank: sql<number>`row_number() over (
          order by ${releases.sortMajor} desc, ${releases.sortMinor} desc,
                   ${releases.sortPatch} desc, ${releases.sortPrerelease} = '' desc,
                   ${releases.sortPrerelease} desc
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
      .where(lte(ranked.rank, RELEASES_PER_PRODUCT));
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
