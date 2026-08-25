import { pgEnum } from 'drizzle-orm/pg-core';

export const audienceEnum = pgEnum('audience', ['internal', 'external']);
export const productKindEnum = pgEnum('product_kind', ['application', 'firmware']);
export const channelEnum = pgEnum('channel', ['stable', 'beta']);
export const userStatusEnum = pgEnum('user_status', ['active', 'suspended']);
export const enrollmentStatusEnum = pgEnum('enrollment_status', [
  'pending',
  'approved',
  'suspended',
  'revoked',
]);
export const releaseStatusEnum = pgEnum('release_status', ['draft', 'published', 'yanked']);
export const versionSchemeEnum = pgEnum('version_scheme', ['semver', 'date']);
export const installationStatusEnum = pgEnum('installation_status', ['active', 'revoked']);
export const deviceStatusEnum = pgEnum('device_status', ['active', 'suspended', 'revoked']);
export const actorTypeEnum = pgEnum('actor_type', [
  'user',
  'publisher',
  'installation',
  'device',
  'system',
]);
export const uploadStatusEnum = pgEnum('upload_status', [
  'open',
  'completed',
  'aborted',
  'expired',
]);
