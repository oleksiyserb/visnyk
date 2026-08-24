import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const TOKEN_KINDS = {
  session: 'vsnk_s',
  installation: 'vsnk_i',
  publisher: 'vsnk_ci',
  claim: 'vsnk_c',
  device: 'vsnk_d',
  provisioning: 'vsnk_p',
} as const;

export type TokenKind = keyof typeof TOKEN_KINDS;

const SECRET_BYTES = 32;

export interface IssuedToken {
  /** Shown to the caller exactly once. */
  token: string;
  hash: string;
  /** Safe to store and display — identifies a credential without revealing it. */
  prefix: string;
}

/**
 * A 256-bit random secret needs no slow KDF: there is nothing to grind, and this hash is
 * on the hot path of every authenticated request. See ADR-0004.
 */
export const hashToken = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

export function issueToken(kind: TokenKind): IssuedToken {
  const secret = randomBytes(SECRET_BYTES).toString('base64url');
  const token = `${TOKEN_KINDS[kind]}_${secret}`;
  return { token, hash: hashToken(token), prefix: `${TOKEN_KINDS[kind]}_${secret.slice(0, 6)}` };
}

export function tokenKindOf(token: string): TokenKind | null {
  const entries = Object.entries(TOKEN_KINDS) as [TokenKind, string][];
  // Longest prefix first, so `vsnk_ci` is not shadowed by a shorter sibling.
  const match = entries
    .sort((a, b) => b[1].length - a[1].length)
    .find(([, prefix]) => token.startsWith(`${prefix}_`));
  return match ? match[0] : null;
}

export function isWellFormed(token: string, kind?: TokenKind): boolean {
  const actual = tokenKindOf(token);
  if (actual === null || (kind !== undefined && actual !== kind)) return false;
  const secret = token.slice(TOKEN_KINDS[actual].length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(secret);
}

/** Constant-time, for comparing a stored hash against a freshly computed one. */
export function hashesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
