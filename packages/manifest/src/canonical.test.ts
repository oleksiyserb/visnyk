import { describe, expect, it } from 'vitest';
import { canonicalize } from './canonical.js';

const BACKSLASH = String.fromCharCode(92);
const TAB = String.fromCharCode(9);

describe('canonicalize', () => {
  it('sorts object keys so signer and verifier agree', () => {
    expect(canonicalize({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(canonicalize({ a: 2, b: 1 })).toBe(canonicalize({ b: 1, a: 2 }));
  });

  it('sorts nested keys too', () => {
    expect(canonicalize({ z: { y: 1, x: 2 } })).toBe('{"z":{"x":2,"y":1}}');
  });

  it('drops undefined properties, matching optional schema fields', () => {
    expect(canonicalize({ a: 1, notes: undefined })).toBe('{"a":1}');
  });

  it('preserves array order', () => {
    expect(canonicalize([3, 1, 2])).toBe('[3,1,2]');
  });

  it('leaves non-ASCII unescaped', () => {
    expect(canonicalize('Вісник')).toBe('"Вісник"');
  });

  it('escapes quotes, backslashes and control characters, and round-trips', () => {
    const tricky = `a"b${BACKSLASH}c${TAB}d`;
    expect(canonicalize(tricky)).toBe(JSON.stringify(tricky));
    expect(JSON.parse(canonicalize(tricky))).toBe(tricky);
  });

  it('refuses values that cannot be signed unambiguously', () => {
    expect(() => canonicalize(Number.NaN)).toThrow();
    expect(() => canonicalize(() => 1)).toThrow();
  });
});
