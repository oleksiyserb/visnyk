import type { Channel } from '@visnyk/schemas';

export type PrincipalKind = 'user' | 'installation' | 'publisher' | 'device';

export interface UserPrincipal {
  kind: 'user';
  userId: string;
  identifier: string;
  isServerAdmin: boolean;
  sessionId: string;
  /** Re-authentication window for destructive actions — see ADR-0006. */
  elevatedUntil: Date | null;
}

export interface InstallationPrincipal {
  kind: 'installation';
  installationId: string;
  enrollmentId: string;
  productId: string;
  userId: string;
  channel: Channel;
}

export interface PublisherPrincipal {
  kind: 'publisher';
  publisherId: string;
  productId: string;
  name: string;
}

/** One board that fetches for itself, with no application in the middle. See ADR-0017. */
export interface DevicePrincipal {
  kind: 'device';
  deviceId: string;
  productId: string;
  hardwareId: string;
  channel: Channel;
}

export type Principal =
  UserPrincipal | InstallationPrincipal | PublisherPrincipal | DevicePrincipal;

/** What a principal may do to one Product. Ordered: each level includes the ones below. */
export const PRODUCT_AUTHORITY = ['none', 'member', 'publish', 'admin'] as const;
export type ProductAuthority = (typeof PRODUCT_AUTHORITY)[number];

export function satisfies(actual: ProductAuthority, required: ProductAuthority): boolean {
  return PRODUCT_AUTHORITY.indexOf(actual) >= PRODUCT_AUTHORITY.indexOf(required);
}

export function isElevated(principal: Principal, now = new Date()): boolean {
  return (
    principal.kind === 'user' &&
    principal.elevatedUntil !== null &&
    principal.elevatedUntil.getTime() > now.getTime()
  );
}

export function principalLabel(principal: Principal): string {
  switch (principal.kind) {
    case 'user':
      return principal.identifier;
    case 'publisher':
      return principal.name;
    case 'installation':
      return principal.installationId;
    case 'device':
      return principal.hardwareId;
  }
}
