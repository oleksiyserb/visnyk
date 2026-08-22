import { describe, expect, it } from 'vitest';
import { hashToken, hashesMatch, isWellFormed, issueToken, tokenKindOf } from './tokens.js';

describe('issueToken', () => {
  it('produces a token whose stored hash matches on re-derivation', () => {
    const issued = issueToken('session');
    expect(hashToken(issued.token)).toBe(issued.hash);
  });

  it('never repeats', () => {
    const tokens = new Set(Array.from({ length: 500 }, () => issueToken('session').token));
    expect(tokens.size).toBe(500);
  });

  it('exposes a prefix that does not reveal the secret', () => {
    const issued = issueToken('publisher');
    expect(issued.prefix.startsWith('vsnk_ci_')).toBe(true);
    expect(issued.token.startsWith(issued.prefix)).toBe(true);
    expect(issued.prefix.length).toBeLessThan(issued.token.length - 20);
  });

  it('does not store the token itself anywhere in the hash', () => {
    const issued = issueToken('installation');
    expect(issued.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(issued.hash).not.toContain(issued.token.slice(-10));
  });
});

describe('tokenKindOf', () => {
  it('identifies each kind', () => {
    expect(tokenKindOf(issueToken('session').token)).toBe('session');
    expect(tokenKindOf(issueToken('installation').token)).toBe('installation');
    expect(tokenKindOf(issueToken('publisher').token)).toBe('publisher');
    expect(tokenKindOf(issueToken('claim').token)).toBe('claim');
  });

  it('does not confuse vsnk_c with vsnk_ci', () => {
    const publisher = issueToken('publisher');
    const claim = issueToken('claim');
    expect(tokenKindOf(publisher.token)).toBe('publisher');
    expect(tokenKindOf(claim.token)).toBe('claim');
  });

  it('rejects anything else', () => {
    expect(tokenKindOf('bearer abc')).toBeNull();
    expect(tokenKindOf('vsnk_x_aaa')).toBeNull();
    expect(tokenKindOf('')).toBeNull();
  });
});

describe('isWellFormed', () => {
  it('accepts a freshly issued token of the expected kind', () => {
    expect(isWellFormed(issueToken('session').token, 'session')).toBe(true);
  });

  it('rejects a token of the wrong kind, so a CI credential cannot pass as a session', () => {
    expect(isWellFormed(issueToken('publisher').token, 'session')).toBe(false);
  });

  it('rejects a truncated or padded secret', () => {
    const { token } = issueToken('session');
    expect(isWellFormed(token.slice(0, -1))).toBe(false);
    expect(isWellFormed(`${token}A`)).toBe(false);
  });
});

describe('hashesMatch', () => {
  it('matches identical hashes and rejects different ones', () => {
    const a = hashToken('one');
    expect(hashesMatch(a, hashToken('one'))).toBe(true);
    expect(hashesMatch(a, hashToken('two'))).toBe(false);
  });

  it('rejects on length mismatch without throwing', () => {
    expect(hashesMatch('abc', 'abcd')).toBe(false);
  });
});
