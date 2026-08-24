import type { Channel, CollectedFields, ErrorCode, ManifestRelease } from '@visnyk/schemas';

/** Where the client keeps its credential between runs. */
export interface ClientStorage {
  read(): Promise<StoredState | null>;
  write(state: StoredState): Promise<void>;
  clear(): Promise<void>;
}

export interface StoredState {
  identifier: string;
  /** Proof that this machine is the one that registered — see ADR-0007. */
  claimSecret?: string;
  installationToken?: string;
  channel?: Channel;
  /** Highest manifest serial ever accepted, which is what blocks rollback attacks. */
  lastSerial?: number;
  /** Last manifest that verified, kept so the app keeps working offline. */
  cachedManifest?: unknown;
}

export interface ClientOptions {
  /** Base URL of the Visnyk instance, e.g. https://updates.example.com */
  server: string;
  productSlug: string;
  /** Release signing public keys, by key id. Compiled into your binary. */
  releaseKeys: Readonly<Record<string, string>>;
  /**
   * Server manifest keys this build accepts, by key id. Pin more than one while a
   * rotation is in flight — see ADR-0009.
   */
  serverKeys?: Readonly<Record<string, string>>;
  storage: ClientStorage;
  target: string;
  currentVersion: string;
  fetch?: typeof globalThis.fetch;
}

export interface EnrollmentPolicyView {
  productName: string;
  collectFields: string[];
  requiredFields: string[];
  requiresPassword: boolean;
  requiresApproval: boolean;
  allowSelfEnrollment: boolean;
  /**
   * Present when this Product offers single sign-on. Run the flow yourself -- authorization
   * code with PKCE to a loopback redirect -- and hand the ID token to `signInWithOidc`.
   * See ADR-0015.
   */
  oidc: OidcOffer | null;
}

export interface OidcOffer {
  issuer: string;
  clientId: string;
  authorizationEndpoint: string | null;
  tokenEndpoint: string | null;
}

export interface RegisterRequest {
  identifier: string;
  fields?: CollectedFields;
  password?: string;
}

export type ActivationState =
  | { state: 'active' }
  | { state: 'awaiting_approval' }
  | { state: 'blocked'; reason: ErrorCode }
  | { state: 'not_registered' };

export interface AvailableUpdate {
  version: string;
  channel: Channel;
  notes?: string;
  sizeBytes: number;
  sha256: string;
  downloadUrl: string;
  release: ManifestRelease;
}

export class VisnykError extends Error {
  constructor(
    readonly code: ErrorCode | 'network.unreachable' | 'manifest.untrusted',
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
    this.name = 'VisnykError';
  }
}

/**
 * What to look for an update to. Defaults to the Product this client is configured for;
 * name a Firmware the manifest carries to ask about that instead. See ADR-0013.
 */
export interface UpdateQueryOptions {
  productSlug?: string;
  currentVersion?: string;
  target?: string;
}
