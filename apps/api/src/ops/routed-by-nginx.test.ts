import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('..', import.meta.url));
const NGINX = readFileSync(
  fileURLToPath(new URL('../../../../deploy/nginx/visnyk.conf', import.meta.url)),
  'utf8',
);

function controllers(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return controllers(path);
    if (!entry.endsWith('.controller.ts')) return [];
    const source = readFileSync(path, 'utf8');
    return [...source.matchAll(/@Controller\('([^']*)'\)/g)].map((m) => m[1]!);
  });
}

/** `admin/products/:productSlug` and `admin/audit` are both served by `/admin/`. */
const prefixOf = (route: string): string => `/${route.split('/')[0]!}/`;

/**
 * Deliberately not reachable from outside. The container's own healthcheck talks to the
 * port directly, so exposing this would only tell strangers whether the database is up.
 */
const INTERNAL = new Set(['/health/']);

const served = [...new Set(controllers(SRC).map(prefixOf))]
  .filter((prefix) => !INTERNAL.has(prefix))
  .sort();
const locations = new Set(
  [...NGINX.matchAll(/location\s+(\/[^\s{]*)/g)].map((m) => m[1]!).filter((l) => l !== '/'),
);

/**
 * Measured before this existed: `/device/` was added to the application and never to the
 * reverse proxy, so provisioning fell through to the location that serves the console and
 * answered from disk. It worked in development, where there is no nginx, and nowhere else.
 */
describe('every route prefix the application serves', () => {
  it('finds them', () => {
    expect(served).toContain('/admin/');
    expect(served.length).toBeGreaterThan(3);
  });

  it('is either routed or deliberately internal', () => {
    const unrouted = served.filter((prefix) => !locations.has(prefix));
    expect(unrouted, `add a location block for these in deploy/nginx/visnyk.conf`).toEqual([]);
  });
});
