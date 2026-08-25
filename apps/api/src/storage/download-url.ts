import { createHmac, timingSafeEqual } from 'node:crypto';

export interface DownloadGrant {
  artifactId: string;
  /**
   * Who the link was minted for. It is inside the signature, so nobody can change it --
   * but nothing checks it against whoever presents the link, because this route takes no
   * credential: the caller may be an installer or a bootloader that never saw one.
   *
   * So this attributes a download; it does not restrict one. **Anyone holding the URL can
   * fetch the bytes until it expires**, which is what VISNYK_DOWNLOAD_TTL_SECONDS is for.
   */
  subjectId: string;
  expiresAt: number;
}

const encode = (grant: DownloadGrant): string =>
  `${grant.artifactId}.${grant.subjectId}.${grant.expiresAt}`;

/**
 * A separate HMAC key derived from the manifest seed, so a download signature can never
 * be confused with a manifest signature.
 */
const hmacKey = (seed: string): Buffer =>
  createHmac('sha256', Buffer.from(seed, 'base64url')).update('visnyk/download-url').digest();

export function signDownload(grant: DownloadGrant, seed: string): string {
  return createHmac('sha256', hmacKey(seed)).update(encode(grant)).digest('base64url');
}

export type DownloadCheck = { ok: true } | { ok: false; reason: 'signature' | 'expired' };

export function verifyDownload(
  grant: DownloadGrant,
  signature: string,
  seed: string,
  now: number = Date.now(),
): DownloadCheck {
  const expected = Buffer.from(signDownload(grant, seed), 'utf8');
  const actual = Buffer.from(signature, 'utf8');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, reason: 'signature' };
  }
  // Expiry is checked only after the signature, so timing cannot leak validity.
  return grant.expiresAt * 1000 < now ? { ok: false, reason: 'expired' } : { ok: true };
}

export function buildDownloadUrl(
  publicUrl: string,
  productSlug: string,
  grant: DownloadGrant,
  seed: string,
): string {
  const url = new URL(`/d/${productSlug}/artifact/${grant.artifactId}`, publicUrl);
  url.searchParams.set('exp', String(grant.expiresAt));
  url.searchParams.set('sub', grant.subjectId);
  url.searchParams.set('sig', signDownload(grant, seed));
  return url.toString();
}
