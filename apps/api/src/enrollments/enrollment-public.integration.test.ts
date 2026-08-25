import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { EnrollmentPolicy } from '@visnyk/schemas';
import { AuthService } from '../auth/auth.service.js';
import { enrollments } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeProduct } from '../test/factories.js';
import { EnrollmentPublicService } from './enrollment-public.service.js';
import { EnrollmentsService } from './enrollments.service.js';

const secret = () => randomBytes(32).toString('base64url');

let db: TestDatabase;
let publicService: EnrollmentPublicService;
let admin: EnrollmentsService;
let auth: AuthService;

beforeAll(async () => {
  db = await testDb();
  publicService = new EnrollmentPublicService(db);
  admin = new EnrollmentsService(db);
  auth = new AuthService(db);
});
afterAll(closeTestDb);
beforeEach(resetTestDb);

const policy = (over: Record<string, unknown>) => EnrollmentPolicy.parse(over);

async function productWith(over: Record<string, unknown> = {}) {
  return makeProduct(db, { enrollmentPolicy: policy(over) });
}

async function enrollmentIdFor(productId: string): Promise<string> {
  const [row] = await db
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(eq(enrollments.productId, productId));
  return row!.id;
}

describe('policy', () => {
  it('tells a client exactly which fields to ask for', async () => {
    const product = await productWith({
      collectFields: ['email', 'company'],
      requiredFields: ['email'],
    });
    await expect(publicService.policyFor(product.slug)).resolves.toMatchObject({
      collectFields: ['email', 'company'],
      requiredFields: ['email'],
      requiresPassword: false,
      requiresApproval: true,
    });
  });

  it('hides nothing about a product that does not exist', async () => {
    await expect(publicService.policyFor('no-such-product-here')).rejects.toMatchObject({
      code: 'product.not_found',
    });
  });
});

describe('register', () => {
  it('leaves the enrollment pending when an admin must decide', async () => {
    const product = await productWith({ requiresApproval: true });
    await expect(
      publicService.register(product.slug, {
        identifier: 'ada',
        claimSecret: secret(),
        fields: {},
      }),
    ).resolves.toMatchObject({ status: 'pending' });
  });

  it('approves immediately on a matching corporate domain', async () => {
    const product = await productWith({
      collectFields: ['email'],
      requiredFields: ['email'],
      autoApproveEmailDomains: ['company.com'],
    });
    await expect(
      publicService.register(product.slug, {
        identifier: 'ada',
        claimSecret: secret(),
        fields: { email: 'ada@company.com' },
      }),
    ).resolves.toMatchObject({ status: 'approved' });
  });

  it('still holds a stranger from another domain', async () => {
    const product = await productWith({
      collectFields: ['email'],
      requiredFields: ['email'],
      autoApproveEmailDomains: ['company.com'],
    });
    await expect(
      publicService.register(product.slug, {
        identifier: 'mallory',
        claimSecret: secret(),
        fields: { email: 'mallory@evil.example' },
      }),
    ).resolves.toMatchObject({ status: 'pending' });
  });

  it('names every missing required field at once', async () => {
    const product = await productWith({
      collectFields: ['email', 'company'],
      requiredFields: ['email', 'company'],
    });
    await expect(
      publicService.register(product.slug, {
        identifier: 'ada',
        claimSecret: secret(),
        fields: {},
      }),
    ).rejects.toMatchObject({
      code: 'enrollment.missing_required_fields',
      details: { missing: ['email', 'company'] },
    });
  });

  it('refuses when self-enrollment is closed', async () => {
    const product = await productWith({ allowSelfEnrollment: false });
    await expect(
      publicService.register(product.slug, {
        identifier: 'ada',
        claimSecret: secret(),
        fields: {},
      }),
    ).rejects.toMatchObject({ code: 'enrollment.closed' });
  });

  it('will not let a stranger take an identifier already in use', async () => {
    const a = await productWith({});
    const b = await productWith({});
    await publicService.register(a.slug, { identifier: 'ada', claimSecret: secret(), fields: {} });
    await expect(
      publicService.register(b.slug, { identifier: 'ADA', claimSecret: secret(), fields: {} }),
    ).rejects.toMatchObject({ code: 'enrollment.identifier_taken' });
  });

  it('will not let a password enrollment claim an existing passwordless account', async () => {
    // 'ada' exists with no password, opened on a product that asks for none.
    const open = await productWith({});
    await publicService.register(open.slug, {
      identifier: 'ada',
      claimSecret: secret(),
      fields: {},
    });

    // A stranger cannot claim that identity by enrolling with a password of their own: an
    // account with no password has nothing to prove ownership against.
    const guarded = await productWith({
      collectFields: ['email'],
      requiredFields: ['email'],
      requiresPassword: true,
      requiresApproval: false,
    });
    await expect(
      publicService.register(guarded.slug, {
        identifier: 'ADA',
        claimSecret: secret(),
        password: 'a-long-enough-password',
        fields: { email: 'ada@company.com' },
      }),
    ).rejects.toMatchObject({ code: 'enrollment.identifier_taken' });
  });
});

describe('activate', () => {
  it('refuses while the admin has not decided', async () => {
    const product = await productWith({ requiresApproval: true });
    const claim = secret();
    await publicService.register(product.slug, {
      identifier: 'ada',
      claimSecret: claim,
      fields: {},
    });
    await expect(
      publicService.activate(product.slug, { identifier: 'ada', claimSecret: claim }),
    ).rejects.toMatchObject({ code: 'enrollment.pending_approval' });
  });

  it('hands over a working credential once approved', async () => {
    const product = await productWith({ requiresApproval: true });
    const claim = secret();
    await publicService.register(product.slug, {
      identifier: 'ada',
      claimSecret: claim,
      fields: {},
    });
    await admin.approve(product.id, await enrollmentIdFor(product.id), null as unknown as string);

    const activated = await publicService.activate(product.slug, {
      identifier: 'ada',
      claimSecret: claim,
      label: 'ada-laptop',
      target: 'windows-x64',
    });

    expect(activated.channel).toBe('stable');
    expect(await auth.resolve(activated.token)).toMatchObject({
      kind: 'installation',
      productId: product.id,
    });
  });

  it('refuses anyone who does not hold the original claim secret — ADR-0007', async () => {
    const product = await productWith({ requiresApproval: false });
    await publicService.register(product.slug, {
      identifier: 'ada',
      claimSecret: secret(),
      fields: {},
    });
    await expect(
      publicService.activate(product.slug, { identifier: 'ada', claimSecret: secret() }),
    ).rejects.toMatchObject({ code: 'enrollment.claim_invalid' });
  });

  it('refuses when no proof is offered at all', async () => {
    const product = await productWith({ requiresApproval: false });
    await publicService.register(product.slug, {
      identifier: 'ada',
      claimSecret: secret(),
      fields: {},
    });
    await expect(publicService.activate(product.slug, { identifier: 'ada' })).rejects.toMatchObject(
      { code: 'enrollment.claim_invalid' },
    );
  });

  it('reports suspension and revocation distinctly, so a client can explain itself', async () => {
    const product = await productWith({ requiresApproval: false });
    const claim = secret();
    await publicService.register(product.slug, {
      identifier: 'ada',
      claimSecret: claim,
      fields: {},
    });
    const id = await enrollmentIdFor(product.id);

    await admin.suspend(product.id, id, null as unknown as string);
    await expect(
      publicService.activate(product.slug, { identifier: 'ada', claimSecret: claim }),
    ).rejects.toMatchObject({ code: 'enrollment.suspended' });

    await admin.revoke(product.id, id, null as unknown as string);
    await expect(
      publicService.activate(product.slug, { identifier: 'ada', claimSecret: claim }),
    ).rejects.toMatchObject({ code: 'enrollment.revoked' });
  });

  it('gives each machine its own credential', async () => {
    const product = await productWith({ requiresApproval: false });
    const claim = secret();
    await publicService.register(product.slug, {
      identifier: 'ada',
      claimSecret: claim,
      fields: {},
    });

    const laptop = await publicService.activate(product.slug, {
      identifier: 'ada',
      claimSecret: claim,
      label: 'laptop',
    });
    const desktop = await publicService.activate(product.slug, {
      identifier: 'ada',
      claimSecret: claim,
      label: 'desktop',
    });

    expect(laptop.token).not.toBe(desktop.token);
    expect(await auth.resolve(laptop.token)).not.toBeNull();
    expect(await auth.resolve(desktop.token)).not.toBeNull();
  });
});

describe('activate on a password product', () => {
  const PASSWORD = 'a-long-enough-password';

  it('takes the password instead of a claim secret', async () => {
    const product = await productWith({
      collectFields: ['email'],
      requiredFields: ['email'],
      requiresPassword: true,
      requiresApproval: false,
    });
    await publicService.register(product.slug, {
      identifier: 'ada',
      claimSecret: secret(),
      password: PASSWORD,
      fields: { email: 'ada@company.com' },
    });

    const activated = await publicService.activate(product.slug, {
      identifier: 'ada',
      password: PASSWORD,
    });
    expect(await auth.resolve(activated.token)).not.toBeNull();
  });

  it('refuses a wrong password, and a claim secret cannot substitute for one', async () => {
    const product = await productWith({
      collectFields: ['email'],
      requiredFields: ['email'],
      requiresPassword: true,
      requiresApproval: false,
    });
    const claim = secret();
    await publicService.register(product.slug, {
      identifier: 'ada',
      claimSecret: claim,
      password: PASSWORD,
      fields: { email: 'ada@company.com' },
    });

    await expect(
      publicService.activate(product.slug, { identifier: 'ada', password: 'wrong-password' }),
    ).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
    await expect(
      publicService.activate(product.slug, { identifier: 'ada', claimSecret: claim }),
    ).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
  });

  it('requires a password at registration when the policy says so', async () => {
    const product = await productWith({
      collectFields: ['email'],
      requiredFields: ['email'],
      requiresPassword: true,
    });
    await expect(
      publicService.register(product.slug, {
        identifier: 'ada',
        claimSecret: secret(),
        fields: { email: 'ada@company.com' },
      }),
    ).rejects.toMatchObject({ code: 'enrollment.missing_required_fields' });
  });
});
