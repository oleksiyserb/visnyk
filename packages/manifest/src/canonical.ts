/**
 * RFC 8785 JSON Canonicalization: sorted keys, no whitespace, ES6 number formatting.
 * Both signer and verifier must derive identical bytes from the same object, so this is
 * the one place in the codebase where formatting is load-bearing.
 */
export function canonicalize(value: unknown, depth = 0): string {
  // Signatures cover documents as received, so this runs on shapes no schema has bounded.
  if (depth > MAX_DEPTH) throw new Error('cannot canonicalize a document nested this deeply');
  if (value === null) return 'null';

  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new Error('cannot canonicalize a non-finite number');
      return JSON.stringify(value);
    case 'string':
      return JSON.stringify(value);
    case 'object':
      break;
    default:
      throw new Error(`cannot canonicalize a value of type ${typeof value}`);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item, depth + 1)).join(',')}]`;
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v, depth + 1)}`).join(',')}}`;
}

const MAX_DEPTH = 64;

export const canonicalBytes = (value: unknown): Buffer => Buffer.from(canonicalize(value), 'utf8');
