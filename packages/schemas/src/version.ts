import { z } from 'zod';
import { compareVersions, parseVersion, SemVer } from './semver.js';

/** How one Component's versions are written and ordered. See ADR-0012. */
export const VERSION_SCHEMES = ['semver', 'date'] as const;
export const VersionScheme = z.enum(VERSION_SCHEMES);
export type VersionScheme = z.infer<typeof VersionScheme>;

/**
 * `YYYY<sep>MM<sep>DD[<sep>N]`, where sep is `.` or `-`. The backreference is the point:
 * one separator throughout, so `2026.08-23` is not a version.
 */
const DATE_RE = /^(\d{4})([.-])(\d{2})\2(\d{2})(?:\2(\d+))?$/;

export interface ParsedDateVersion {
  year: number;
  month: number;
  day: number;
  /** The build within that day. Absent in the string means the first, which is 1. */
  build: number;
}

export function parseDateVersion(version: string): ParsedDateVersion | null {
  const m = DATE_RE.exec(version);
  if (!m) return null;

  const [year, month, day] = [Number(m[1]), Number(m[3]), Number(m[4])];
  const asDate = new Date(Date.UTC(year, month - 1, day));
  if (
    asDate.getUTCFullYear() !== year ||
    asDate.getUTCMonth() !== month - 1 ||
    asDate.getUTCDate() !== day
  ) {
    return null;
  }

  if (m[5] === undefined) return { year, month, day, build: 1 };

  // The first build of a day carries no counter, so an explicit 1 is a second spelling of
  // the same version. A leading zero is another. Both are refused rather than accepted.
  if (m[5].startsWith('0') || Number(m[5]) < 2) return null;
  return { year, month, day, build: Number(m[5]) };
}

export const DateVersion = z
  .string()
  .refine((value) => parseDateVersion(value) !== null, 'must be a build date, such as 2026.08.23');

export function isValidVersion(scheme: VersionScheme, version: string): boolean {
  return scheme === 'semver'
    ? SemVer.safeParse(version).success
    : parseDateVersion(version) !== null;
}

/**
 * Ordering is on the parsed values, never on the string: `2026.08.23` and `2026-08-23`
 * are one build written two ways, and comparing text would call them different.
 */
export function compareInScheme(scheme: VersionScheme, a: string, b: string): number {
  if (scheme === 'semver') return compareVersions(a, b);

  const [x, y] = [parseDateVersion(a), parseDateVersion(b)];
  if (!x || !y) throw new Error(`not a build date: ${!x ? a : b}`);
  for (const key of ['year', 'month', 'day', 'build'] as const) {
    if (x[key] !== y[key]) return x[key] < y[key] ? -1 : 1;
  }
  return 0;
}

export const isNewerInScheme = (scheme: VersionScheme, candidate: string, current: string): boolean =>
  compareInScheme(scheme, candidate, current) > 0;

/**
 * One spelling per build, for a uniqueness check the database can hold. Two versions with
 * the same key are the same release, however they were typed.
 */
export function versionKey(scheme: VersionScheme, version: string): string {
  if (scheme === 'semver') return version;
  const parsed = parseDateVersion(version);
  if (!parsed) throw new Error(`not a build date: ${version}`);
  const { year, month, day, build } = parsed;
  return `${year}.${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')}.${build}`;
}

/** The four numbers a release is ordered by, whichever scheme wrote it. */
export function sortKey(
  scheme: VersionScheme,
  version: string,
): { major: number; minor: number; patch: number; build: number } {
  if (scheme === 'semver') {
    const { major, minor, patch } = parseVersion(version);
    return { major, minor, patch, build: 0 };
  }
  const parsed = parseDateVersion(version);
  if (!parsed) throw new Error(`not a build date: ${version}`);
  return { major: parsed.year, minor: parsed.month, patch: parsed.day, build: parsed.build };
}
