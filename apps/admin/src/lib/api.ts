import type { ErrorCode } from '@visnyk/schemas';

/** Mirrors the server's error envelope: a code plus machine-readable details. */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode | 'network.unreachable',
    readonly status: number,
    readonly details?: Record<string, unknown>,
    readonly requestId?: string,
  ) {
    super(code);
    this.name = 'ApiError';
  }

  get needsReauth(): boolean {
    return this.code === 'auth.reauth_required';
  }

  get isUnauthenticated(): boolean {
    return this.status === 401;
  }
}

interface ErrorBody {
  code?: ErrorCode;
  details?: Record<string, unknown>;
  requestId?: string;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      // The session is an httpOnly cookie; nothing here ever touches the token itself.
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError('network.unreachable', 0);
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const parsed: unknown = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const error = (parsed ?? {}) as ErrorBody;
    throw new ApiError(
      error.code ?? 'internal.error',
      response.status,
      error.details,
      error.requestId,
    );
  }
  return parsed as T;
}

/**
 * A chunk goes up as raw bytes, not JSON: a 2 GB installer must not be base64'd through
 * a string. Same error envelope, so failures read the same as everything else.
 */
async function putBytes<T>(path: string, bytes: BlobPart): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/octet-stream' },
      body: bytes,
    });
  } catch {
    throw new ApiError('network.unreachable', 0);
  }

  const text = await response.text();
  const parsed: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = (parsed ?? {}) as ErrorBody;
    throw new ApiError(
      error.code ?? 'internal.error',
      response.status,
      error.details,
      error.requestId,
    );
  }
  return parsed as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
};

// ---------------------------------------------------------------------------
// Endpoint shapes. Kept beside the client so a server change surfaces in one place.

export type Audience = 'internal' | 'external';
export type Channel = 'stable' | 'beta';
export type EnrollmentStatus = 'pending' | 'approved' | 'suspended' | 'revoked';
export type ReleaseStatus = 'draft' | 'published' | 'yanked';

export interface Me {
  userId: string;
  identifier: string;
  isServerAdmin: boolean;
  elevated: boolean;
  administers: { id: string; slug: string; name: string }[];
}

export interface LoginChallenge {
  status: 'totp_required' | 'totp_enrolment_required';
  challenge: string;
}

export interface Product {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  audience: Audience;
  manifestSerial: number;
  kind: ProductKind;
  versioning: VersionScheme;
  /** Newest published stable release, or null while nothing has shipped. */
  currentVersion: string | null;
  currentPublishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  enrollmentPolicy: {
    collectFields: string[];
    requiredFields: string[];
    requiresPassword: boolean;
    requiresApproval: boolean;
    allowSelfEnrollment: boolean;
    allowOidc: boolean;
    autoApproveEmailDomains: string[];
    defaultChannel: Channel;
    offlineGraceDays: number;
    manifestTtlMinutes: number;
  };
}

export type VersionScheme = 'semver' | 'date';

export type ProductKind = 'application' | 'firmware';

/** A Firmware Product an Application carries. See ADR-0013. */
export interface CarriedFirmware {
  id: string;
  slug: string;
  name: string;
  versioning: VersionScheme;
  releaseCount: number;
}

export interface Carrier {
  id: string;
  slug: string;
  name: string;
}

/** What somebody on one Target would be offered right now, per Channel. */
export interface AccountDetails {
  identifier: string;
  email: string | null;
  fullName: string | null;
  company: string | null;
  phone: string | null;
  totpEnrolled: boolean;
  lastLoginAt: string | null;
}

export interface UploadStart {
  target: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
}

/** The signed document produced locally, uploaded verbatim. Its bytes are the signature. */
export interface SignedRelease {
  descriptor: {
    productSlug: string;
    version: string;
    channel: Channel;
    versioning: VersionScheme;
    artifacts: { target: string; filename: string; sizeBytes: number; sha256: string }[];
  };
  signature: string;
  keyId: string;
}

export interface CurrentBuild {
  target: string;
  channel: Channel;
  version: string;
  publishedAt: string | null;
}

export interface Release {
  id: string;
  versioning: VersionScheme;
  version: string;
  channel: Channel;
  status: ReleaseStatus;
  keyId: string;
  publishedAt: string | null;
  yankedAt: string | null;
  yankReason: string | null;
  createdAt: string;
}

export interface Artifact {
  id: string;
  target: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
  downloadCount: number;
}

export interface ReleaseDetail extends Release {
  descriptor: {
    notes?: string;
    /** The Firmware versions this build was made against. See ADR-0018. */
    firmware?: { productSlug: string; version: string }[];
  };
  artifacts: Artifact[];
}

export interface Enrollment {
  id: string;
  status: EnrollmentStatus;
  channel: Channel;
  collectedFields: Record<string, string | undefined>;
  decidedAt: string | null;
  revocationReason: string | null;
  createdAt: string;
  userId: string;
  identifier: string;
  email: string | null;
  userStatus: 'active' | 'suspended';
}

export type EnrollmentFilter = {
  q?: string | undefined;
  status?: EnrollmentStatus | '' | undefined;
  /** Whether the person can install right now, which a suspended account never can. */
  access?: 'granted' | 'denied' | '' | undefined;
  channel?: Channel | '' | undefined;
  /** A platform somebody actually runs, matched against their Installations. */
  target?: string | undefined;
};

/** One board that fetches for itself, with no Member behind it. See ADR-0017. */
export interface Device {
  id: string;
  hardwareId: string;
  label: string | null;
  target: string | null;
  currentVersion: string | null;
  channel: 'stable' | 'beta';
  status: 'active' | 'suspended' | 'revoked';
  reprovisionAllowed: boolean;
  /** Attempts to provision an id that already has a credential: a reflash, or a stranger. */
  refusedProvisions: number;
  provisionedAt: string;
  lastSeenAt: string | null;
}

export interface ProvisioningKey {
  id: string;
  prefix: string;
  label: string;
  lastUsedAt: string | null;
  retiredAt: string | null;
  createdAt: string;
}

export interface Installation {
  id: string;
  /** null when the client is too old to report a key set, which is not the same as false. */
  trustsCurrentKey: boolean | null;
  label: string | null;
  target: string | null;
  currentVersion: string | null;
  status: 'active' | 'revoked';
  lastSeenAt: string | null;
  createdAt: string;
  enrollmentId: string;
  channel: Channel;
  identifier: string;
}

export interface Integration {
  productSlug: string;
  /** The Firmware this Product carries; every build must name a version for each. */
  carries: string[];
  serverUrl: string;
  serverKeys: Record<string, string>;
  releaseKeys: Record<string, string>;
  endpoints: Record<string, string>;
  policy: Product['enrollmentPolicy'] | null;
}

export interface SigningKey {
  keyId: string;
  publicKey: string;
  label: string | null;
  retiredAt: string | null;
  createdAt: string;
}

export interface Publisher {
  id: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface AdminUser {
  id: string;
  identifier: string;
  email: string | null;
  fullName: string | null;
  company: string | null;
  isServerAdmin: boolean;
  status: 'active' | 'suspended';
  totpEnrolled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  productCount: number;
  adminOfCount: number;
}

export interface AuditEntry {
  id: string;
  actorType: 'user' | 'publisher' | 'installation' | 'system';
  actorLabel: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
  productSlug: string | null;
  productName: string | null;
}

export interface AuditPage {
  entries: AuditEntry[];
  nextBefore: string | null;
}

export interface RotationBlockerGroup {
  productSlug: string;
  product: string;
  stale: number;
  unknown: number;
}

export interface RotationReadiness {
  activeKeyId: string;
  activePublicKey: string;
  total: number;
  ready: number;
  stale: number;
  unknown: number;
  safeToRotate: boolean;
  blockers: RotationBlockerGroup[];
}

export interface UserPage {
  users: AdminUser[];
  nextBefore: string | null;
}

export interface Tally {
  label: string;
  count: number;
}

export interface ProductStats {
  downloadsByDay: { day: string; count: number }[];
  downloadsByTarget: Tally[];
  downloadsByVersion: Tally[];
  totalDownloads: number;
  installedVersions: Tally[];
  installedTargets: Tally[];
  latestVersion: string | null;
  onLatest: number;
  installationsReporting: number;
  approvedNeverInstalled: number;
}

export interface NotificationStatus {
  enabled: boolean;
  productsWaiting: number;
  requestsWaiting: number;
  productsWithNobodyToTell: number;
}

export interface MailTestResult {
  ok: boolean;
  detail: string;
  sent: boolean;
  to: string | null;
}

export interface ProductAdmin {
  userId: string;
  identifier: string;
  email: string | null;
  since: string;
}

const p = (slug: string) => `/admin/products/${encodeURIComponent(slug)}`;
const ci = (slug: string) => `/ci/${encodeURIComponent(slug)}`;
const query = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams(
    Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();
  return search ? `?${search}` : '';
};

export const endpoints = {
  me: () => api.get<Me>('/admin/auth/me'),
  login: (identifier: string, password: string) =>
    api.post<LoginChallenge>('/admin/auth/login', { identifier, password }),
  totp: (challenge: string, code: string) =>
    api.post<{ expiresAt: string }>('/admin/auth/totp', { challenge, code }),
  totpSetup: (challenge: string) =>
    api.post<{ secret: string; otpauthUrl: string }>('/admin/auth/totp/setup', { challenge }),
  totpConfirm: (challenge: string, code: string) =>
    api.post<{ expiresAt: string }>('/admin/auth/totp/confirm', { challenge, code }),
  elevate: (password: string, code: string) =>
    api.post<{ elevatedUntil: string }>('/admin/auth/elevate', { password, code }),
  logout: () => api.post<void>('/admin/auth/logout'),

  products: () => api.get<Product[]>('/admin/products'),
  product: (slug: string) => api.get<Product>(p(slug)),
  createProduct: (body: {
    name: string;
    audience: Audience;
    kind: ProductKind;
    versioning: VersionScheme;
    description?: string;
  }) => api.post<Product>('/admin/products', body),
  updateProduct: (slug: string, body: Record<string, unknown>) => api.patch<Product>(p(slug), body),

  releases: (slug: string) => api.get<Release[]>(`${p(slug)}/releases`),
  currentBuilds: (slug: string) => api.get<CurrentBuild[]>(`${p(slug)}/releases/current`),

  // Publishing by hand takes the same road CI does, with a session cookie instead of a token.
  startUpload: (slug: string, body: UploadStart) =>
    api.post<{ uploadId: string; receivedBytes: number }>(`${ci(slug)}/uploads`, body),
  appendChunk: (slug: string, uploadId: string, offset: number, bytes: BlobPart) =>
    putBytes<{ receivedBytes: number; complete: boolean }>(
      `${ci(slug)}/uploads/${uploadId}?offset=${offset}`,
      bytes,
    ),
  abortUpload: (slug: string, uploadId: string) =>
    api.delete<void>(`${ci(slug)}/uploads/${uploadId}`),
  publishRelease: (slug: string, body: { release: unknown; uploads: Record<string, string> }) =>
    api.post<Release>(`${ci(slug)}/releases`, body),
  carries: (slug: string) => api.get<CarriedFirmware[]>(`${p(slug)}/carries`),
  carriedBy: (slug: string) => api.get<Carrier[]>(`${p(slug)}/carried-by`),
  addFirmware: (slug: string, firmwareSlug: string) =>
    api.post<{ id: string }>(`${p(slug)}/carries`, { slug: firmwareSlug }),
  removeFirmware: (slug: string, firmwareId: string) =>
    api.delete<void>(`${p(slug)}/carries/${firmwareId}`),
  release: (slug: string, version: string) =>
    api.get<ReleaseDetail>(`${p(slug)}/releases/${version}`),
  /** A plain link: the session cookie authenticates it, so no signed URL is needed. */
  artifactDownloadUrl: (slug: string, artifactId: string) =>
    `${p(slug)}/artifacts/${artifactId}/download`,
  yankRelease: (slug: string, version: string, reason?: string) =>
    api.post<void>(`${p(slug)}/releases/${version}/yank`, reason ? { reason } : {}),
  unyankRelease: (slug: string, version: string) =>
    api.post<void>(`${p(slug)}/releases/${version}/unyank`),

  enrollments: (slug: string, filter: EnrollmentFilter = {}) =>
    api.get<Enrollment[]>(`${p(slug)}/enrollments${query(filter)}`),
  enrollmentTargets: (slug: string) => api.get<string[]>(`${p(slug)}/enrollments/targets`),
  approveEnrollment: (slug: string, id: string) =>
    api.post<void>(`${p(slug)}/enrollments/${id}/approve`),
  suspendEnrollment: (slug: string, id: string, reason?: string) =>
    api.post<void>(`${p(slug)}/enrollments/${id}/suspend`, reason ? { reason } : {}),
  revokeEnrollment: (slug: string, id: string, reason?: string) =>
    api.post<void>(`${p(slug)}/enrollments/${id}/revoke`, reason ? { reason } : {}),
  setEnrollmentChannel: (slug: string, id: string, channel: Channel) =>
    api.patch<void>(`${p(slug)}/enrollments/${id}`, { channel }),

  installations: (slug: string) => api.get<Installation[]>(`${p(slug)}/installations`),
  stats: (slug: string) => api.get<ProductStats>(`${p(slug)}/stats`),
  revokeInstallation: (slug: string, id: string) =>
    api.post<void>(`${p(slug)}/installations/${id}/revoke`),

  devices: (slug: string) => api.get<Device[]>(`${p(slug)}/devices`),
  suspendDevice: (slug: string, id: string) => api.post<void>(`${p(slug)}/devices/${id}/suspend`),
  restoreDevice: (slug: string, id: string) => api.post<void>(`${p(slug)}/devices/${id}/restore`),
  revokeDevice: (slug: string, id: string) => api.post<void>(`${p(slug)}/devices/${id}/revoke`),
  allowReprovision: (slug: string, id: string) =>
    api.post<void>(`${p(slug)}/devices/${id}/allow-reprovision`),
  setDeviceChannel: (slug: string, id: string, channel: 'stable' | 'beta') =>
    api.post<void>(`${p(slug)}/devices/${id}/channel`, { channel }),

  provisioningKeys: (slug: string) => api.get<ProvisioningKey[]>(`${p(slug)}/provisioning-keys`),
  addProvisioningKey: (slug: string, label: string) =>
    api.post<{ id: string; key: string; prefix: string }>(`${p(slug)}/provisioning-keys`, {
      label,
    }),
  retireProvisioningKey: (slug: string, id: string) =>
    api.delete<void>(`${p(slug)}/provisioning-keys/${id}`),

  integration: (slug: string) => api.get<Integration>(`${p(slug)}/integration`),

  signingKeys: (slug: string) => api.get<SigningKey[]>(`${p(slug)}/keys`),
  addSigningKey: (slug: string, publicKey: string, label?: string) =>
    api.post<{ keyId: string }>(`${p(slug)}/keys`, { publicKey, label }),
  retireSigningKey: (slug: string, keyId: string) => api.delete<void>(`${p(slug)}/keys/${keyId}`),

  productAdmins: (slug: string) => api.get<ProductAdmin[]>(`${p(slug)}/admins`),
  addProductAdmin: (slug: string, userId: string) =>
    api.post<void>(`${p(slug)}/admins`, { userId }),
  removeProductAdmin: (slug: string, userId: string) =>
    api.delete<void>(`${p(slug)}/admins/${userId}`),

  users: (
    params: {
      q?: string;
      status?: string;
      serverAdmin?: 'true';
      role?: 'any' | 'server' | 'product';
      before?: string;
    } = {},
  ) => api.get<UserPage>(`/admin/users${query(params)}`),
  account: () => api.get<AccountDetails>('/admin/account'),
  updateAccount: (body: Record<string, string | null>) =>
    api.patch<AccountDetails>('/admin/account', body),
  changePassword: (current: string, next: string) =>
    api.post<void>('/admin/account/password', { current, next }),
  beginTotpChange: () => api.post<{ secret: string; otpauthUrl: string }>('/admin/account/totp'),
  confirmTotpChange: (code: string) => api.post<void>('/admin/account/totp/confirm', { code }),

  createUser: (body: { identifier: string; email?: string; fullName?: string }) =>
    api.post<{ id: string; identifier: string }>('/admin/users', body),
  setUserStatus: (userId: string, status: 'active' | 'suspended') =>
    api.post<void>(`/admin/users/${userId}/status`, { status }),
  setServerAdmin: (userId: string, isServerAdmin: boolean) =>
    api.post<void>(`/admin/users/${userId}/server-admin`, { isServerAdmin }),
  revokeUserSessions: (userId: string) => api.post<void>(`/admin/users/${userId}/revoke-sessions`),
  resetUserTotp: (userId: string) => api.post<void>(`/admin/users/${userId}/reset-totp`),

  rotation: () => api.get<RotationReadiness>('/admin/rotation'),

  notifications: () => api.get<NotificationStatus>('/admin/notifications'),
  testMail: () => api.post<MailTestResult>('/admin/notifications/test'),

  audit: (params: { action?: string; productId?: string; before?: string } = {}) =>
    api.get<AuditPage>(`/admin/audit${query(params)}`),
  auditActions: () => api.get<string[]>('/admin/audit/actions'),

  publishers: (slug: string) => api.get<Publisher[]>(`${p(slug)}/publishers`),
  createPublisher: (slug: string, name: string) =>
    api.post<{ id: string; name: string; token: string }>(`${p(slug)}/publishers`, { name }),
  revokePublisher: (slug: string, id: string) => api.delete<void>(`${p(slug)}/publishers/${id}`),
};
