import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';

// Fixed DER wrappers for Ed25519, so a key travels as a bare 32-byte base64url string.
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

const RAW_KEY_BYTES = 32;

export interface KeyPair {
  /** 32-byte seed, base64url. The only copy that matters — never leaves CI. */
  privateKey: string;
  publicKey: string;
  keyId: string;
}

function decodeRaw(value: string, label: string): Buffer {
  const raw = Buffer.from(value, 'base64url');
  if (raw.length !== RAW_KEY_BYTES) {
    throw new Error(`${label} must decode to ${RAW_KEY_BYTES} bytes, got ${raw.length}`);
  }
  return raw;
}

export function privateKeyFrom(seed: string): KeyObject {
  return createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, decodeRaw(seed, 'private key')]),
    format: 'der',
    type: 'pkcs8',
  });
}

export function publicKeyFrom(raw: string): KeyObject {
  return createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, decodeRaw(raw, 'public key')]),
    format: 'der',
    type: 'spki',
  });
}

export function publicKeyOf(seed: string): string {
  const jwk = createPublicKey(privateKeyFrom(seed)).export({ format: 'jwk' });
  if (typeof jwk.x !== 'string') throw new Error('failed to derive the public key');
  return jwk.x;
}

/** Short, stable handle for a public key, so keys can be rotated without ambiguity. */
export function keyIdOf(publicKey: string): string {
  return createHash('sha256').update(decodeRaw(publicKey, 'public key')).digest('base64url').slice(0, 16);
}

export function generateKeyPair(): KeyPair {
  const { privateKey } = generateKeyPairSync('ed25519');
  const jwk = privateKey.export({ format: 'jwk' });
  if (typeof jwk.d !== 'string' || typeof jwk.x !== 'string') {
    throw new Error('unexpected Ed25519 key export');
  }
  return { privateKey: jwk.d, publicKey: jwk.x, keyId: keyIdOf(jwk.x) };
}
