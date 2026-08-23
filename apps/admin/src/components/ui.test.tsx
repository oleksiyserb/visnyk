import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Input, Select } from './ui.jsx';

/**
 * `w-full` is emitted after `w-auto`, so writing both leaves the control full width
 * however the class attribute is ordered. That is what stacked the Access filters into
 * a column, and it looks like nothing is wrong -- the classes are all there.
 */
describe('a control the caller sized itself', () => {
  it('does not keep the default width on an input', () => {
    const html = renderToString(<Input className="w-auto" />);
    expect(html).toContain('w-auto');
    expect(html).not.toContain('w-full');
  });

  it('does not keep the default width on a select', () => {
    const html = renderToString(<Select className="w-40" />);
    expect(html).toContain('w-40');
    expect(html).not.toContain('w-full');
  });

  it('still fills its container when the caller says nothing', () => {
    expect(renderToString(<Input />)).toContain('w-full');
  });

  /** A minimum is not a width: it must not turn the default off. */
  it('keeps the default beside a minimum width', () => {
    const html = renderToString(<Input className="min-w-56" />);
    expect(html).toContain('min-w-56');
    expect(html).toContain('w-full');
  });
});
