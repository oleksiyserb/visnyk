import { describe, expect, it } from 'vitest';
import { compareVersions, isNewer } from './semver.js';

describe('compareVersions', () => {
  it('orders by major, minor then patch', () => {
    expect(compareVersions('2.0.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.2.0', '1.10.0')).toBe(-1);
    expect(compareVersions('1.0.3', '1.0.3')).toBe(0);
  });

  it('ranks a release above its own prereleases', () => {
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBe(1);
    expect(compareVersions('1.0.0-rc.1', '1.0.0-rc.2')).toBe(-1);
    expect(compareVersions('1.0.0-alpha', '1.0.0-alpha.1')).toBe(-1);
  });

  it('sorts numeric prerelease parts numerically, not lexically', () => {
    expect(compareVersions('1.0.0-rc.9', '1.0.0-rc.10')).toBe(-1);
  });

  it('ignores build metadata', () => {
    expect(compareVersions('1.0.0+abc', '1.0.0+xyz')).toBe(0);
  });

  it('drives the update decision', () => {
    expect(isNewer('1.4.0', '1.3.9')).toBe(true);
    expect(isNewer('1.3.9', '1.3.9')).toBe(false);
  });
});
