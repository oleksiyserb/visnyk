import { z } from 'zod';
import { Channel } from './channel.js';
import { Ed25519Signature, ProductSlug, Target, Timestamp } from './primitives.js';
import { KeyId, ReleaseDescriptor } from './release.js';

export const MANIFEST_SCHEMA = 'visnyk.manifest/3' as const;

export const Download = z.object({
  url: z.url(),
  expiresAt: Timestamp,
});

/**
 * The descriptor is carried verbatim so the client can re-derive the exact bytes that
 * were signed; download URLs live beside it because they are per-request and unsignable.
 */
export const ManifestRelease = z.object({
  descriptor: ReleaseDescriptor,
  signature: Ed25519Signature,
  keyId: KeyId,
  downloads: z.record(Target, Download),
});

export const Manifest = z.object({
  schema: z.literal(MANIFEST_SCHEMA),
  productSlug: ProductSlug,
  productName: z.string().min(1).max(120),
  /** Monotonic per Product. A client must reject any serial below one it has accepted. */
  serial: z.int().nonnegative(),
  issuedAt: Timestamp,
  expiresAt: Timestamp,
  entitledChannels: z.array(Channel).min(1),
  /**
   * The Firmware Products this manifest carries releases for. Signed, so a server cannot
   * splice in a release of something this Product does not ship. Empty is the ordinary
   * case: most Products carry nothing but themselves.
   */
  carries: z.array(ProductSlug).max(32),
  /**
   * The newest Release of this Product per entitled Channel, followed by the newest of
   * every Firmware it carries. A firmware entry names its own Product in its descriptor
   * and is signed by the key that built it, so provenance survives the ride. See ADR-0013.
   */
  releases: z.array(ManifestRelease).max(64),
});

export const SignedManifest = z.object({
  manifest: Manifest,
  signature: Ed25519Signature,
  keyId: KeyId,
});

export type Download = z.infer<typeof Download>;
export type ManifestRelease = z.infer<typeof ManifestRelease>;
export type Manifest = z.infer<typeof Manifest>;
export type SignedManifest = z.infer<typeof SignedManifest>;
