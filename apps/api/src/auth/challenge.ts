import { createHmac, timingSafeEqual } from 'node:crypto';

export type ChallengePurpose = 'totp' | 'totp-enrolment';

export interface Challenge {
  userId: string;
  purpose: ChallengePurpose;
  expiresAt: number;
}

const TTL_SECONDS = 300;

/**
 * The half-authenticated step between password and second factor. Deliberately stateless
 * and HMAC-signed rather than a `sessions` row, so a partially authenticated credential
 * can never be mistaken for a real session by AuthService.
 */
const key = (seed: string): Buffer =>
  createHmac('sha256', Buffer.from(seed, 'base64url')).update('visnyk/auth-challenge').digest();

const payload = (c: Challenge): string => `${c.userId}.${c.purpose}.${c.expiresAt}`;

export function issueChallenge(
  userId: string,
  purpose: ChallengePurpose,
  seed: string,
  now: number = Date.now(),
): string {
  const challenge: Challenge = {
    userId,
    purpose,
    expiresAt: Math.floor(now / 1000) + TTL_SECONDS,
  };
  const mac = createHmac('sha256', key(seed)).update(payload(challenge)).digest('base64url');
  return `${Buffer.from(payload(challenge), 'utf8').toString('base64url')}.${mac}`;
}

export function readChallenge(
  token: string,
  purpose: ChallengePurpose,
  seed: string,
  now: number = Date.now(),
): Challenge | null {
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;

  let decoded: string;
  try {
    decoded = Buffer.from(body, 'base64url').toString('utf8');
  } catch {
    return null;
  }

  const expected = Buffer.from(
    createHmac('sha256', key(seed)).update(decoded).digest('base64url'),
    'utf8',
  );
  const actual = Buffer.from(mac, 'utf8');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  const [userId, tokenPurpose, expiresAt] = decoded.split('.');
  if (!userId || tokenPurpose !== purpose || !expiresAt) return null;
  if (Number(expiresAt) * 1000 < now) return null;

  return { userId, purpose, expiresAt: Number(expiresAt) };
}
