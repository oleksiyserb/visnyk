import { z } from 'zod';
import { Channel } from './channel.js';
import {
  Ed25519Signature,
  Filename,
  ProductSlug,
  Sha256Hex,
  Target,
  Timestamp,
} from './primitives.js';
import { isValidVersion, VersionScheme } from './version.js';

export const RELEASE_DESCRIPTOR_SCHEMA = 'visnyk.release/3' as const;

export const DescriptorArtifact = z.object({
  target: Target,
  filename: Filename,
  sizeBytes: z
    .int()
    .positive()
    .max(8 * 1024 * 1024 * 1024),
  sha256: Sha256Hex,
});

/**
 * A Firmware version this build ships with. Inside the signature, so a server cannot
 * pair an application with firmware it was never built against. See ADR-0018.
 */
export const DescriptorFirmware = z.object({
  productSlug: ProductSlug,
  version: z.string().min(1).max(64),
});

/**
 * The canonical, build-time document that a Release *is*. Signed in CI and never
 * rewritten by the server — every field here is inside the signature.
 */
export const ReleaseDescriptor = z
  .object({
    schema: z.literal(RELEASE_DESCRIPTOR_SCHEMA),
    productSlug: ProductSlug,
    /**
     * Carried here as well as on the Product so a descriptor is readable on its own,
     * straight out of CI. Zero padding is all that separates `2026.08.23` from a semantic
     * version, so the scheme cannot be told from the string alone. See ADR-0013.
     */
    versioning: VersionScheme,
    channel: Channel,
    version: z.string().min(1).max(64),
    releasedAt: Timestamp,
    notes: z.string().max(20_000).optional(),
    artifacts: z.array(DescriptorArtifact).min(1).max(64),
    /**
     * The Firmware versions this build was made against. Absent on a Product that
     * carries none, and on releases published before pinning existed.
     */
    firmware: z.array(DescriptorFirmware).max(32).optional(),
  })
  .refine((d) => isValidVersion(d.versioning, d.version), {
    message: 'version does not match the declared scheme',
    path: ['version'],
  })
  .refine((d) => new Set(d.artifacts.map((a) => a.target)).size === d.artifacts.length, {
    message: 'each target may appear at most once',
    path: ['artifacts'],
  })
  .refine(
    (d) =>
      d.firmware === undefined ||
      new Set(d.firmware.map((f) => f.productSlug)).size === d.firmware.length,
    { message: 'each firmware may be pinned at most once', path: ['firmware'] },
  );

export const KeyId = z.string().regex(/^[A-Za-z0-9_-]{16}$/, 'must be a 16-character key id');

export const SignedReleaseDescriptor = z.object({
  descriptor: ReleaseDescriptor,
  signature: Ed25519Signature,
  keyId: KeyId,
});

export type DescriptorArtifact = z.infer<typeof DescriptorArtifact>;
export type DescriptorFirmware = z.infer<typeof DescriptorFirmware>;
export type ReleaseDescriptor = z.infer<typeof ReleaseDescriptor>;
export type SignedReleaseDescriptor = z.infer<typeof SignedReleaseDescriptor>;
