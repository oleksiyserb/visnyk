import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import en from './en.json';

const SRC = fileURLToPath(new URL('..', import.meta.url));

type Tree = { [key: string]: string | Tree };

function walk(directory: string): { path: string; text: string }[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return entry === 'locales' ? [] : walk(path);
    if (!/\.tsx?$/.test(entry) || entry.includes('.test.')) return [];
    return [{ path, text: readFileSync(path, 'utf8') }];
  });
}

/**
 * The same search i18next does, and it is not only a walk down the dots: at every step it
 * will also take the rest of the key whole, which is how `error.auth.totp_invalid` finds
 * the flat `"auth.totp_invalid"` under `error`. Verified in the running console before
 * this was written -- a stricter reading of it reported three keys that in fact resolve.
 *
 * A key with a plural suffix is stored as `key_one`, `key_other`; any variant will do.
 */
function resolves(key: string, node: string | Tree | undefined = en as Tree): boolean {
  if (typeof node !== 'object' || node === undefined) return false;

  const leaf = node[key] ?? Object.entries(node).find(([name]) => name.startsWith(`${key}_`))?.[1];
  if (typeof leaf === 'string') return true;

  const at = key.indexOf('.');
  if (at === -1) return false;
  return resolves(key.slice(at + 1), node[key.slice(0, at)]);
}

const used = walk(SRC).flatMap(({ path, text }) =>
  [...text.matchAll(/\bt\('([a-zA-Z][\w.]*)'/g)].map((match) => ({ path, key: match[1]! })),
);

/**
 * The bundles are checked against each other elsewhere, which says nothing about a key
 * that is missing from all three: `enrollments.email` was written on a form and rendered
 * as its own name, in every language at once.
 */
describe('every key the interface asks for', () => {
  it('finds the calls', () => {
    expect(used.length).toBeGreaterThan(100);
  });

  it('exists in the English bundle', () => {
    const missing = used.filter(({ key }) => !resolves(key));
    expect(missing.map(({ path, key }) => `${key} (${path.split(/[\\/]/).pop()})`)).toEqual([]);
  });
});
