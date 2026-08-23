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
  it('accepts both separators, and the counter', () => {
    expect(parseDateVersion('2026.08.23')).toEqual({ year: 2026, month: 8, day: 23, build: 1 });
    expect(parseDateVersion('2026-08-23')).toEqual({ year: 2026, month: 8, day: 23, build: 1 });
    expect(parseDateVersion('2026.08.23.2')).toEqual({ year: 2026, month: 8, day: 23, build: 2 });
    expect(parseDateVersion('2026-08-23-7')).toEqual({ year: 2026, month: 8, day: 23, build: 7 });
  });

  it('refuses a separator that changes halfway', () => {
    expect(parseDateVersion('2026.08-23')).toBeNull();
    expect(parseDateVersion('2026-08.23')).toBeNull();
    expect(parseDateVersion('2026.08.23-2')).toBeNull();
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

  it('refuses a second spelling of the first build', () => {
    // The first build of a day carries no counter, so .1 would be 2026.08.23 twice.
    expect(parseDateVersion('2026.08.23.1')).toBeNull();
    expect(parseDateVersion('2026.08.23.0')).toBeNull();
    expect(parseDateVersion('2026.08.23.02')).toBeNull();
  });

  it('insists on padding, so the field widths never shift', () => {
    expect(parseDateVersion('2026.8.23')).toBeNull();
    expect(parseDateVersion('26.08.23')).toBeNull();
  });

  it('is not a semantic version, and does not claim to be', () => {
    expect(isValidVersion('semver', '2026.08.23')).toBe(false);
    expect(isValidVersion('date', '2026.08.23')).toBe(true);
    expect(isValidVersion('date', '1.4.2')).toBe(false);
    expect(isValidVersion('semver', '1.4.2')).toBe(true);
  });
});

describe('ordering build dates', () => {
  const newer = (a: string, b: string) => isNewerInScheme('date', a, b);

  it('walks year, month, day, then the counter', () => {
    expect(newer('2027.01.01', '2026.12.31')).toBe(true);
    expect(newer('2026.09.01', '2026.08.31')).toBe(true);
    expect(newer('2026.08.24', '2026.08.23')).toBe(true);
    expect(newer('2026.08.23.2', '2026.08.23')).toBe(true);
    expect(newer('2026.08.23.10', '2026.08.23.9')).toBe(true);
  });

  it('reads the counter as a number, not as text', () => {
    // '10' < '9' as strings, which is the whole reason this is parsed.
    expect(compareInScheme('date', '2026.08.23.10', '2026.08.23.9')).toBe(1);
  });

  it('calls two spellings of one build equal', () => {
    expect(compareInScheme('date', '2026.08.23', '2026-08-23')).toBe(0);
    expect(compareInScheme('date', '2026-08-23-4', '2026.08.23.4')).toBe(0);
  });

  it('leaves semver alone', () => {
    expect(isNewerInScheme('semver', '1.10.0', '1.9.0')).toBe(true);
    expect(isNewerInScheme('semver', '1.0.0', '1.0.0-rc.1')).toBe(true);
  });
});

describe('the key a database can hold', () => {
  it('gives one spelling to a build written two ways', () => {
    expect(versionKey('date', '2026-08-23')).toBe(versionKey('date', '2026.08.23'));
    expect(versionKey('date', '2026.08.23')).toBe('2026.08.23.1');
    expect(versionKey('date', '2026-08-23-2')).toBe('2026.08.23.2');
  });

  it('leaves a semantic version as it was written', () => {
    expect(versionKey('semver', '1.4.2-rc.1')).toBe('1.4.2-rc.1');
  });
});

describe('the numbers a release is ordered by', () => {
  it('maps a build date onto the same four columns as a semver', () => {
    expect(sortKey('date', '2026.08.23.3')).toEqual({
      major: 2026,
      minor: 8,
      patch: 23,
      build: 3,
    });
    expect(sortKey('semver', '1.4.2')).toEqual({ major: 1, minor: 4, patch: 2, build: 0 });
  });

  it('puts a later build of a day above the bare date', () => {
    expect(sortKey('date', '2026.08.23.2').build).toBeGreaterThan(
      sortKey('date', '2026.08.23').build,
    );
  });
});
