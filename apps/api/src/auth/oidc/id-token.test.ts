import { createHmac, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { verifyIdToken, type IdTokenClaims, type JsonWebKey } from './id-token.js';

const ISSUER = 'https://id.company.example';
const AUDIENCE = 'visnyk-desktop';
const NONCE = 'nonce-from-this-sign-in';
const NOW = new Date('2026-08-24T12:00:00.000Z');
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

let rsa: { privateKey: KeyObject; publicKey: KeyObject };
let jwk: JsonWebKey;

beforeAll(() => {
  rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  jwk = { ...(rsa.publicKey.export({ format: 'jwk' }) as JsonWebKey), kid: 'k1', alg: 'RS256' };
});

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

function sign(
  claims: Partial<IdTokenClaims> = {},
  header: Record<string, unknown> = {},
  key: KeyObject = rsa.privateKey,
): string {
  const payload: IdTokenClaims = {
    iss: ISSUER,
    aud: AUDIENCE,
    sub: 'person-1',
    exp: seconds(NOW) + 300,
    iat: seconds(NOW) - 5,
    nonce: NONCE,
    email: 'dana@company.example',
    email_verified: true,
    ...claims,
  };
  const signingInput = `${b64({ alg: 'RS256', kid: 'k1', ...header })}.${b64(payload)}`;
  const signature = createSign('sha256').update(signingInput).sign(key).toString('base64url');
  return `${signingInput}.${signature}`;
}

const verify = (token: string, over: Partial<Parameters<typeof verifyIdToken>[1]> = {}) =>
  verifyIdToken(token, {
    issuer: ISSUER,
    audience: AUDIENCE,
    nonce: NONCE,
    keys: [jwk],
    now: NOW,
    ...over,
  });

describe('a token the provider really signed', () => {
  it('is accepted, and its claims are readable', () => {
    const result = verify(sign());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.claims.email).toBe('dana@company.example');
      expect(result.claims.sub).toBe('person-1');
    }
  });

  it('is accepted when the provider publishes one key and names no kid', () => {
    const { kid, ...withoutKid } = jwk;
    void kid;
    expect(verify(sign({}, { kid: undefined }), { keys: [withoutKid] }).ok).toBe(true);
  });
});

describe('the ways a token is not one', () => {
  it('refuses alg none, whatever the payload says', () => {
    const payload = b64({
      iss: ISSUER,
      aud: AUDIENCE,
      sub: 'x',
      exp: seconds(NOW) + 300,
      nonce: NONCE,
    });
    const token = `${b64({ alg: 'none' })}.${payload}.`;

    expect(verify(token)).toMatchObject({ ok: false });
  });

  /**
   * The classic: sign with HMAC using the provider's *public* key as the secret, and a
   * verifier that picks its algorithm from the header will check it against the same
   * bytes and agree.
   */
  it('refuses an HMAC token signed with the public key as the secret', () => {
    const publicPem = rsa.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const signingInput = `${b64({ alg: 'HS256', kid: 'k1' })}.${b64({
      iss: ISSUER,
      aud: AUDIENCE,
      sub: 'attacker',
      exp: seconds(NOW) + 300,
      nonce: NONCE,
    })}`;
    const mac = createHmac('sha256', publicPem).update(signingInput).digest('base64url');

    expect(verify(`${signingInput}.${mac}`)).toMatchObject({ ok: false });
  });

  it('refuses a token signed by a key it does not know', () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
    expect(verify(sign({}, {}, other.privateKey))).toMatchObject({ ok: false });
  });

  it('refuses a payload edited after signing', () => {
    const [header, , signature] = sign().split('.');
    const tampered = `${header}.${b64({
      iss: ISSUER,
      aud: AUDIENCE,
      sub: 'person-1',
      exp: seconds(NOW) + 300,
      nonce: NONCE,
      email: 'ceo@company.example',
    })}.${signature}`;

    expect(verify(tampered)).toMatchObject({ ok: false });
  });

  it('refuses another provider, however well signed', () => {
    expect(verify(sign({ iss: 'https://evil.example' }))).toMatchObject({ ok: false });
  });

  it('refuses a token issued for another client', () => {
    expect(verify(sign({ aud: 'someone-elses-app' }))).toMatchObject({ ok: false });
  });

  it('accepts an audience array that contains us', () => {
    expect(verify(sign({ aud: ['other', AUDIENCE] })).ok).toBe(true);
  });

  it('refuses an expired token', () => {
    expect(verify(sign({ exp: seconds(NOW) - 3600 }))).toMatchObject({ ok: false });
  });

  /** Without this a token captured from one sign-in can be replayed into another. */
  it('refuses a token bound to a different sign-in', () => {
    expect(verify(sign({ nonce: 'a nonce from somewhere else' }))).toMatchObject({ ok: false });
    expect(verify(sign({ nonce: undefined }))).toMatchObject({ ok: false });
  });

  it('refuses something that is not three segments', () => {
    expect(verify('not.a.token.at.all')).toMatchObject({ ok: false });
    expect(verify('nonsense')).toMatchObject({ ok: false });
  });
});
