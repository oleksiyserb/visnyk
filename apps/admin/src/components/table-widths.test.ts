import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROUTES = fileURLToPath(new URL('../routes', import.meta.url));

function sources(directory: string): { path: string; text: string }[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return sources(path);
    if (!entry.endsWith('.tsx') || entry.includes('.test.')) return [];
    return [{ path, text: readFileSync(path, 'utf8') }];
  });
}

/** Splits an array literal on its own commas: a heading may be `t('x')`, and nest. */
function entries(literal: string): string[] {
  const found: string[] = [];
  let depth = 0;
  let current = '';
  for (const character of literal) {
    if ('([{'.includes(character)) depth++;
    else if (')]}'.includes(character)) depth--;
    if (character === ',' && depth === 0) {
      found.push(current);
      current = '';
    } else current += character;
  }
  if (current.trim()) found.push(current);
  return found.filter((entry) => entry.trim().length > 0);
}

const files = sources(ROUTES);
const tables = files.flatMap(({ path, text }) =>
  [...text.matchAll(/<Table\b[\s\S]{0,400}?head=\{\[/g)].map((match) => ({
    path,
    at: match.index,
    opening: match[0],
  })),
);

/**
 * A table left to size itself takes its columns from whatever is in it that day, so two
 * tables of the same shape line up only by accident and a longer value moves the whole
 * grid. Measured before this existed: the two product tables put the same four headings
 * up to 121px apart, and one long label made an audit row twice as tall as its
 * neighbours. Declared widths are what stop both.
 */
describe('every table declares its columns', () => {
  it('finds the tables', () => {
    expect(tables.length).toBeGreaterThan(10);
  });

  it('leaves none of them to guess', () => {
    const guessing = tables.filter((table) => !table.opening.includes('widths='));
    expect(guessing.map((table) => table.path)).toEqual([]);
  });

  it('gives each one a share of the table that adds up to the whole of it', () => {
    for (const { path, text } of files) {
      for (const match of text.matchAll(/widths=\{\[([^\]]*)\]\}/g)) {
        const shares = [...match[1]!.matchAll(/'(\d+(?:\.\d+)?)%'/g)].map((m) => Number(m[1]));
        expect(shares.length, `${path}: widths must be percentages`).toBeGreaterThan(0);
        expect(shares.reduce((a, b) => a + b, 0), `${path}: ${match[1]}`).toBe(100);
      }
    }
  });

  it('gives each table exactly as many widths as it has headings', () => {
    for (const { path, text } of files) {
      for (const match of text.matchAll(/widths=\{\[([\s\S]*?)\]\}\s*head=\{\[([\s\S]*?)\]\}/g)) {
        const widths = entries(match[1]!).length;
        const headings = entries(match[2]!).length;
        expect(widths, `${path}: ${widths} widths for ${headings} headings`).toBe(headings);
      }
    }
  });
});
