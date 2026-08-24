import { createPublicKey, createVerify, timingSafeEqual, verify as verifyEd } from 'node:crypto';

/**
 * Verifying an ID token, by hand and in the order that matters. Nothing here reads a claim
 * before the signature has been checked, because a claim from an unverified token is a
 * string an attacker chose. See ADR-0015.
 */
export interface JsonWebKey {
  kid?: string;
  kty: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
  crv?: string;
  x?: string;
  y?: string;
}

export interface IdTokenClaims {
  iss: string;
  aud: string | string[];
  sub: string;
  exp: number;
  iat: number;
  nonce?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  preferred_username?: string;
}

export interface VerifyOptions {
  issuer: string;
  audience: string;
  nonce: string;
  keys: JsonWebKey[];
  now?: Date;
  /** Tolerance for a provider whose clock differs from ours. */
  clockSkewSeconds?: number;
}

export type IdTokenResult = { ok: true; claims: IdTokenClaims } | { ok: false; reason: string };

/** Algorithms this accepts. `none` and the HMAC family are absent on purpose. */
const ALGORITHMS: Record<
  string,
  {
    kty: string;
    verify: (key: ReturnType<typeof createPublicKey>, data: Buffer, signature: Buffer) => boolean;
  }
> = {
  RS256: {
    kty: 'RSA',
    verify: (key, data, signature) => createVerify('sha256').update(data).verify(key, signature),
  },
  ES256: {
    kty: 'EC',
    verify: (key, data, signature) =>
      createVerify('sha256').update(data).verify({ key, dsaEncoding: 'ieee-p1363' }, signature),
  },
  EdDSA: {
    kty: 'OKP',
    verify: (key, data, signature) => verifyEd(null, data, key, signature),
  },
};

const decode = (segment: string): unknown =>
  JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));

const fail = (reason: string): IdTokenResult => ({ ok: false, reason });

export function verifyIdToken(token: string, options: VerifyOptions): IdTokenResult {
  const parts = token.split('.');
  if (parts.length !== 3) return fail('not a compact JWS');

  let header: { alg?: string; kid?: string };
  let claims: IdTokenClaims;
  try {
    header = decode(parts[0]!) as typeof header;
    claims = decode(parts[1]!) as IdTokenClaims;
  } catch {
    return fail('header or payload is not JSON');
  }

  /**
   * Before anything else. `alg: none` is the oldest hole in this format, and an HMAC
   * algorithm would let a provider's *public* key be used as the signing secret.
   */
  const algorithm = header.alg ? ALGORITHMS[header.alg] : undefined;
  if (!algorithm) return fail(`unsupported algorithm: ${header.alg ?? 'missing'}`);

  // A token without a kid is matched against every key of the right type, which is what a
  // provider that publishes one key does.
  const candidates = options.keys.filter(
    (key) => key.kty === algorithm.kty && (header.kid === undefined || key.kid === header.kid),
  );
  if (candidates.length === 0) return fail('no key matches this token');

  const signed = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const signature = Buffer.from(parts[2]!, 'base64url');

  const verified = candidates.some((jwk) => {
    try {
      return algorithm.verify(
        createPublicKey({ key: jwk as never, format: 'jwk' }),
        signed,
        signature,
      );
    } catch {
      return false;
    }
  });
  if (!verified) return fail('signature does not verify');

  // Only now is anything in the payload worth reading.
  if (claims.iss !== options.issuer) return fail('issuer is not the configured one');

  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(options.audience)) return fail('token was issued for another client');

  const now = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const skew = options.clockSkewSeconds ?? 120;
  if (typeof claims.exp !== 'number' || claims.exp + skew < now) return fail('token has expired');
  if (typeof claims.iat === 'number' && claims.iat - skew > now)
    return fail('token is not yet valid');

  if (!claims.nonce || !equal(claims.nonce, options.nonce)) {
    return fail('nonce does not match this sign-in');
  }
  if (typeof claims.sub !== 'string' || claims.sub.length === 0) return fail('no subject');

  return { ok: true, claims };
}

/** Constant time, because the nonce is the thing tying a token to one sign-in attempt. */
function equal(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
