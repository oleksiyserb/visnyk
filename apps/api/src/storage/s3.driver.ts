import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { StorageDriver } from './storage.driver.js';
import { presign, signRequest, uriEncode, timestamps, type Credentials } from './sigv4.js';

export interface S3Options {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** SeaweedFS, Garage and MinIO all want the bucket in the path, not in the host. */
  forcePathStyle?: boolean;
}

const UNSIGNED = 'UNSIGNED-PAYLOAD';

/** What this file hands to `fetch`. The DOM lib is not loaded in this package. */
type FetchBody = Buffer | ReadableStream | string;

/**
 * Object storage over plain HTTP and a hand-rolled SigV4. No SDK: the four signing steps
 * are the same for every self-hosted target, and the dependency would be larger than the
 * server. Appending is not implemented -- S3 has no append, and the chunked upload path
 * stages on local disk before it reaches here. See ADR-0014.
 */
export class S3Storage implements StorageDriver {
  private readonly credentials: Credentials;

  constructor(private readonly options: S3Options) {
    this.credentials = {
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
      region: options.region,
      service: 's3',
    };
  }

  append(): Promise<number> {
    throw new Error('S3Storage cannot append; stage the upload locally first');
  }

  /**
   * Creates the bucket if it is not there. Run once when pointing at a fresh SeaweedFS or
   * Garage; an existing bucket answers 409 and that is a success, not a problem.
   */
  async ensureBucket(): Promise<void> {
    const response = await this.send('PUT', '');
    if (response.status === 409 || response.ok) return drain(response);
    await this.expectOk(response, 'create bucket', this.options.bucket);
  }

  async size(key: string): Promise<number> {
    const response = await this.send('HEAD', key);
    if (response.status === 404) return 0;
    await this.expectOk(response, 'head', key);
    await drain(response);
    return Number(response.headers.get('content-length') ?? 0);
  }

  async digest(key: string): Promise<string> {
    const response = await this.send('GET', key);
    await this.expectOk(response, 'get', key);
    if (!response.body) return createHash('sha256').digest('hex');

    const hash = createHash('sha256');
    for await (const chunk of Readable.fromWeb(response.body as never)) {
      hash.update(chunk as Buffer);
    }
    return hash.digest('hex');
  }

  /** Server-side copy, then delete: the bytes never travel back through this process. */
  async move(from: string, to: string): Promise<void> {
    const copy = await this.send('PUT', to, {
      headers: { 'x-amz-copy-source': `/${this.options.bucket}/${encodePath(from)}` },
    });
    await this.expectOk(copy, 'copy', from);
    await drain(copy);
    await this.remove(from);
  }

  async put(key: string, body: Buffer | Readable, sizeBytes: number): Promise<void> {
    const stream = body instanceof Readable ? Readable.toWeb(body) : body;
    const response = await this.send('PUT', key, {
      body: stream as FetchBody,
      headers: { 'content-length': String(sizeBytes) },
      // Streaming a 2 GB file cannot mean hashing it into memory first.
      duplex: body instanceof Readable ? 'half' : undefined,
    });
    await this.expectOk(response, 'put', key);
    await drain(response);
  }

  async remove(key: string): Promise<void> {
    const response = await this.send('DELETE', key);
    if (response.status !== 404) await this.expectOk(response, 'delete', key);
    await drain(response);
  }

  async *list(prefix = ''): AsyncIterable<string> {
    let token: string | undefined;

    do {
      const query: Record<string, string> = { 'list-type': '2', prefix };
      if (token) query['continuation-token'] = token;

      const response = await this.send('GET', '', { query });
      await this.expectOk(response, 'list', prefix);
      const xml = await response.text();

      for (const match of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) {
        yield decodeXml(match[1] ?? '');
      }
      // Continuation is the only part of the response we cannot do without.
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
        ? decodeXml(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] ?? '')
        : undefined;
    } while (token);
  }

  /** What replaces `X-Accel-Redirect` when the bytes are not on this machine. */
  downloadUrl(key: string, expiresInSeconds: number, now = new Date()): string {
    return presign(this.credentials, {
      method: 'GET',
      endpoint: this.options.endpoint,
      path: this.pathFor(key),
      expiresInSeconds,
      now,
    });
  }

  private pathFor(key: string): string {
    const encoded = encodePath(key);
    return this.options.forcePathStyle === false
      ? `/${encoded}`
      : `/${this.options.bucket}${encoded ? `/${encoded}` : ''}`;
  }

  private async send(
    method: string,
    key: string,
    extra: {
      body?: FetchBody;
      headers?: Record<string, string>;
      query?: Record<string, string>;
      duplex?: 'half' | undefined;
    } = {},
  ): Promise<Response> {
    const path = this.pathFor(key);
    const query = extra.query ?? {};
    const now = new Date();
    const { amzDate } = timestamps(now);

    const headers: Record<string, string> = {
      host: new URL(this.options.endpoint).host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': UNSIGNED,
      ...extra.headers,
    };

    headers['authorization'] = signRequest(this.credentials, {
      method,
      path,
      query,
      headers,
      payloadHash: UNSIGNED,
      now,
    });

    const search = Object.keys(query).length
      ? `?${Object.entries(query)
          .map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`)
          .join('&')}`
      : '';

    return fetch(`${this.options.endpoint}${path}${search}`, {
      method,
      headers,
      ...(extra.body !== undefined ? { body: extra.body } : {}),
      ...(extra.duplex ? { duplex: extra.duplex } : {}),
    } as RequestInit);
  }

  private async expectOk(response: Response, what: string, key: string): Promise<void> {
    if (response.ok) return;
    const detail = await response.text().catch(() => '');
    throw new Error(`s3 ${what} failed for "${key}": ${response.status} ${detail.slice(0, 200)}`);
  }
}

/**
 * A response body nobody reads holds its socket open. Left undrained the connection is
 * never returned to the pool, and on Windows the process aborts at exit rather than ending.
 */
const drain = async (response: Response): Promise<void> => {
  await response.body?.cancel().catch(() => undefined);
};

/** Each segment is escaped, but the separators stay separators. */
function encodePath(key: string): string {
  return key.split('/').map(uriEncode).join('/');
}

const decodeXml = (value: string) =>
  value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
