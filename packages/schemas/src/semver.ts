import { z } from 'zod';

/** Shared with the date scheme, which spells its prerelease tags exactly the same way. */
export const PRERELEASE_RE =
  /(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*/;

const SEMVER_RE = new RegExp(
  String.raw`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)` +
    `(?:-(${PRERELEASE_RE.source}))?` +
    String.raw`(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$`,
);

export const SemVer = z.string().regex(SEMVER_RE, 'must be a semantic version');

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: readonly (string | number)[];
}

/** Numeric identifiers compare as numbers, so `rc.9` precedes `rc.10`. */
export function parsePrerelease(tag: string | undefined): (string | number)[] {
  return tag ? tag.split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : [];
}

export function parseVersion(version: string): ParsedVersion {
  const m = SEMVER_RE.exec(version);
  if (!m) throw new Error(`not a semantic version: ${version}`);
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: parsePrerelease(m[4]),
  };
}

export function comparePrerelease(
  a: ParsedVersion['prerelease'],
  b: ParsedVersion['prerelease'],
): number {
  // Absent prerelease outranks present: 1.0.0 is newer than 1.0.0-rc.1.
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** Returns -1, 0 or 1. Build metadata is ignored, per the semver spec. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  return comparePrerelease(pa.prerelease, pb.prerelease);
}

export const isNewer = (candidate: string, current: string): boolean =>
  compareVersions(candidate, current) > 0;
