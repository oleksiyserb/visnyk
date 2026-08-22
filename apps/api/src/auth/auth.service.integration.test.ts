import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from './auth.service.js';
import { issueToken } from './tokens.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import {
  inHours,
  makeEnrollment,
  makeInstallation,
  makeProduct,
  makePublisher,
  makeSession,
  makeUser,
} from '../test/factories.js';

let db: TestDatabase;
let auth: AuthService;

beforeAll(async () => {
  db = await testDb();
  auth = new AuthService(db);
});
afterAll(closeTestDb);
beforeEach(resetTestDb);

describe('AuthService.resolve — sessions', () => {
  it('resolves a live session to its user', async () => {
    const user = await makeUser(db, { isServerAdmin: true });
    const { token, id } = await makeSession(db, user.id);

    const principal = await auth.resolve(token);

    expect(principal).toMatchObject({
      kind: 'user',
      userId: user.id,
      identifier: user.identifier,
      isServerAdmin: true,
      sessionId: id,
    });
  });

  it('refuses a revoked session immediately', async () => {
    const user = await makeUser(db);
    const { token } = await makeSession(db, user.id, { revokedAt: new Date() });
    expect(await auth.resolve(token)).toBeNull();
  });

  it('refuses an expired session', async () => {
    const user = await makeUser(db);
    const { token } = await makeSession(db, user.id, { expiresAt: inHours(-1) });
    expect(await auth.resolve(token)).toBeNull();
  });

  it('refuses a live session belonging to a suspended account', async () => {
    const user = await makeUser(db, { status: 'suspended' });
    const { token } = await makeSession(db, user.id);
    expect(await auth.resolve(token)).toBeNull();
  });

  it('carries the elevation window through', async () => {
    const user = await makeUser(db);
    const elevatedUntil = inHours(1);
    const { token } = await makeSession(db, user.id, { elevatedUntil });
    const principal = await auth.resolve(token);
    expect(principal?.kind).toBe('user');
    if (principal?.kind === 'user') {
      expect(principal.elevatedUntil?.getTime()).toBeCloseTo(elevatedUntil.getTime(), -3);
    }
  });
});

describe('AuthService.resolve — installations', () => {
  it('resolves an active installation on an approved enrollment', async () => {
    const user = await makeUser(db);
    const product = await makeProduct(db);
    const enrollment = await makeEnrollment(db, product.id, user.id, { channel: 'beta' });
    const { token, id } = await makeInstallation(db, enrollment.id);

    expect(await auth.resolve(token)).toMatchObject({
      kind: 'installation',
      installationId: id,
      enrollmentId: enrollment.id,
      productId: product.id,
      userId: user.id,
      channel: 'beta',
    });
  });

  it('refuses an installation whose enrollment is still pending', async () => {
    const user = await makeUser(db);
    const product = await makeProduct(db);
    const enrollment = await makeEnrollment(db, product.id, user.id, { status: 'pending' });
    const { token } = await makeInstallation(db, enrollment.id);
    expect(await auth.resolve(token)).toBeNull();
  });

  it.each(['suspended', 'revoked'] as const)(
    'refuses an installation once the enrollment is %s',
    async (status) => {
      const user = await makeUser(db);
      const product = await makeProduct(db);
      const enrollment = await makeEnrollment(db, product.id, user.id, { status });
      const { token } = await makeInstallation(db, enrollment.id);
      expect(await auth.resolve(token)).toBeNull();
    },
  );

  it('refuses one revoked machine while the others keep working', async () => {
    const user = await makeUser(db);
    const product = await makeProduct(db);
    const enrollment = await makeEnrollment(db, product.id, user.id);
    const laptop = await makeInstallation(db, enrollment.id, { status: 'revoked' });
    const desktop = await makeInstallation(db, enrollment.id);

    expect(await auth.resolve(laptop.token)).toBeNull();
    expect(await auth.resolve(desktop.token)).not.toBeNull();
  });

  it('refuses an installation belonging to a suspended account', async () => {
    const user = await makeUser(db, { status: 'suspended' });
    const product = await makeProduct(db);
    const enrollment = await makeEnrollment(db, product.id, user.id);
    const { token } = await makeInstallation(db, enrollment.id);
    expect(await auth.resolve(token)).toBeNull();
  });
});

describe('AuthService.resolve — publishers', () => {
  it('resolves a live publisher credential', async () => {
    const product = await makeProduct(db);
    const { token, id } = await makePublisher(db, product.id);
    expect(await auth.resolve(token)).toMatchObject({
      kind: 'publisher',
      publisherId: id,
      productId: product.id,
    });
  });

  it('refuses a revoked credential', async () => {
    const product = await makeProduct(db);
    const { token } = await makePublisher(db, product.id, { revokedAt: new Date() });
    expect(await auth.resolve(token)).toBeNull();
  });

  it('refuses an expired credential but accepts one with no expiry', async () => {
    const product = await makeProduct(db);
    const expired = await makePublisher(db, product.id, { expiresAt: inHours(-1) });
    const perpetual = await makePublisher(db, product.id);
    expect(await auth.resolve(expired.token)).toBeNull();
    expect(await auth.resolve(perpetual.token)).not.toBeNull();
  });
});

describe('AuthService.resolve — malformed and mismatched credentials', () => {
  it('refuses garbage without touching the database', async () => {
    expect(await auth.resolve('')).toBeNull();
    expect(await auth.resolve('Bearer')).toBeNull();
    expect(await auth.resolve('vsnk_x_' + 'a'.repeat(43))).toBeNull();
  });

  it('refuses a claim token, which is never an authentication credential', async () => {
    expect(await auth.resolve(issueToken('claim').token)).toBeNull();
  });

  it('refuses a well-formed token that was never issued', async () => {
    expect(await auth.resolve(issueToken('session').token)).toBeNull();
    expect(await auth.resolve(issueToken('publisher').token)).toBeNull();
  });

  it('does not let a session token authenticate as an installation', async () => {
    const user = await makeUser(db);
    const product = await makeProduct(db);
    const enrollment = await makeEnrollment(db, product.id, user.id);
    const installation = await makeInstallation(db, enrollment.id);
    const swapped = installation.token.replace('vsnk_i_', 'vsnk_s_');
    expect(await auth.resolve(swapped)).toBeNull();
  });
});
