import { describe, expect, it } from 'vitest';
import {
  compareInScheme,
  isNewerInScheme,
  isValidVersion,
  parseDateVersion,
  sortKey,
  versionKey,
} from './version.js';

describe('a build date', () => {
  it('is a padded date, optionally with a prerelease tag', () => {
    expect(parseDateVersion('2026.08.23')).toEqual({
      year: 2026,
      month: 8,
      day: 23,
      prerelease: [],
    });
    expect(parseDateVersion('2026.08.23-beta.1')).toEqual({
      year: 2026,
      month: 8,
      day: 23,
      prerelease: ['beta', 1],
    });
  });

  it('refuses the separators and counters of the old private spelling', () => {
    // `-` now introduces a prerelease, so it can no longer separate the fields.
    expect(parseDateVersion('2026-08-23')).toBeNull();
    expect(parseDateVersion('2026.08.23.2')).toBeNull();
    expect(parseDateVersion('2026.08-23')).toBeNull();
  });

  it('refuses a date that never happened', () => {
    expect(parseDateVersion('2026.02.30')).toBeNull();
    expect(parseDateVersion('2026.13.01')).toBeNull();
    expect(parseDateVersion('2026.00.10')).toBeNull();
    expect(parseDateVersion('2025.02.29')).toBeNull();
  });

  it('accepts a leap day that did', () => {
    expect(parseDateVersion('2028.02.29')).toMatchObject({ day: 29 });
  });

  it('insists on padding, so the field widths never shift', () => {
    expect(parseDateVersion('2026.8.23')).toBeNull();
    expect(parseDateVersion('26.08.23')).toBeNull();
  });

  it('holds prerelease tags to the same grammar semver does', () => {
    expect(parseDateVersion('2026.08.23-rc.01')).toBeNull();
    expect(parseDateVersion('2026.08.23-')).toBeNull();
    expect(parseDateVersion('2026.08.23-rc..1')).toBeNull();
  });

  /** Zero padding is the only thing between the two, and it is enough. */
  it('is not a semantic version, and does not claim to be', () => {
    expect(isValidVersion('semver', '2026.08.23')).toBe(false);
    expect(isValidVersion('date', '2026.08.23')).toBe(true);
    expect(isValidVersion('date', '1.4.2')).toBe(false);
    expect(isValidVersion('semver', '1.4.2')).toBe(true);
  });
});

describe('ordering build dates', () => {
  const newer = (a: string, b: string) => isNewerInScheme('date', a, b);

  it('walks year, month, then day', () => {
    expect(newer('2027.01.01', '2026.12.31')).toBe(true);
    expect(newer('2026.09.01', '2026.08.31')).toBe(true);
    expect(newer('2026.08.24', '2026.08.23')).toBe(true);
  });

  it('puts a release above its own prereleases', () => {
    expect(newer('2026.08.23', '2026.08.23-beta.1')).toBe(true);
    expect(newer('2026.08.23-beta.2', '2026.08.23-beta.1')).toBe(true);
    expect(newer('2026.08.23-beta.1', '2026.08.23-alpha.9')).toBe(true);
  });

  it('reads a numeric tag as a number, not as text', () => {
    // '10' < '9' as strings, which is the whole reason this is parsed.
    expect(compareInScheme('date', '2026.08.23-rc.10', '2026.08.23-rc.9')).toBe(1);
  });

  it('leaves semver alone', () => {
    expect(isNewerInScheme('semver', '1.10.0', '1.9.0')).toBe(true);
    expect(isNewerInScheme('semver', '1.0.0', '1.0.0-rc.1')).toBe(true);
  });
});

describe('the key a database can hold', () => {
  it('is the version itself, both schemes having one spelling each', () => {
    expect(versionKey('date', '2026.08.23')).toBe('2026.08.23');
    expect(versionKey('date', '2026.08.23-beta.1')).toBe('2026.08.23-beta.1');
    expect(versionKey('semver', '1.4.2-rc.1')).toBe('1.4.2-rc.1');
  });

  it('refuses a version the scheme does not describe', () => {
    expect(() => versionKey('date', '1.4.2')).toThrow();
    expect(() => versionKey('semver', '2026.08.23')).toThrow();
  });
});

describe('the numbers a release is ordered by', () => {
  it('maps a build date onto the same columns as a semver', () => {
    expect(sortKey('date', '2026.08.23-rc.3')).toEqual({
      major: 2026,
      minor: 8,
      patch: 23,
      prerelease: 'rc.3',
    });
    expect(sortKey('semver', '1.4.2')).toEqual({
      major: 1,
      minor: 4,
      patch: 2,
      prerelease: '',
    });
  });

  /** Empty sorts after any tag, which is how the release outranks its prereleases. */
  it('gives a finished build an empty tag', () => {
    expect(sortKey('date', '2026.08.23').prerelease).toBe('');
  });
});
