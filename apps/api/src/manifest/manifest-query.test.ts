import { describe, expect, it } from 'vitest';
import { ManifestQuery, reportedBy } from './manifest.controller.js';

const parse = (query: Record<string, string>) => ManifestQuery.safeParse(query);

/**
 * The query is how the console learns what is installed. Rejecting a report costs the
 * client its update, so what a client says about itself is bounded and then read against
 * the Product's own scheme -- never against one scheme for everybody.
 */
describe('what a client reports about itself', () => {
  it('accepts a build date, which is what firmware is numbered with', () => {
    const parsed = parse({ version: '2026.08.19', target: 'esp32' });
    expect(parsed.success).toBe(true);
    expect(parsed.success && reportedBy('date', parsed.data).version).toBe('2026.08.19');
  });

  it('accepts a semantic version on a Product numbered that way', () => {
    const parsed = parse({ version: '1.4.2' });
    expect(parsed.success && reportedBy('semver', parsed.data).version).toBe('1.4.2');
  });

  it('accepts a build date with a prerelease', () => {
    const parsed = parse({ version: '2026.08.21-beta.1' });
    expect(parsed.success && reportedBy('date', parsed.data).version).toBe('2026.08.21-beta.1');
  });

  /** Dropped, not refused: a display string must not cost a device its update. */
  it('drops a version written to the other scheme, and keeps the rest', () => {
    const parsed = parse({ version: '1.4.2', target: 'esp32' });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const reported = reportedBy('date', parsed.data);
    expect(reported.version).toBeUndefined();
    expect(reported.target).toBe('esp32');
  });

  it('drops nonsense rather than storing it', () => {
    const parsed = parse({ version: 'not-a-version' });
    expect(parsed.success && reportedBy('semver', parsed.data).version).toBeUndefined();
  });

  it('is happy with no version at all', () => {
    const parsed = parse({ target: 'esp32' });
    expect(parsed.success && reportedBy('date', parsed.data).version).toBeUndefined();
  });

  it('still bounds what it will take, so the column cannot be filled with a novel', () => {
    expect(parse({ version: 'x'.repeat(65) }).success).toBe(false);
  });

  it('still reads the server keys a client says it trusts', () => {
    const parsed = parse({ serverKeys: 'ad6PqB9l6chHDPwq,JzZlra4fh2d9Z4Rq' });
    expect(parsed.success && parsed.data.serverKeys).toEqual([
      'ad6PqB9l6chHDPwq',
      'JzZlra4fh2d9Z4Rq',
    ]);
  });
});
