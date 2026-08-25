import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** Where a GitHub account may legitimately appear: prose, which a reader substitutes. */
const PROSE = /\.(md|txt)$/;
const SKIP = new Set([
  'node_modules',
  'dist',
  'build',
  '.git',
  'storage',
  'docs/examples',
  'action/dist',
]);

function files(directory: string, relative = ''): { path: string; text: string }[] {
  return readdirSync(join(ROOT, directory || '.')).flatMap((entry) => {
    const here = relative ? `${relative}/${entry}` : entry;
    if (SKIP.has(entry) || SKIP.has(here) || entry.startsWith('.env')) return [];
    const absolute = join(ROOT, directory, entry);
    if (statSync(absolute).isDirectory()) return files(join(directory, entry), here);
    if (PROSE.test(entry)) return [];
    try {
      return [{ path: here, text: readFileSync(absolute, 'utf8') }];
    } catch {
      return [];
    }
  });
}

/**
 * `owner/visnyk` in a `uses:` line, a package URL or an image name. This repository is
 * expected to change hands, and the console's publishing instructions once lived in three
 * translation files -- a rename would have left every reader following a dead reference.
 */
const OWNED = /github\.com[/:]([\w.-]+)\/visnyk|uses:\s*([\w.-]+)\/visnyk|ghcr\.io\/([\w.-]+)\//g;

const scanned = ['apps', 'packages', 'clients', 'deploy', '.github', ''].flatMap((d) =>
  files(d).filter((f) => (d === '' ? !f.path.includes('/') : true)),
);

describe('nothing outside prose names the account that owns this repository', () => {
  it('scans the tree', () => {
    expect(scanned.length).toBeGreaterThan(50);
    expect(scanned.some((f) => f.path === 'docker-compose.yml')).toBe(true);
  });

  it('finds no owner baked into code, configuration or workflows', () => {
    const offenders = scanned.flatMap(({ path, text }) =>
      [...text.matchAll(OWNED)]
        .map((m) => m[1] ?? m[2] ?? m[3]!)
        // `${{ github.repository_owner }}` and `<owner>` are the point, not a violation.
        .filter((owner) => !/^\$|^<|^\{/.test(owner))
        .map((owner) => `${path}: ${owner}`),
    );
    expect(offenders, 'read it from configuration instead').toEqual([]);
  });
});
