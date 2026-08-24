import { createHash, randomBytes } from 'node:crypto';
import { SignedManifest, type Manifest } from '@visnyk/schemas';
import { pickUpdate, verifySignedManifest } from '@visnyk/manifest';
import {
  VisnykError,
  type ActivationState,
  type AvailableUpdate,
  type ClientOptions,
  type EnrollmentPolicyView,
  type RegisterRequest,
  type StoredState,
  type UpdateQueryOptions,
} from './types.js';

interface Failure {
  code?: string;
  details?: Record<string, unknown>;
}

export class VisnykClient {
  private readonly http: typeof globalThis.fetch;

  constructor(private readonly options: ClientOptions) {
    this.http = options.fetch ?? globalThis.fetch;
  }

  /** What this Product wants collected, so the app renders the right sign-up form. */
  policy(): Promise<EnrollmentPolicyView> {
    return this.call('GET', `/enroll/${this.options.productSlug}/policy`);
  }

  /**
   * Registers this person and this machine. The claim secret is generated locally and
   * only its hash is sent, so nobody else can collect the credential once approved.
   */
  async register(request: RegisterRequest): Promise<ActivationState> {
    const claimSecret = randomBytes(32).toString('base64url');

    const result = await this.call<{ status: 'pending' | 'approved' }>(
      'POST',
      `/enroll/${this.options.productSlug}/register`,
      {
        identifier: request.identifier,
        claimSecret,
        ...(request.password ? { password: request.password } : {}),
        fields: request.fields ?? {},
      },
    );

    await this.save({ identifier: request.identifier, claimSecret });
    return result.status === 'approved' ? this.activate() : { state: 'awaiting_approval' };
  }

  /**
   * Signs in with a token from the identity provider instead of a typed address. Run the
   * flow yourself against `policy().oidc` -- authorization code with PKCE to a loopback
   * redirect, per RFC 8252 -- and pass the ID token and the nonce you sent with it.
   *
   * The nonce is what ties the token to this attempt: without it a token captured from
   * one sign-in can be replayed into another. See ADR-0015.
   */
  async signInWithOidc(idToken: string, nonce: string): Promise<ActivationState> {
    const claimSecret = randomBytes(32).toString('base64url');

    const result = await this.call<{ status: 'pending' | 'approved'; identifier: string }>(
      'POST',
      `/enroll/${this.options.productSlug}/oidc`,
      { idToken, nonce, claimSecret },
    );

    await this.save({ identifier: result.identifier, claimSecret });
    return result.status === 'approved' ? this.activate() : { state: 'awaiting_approval' };
  }

  /**
   * Exchanges the claim secret (or password) for this machine's credential. Safe to call
   * on every start: it returns `awaiting_approval` until an admin decides.
   */
  async activate(label?: string, password?: string): Promise<ActivationState> {
    const state = await this.options.storage.read();
    if (!state?.identifier) return { state: 'not_registered' };
    if (state.installationToken) return { state: 'active' };

    try {
      const result = await this.call<{ token: string; channel: string }>(
        'POST',
        `/enroll/${this.options.productSlug}/activate`,
        {
          identifier: state.identifier,
          ...(state.claimSecret ? { claimSecret: state.claimSecret } : {}),
          ...(password ? { password } : {}),
          ...(label ? { label } : {}),
          target: this.options.target,
        },
      );
      await this.save({ installationToken: result.token, channel: result.channel as never });
      return { state: 'active' };
    } catch (error) {
      if (!(error instanceof VisnykError)) throw error;
      if (error.code === 'enrollment.pending_approval') return { state: 'awaiting_approval' };
      return { state: 'blocked', reason: error.code as never };
    }
  }

  /**
   * Fetches and fully verifies the manifest, then answers whether a newer build exists.
   * Falls back to the cached manifest while it is still valid, so a client that cannot
   * reach the server keeps working rather than failing shut.
   */
  async checkForUpdate(what: UpdateQueryOptions = {}): Promise<AvailableUpdate | null> {
    const productSlug = what.productSlug ?? this.options.productSlug;
    const currentVersion = what.currentVersion ?? this.options.currentVersion;
    const target = what.target ?? this.options.target;

    const state = await this.options.storage.read();
    if (!state?.installationToken) throw new VisnykError('auth.invalid_credentials');

    let manifest: Manifest;
    try {
      manifest = await this.fetchManifest(state);
    } catch (error) {
      const cached = this.verifyCached(state);
      if (cached) manifest = cached;
      else throw error;
    }

    const chosen = pickUpdate(manifest, {
      productSlug,
      currentVersion,
      target,
      subscribedChannel: state.channel ?? 'stable',
    });
    if (!chosen) return null;

    const artifact = chosen.descriptor.artifacts.find((a) => a.target === target);
    const download = chosen.downloads[target];
    if (!artifact || !download) return null;

    return {
      version: chosen.descriptor.version,
      channel: chosen.descriptor.channel,
      ...(chosen.descriptor.notes ? { notes: chosen.descriptor.notes } : {}),
      sizeBytes: artifact.sizeBytes,
      sha256: artifact.sha256,
      downloadUrl: download.url,
      release: chosen,
    };
  }

  /**
   * Downloads the artifact and checks it against the hash inside the signed descriptor.
   * A mismatch means the bytes are not what the publisher signed — never install them.
   */
  async download(update: AvailableUpdate): Promise<Uint8Array> {
    const response = await this.http(update.downloadUrl);
    if (!response.ok) throw new VisnykError('artifact.missing_for_target');

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength !== update.sizeBytes) {
      throw new VisnykError('artifact.size_mismatch', {
        expected: update.sizeBytes,
        received: bytes.byteLength,
      });
    }

    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== update.sha256) {
      throw new VisnykError('artifact.hash_mismatch', { expected: update.sha256, got: digest });
    }
    return bytes;
  }

  async signOut(): Promise<void> {
    await this.options.storage.clear();
  }

  private async fetchManifest(state: StoredState): Promise<Manifest> {
    const query = new URLSearchParams({
      target: this.options.target,
      version: this.options.currentVersion,
      // Which server keys this build trusts, so an admin can see when a rotation is safe.
      ...(this.options.serverKeys
        ? { serverKeys: Object.keys(this.options.serverKeys).join(',') }
        : {}),
    });
    const signed = SignedManifest.parse(
      await this.call(
        'GET',
        `/d/${this.options.productSlug}/manifest.json?${query.toString()}`,
        undefined,
        state.installationToken,
      ),
    );

    const verified = verifySignedManifest(signed, {
      releaseKeys: this.options.releaseKeys,
      ...(this.options.serverKeys ? { serverKeys: this.options.serverKeys } : {}),
      ...(state.lastSerial !== undefined ? { lastAcceptedSerial: state.lastSerial } : {}),
    });
    if (!verified.ok) throw new VisnykError('manifest.untrusted', { reason: verified.code });

    await this.save({
      lastSerial: verified.value.manifest.serial,
      cachedManifest: signed,
    });
    return verified.value.manifest;
  }

  private verifyCached(state: StoredState): Manifest | null {
    if (!state.cachedManifest) return null;
    const parsed = SignedManifest.safeParse(state.cachedManifest);
    if (!parsed.success) return null;

    const verified = verifySignedManifest(parsed.data, {
      releaseKeys: this.options.releaseKeys,
      ...(this.options.serverKeys ? { serverKeys: this.options.serverKeys } : {}),
    });
    return verified.ok ? verified.value.manifest : null;
  }

  private async save(patch: Partial<StoredState>): Promise<void> {
    const current = (await this.options.storage.read()) ?? { identifier: '' };
    await this.options.storage.write({ ...current, ...patch });
  }

  private async call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    let response: Response;
    try {
      response = await this.http(new URL(path, this.options.server), {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new VisnykError('network.unreachable');
    }

    const text = await response.text();
    const parsed: unknown = text ? JSON.parse(text) : null;

    if (!response.ok) {
      const failure = (parsed ?? {}) as Failure;
      throw new VisnykError((failure.code ?? 'internal.error') as never, failure.details);
    }
    return parsed as T;
  }
}
