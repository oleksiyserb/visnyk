/**
 * The API answers with codes, never prose — clients render their own locale.
 * See docs/scope-v1.md.
 */
export const ERROR_CODES = [
  /**
   * The document names a schema version this build does not implement. Refusing is the
   * point: a client that reads a newer document with older rules misreads it. See
   * ADR-0011.
   */
  'schema.unsupported',
  'auth.invalid_credentials',
  'auth.totp_required',
  'auth.totp_invalid',
  'auth.reauth_required',
  'auth.token_expired',
  'auth.token_revoked',
  'auth.rate_limited',
  'access.forbidden',
  'access.account_suspended',
  'enrollment.pending_approval',
  'enrollment.revoked',
  'enrollment.suspended',
  'enrollment.closed',
  'enrollment.identifier_taken',
  'enrollment.missing_required_fields',
  'enrollment.claim_invalid',
  'product.not_found',
  'device.provisioning_key_invalid',
  'device.already_provisioned',
  'device.revoked',
  'device.not_found',
  'device.provisioning_key_not_found',
  'route.not_found',
  'release.version_exists',
  'release.versioning_mismatch',
  'release.firmware_not_carried',
  'release.firmware_not_pinned',
  'release.firmware_version_missing',
  'product.not_firmware',
  'user.exists',
  'auth.password_unchanged',
  'oidc.not_configured',
  'oidc.email_unverified',
  'oidc.token_invalid',
  'release.signing_key_exists',
  'release.signature_invalid',
  'release.unknown_signing_key',
  'release.descriptor_mismatch',
  'artifact.hash_mismatch',
  'artifact.size_mismatch',
  'artifact.missing_for_target',
  'upload.session_expired',
  'upload.chunk_out_of_order',
  'upload.too_large',
  'validation.failed',
  'internal.error',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiError {
  code: ErrorCode;
  /** Machine-readable detail for clients to interpolate; never a display string. */
  details?: Record<string, unknown>;
  requestId: string;
}
