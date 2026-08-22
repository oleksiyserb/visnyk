import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { SignedManifest, SignedReleaseDescriptor } from '@visnyk/schemas';
import { compareVersions } from '@visnyk/schemas';
import { canonicalize } from './canonical.js';
import { verifyDescriptor } from './sign.js';
import { verifySignedManifest } from './verify.js';

/**
 * The same vectors the Python reference client runs. Their whole point is to fail here
 * the moment the server's idea of what gets signed drifts from the published protocol.
 */
const HERE = fileURLToPath(new URL('../../../docs/conformance/', import.meta.url));

const read = <T>(path: string): T => JSON.parse(readFileSync(`${HERE}${path}`, 'utf8')) as T;

interface IndexFile {
  vectors: { file: string; name: string; kind: string }[];
}

interface Vector {
  name: string;
  kind: string;
  why: string;
  input: unknown;
  publicKey?: string;
  now?: string;
  releaseKeys?: Record<string, string>;
  serverKeys?: Record<string, string>;
  lastAcceptedSerial?: number | null;
  cases?: { candidate: string; current: string; newer: boolean }[];
  expect: {
    bytes?: string;
    result?: 'accept' | 'reject';
    code?: string;
    releases?: string[];
    skipped?: string[];
  };
}

const index = read<IndexFile>('index.json');
const vectors = index.vectors.map((entry) => read<Vector>(`vectors/${entry.file}`));
const of = (kind: string) => vectors.filter((vector) => vector.kind === kind);

describe('conformance: canonical JSON', () => {
  it.each(of('canonical'))('$name', (vector) => {
    expect(canonicalize(vector.input), vector.why).toBe(vector.expect.bytes);
  });
});

describe('conformance: release descriptors', () => {
  it.each(of('descriptor'))('$name', (vector) => {
    const result = verifyDescriptor(vector.input as SignedReleaseDescriptor, vector.publicKey!);
    if (vector.expect.result === 'accept') {
      expect(result.ok, vector.why).toBe(true);
    } else {
      expect(result.ok, vector.why).toBe(false);
      if (!result.ok) expect(result.code, vector.why).toBe(vector.expect.code);
    }
  });
});

describe('conformance: manifests', () => {
  it.each(of('manifest'))('$name', (vector) => {
    const result = verifySignedManifest(vector.input as SignedManifest, {
      releaseKeys: vector.releaseKeys!,
      serverKeys: vector.serverKeys!,
      now: new Date(vector.now!),
      ...(vector.lastAcceptedSerial !== null
        ? { lastAcceptedSerial: vector.lastAcceptedSerial! }
        : {}),
    });

    if (vector.expect.result === 'reject') {
      expect(result.ok, vector.why).toBe(false);
      if (!result.ok) expect(result.code, vector.why).toBe(vector.expect.code);
      return;
    }

    expect(result.ok, vector.why).toBe(true);
    if (!result.ok) return;
    expect(result.value.manifest.releases.map((r) => r.descriptor.version)).toEqual(
      vector.expect.releases,
    );
    expect(result.value.skipped.map((s) => s.version)).toEqual(vector.expect.skipped);
  });
});

describe('conformance: semver precedence', () => {
  it.each(of('semver'))('$name', (vector) => {
    for (const item of vector.cases!) {
      expect(
        compareVersions(item.candidate, item.current) > 0,
        `${item.candidate} vs ${item.current}: ${vector.why}`,
      ).toBe(item.newer);
    }
  });
});
