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

/**
 * A cell's buttons, split by whether the reader has to open `⋯` to reach them. The menu's
 * own trigger is one glyph wide and is what makes the room, so it is not a label.
 */
function actions(cell: string): { labelled: number; behindMenu: number } {
  const menus = [...cell.matchAll(/<MoreActions\b[\s\S]*?<\/MoreActions>/g)].map((m) => m[0]);
  const rest = menus.reduce((text, menu) => text.replace(menu, ''), cell);
  const count = (text: string) => [...text.matchAll(/<Button\b/g)].length;
  return { labelled: count(rest), behindMenu: menus.reduce((n, m) => n + count(m), 0) };
}

const cells = sources(ROUTES).flatMap(({ path, text }) =>
  [...text.matchAll(/<Cell\b[^>]*>([\s\S]*?)<\/Cell>/g)]
    .map((match) => ({ path, ...actions(match[1]!) }))
    .filter((cell) => cell.labelled + cell.behindMenu > 0),
);

/**
 * Columns are declared, so a cell cannot widen to fit what is in it: a third button makes
 * the labels wrap and spill over the neighbouring column. Measured before this existed:
 * the access table's three buttons painted "Дати доступ до бети" across the date column.
 */
describe('a row keeps its actions inside its column', () => {
  it('finds the cells that act', () => {
    expect(cells.length).toBeGreaterThan(5);
  });

  it('moves the rare ones behind the menu once there are three', () => {
    const crowded = cells.filter((cell) => cell.labelled > 2);
    expect(crowded.map((cell) => `${cell.path}: ${cell.labelled} labelled`)).toEqual([]);
  });
});
