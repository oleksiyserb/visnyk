import { z } from 'zod';

/** Unpadded base64url, as produced by Node's `base64url` encoding. */
export const Base64Url = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/, 'must be unpadded base64url');

export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, 'must be a lowercase sha256 hex digest');

export const Ed25519PublicKey = Base64Url.length(43, 'must be a 32-byte base64url key');
export const Ed25519Signature = Base64Url.length(86, 'must be a 64-byte base64url signature');

/**
 * A build target: platform, architecture or MCU part number.
 * Deliberately open — `esp32` and `stm32f411` are as valid as `windows-x64`.
 */
export const Target = z
  .string()
  .min(2)
  .max(32)
  .regex(/^[a-z0-9]+(?:[-.][a-z0-9]+)*$/, 'lowercase alphanumerics separated by - or .');

export const KNOWN_TARGETS = [
  'windows-x64',
  'windows-arm64',
  'macos-x64',
  'macos-arm64',
  'linux-x64',
  'linux-arm64',
  'esp32',
  'esp32s3',
  'esp32c3',
] as const;

/**
 * A separately versioned thing inside a Product: `desktop`, `esp32`, `stm32`. Not a
 * Target -- which build of a Component, never which Component. See ADR-0011.
 */
export const ComponentName = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase alphanumerics separated by -');

/** Product slugs are unguessable so Products cannot be enumerated by scanning. */
export const ProductSlug = z
  .string()
  .min(16)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, 'lowercase alphanumerics and dashes');

export const Uuid = z.uuid();
export const Timestamp = z.iso.datetime({ offset: true });
export const Filename = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9._-]+$/, 'no path separators or spaces')
  .refine((v) => v !== '.' && v !== '..', 'invalid filename');

export type ComponentName = z.infer<typeof ComponentName>;
export type Target = z.infer<typeof Target>;
export type ProductSlug = z.infer<typeof ProductSlug>;
