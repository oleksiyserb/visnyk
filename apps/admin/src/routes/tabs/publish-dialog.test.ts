import { describe, expect, it } from 'vitest';
import { parseRelease } from './PublishDialog.jsx';

const signed = (artifacts: unknown) => ({
  descriptor: {
    schema: 'visnyk.release/3',
    productSlug: 'atlas-desktop-01c2e3e3f5',
    versioning: 'semver',
    channel: 'stable',
    version: '1.4.2',
    releasedAt: '2026-08-01T00:00:00.000Z',
    artifacts,
  },
  signature: 'a'.repeat(86),
  keyId: 'JzZlra4fh2d9Z4Rq',
});

const reason = (value: unknown): string => {
  try {
    parseRelease(JSON.stringify(value));
    return 'accepted';
  } catch (cause) {
    return cause instanceof Error ? cause.message : 'unknown';
  }
};

/**
 * A release nobody can install is not a release. The signer refuses one, the server
 * refuses one, and this is the place a person finds out which of the two things is wrong
 * with the file they picked -- it used to say "not a signed release" for both.
 */
describe('the release file somebody picks', () => {
  it('is taken when it carries a build for a platform', () => {
    expect(
      reason(
        signed([
          { target: 'windows-x64', filename: 'Setup.exe', sizeBytes: 1024, sha256: 'a'.repeat(64) },
        ]),
      ),
    ).toBe('accepted');
  });

  it('is refused for naming no platform, and says so', () => {
    expect(reason(signed([]))).toBe('no-platforms');
  });

  it('says the same when the field is missing altogether', () => {
    const { artifacts, ...descriptor } = signed([]).descriptor;
    void artifacts;
    expect(reason({ ...signed([]), descriptor })).toBe('no-platforms');
  });

  it('still distinguishes a file that is not a release at all', () => {
    expect(reason({ hello: 'world' })).toBe('not-a-release');
    expect(reason({ ...signed([{ target: 'windows-x64' }]), signature: undefined })).toBe(
      'not-a-release',
    );
  });
});
