import { z } from 'zod';
import { Channel } from './channel.js';
import { SemVer } from './semver.js';
import {
  Ed25519Signature,
  Filename,
  ProductSlug,
  Sha256Hex,
  Target,
  Timestamp,
} from './primitives.js';

export const RELEASE_DESCRIPTOR_SCHEMA = 'visnyk.release/1' as const;

export const DescriptorArtifact = z.object({
  target: Target,
  filename: Filename,
  sizeBytes: z.int().positive().max(8 * 1024 * 1024 * 1024),
  sha256: Sha256Hex,
});

/**
 * The canonical, build-time document that a Release *is*. Signed in CI and never
 * rewritten by the server — every field here is inside the signature.
 */
export const ReleaseDescriptor = z
  .object({
    schema: z.literal(RELEASE_DESCRIPTOR_SCHEMA),
    productSlug: ProductSlug,
    channel: Channel,
    version: SemVer,
    releasedAt: Timestamp,
    notes: z.string().max(20_000).optional(),
    artifacts: z.array(DescriptorArtifact).min(1).max(64),
  })
  .refine(
    (d) => new Set(d.artifacts.map((a) => a.target)).size === d.artifacts.length,
    { message: 'each target may appear at most once', path: ['artifacts'] },
  );

export const KeyId = z.string().regex(/^[A-Za-z0-9_-]{16}$/, 'must be a 16-character key id');

export const SignedReleaseDescriptor = z.object({
  descriptor: ReleaseDescriptor,
  signature: Ed25519Signature,
  keyId: KeyId,
});

export type DescriptorArtifact = z.infer<typeof DescriptorArtifact>;
export type ReleaseDescriptor = z.infer<typeof ReleaseDescriptor>;
export type SignedReleaseDescriptor = z.infer<typeof SignedReleaseDescriptor>;
