import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { issueChallenge, readChallenge } from './challenge.js';
import { hashPassword, verifyPassword } from './password.js';
import { createTotpEnrolment, currentTotpCode, verifyTotp } from './totp.js';

const SEED = randomBytes(32).toString('base64url');
const OTHER_SEED = randomBytes(32).toString('base64url');

describe('password hashing', () => {
  it('verifies the right password and rejects the wrong one', async () => {
    const stored = await hashPassword('correct horse battery staple');
    expect(await verifyPassword(stored, 'correct horse battery staple')).toBe(true);
    expect(await verifyPassword(stored, 'Correct horse battery staple')).toBe(false);
    expect(await verifyPassword(stored, '')).toBe(false);
  });

  it('salts, so the same password never produces the same hash', async () => {
    const [a, b] = await Promise.all([hashPassword('same'), hashPassword('same')]);
    expect(a).not.toBe(b);
  });

  it('uses argon2id', async () => {
    expect(await hashPassword('x')).toMatch(/^\$argon2id\$/);
  });

  it('treats a corrupt stored hash as a failed login, not a crash', async () => {
    expect(await verifyPassword('not-a-hash', 'anything')).toBe(false);
    expect(await verifyPassword('', 'anything')).toBe(false);
  });
});

describe('TOTP', () => {
  it('accepts the current code', () => {
    const { secret } = createTotpEnrolment('ada@example.com');
    expect(verifyTotp(secret, currentTotpCode(secret))).toBe(true);
  });

  it('rejects a code from a different secret', () => {
    const mine = createTotpEnrolment('ada@example.com');
    const theirs = createTotpEnrolment('bob@example.com');
    expect(verifyTotp(mine.secret, currentTotpCode(theirs.secret))).toBe(false);
  });

  it('rejects malformed input without throwing', () => {
    const { secret } = createTotpEnrolment('ada@example.com');
    expect(verifyTotp(secret, '')).toBe(false);
    expect(verifyTotp(secret, '12345')).toBe(false);
    expect(verifyTotp(secret, 'abcdef')).toBe(false);
    expect(verifyTotp(secret, '1234567')).toBe(false);
  });

  it('produces a scannable otpauth URL carrying the issuer', () => {
    const { otpauthUrl } = createTotpEnrolment('ada@example.com');
    expect(otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
    expect(otpauthUrl).toContain('issuer=Visnyk');
  });

  it('gives every enrolment a distinct secret', () => {
    const secrets = new Set(Array.from({ length: 50 }, () => createTotpEnrolment('a').secret));
    expect(secrets.size).toBe(50);
  });
});

describe('login challenge', () => {
  const NOW = 1_800_000_000_000;

  it('round-trips the user it was issued for', () => {
    const token = issueChallenge('user-1', 'totp', SEED, NOW);
    expect(readChallenge(token, 'totp', SEED, NOW)).toMatchObject({
      userId: 'user-1',
      purpose: 'totp',
    });
  });

  it('cannot be forged without the server seed', () => {
    const token = issueChallenge('user-1', 'totp', OTHER_SEED, NOW);
    expect(readChallenge(token, 'totp', SEED, NOW)).toBeNull();
  });

  it('cannot be replayed for a different purpose', () => {
    const token = issueChallenge('user-1', 'totp-enrolment', SEED, NOW);
    expect(readChallenge(token, 'totp', SEED, NOW)).toBeNull();
  });

  it('cannot be edited to name another user', () => {
    const token = issueChallenge('user-1', 'totp', SEED, NOW);
    const [body, mac] = token.split('.');
    const forged = `${Buffer.from('user-2.totp.9999999999', 'utf8').toString('base64url')}.${mac}`;
    expect(forged).not.toBe(token);
    expect(body).toBeDefined();
    expect(readChallenge(forged, 'totp', SEED, NOW)).toBeNull();
  });

  it('expires', () => {
    const token = issueChallenge('user-1', 'totp', SEED, NOW);
    expect(readChallenge(token, 'totp', SEED, NOW + 299_000)).not.toBeNull();
    expect(readChallenge(token, 'totp', SEED, NOW + 301_000)).toBeNull();
  });

  it('rejects garbage without throwing', () => {
    expect(readChallenge('', 'totp', SEED, NOW)).toBeNull();
    expect(readChallenge('nodot', 'totp', SEED, NOW)).toBeNull();
    expect(readChallenge('!!!.!!!', 'totp', SEED, NOW)).toBeNull();
  });
});
