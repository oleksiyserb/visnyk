import { createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { DEFAULT_ENROLLMENT_POLICY, type EnrollmentPolicy } from '@visnyk/schemas';
import type { Config } from '../../config.js';
import { enrollments, users } from '../../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../../test/db.js';
import { makeProduct, makeUser } from '../../test/factories.js';
import { OidcProvider } from './provider.js';
import { OidcService } from './oidc.service.js';

const CLIENT_ID = 'visnyk-desktop';
const NONCE = 'a'.repeat(32);

let db: TestDatabase;
let service: OidcService;
let idp: Server;
let issuer: string;
let signing: { privateKey: KeyObject; publicKey: KeyObject };

/** A provider small enough to read: a discovery document, a key set, and nothing else. */
beforeAll(async () => {
  db = await testDb();
  signing = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = {
    ...(signing.publicKey.export({ format: 'jwk' }) as object),
    kid: 'k1',
    alg: 'RS256',
  };

  idp = createServer((request, response) => {
    const body =
      request.url === '/.well-known/openid-configuration'
        ? {
            issuer,
            jwks_uri: `${issuer}/jwks`,
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
          }
        : { keys: [jwk] };
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  });

  await new Promise<void>((resolve) => idp.listen(0, '127.0.0.1', resolve));
  const address = idp.address();
  issuer = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

afterAll(async () => {
  await closeTestDb();
  await new Promise<void>((resolve) => idp.close(() => resolve()));
});

const config = () =>
  ({
    VISNYK_OIDC_ISSUER: issuer,
    VISNYK_OIDC_CLIENT_ID: CLIENT_ID,
  }) as Config;

beforeEach(async () => {
  await resetTestDb();
  // A fresh provider per case, so nothing is answered from a cache the case did not fill.
  service = new OidcService(db, config(), new OidcProvider(config()));
});

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

function idToken(over: Record<string, unknown> = {}): string {
  const payload = {
    iss: issuer,
    aud: CLIENT_ID,
    sub: 'person-1',
    exp: Math.floor(Date.now() / 1000) + 300,
    iat: Math.floor(Date.now() / 1000),
    nonce: NONCE,
    email: 'dana@company.example',
    email_verified: true,
    name: 'Dana Kovalenko',
    ...over,
  };
  const input = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64(payload)}`;
  return `${input}.${createSign('sha256').update(input).sign(signing.privateKey).toString('base64url')}`;
}

async function productWith(policy: Partial<EnrollmentPolicy>) {
  return makeProduct(db, {
    enrollmentPolicy: {
      ...DEFAULT_ENROLLMENT_POLICY,
      collectFields: ['email'],
      allowOidc: true,
      ...policy,
    },
  });
}

const signIn = (slug: string, token = idToken()) =>
  service.signIn(slug, {
    idToken: token,
    nonce: NONCE,
    claimSecret: randomBytes(32).toString('base64url'),
  });

describe('signing in through the identity provider', () => {
  it('enrols somebody the provider vouches for', async () => {
    const product = await productWith({ requiresApproval: true });
    const result = await signIn(product.slug);

    expect(result.status).toBe('pending');
    const [person] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = 'dana@company.example'`);
    expect(person?.fullName).toBe('Dana Kovalenko');
  });

  it('auto-approves a domain the product already trusts', async () => {
    const product = await productWith({
      requiresApproval: true,
      autoApproveEmailDomains: ['company.example'],
    });
    expect((await signIn(product.slug)).status).toBe('approved');
  });

  /** Approval is the Product's decision; the provider only says who this is. */
  it('still waits for approval when the domain is not trusted', async () => {
    const product = await productWith({
      requiresApproval: true,
      autoApproveEmailDomains: ['elsewhere.example'],
    });
    expect((await signIn(product.slug)).status).toBe('pending');
  });

  it('signs in to the account that already holds the address', async () => {
    const existing = await makeUser(db, { identifier: 'dana.k', email: 'dana@company.example' });
    const product = await productWith({});

    await signIn(product.slug);

    const all = await db.select().from(users);
    expect(all, 'a second account would split their history').toHaveLength(1);
    const [enrolment] = await db.select().from(enrollments);
    expect(enrolment?.userId).toBe(existing.id);
  });

  it('signing in twice replaces the claim rather than the decision', async () => {
    const product = await productWith({ requiresApproval: true });
    await signIn(product.slug);
    await db
      .update(enrollments)
      .set({ status: 'approved' })
      .where(sql`true`);

    await signIn(product.slug);

    const [enrolment] = await db.select().from(enrollments);
    expect(enrolment?.status).toBe('approved');
  });
});

describe('what it refuses', () => {
  it('refuses a product that has not opted in', async () => {
    const product = await productWith({ allowOidc: false });
    await expect(signIn(product.slug)).rejects.toMatchObject({ code: 'oidc.not_configured' });
  });

  it('refuses an address the provider will not vouch for', async () => {
    const product = await productWith({});
    await expect(signIn(product.slug, idToken({ email_verified: false }))).rejects.toMatchObject({
      code: 'oidc.email_unverified',
    });
  });

  it('refuses a token signed by anybody else', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const input = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({
      iss: issuer,
      aud: CLIENT_ID,
      sub: 'x',
      exp: Math.floor(Date.now() / 1000) + 300,
      nonce: NONCE,
      email: 'ceo@company.example',
      email_verified: true,
    })}`;
    const forged = `${input}.${createSign('sha256').update(input).sign(other.privateKey).toString('base64url')}`;

    const product = await productWith({});
    await expect(signIn(product.slug, forged)).rejects.toMatchObject({
      code: 'oidc.token_invalid',
    });
  });

  /**
   * The console is reached with a password and a second factor. Single sign-on must not
   * become a way around that, however well the provider vouches.
   */
  it('refuses to admit a server administrator', async () => {
    await makeUser(db, {
      identifier: 'oleksii',
      email: 'dana@company.example',
      isServerAdmin: true,
    });
    const product = await productWith({});

    await expect(signIn(product.slug)).rejects.toMatchObject({ code: 'access.forbidden' });
  });

  it('refuses somebody whose account is suspended', async () => {
    await makeUser(db, {
      identifier: 'dana.k',
      email: 'dana@company.example',
      status: 'suspended',
    });
    const product = await productWith({});

    await expect(signIn(product.slug)).rejects.toMatchObject({ code: 'access.forbidden' });
  });
});

describe('what the client is told before it starts', () => {
  it('names the provider only for a product that offers it', async () => {
    const provider = new OidcProvider(config());
    const offered = await provider.publicConfiguration();

    expect(offered).toMatchObject({ issuer, clientId: CLIENT_ID });
    expect(offered?.authorizationEndpoint).toBe(`${issuer}/authorize`);
  });

  it('says nothing when the server has no provider', async () => {
    const provider = new OidcProvider({} as Config);
    expect(await provider.publicConfiguration()).toBeNull();
  });

  it('leaves the product alone when the server has none', async () => {
    const bare = new OidcService(db, {} as Config, new OidcProvider({} as Config));
    const product = await productWith({});
    await expect(
      bare.signIn(product.slug, { idToken: idToken(), nonce: NONCE, claimSecret: 'x'.repeat(43) }),
    ).rejects.toMatchObject({ code: 'oidc.not_configured' });
  });
});
