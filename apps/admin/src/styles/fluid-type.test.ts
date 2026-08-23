import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./app.css', import.meta.url)), 'utf8');

const rootFontSize = (): string => {
  const match = /html\s*\{[^}]*font-size:\s*([^;]+);/.exec(css);
  return match?.[1]?.trim() ?? '';
};

/**
 * The console scales from one rule, and that rule is easy to "simplify" into something
 * that looks equivalent and quietly breaks zoom for everyone who needs it.
 */
describe('the root font size', () => {
  it('scales with the viewport', () => {
    expect(rootFontSize()).toContain('vw');
  });

  it('keeps a rem term, so browser zoom and OS text size still work', () => {
    // A size in raw vw ignores both. The reader is then left with text they cannot
    // enlarge — the exact complaint this rule exists to answer.
    // Not /\brem\b/: there is no word boundary between the digit and the unit in "1rem".
    expect(rootFontSize()).toMatch(/[\d.]rem/);
  });

  it('is bounded at both ends', () => {
    const size = rootFontSize();
    expect(size.startsWith('clamp(')).toBe(true);
    const [min, , max] = size.replace(/^clamp\(|\)$/g, '').split(',');
    expect(min?.trim()).toMatch(/rem$/);
    expect(max?.trim()).toMatch(/rem$/);
  });

  it('never shrinks below the browser default', () => {
    const min = rootFontSize().replace(/^clamp\(/, '').split(',')[0]?.trim() ?? '';
    expect(Number.parseFloat(min)).toBeGreaterThanOrEqual(1);
  });
});

describe('the disclosure marker', () => {
  it('is driven by a custom property on the element, not a rule on the pseudo-element', () => {
    // A pseudo-element's computed style cannot be asserted on reliably; a property the
    // button carries can be, which is why the angle lives there.
    expect(css).toContain('--vk-marker-angle');
    expect(css).toMatch(/\.vk-disclosure\[aria-expanded='true'\]\s*\{\s*--vk-marker-angle/);
  });

  it('looks like a control rather than a character', () => {
    const block = /\.vk-disclosure\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(block).toContain('border');
  });
});
