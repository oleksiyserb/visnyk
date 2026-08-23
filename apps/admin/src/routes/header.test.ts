import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('./layout.tsx', import.meta.url)), 'utf8');

const headerBar = (): string => {
  const at = source.indexOf('vk-container flex');
  return source.slice(at, source.indexOf('"', at));
};

/**
 * Measured before this existed: the bar overflowed a 375px viewport by 448px, putting
 * sign-out off-screen entirely. Everything below is what stops it coming back.
 */
describe('the header bar', () => {
  it('wraps instead of pushing the page sideways', () => {
    expect(headerBar()).toContain('flex-wrap');
  });

  it('states a minimum height, not a fixed one', () => {
    // A fixed h-11 cannot hold a second row, so wrapping alone would clip it.
    const bar = headerBar();
    expect(bar).toContain('min-h-11');
    // Not /\bh-11\b/: a hyphen is a word boundary, so that matches inside min-h-11.
    expect(bar).not.toMatch(/(?<!min-)\bh-11\b/);
  });

  it('lets the nav shrink and scroll rather than force the row wider', () => {
    const nav = source.slice(source.indexOf('<nav'), source.indexOf('</nav>'));
    expect(nav).toContain('min-w-0');
    expect(nav).toContain('overflow-x-auto');
  });

  it('drops the signed-in identifier on a narrow screen', () => {
    // It is the one item in the bar that is decoration rather than navigation.
    const identifier = source.slice(source.indexOf('me.data.identifier') - 120, source.indexOf('me.data.identifier'));
    expect(identifier).toContain('hidden');
    expect(identifier).toMatch(/sm:(inline|block)/);
  });
});
