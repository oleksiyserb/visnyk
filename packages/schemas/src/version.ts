import { z } from 'zod';
import {
  comparePrerelease,
  compareVersions,
  parsePrerelease,
  parseVersion,
  PRERELEASE_RE,
  SemVer,
} from './semver.js';

/** How one Product's versions are written and ordered. See ADR-0013. */
export const VERSION_SCHEMES = ['semver', 'date'] as const;
export const VersionScheme = z.enum(VERSION_SCHEMES);
export type VersionScheme = z.infer<typeof VersionScheme>;

/**
 * `YYYY.MM.DD`, optionally with a prerelease tag written exactly as semver writes one:
 * `2026.08.23`, `2026.08.23-beta.1`. Zero-padded, which is the only thing that keeps it
 * from being a semantic version outright.
 */
const DATE_RE = new RegExp(
  String.raw`^(\d{4})\.(\d{2})\.(\d{2})` + `(?:-(${PRERELEASE_RE.source}))?$`,
);

export interface ParsedDateVersion {
  year: number;
  month: number;
  day: number;
  prerelease: readonly (string | number)[];
}

export function parseDateVersion(version: string): ParsedDateVersion | null {
  const m = DATE_RE.exec(version);
  if (!m) return null;

  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const asDate = new Date(Date.UTC(year, month - 1, day));
  if (
    asDate.getUTCFullYear() !== year ||
    asDate.getUTCMonth() !== month - 1 ||
    asDate.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day, prerelease: parsePrerelease(m[4]) };
}

export const DateVersion = z
  .string()
  .refine(
    (value) => parseDateVersion(value) !== null,
    'must be a build date, such as 2026.08.23 or 2026.08.23-beta.1',
  );

export function isValidVersion(scheme: VersionScheme, version: string): boolean {
  return scheme === 'semver'
    ? SemVer.safeParse(version).success
    : parseDateVersion(version) !== null;
}

export function compareInScheme(scheme: VersionScheme, a: string, b: string): number {
  if (scheme === 'semver') return compareVersions(a, b);

  const [x, y] = [parseDateVersion(a), parseDateVersion(b)];
  if (!x || !y) throw new Error(`not a build date: ${!x ? a : b}`);
  for (const key of ['year', 'month', 'day'] as const) {
    if (x[key] !== y[key]) return x[key] < y[key] ? -1 : 1;
  }
  return comparePrerelease(x.prerelease, y.prerelease);
}

export const isNewerInScheme = (
  scheme: VersionScheme,
  candidate: string,
  current: string,
): boolean => compareInScheme(scheme, candidate, current) > 0;

/**
 * One spelling per build, for a uniqueness check the database can hold. Both schemes are
 * already canonical -- there is no second way to write either -- so the version is its
 * own key, and this exists so callers need not know that.
 */
export function versionKey(scheme: VersionScheme, version: string): string {
  if (!isValidVersion(scheme, version)) throw new Error(`not a ${scheme} version: ${version}`);
  return version;
}

/** The three numbers and the tag a release is ordered by, whichever scheme wrote it. */
export function sortKey(
  scheme: VersionScheme,
  version: string,
): { major: number; minor: number; patch: number; prerelease: string } {
  if (scheme === 'semver') {
    const { major, minor, patch, prerelease } = parseVersion(version);
    return { major, minor, patch, prerelease: prerelease.join('.') };
  }
  const parsed = parseDateVersion(version);
  if (!parsed) throw new Error(`not a build date: ${version}`);
  return {
    major: parsed.year,
    minor: parsed.month,
    patch: parsed.day,
    prerelease: parsed.prerelease.join('.'),
  };
}
