import {
  compareInScheme,
  entitledChannels,
  type Channel,
  type Manifest,
  type ManifestRelease,
  SignedManifest,
} from '@visnyk/schemas';
import { verifyDescriptor, verifyManifestSignature, type VerifyResult } from './sign.js';

export interface TrustAnchors {
  /** Release signing keys pinned in the application binary, by key id. */
  releaseKeys: Readonly<Record<string, string>>;
  /**
   * Server manifest keys this build accepts, by key id. A set rather than one key so the
   * server's key can be rotated through an overlap — see ADR-0009.
   */
  serverKeys?: Readonly<Record<string, string>>;
  /** Highest serial this client has ever accepted, persisted locally. */
  lastAcceptedSerial?: number;
  clockSkewSeconds?: number;
  now?: Date;
}

export interface VerifiedManifest {
  manifest: Manifest;
  /** Releases whose signing key is unknown to this client — normal during key rotation. */
  skipped: { version: string; keyId: string }[];
}

/**
 * An unknown key id is tolerated and reported, because a rotated key reaches clients
 * later than it reaches the server. A *known* key with a bad signature is tampering,
 * and rejects the whole document rather than one entry.
 */
export function verifySignedManifest(
  signed: unknown,
  anchors: TrustAnchors,
): VerifyResult<VerifiedManifest> {
  const structure = SignedManifest.safeParse(signed);
  if (!structure.success) {
    return { ok: false, code: 'validation.failed', details: { issues: structure.error.issues } };
  }
  const outer = anchors.serverKeys
    ? verifyManifestSignature(signed, anchors.serverKeys)
    : ({ ok: true, value: structure.data.manifest } as VerifyResult<Manifest>);
  if (!outer.ok) return outer;

  const manifest = outer.value;
  /**
   * Each descriptor is verified against the bytes that arrived, so it keeps any field
   * this build does not know; the validated copy beside it is what the caller reads.
   */
  const sent = (signed as { manifest: { releases: unknown[] } }).manifest.releases;
  const now = (anchors.now ?? new Date()).getTime();
  const skewMs = (anchors.clockSkewSeconds ?? 300) * 1000;

  if (Date.parse(manifest.expiresAt) + skewMs < now) {
    return { ok: false, code: 'auth.token_expired', details: { expiresAt: manifest.expiresAt } };
  }
  if (Date.parse(manifest.issuedAt) - skewMs > now) {
    return { ok: false, code: 'validation.failed', details: { issuedAt: manifest.issuedAt } };
  }
  if (anchors.lastAcceptedSerial !== undefined && manifest.serial < anchors.lastAcceptedSerial) {
    return {
      ok: false,
      code: 'release.descriptor_mismatch',
      details: { serial: manifest.serial, lastAccepted: anchors.lastAcceptedSerial },
    };
  }

  const kept: ManifestRelease[] = [];
  const skipped: VerifiedManifest['skipped'] = [];
  // What this manifest is allowed to be about: itself, and the Firmware it declares.
  const carried = new Set([manifest.productSlug, ...manifest.carries]);

  for (const [index, entry] of manifest.releases.entries()) {
    const publicKey = anchors.releaseKeys[entry.keyId];
    if (publicKey === undefined) {
      skipped.push({ version: entry.descriptor.version, keyId: entry.keyId });
      continue;
    }
    const result = verifyDescriptor(sent[index], publicKey);
    if (!result.ok) return result;
    if (!carried.has(result.value.productSlug)) {
      return {
        ok: false,
        code: 'release.descriptor_mismatch',
        details: { version: entry.descriptor.version },
      };
    }
    kept.push(entry);
  }

  return { ok: true, value: { manifest: { ...manifest, releases: kept }, skipped } };
}

export interface UpdateQuery {
  /**
   * Which Product is being updated: the application itself, or one of the Firmware
   * Products its manifest carries. See ADR-0013.
   */
  productSlug: string;
  currentVersion: string;
  target: string;
  subscribedChannel: Channel;
}

/**
 * The newest entitled Release of one Product that is strictly newer than what is
 * installed. Entries for the Firmware a manifest carries are not older versions of the
 * application, and their versions are not even comparable — a build date and a semver
 * share no ordering.
 */
export function pickUpdate(manifest: Manifest, query: UpdateQuery): ManifestRelease | null {
  const allowed = new Set(entitledChannels(query.subscribedChannel));

  const mine = manifest.releases.filter(
    (r) =>
      r.descriptor.productSlug === query.productSlug &&
      allowed.has(r.descriptor.channel) &&
      r.downloads[query.target] !== undefined,
  );

  const newer = mine.filter(
    (r) => compareInScheme(r.descriptor.versioning, r.descriptor.version, query.currentVersion) > 0,
  );

  return (
    newer.sort((a, b) =>
      compareInScheme(a.descriptor.versioning, b.descriptor.version, a.descriptor.version),
    )[0] ?? null
  );
}
