import { Inject, Injectable, Logger } from '@nestjs/common';
import { CONFIG, type Config } from '../../config.js';
import type { JsonWebKey } from './id-token.js';

interface Discovery {
  issuer: string;
  jwks_uri: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
}

const CACHE_MS = 60 * 60_000;

/**
 * Talks to the identity provider: the discovery document, and the keys it signs with.
 *
 * Keys are cached, and refetched when a token names one that is not held -- which is what
 * a key rotation looks like from here. Refetching on every unknown key id would let a
 * stranger's token drive requests to the provider, so it happens at most once a minute.
 */
@Injectable()
export class OidcProvider {
  private readonly logger = new Logger('Oidc');
  private discovery?: { value: Discovery; at: number };
  private keys?: { value: JsonWebKey[]; at: number };
  private lastRefetch = 0;

  constructor(@Inject(CONFIG) private readonly config: Config) {}

  get configured(): boolean {
    return Boolean(this.config.VISNYK_OIDC_ISSUER && this.config.VISNYK_OIDC_CLIENT_ID);
  }

  /** What a client needs to start the flow itself. Everything here is public. */
  async publicConfiguration(): Promise<{
    issuer: string;
    clientId: string;
    authorizationEndpoint: string | null;
    tokenEndpoint: string | null;
  } | null> {
    if (!this.configured) return null;
    const document = await this.discover().catch(() => undefined);

    return {
      issuer: this.config.VISNYK_OIDC_ISSUER!,
      clientId: this.config.VISNYK_OIDC_CLIENT_ID!,
      authorizationEndpoint: document?.authorization_endpoint ?? null,
      tokenEndpoint: document?.token_endpoint ?? null,
    };
  }

  async signingKeys(wantedKid?: string): Promise<JsonWebKey[]> {
    const fresh = this.keys && Date.now() - this.keys.at < CACHE_MS;
    const missing = wantedKid !== undefined && !this.keys?.value.some((k) => k.kid === wantedKid);

    if (!fresh || (missing && Date.now() - this.lastRefetch > 60_000)) {
      this.lastRefetch = Date.now();
      this.keys = { value: await this.fetchKeys(), at: Date.now() };
    }
    return this.keys?.value ?? [];
  }

  private async discover(): Promise<Discovery> {
    if (this.discovery && Date.now() - this.discovery.at < CACHE_MS) return this.discovery.value;

    const issuer = this.config.VISNYK_OIDC_ISSUER!.replace(/\/$/, '');
    const response = await fetch(`${issuer}/.well-known/openid-configuration`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`discovery failed: ${response.status}`);

    const document = (await response.json()) as Discovery;
    // A document that names a different issuer is not this provider's, however it was served.
    if (document.issuer !== this.config.VISNYK_OIDC_ISSUER!.replace(/\/$/, '')) {
      throw new Error(`discovery document names ${document.issuer}`);
    }
    this.discovery = { value: document, at: Date.now() };
    return document;
  }

  private async fetchKeys(): Promise<JsonWebKey[]> {
    const uri = this.config.VISNYK_OIDC_JWKS_URI ?? (await this.discover()).jwks_uri;
    const response = await fetch(uri, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`jwks failed: ${response.status}`);

    const document = (await response.json()) as { keys?: JsonWebKey[] };
    const keys = document.keys ?? [];
    this.logger.log(`fetched ${keys.length} signing key(s) from the identity provider`);
    return keys;
  }
}
