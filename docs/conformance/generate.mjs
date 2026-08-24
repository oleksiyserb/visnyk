/**
 * Regenerates the conformance vectors. Run after any change to what gets signed:
 *   node docs/conformance/generate.mjs
 *
 * Keys and timestamps are fixed, so regenerating an unchanged protocol produces an
 * identical tree and `git diff` stays empty.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canonicalize,
  keyIdOf,
  publicKeyOf,
  signCanonical,
  signDescriptor,
  signManifest,
} from '../../packages/manifest/dist/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'vectors');

// Fixed seeds: the vectors must be byte-identical every time they are regenerated.
const seed = (byte) => Buffer.alloc(32, byte).toString('base64url');
const RELEASE = seed(0x11);
const SERVER = seed(0x22);
const ROGUE = seed(0x33);
const FIRMWARE = seed(0x44);

const keys = {
  release: {
    privateKey: RELEASE,
    publicKey: publicKeyOf(RELEASE),
    keyId: keyIdOf(publicKeyOf(RELEASE)),
  },
  server: {
    privateKey: SERVER,
    publicKey: publicKeyOf(SERVER),
    keyId: keyIdOf(publicKeyOf(SERVER)),
  },
  rogue: { privateKey: ROGUE, publicKey: publicKeyOf(ROGUE), keyId: keyIdOf(publicKeyOf(ROGUE)) },
  firmware: {
    privateKey: FIRMWARE,
    publicKey: publicKeyOf(FIRMWARE),
    keyId: keyIdOf(publicKeyOf(FIRMWARE)),
  },
};

const SLUG = 'demo-product-000001';
const FIRMWARE_SLUG = 'sensor-firmware-000002';
const NOW = '2026-08-22T12:00:00.000Z';
const sha = (c) => c.repeat(64);

const descriptor = (over = {}) => ({
  schema: 'visnyk.release/3',
  productSlug: SLUG,
  versioning: 'semver',
  channel: 'stable',
  version: '1.4.2',
  releasedAt: '2026-08-01T00:00:00.000Z',
  artifacts: [{ target: 'windows-x64', filename: 'Setup.exe', sizeBytes: 1024, sha256: sha('a') }],
  ...over,
});

const entry = (signed, targets = ['windows-x64']) => ({
  ...signed,
  downloads: Object.fromEntries(
    targets.map((t) => [
      t,
      { url: `https://updates.example.com/d/${SLUG}/artifact/${t}`, expiresAt: NOW },
    ]),
  ),
});

const manifest = (over = {}) => ({
  schema: 'visnyk.manifest/3',
  productSlug: SLUG,
  productName: 'Demo Product',
  serial: 42,
  issuedAt: '2026-08-22T11:55:00.000Z',
  expiresAt: '2026-08-22T23:55:00.000Z',
  entitledChannels: ['stable'],
  carries: [],
  releases: [entry(signDescriptor(descriptor(), RELEASE))],
  ...over,
});

const clone = (value) => JSON.parse(JSON.stringify(value));

const vectors = [];
const add = (v) => vectors.push(v);

// --- canonical JSON: no crypto, and where most ports break first ------------

const canonicalCase = (name, why, value) =>
  add({ name, kind: 'canonical', why, input: value, expect: { bytes: canonicalize(value) } });

canonicalCase('canonical-key-order', 'Keys are sorted, not left in insertion order.', {
  version: '1.0.0',
  channel: 'stable',
  artifacts: [],
});
canonicalCase(
  'canonical-cyrillic',
  'Non-ASCII stays literal UTF-8. Libraries that escape to \\uXXXX by default break every signature over Ukrainian release notes.',
  { notes: 'Виправлено помилку синхронізації', title: 'Вісник' },
);
canonicalCase(
  'canonical-explicit-null',
  'An explicit null is serialised as null, never dropped. Implementations that strip nulls diverge from the signer.',
  { notes: null, version: '1.0.0' },
);
canonicalCase(
  'canonical-absent-vs-null',
  'An absent field contributes nothing at all — this is what an omitted optional looks like on the wire.',
  { version: '1.0.0' },
);
canonicalCase(
  'canonical-escapes',
  'Quotes, backslashes and control characters escape as JSON requires.',
  {
    s: `a"b${String.fromCharCode(92)}c${String.fromCharCode(9)}d`,
  },
);
canonicalCase('canonical-nested', 'Nested objects sort too; array order is preserved.', {
  z: { y: 1, x: 2 },
  a: [3, 1, 2],
});
canonicalCase(
  'canonical-numbers',
  'Integers are written plainly; the protocol never signs floats.',
  {
    sizeBytes: 31457280,
    zero: 0,
  },
);

// --- release descriptors ----------------------------------------------------

const descriptorCase = (name, why, signed, publicKey, expect) =>
  add({ name, kind: 'descriptor', why, publicKey, input: signed, expect });

descriptorCase(
  'descriptor-valid',
  'The baseline. If this fails, canonicalisation or Ed25519 is wrong.',
  signDescriptor(descriptor(), RELEASE),
  keys.release.publicKey,
  { result: 'accept' },
);
descriptorCase(
  'descriptor-valid-cyrillic-notes',
  'Same, with non-ASCII inside the signed payload.',
  signDescriptor(descriptor({ notes: 'Виправлено помилку синхронізації' }), RELEASE),
  keys.release.publicKey,
  { result: 'accept' },
);
descriptorCase(
  'descriptor-valid-no-notes',
  'The optional field is absent and must not be serialised as null.',
  signDescriptor(descriptor(), RELEASE),
  keys.release.publicKey,
  { result: 'accept' },
);

const legacyDescriptor = {
  ...descriptor(),
  schema: 'visnyk.release/2',
  component: 'desktop',
};
descriptorCase(
  'descriptor-unsupported-schema',
  'A document from an older schema version, correctly signed. It must be refused on the schema, not read with the rules of the current one. A verifier that checks the signature first and the schema never would accept it.',
  {
    descriptor: legacyDescriptor,
    signature: signCanonical(legacyDescriptor, RELEASE),
    keyId: keys.release.keyId,
  },
  keys.release.publicKey,
  { result: 'reject', code: 'schema.unsupported' },
);

const tamperedVersion = clone(signDescriptor(descriptor(), RELEASE));
tamperedVersion.descriptor.version = '9.9.9';
descriptorCase(
  'descriptor-tampered-version',
  'A server pushing a different version than was signed.',
  tamperedVersion,
  keys.release.publicKey,
  { result: 'reject', code: 'release.signature_invalid' },
);

const tamperedHash = clone(signDescriptor(descriptor(), RELEASE));
tamperedHash.descriptor.artifacts[0].sha256 = sha('b');
descriptorCase(
  'descriptor-tampered-hash',
  'Swapping the artifact hash so a different binary would pass the download check.',
  tamperedHash,
  keys.release.publicKey,
  { result: 'reject', code: 'release.signature_invalid' },
);

descriptorCase(
  'descriptor-wrong-key',
  'Signed by a key the client does not trust.',
  signDescriptor(descriptor(), ROGUE),
  keys.release.publicKey,
  { result: 'reject', code: 'release.unknown_signing_key' },
);

const forgedKeyId = clone(signDescriptor(descriptor(), ROGUE));
forgedKeyId.keyId = keys.release.keyId;
descriptorCase(
  'descriptor-forged-key-id',
  'An attacker labels their signature with a trusted key id. Checking the id alone is not enough.',
  forgedKeyId,
  keys.release.publicKey,
  { result: 'reject', code: 'release.signature_invalid' },
);

// --- manifests --------------------------------------------------------------

const manifestCase = (name, why, value, expect, over = {}) =>
  add({
    name,
    kind: 'manifest',
    why,
    now: NOW,
    releaseKeys: { [keys.release.keyId]: keys.release.publicKey },
    serverKeys: { [keys.server.keyId]: keys.server.publicKey },
    lastAcceptedSerial: null,
    input: signManifest(value, SERVER),
    expect,
    ...over,
  });

manifestCase('manifest-valid', 'The baseline: both signature layers verify.', manifest(), {
  result: 'accept',
  releases: ['1.4.2'],
  skipped: [],
});

manifestCase(
  'manifest-unknown-key-id',
  'A key rotation this build has not seen. The entry is skipped; the manifest is still good.',
  manifest({
    releases: [
      entry(signDescriptor(descriptor(), RELEASE)),
      entry(signDescriptor(descriptor({ version: '2.0.0' }), ROGUE)),
    ],
  }),
  { result: 'accept', releases: ['1.4.2'], skipped: ['2.0.0'] },
);

const tamperedInManifest = manifest();
tamperedInManifest.releases[0].descriptor.version = '9.9.9';
manifestCase(
  'manifest-tampered-release',
  'A known key with a bad signature is tampering, and rejects the whole document.',
  tamperedInManifest,
  { result: 'reject', code: 'release.signature_invalid' },
);

manifestCase(
  'manifest-foreign-product',
  'A release from another product spliced in, correctly signed by the same key. The manifest does not declare it as carried firmware, so the signature being valid is not enough.',
  manifest({
    releases: [entry(signDescriptor(descriptor({ productSlug: 'other-product-000002' }), RELEASE))],
  }),
  { result: 'reject', code: 'release.descriptor_mismatch' },
);

manifestCase(
  'manifest-carried-firmware',
  'An application manifest carrying the firmware it flashes: a second release naming another product, declared in carries and signed by that firmware key. This is the case a verifier written before ADR-0013 rejects.',
  manifest({
    carries: [FIRMWARE_SLUG],
    releases: [
      entry(signDescriptor(descriptor(), RELEASE)),
      entry(
        signDescriptor(
          descriptor({
            productSlug: FIRMWARE_SLUG,
            versioning: 'date',
            version: '2026.08.19',
            artifacts: [
              { target: 'esp32', filename: 'sensor.bin', sizeBytes: 2048, sha256: sha('b') },
            ],
          }),
          FIRMWARE,
        ),
        ['esp32'],
      ),
    ],
  }),
  { result: 'accept', releases: ['1.4.2', '2026.08.19'], skipped: [] },
  {
    releaseKeys: {
      [keys.release.keyId]: keys.release.publicKey,
      [keys.firmware.keyId]: keys.firmware.publicKey,
    },
  },
);

manifestCase(
  'manifest-rollback-serial',
  'A replayed older manifest. Without a persisted serial this check silently does nothing.',
  manifest({ serial: 41 }),
  { result: 'reject', code: 'release.descriptor_mismatch' },
  { lastAcceptedSerial: 42 },
);

manifestCase(
  'manifest-equal-serial',
  'An equal serial is fine: a manifest is reissued on every request.',
  manifest({ serial: 42 }),
  { result: 'accept', releases: ['1.4.2'], skipped: [] },
  { lastAcceptedSerial: 42 },
);

manifestCase(
  'manifest-expired',
  'Past its expiry, even though every signature is valid.',
  manifest({ issuedAt: '2026-08-01T00:00:00.000Z', expiresAt: '2026-08-02T00:00:00.000Z' }),
  { result: 'reject', code: 'auth.token_expired' },
);

manifestCase(
  'manifest-wrong-server-key',
  'The envelope signed by someone other than the server.',
  manifest(),
  { result: 'reject', code: 'release.unknown_signing_key' },
  { serverKeys: { [keys.rogue.keyId]: keys.rogue.publicKey } },
);

manifestCase(
  'manifest-server-key-overlap',
  'A client pinning both the old and the new server key accepts a manifest signed by either. This is what makes rotation possible — see ADR-0009.',
  manifest(),
  { result: 'accept', releases: ['1.4.2'], skipped: [] },
  {
    serverKeys: {
      [keys.server.keyId]: keys.server.publicKey,
      [keys.rogue.keyId]: keys.rogue.publicKey,
    },
  },
);

// --- semver -----------------------------------------------------------------

add({
  name: 'semver-ordering',
  kind: 'semver',
  why: 'Update selection depends on precedence, including that a release outranks its own prereleases and that numeric prerelease parts compare numerically.',
  cases: [
    { candidate: '2.0.0', current: '1.9.9', newer: true },
    { candidate: '1.2.0', current: '1.10.0', newer: false },
    { candidate: '1.0.3', current: '1.0.3', newer: false },
    { candidate: '1.0.0', current: '1.0.0-rc.1', newer: true },
    { candidate: '1.0.0-rc.1', current: '1.0.0', newer: false },
    { candidate: '1.0.0-rc.2', current: '1.0.0-rc.1', newer: true },
    { candidate: '1.0.0-rc.10', current: '1.0.0-rc.9', newer: true },
    { candidate: '1.0.0-alpha.1', current: '1.0.0-alpha', newer: true },
    { candidate: '1.0.0-1', current: '1.0.0-alpha', newer: false },
    { candidate: '1.0.0+build1', current: '1.0.0+build2', newer: false },
  ],
});

// --- fields a client is too old to know --------------------------------------

const withUnknownFields = descriptor({
  patches: [{ target: 'windows-x64', from: '1.4.1', sha256: sha('e') }],
  artifacts: [
    {
      target: 'windows-x64',
      filename: 'Setup.exe',
      sizeBytes: 1024,
      sha256: sha('a'),
      compression: 'zstd',
    },
  ],
});
descriptorCase(
  'descriptor-unknown-field',
  'A descriptor written to a later revision of the same schema, carrying fields this build has never heard of. It must be accepted: the signature covers the document as sent, so a verifier that validates first and hashes the result signs something narrower than what arrived and rejects a good release. Optional would otherwise mean nothing.',
  {
    descriptor: withUnknownFields,
    signature: signCanonical(withUnknownFields, RELEASE),
    keyId: keys.release.keyId,
  },
  keys.release.publicKey,
  { result: 'accept' },
);

const unknownTampered = clone({
  descriptor: withUnknownFields,
  signature: signCanonical(withUnknownFields, RELEASE),
  keyId: keys.release.keyId,
});
unknownTampered.descriptor.patches[0].sha256 = sha('f');
descriptorCase(
  'descriptor-unknown-field-tampered',
  'The other half: a field a build does not understand is still inside the signature, so editing it in transit must be caught. Ignoring unknown fields when hashing would let this through.',
  unknownTampered,
  keys.release.publicKey,
  { result: 'reject', code: 'release.signature_invalid' },
);

manifestCase(
  'manifest-unknown-field',
  'The same rule one layer up: a manifest with a field added after this build shipped, carrying a descriptor with one of its own. Both signatures must still verify.',
  {
    ...manifest({
      releases: [
        entry({
          descriptor: withUnknownFields,
          signature: signCanonical(withUnknownFields, RELEASE),
          keyId: keys.release.keyId,
        }),
      ],
    }),
    deltasAvailable: true,
  },
  { result: 'accept', releases: ['1.4.2'], skipped: [] },
);

// --- write ------------------------------------------------------------------

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const index = [];
for (const [position, vector] of vectors.entries()) {
  const file = `${String(position + 1).padStart(3, '0')}-${vector.name}.json`;
  await writeFile(join(OUT, file), `${JSON.stringify(vector, null, 2)}\n`, 'utf8');
  index.push({ file, name: vector.name, kind: vector.kind });
}

await writeFile(
  join(HERE, 'index.json'),
  `${JSON.stringify(
    {
      schema: 'visnyk.conformance/1',
      keys: {
        release: { keyId: keys.release.keyId, publicKey: keys.release.publicKey },
        server: { keyId: keys.server.keyId, publicKey: keys.server.publicKey },
        rogue: { keyId: keys.rogue.keyId, publicKey: keys.rogue.publicKey },
      },
      vectors: index,
    },
    null,
    2,
  )}\n`,
  'utf8',
);

process.stderr.write(`wrote ${vectors.length} vectors to ${OUT}\n`);
