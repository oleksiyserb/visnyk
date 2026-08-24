import { createHash, sign as nodeSign, verify as nodeVerify } from 'node:crypto';
import {
  MANIFEST_SCHEMA,
  Manifest,
  RELEASE_DESCRIPTOR_SCHEMA,
  ReleaseDescriptor,
  SignedManifest,
  SignedReleaseDescriptor,
  type ErrorCode,
} from '@visnyk/schemas';
import { canonicalBytes } from './canonical.js';
import { keyIdOf, privateKeyFrom, publicKeyFrom, publicKeyOf } from './keys.js';

export type VerifyResult<T> =
  { ok: true; value: T } | { ok: false; code: ErrorCode; details?: Record<string, unknown> };

/**
 * Read before anything else, and before the signature. A document naming a schema this
 * build does not implement must be refused, not read with the rules of an older one --
 * that is what stops a client offering firmware to a desktop installer. See ADR-0013.
 *
 * Reported separately from a validation failure so an operator can tell "your client is
 * too old" from "this document is malformed".
 */
function schemaCheck(
  document: unknown,
  field: 'descriptor' | 'manifest',
  expected: string,
): VerifyResult<never> | null {
  const envelope = document as Record<string, { schema?: unknown } | undefined>;
  const found = envelope?.[field]?.schema;
  if (typeof found === 'string' && found !== expected) {
    return failure('schema.unsupported', { expected, found });
  }
  return null;
}

const failure = (code: ErrorCode, details?: Record<string, unknown>): VerifyResult<never> =>
  details ? { ok: false, code, details } : { ok: false, code };

/**
 * The primitive under both signers. Exported for tooling that must sign a document the
 * current schemas refuse to construct -- the conformance vectors need a validly signed
 * document naming an older schema, to prove verifiers reject it on the schema rather
 * than stumbling into a signature failure.
 */
export function signCanonical(value: unknown, seed: string): string {
  return nodeSign(null, canonicalBytes(value), privateKeyFrom(seed)).toString('base64url');
}

function verifyCanonical(value: unknown, signature: string, publicKey: string): boolean {
  try {
    return nodeVerify(
      null,
      canonicalBytes(value),
      publicKeyFrom(publicKey),
      Buffer.from(signature, 'base64url'),
    );
  } catch {
    return false;
  }
}

export function signDescriptor(
  descriptor: ReleaseDescriptor,
  seed: string,
): SignedReleaseDescriptor {
  const parsed = ReleaseDescriptor.parse(descriptor);
  const publicKey = publicKeyOf(seed);
  return { descriptor: parsed, signature: signCanonical(parsed, seed), keyId: keyIdOf(publicKey) };
}

export function verifyDescriptor(
  signed: SignedReleaseDescriptor,
  publicKey: string,
): VerifyResult<ReleaseDescriptor> {
  const unsupported = schemaCheck(signed, 'descriptor', RELEASE_DESCRIPTOR_SCHEMA);
  if (unsupported) return unsupported;

  const parsed = SignedReleaseDescriptor.safeParse(signed);
  if (!parsed.success) return failure('validation.failed', { issues: parsed.error.issues });
  if (keyIdOf(publicKey) !== parsed.data.keyId) {
    return failure('release.unknown_signing_key', { keyId: parsed.data.keyId });
  }
  if (!verifyCanonical(parsed.data.descriptor, parsed.data.signature, publicKey)) {
    return failure('release.signature_invalid', { keyId: parsed.data.keyId });
  }
  return { ok: true, value: parsed.data.descriptor };
}

export function signManifest(manifest: Manifest, seed: string): SignedManifest {
  const parsed = Manifest.parse(manifest);
  return {
    manifest: parsed,
    signature: signCanonical(parsed, seed),
    keyId: keyIdOf(publicKeyOf(seed)),
  };
}

/** `keys` maps key id to public key, so a rotation can overlap. See ADR-0009. */
export function verifyManifestSignature(
  signed: SignedManifest,
  keys: Readonly<Record<string, string>> | string,
): VerifyResult<Manifest> {
  const unsupported = schemaCheck(signed, 'manifest', MANIFEST_SCHEMA);
  if (unsupported) return unsupported;

  const parsed = SignedManifest.safeParse(signed);
  if (!parsed.success) return failure('validation.failed', { issues: parsed.error.issues });

  const set = typeof keys === 'string' ? { [keyIdOf(keys)]: keys } : keys;
  const publicKey = set[parsed.data.keyId];
  if (publicKey === undefined) {
    return failure('release.unknown_signing_key', { keyId: parsed.data.keyId });
  }
  if (!verifyCanonical(parsed.data.manifest, parsed.data.signature, publicKey)) {
    return failure('release.signature_invalid', { keyId: parsed.data.keyId });
  }
  return { ok: true, value: parsed.data.manifest };
}

export const sha256 = (data: Buffer | string): string =>
  createHash('sha256').update(data).digest('hex');
