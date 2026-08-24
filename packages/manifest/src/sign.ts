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

/** The signed document exactly as it arrived, unnarrowed by validation. */
const asSent = (envelope: unknown, field: 'descriptor' | 'manifest'): unknown =>
  (envelope as Record<string, unknown>)[field];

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

/**
 * Validates the descriptor, then signs the object it was given rather than the validated
 * copy of it: validation drops fields it does not recognise, and a signature over a
 * document with fields missing is a signature over a different document.
 */
export function signDescriptor(
  descriptor: ReleaseDescriptor,
  seed: string,
): SignedReleaseDescriptor {
  ReleaseDescriptor.parse(descriptor);
  const publicKey = publicKeyOf(seed);
  return {
    descriptor,
    signature: signCanonical(descriptor, seed),
    keyId: keyIdOf(publicKey),
  };
}

/**
 * Takes the document as received, not a validated copy: the signature covers the fields
 * that were sent, including any this build has never heard of. Validating first and
 * verifying the result would make every future optional field a forgery. See ADR-0016.
 */
export function verifyDescriptor(
  signed: unknown,
  publicKey: string,
): VerifyResult<ReleaseDescriptor> {
  const unsupported = schemaCheck(signed, 'descriptor', RELEASE_DESCRIPTOR_SCHEMA);
  if (unsupported) return unsupported;

  const parsed = SignedReleaseDescriptor.safeParse(signed);
  if (!parsed.success) return failure('validation.failed', { issues: parsed.error.issues });
  if (keyIdOf(publicKey) !== parsed.data.keyId) {
    return failure('release.unknown_signing_key', { keyId: parsed.data.keyId });
  }
  if (!verifyCanonical(asSent(signed, 'descriptor'), parsed.data.signature, publicKey)) {
    return failure('release.signature_invalid', { keyId: parsed.data.keyId });
  }
  return { ok: true, value: parsed.data.descriptor };
}

/** Signs the manifest as given, for the reason in `signDescriptor`. */
export function signManifest(manifest: Manifest, seed: string): SignedManifest {
  Manifest.parse(manifest);
  return {
    manifest,
    signature: signCanonical(manifest, seed),
    keyId: keyIdOf(publicKeyOf(seed)),
  };
}

/** `keys` maps key id to public key, so a rotation can overlap. See ADR-0009. */
export function verifyManifestSignature(
  signed: unknown,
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
  if (!verifyCanonical(asSent(signed, 'manifest'), parsed.data.signature, publicKey)) {
    return failure('release.signature_invalid', { keyId: parsed.data.keyId });
  }
  return { ok: true, value: parsed.data.manifest };
}

export const sha256 = (data: Buffer | string): string =>
  createHash('sha256').update(data).digest('hex');
