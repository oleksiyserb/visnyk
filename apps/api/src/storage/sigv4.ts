import { createHash, createHmac } from 'node:crypto';

/**
 * AWS Signature Version 4, by hand. The SDK would bring a large dependency tree for one
 * signature, and every self-hosted target -- SeaweedFS, Garage, MinIO -- speaks the same
 * four steps. Written to the published specification so the AWS test vectors apply.
 */
export interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
}

export interface SignInput {
  method: string;
  /** Already percent-encoded, starting with `/`. */
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  /** Hex sha256 of the body, or `UNSIGNED-PAYLOAD`. */
  payloadHash: string;
  now: Date;
}

const sha256Hex = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const hmac = (key: Buffer | string, value: string) =>
  createHmac('sha256', key).update(value, 'utf8').digest();

/** `20260823T120000Z` and `20260823`, the only two date formats SigV4 uses. */
export function timestamps(now: Date): { amzDate: string; dateStamp: string } {
  const amzDate = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

/**
 * Every reserved character is escaped, including `!`, `'`, `(`, `)` and `*`, which
 * `encodeURIComponent` leaves alone. A single unescaped one changes the signature.
 */
export function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function canonicalQuery(query: Record<string, string>): string {
  return Object.keys(query)
    .sort()
    .map((key) => `${uriEncode(key)}=${uriEncode(query[key] ?? '')}`)
    .join('&');
}

function canonicalHeaders(headers: Record<string, string>): {
  canonical: string;
  signed: string;
} {
  const entries = Object.entries(headers)
    .map(([name, value]) => [name.toLowerCase(), value.trim().replace(/\s+/g, ' ')] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  return {
    canonical: entries.map(([name, value]) => `${name}:${value}\n`).join(''),
    signed: entries.map(([name]) => name).join(';'),
  };
}

export function canonicalRequest(input: SignInput): { text: string; signedHeaders: string } {
  const { canonical, signed } = canonicalHeaders(input.headers);
  return {
    text: [
      input.method.toUpperCase(),
      input.path,
      canonicalQuery(input.query),
      canonical,
      signed,
      input.payloadHash,
    ].join('\n'),
    signedHeaders: signed,
  };
}

function signingKey(credentials: Credentials, dateStamp: string): Buffer {
  const date = hmac(`AWS4${credentials.secretAccessKey}`, dateStamp);
  const region = hmac(date, credentials.region);
  const service = hmac(region, credentials.service);
  return hmac(service, 'aws4_request');
}

/** Returns the value for the `Authorization` header. */
export function signRequest(credentials: Credentials, input: SignInput): string {
  const { amzDate, dateStamp } = timestamps(input.now);
  const { text, signedHeaders } = canonicalRequest(input);
  const scope = `${dateStamp}/${credentials.region}/${credentials.service}/aws4_request`;

  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(text)].join('\n');
  const signature = createHmac('sha256', signingKey(credentials, dateStamp))
    .update(toSign, 'utf8')
    .digest('hex');

  return (
    `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`
  );
}

/**
 * A URL anybody may fetch until it expires, with the signature in the query string. This
 * is what replaces `X-Accel-Redirect` when the bytes live in object storage rather than
 * on the machine nginx is serving from.
 */
export function presign(
  credentials: Credentials,
  input: { method: string; endpoint: string; path: string; expiresInSeconds: number; now: Date },
): string {
  const { amzDate, dateStamp } = timestamps(input.now);
  const scope = `${dateStamp}/${credentials.region}/${credentials.service}/aws4_request`;
  const host = new URL(input.endpoint).host;

  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${credentials.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(input.expiresInSeconds),
    'X-Amz-SignedHeaders': 'host',
  };

  const { text } = canonicalRequest({
    method: input.method,
    path: input.path,
    query,
    headers: { host },
    // Nothing to hash: the body is not part of a presigned GET.
    payloadHash: 'UNSIGNED-PAYLOAD',
    now: input.now,
  });

  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(text)].join('\n');
  const signature = createHmac('sha256', signingKey(credentials, dateStamp))
    .update(toSign, 'utf8')
    .digest('hex');

  return `${input.endpoint}${input.path}?${canonicalQuery(query)}&X-Amz-Signature=${signature}`;
}
