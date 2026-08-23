import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./app.css', import.meta.url)), 'utf8');

const block = (selector: string): string => {
  const start = css.indexOf(selector);
  if (start < 0) return '';
  return css.slice(start, css.indexOf('}', start));
};

describe('the press feedback', () => {
  it('scales down, and not to nothing', () => {
    const scale = /transform:\s*scale\(([\d.]+)\)/.exec(block('.vk-press:active'))?.[1];
    expect(Number(scale)).toBeGreaterThanOrEqual(0.95);
    expect(Number(scale)).toBeLessThan(1);
  });

  it('animates colour in the same declaration as the transform', () => {
    // Splitting these is the trap: a `transition-colors` utility beside .vk-press lands in
    // a later cascade layer, resets the shorthand, and the scale stops animating silently.
    const transition = block('.vk-press {');
    expect(transition).toMatch(/transform\s+\d+ms/);
    expect(transition).toMatch(/background-color\s+\d+ms/);
  });
});

describe('the dialog', () => {
  it('keeps itself in the top layer long enough to be seen leaving', () => {
    // Without both of these the exit is skipped entirely while the entrance still works,
    // so the loss does not show up in casual testing.
    const open = block('.vk-dialog {');
    expect(open).toMatch(/display\s+\d+ms\s+allow-discrete/);
    expect(open).toMatch(/overlay\s+\d+ms\s+allow-discrete/);
  });

  it('leaves faster than it arrives', () => {
    const enter = Number(/opacity\s+(\d+)ms/.exec(block('.vk-dialog {'))?.[1]);
    const exit = Number(/transition-duration:\s*(\d+)ms/.exec(block('.vk-dialog:not([open]) {'))?.[1]);
    expect(exit).toBeLessThan(enter);
  });

  it('never grows from nothing', () => {
    expect(css).not.toMatch(/scale\(0\)/);
  });
});

describe('the curves', () => {
  it('uses no ease-in anywhere', () => {
    // ease-in delays the first movement, the moment the reader is watching hardest, so a
    // dropdown on ease-in feels slower than the same duration on ease-out.
    const offenders = [...css.matchAll(/ease-in(?!-out)/g)];
    expect(offenders).toEqual([]);
  });

  it('keeps every interface transition under 300ms', () => {
    const durations = [...css.matchAll(/(\d+)ms/g)].map((match) => Number(match[1]));
    expect(durations.length).toBeGreaterThan(0);
    expect(Math.max(...durations)).toBeLessThanOrEqual(300);
  });
});

describe('reduced motion', () => {
  it('drops the movement but keeps the fade', () => {
    const start = css.indexOf('prefers-reduced-motion');
    const scope = css.slice(start, start + 700);
    expect(scope).toContain('transform: none');
    expect(scope).not.toContain('opacity: 0');
  });
});
