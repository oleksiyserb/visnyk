import { describe, expect, it } from 'vitest';
import { canonicalQuery, canonicalRequest, presign, signRequest, uriEncode } from './sigv4.js';

/**
 * The credentials and clock from the AWS `aws-sig-v4-test-suite`, so the expected values
 * below are theirs rather than ours. A signer that agrees with them agrees with every
 * implementation on the other side of the wire.
 */
const credentials = {
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
  service: 'service',
};
const NOW = new Date('2015-08-30T12:36:00.000Z');
const EMPTY_BODY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('the pieces a wrong signature usually comes from', () => {
  it('escapes what encodeURIComponent leaves alone', () => {
    // Any one of these left bare produces a signature the server will not agree with.
    expect(uriEncode("!'()*")).toBe('%21%27%28%29%2A');
    expect(uriEncode('a/b c')).toBe('a%2Fb%20c');
  });

  it('sorts query parameters by name, not by the order they were written', () => {
    expect(canonicalQuery({ b: '2', a: '1', c: '3' })).toBe('a=1&b=2&c=3');
  });

  it('lowercases header names, collapses their whitespace, and sorts them', () => {
    const { text, signedHeaders } = canonicalRequest({
      method: 'GET',
      path: '/',
      query: {},
      headers: { 'X-Amz-Date': '20150830T123600Z', Host: 'example.amazonaws.com' },
      payloadHash: EMPTY_BODY,
      now: NOW,
    });

    expect(signedHeaders).toBe('host;x-amz-date');
    expect(text).toContain('host:example.amazonaws.com\n');
  });
});

describe('signing against the AWS test suite', () => {
  /** `get-vanilla`, the simplest case in the suite. */
  it('matches the published signature for a bare GET', () => {
    const authorization = signRequest(credentials, {
      method: 'GET',
      path: '/',
      query: {},
      headers: { Host: 'example.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' },
      payloadHash: EMPTY_BODY,
      now: NOW,
    });

    expect(authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, ' +
        'SignedHeaders=host;x-amz-date, ' +
        'Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    );
  });

  /** `get-vanilla-query-order-key-case`: the same request, parameters written backwards. */
  it('matches the published signature when the query is out of order', () => {
    const authorization = signRequest(credentials, {
      method: 'GET',
      path: '/',
      query: { Param2: 'value2', Param1: 'value1' },
      headers: { Host: 'example.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' },
      payloadHash: EMPTY_BODY,
      now: NOW,
    });

    expect(authorization).toContain(
      'Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500',
    );
  });

  it('changes the signature when a single byte of the body changes', () => {
    const sign = (payloadHash: string) =>
      signRequest(credentials, {
        method: 'PUT',
        path: '/object',
        query: {},
        headers: { Host: 'example.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' },
        payloadHash,
        now: NOW,
      });

    expect(sign('a'.repeat(64))).not.toBe(sign('b'.repeat(64)));
  });
});

describe('a presigned URL', () => {
  const url = presign(credentials, {
    method: 'GET',
    endpoint: 'https://storage.example.com',
    path: '/bucket/firmware.bin',
    expiresInSeconds: 300,
    now: NOW,
  });

  it('carries everything the far side needs to check it', () => {
    for (const part of [
      'X-Amz-Algorithm=AWS4-HMAC-SHA256',
      'X-Amz-Credential=AKIDEXAMPLE%2F20150830%2Fus-east-1%2Fservice%2Faws4_request',
      'X-Amz-Date=20150830T123600Z',
      'X-Amz-Expires=300',
      'X-Amz-SignedHeaders=host',
      'X-Amz-Signature=',
    ]) {
      expect(url).toContain(part);
    }
  });

  it('never puts the secret in the URL', () => {
    expect(url).not.toContain(credentials.secretAccessKey);
  });

  it('signs the object it names, so one URL does not open another', () => {
    const other = presign(credentials, {
      method: 'GET',
      endpoint: 'https://storage.example.com',
      path: '/bucket/other.bin',
      expiresInSeconds: 300,
      now: NOW,
    });
    const signatureOf = (value: string) => value.split('X-Amz-Signature=')[1];
    expect(signatureOf(url)).not.toBe(signatureOf(other));
  });
});
