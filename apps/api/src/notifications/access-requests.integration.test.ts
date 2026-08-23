import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import type { Config } from '../config.js';
import { enrollments } from '../db/schema/index.js';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import {
  grantProductAdmin,
  makeEnrollment,
  makeProduct,
  makeUser,
} from '../test/factories.js';
import { AccessRequestsService } from './access-requests.service.js';
import type { Mailer, Message } from './mailer.js';

const config = { VISNYK_PUBLIC_URL: 'https://updates.example.com' } as Config;

/** Records what would have been sent, and can be told to fail like a real mail server. */
class RecordingMailer {
  sent: Message[] = [];
  enabled = true;
  failNext = false;

  async send(message: Message): Promise<boolean> {
    if (this.failNext) {
      this.failNext = false;
      return false;
    }
    this.sent.push(message);
    return true;
  }

  async verify() {
    return { ok: true, detail: 'recording' };
  }
}

let db: TestDatabase;
let mailer: RecordingMailer;
let service: AccessRequestsService;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);
beforeEach(async () => {
  await resetTestDb();
  mailer = new RecordingMailer();
  service = new AccessRequestsService(db, config, mailer as unknown as Mailer);
});

const unannounced = async () =>
  db
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(and(eq(enrollments.status, 'pending'), isNull(enrollments.notifiedAt)));

async function productWithAdmin(email = 'admin@company.com') {
  const product = await makeProduct(db, { name: 'Atlas Desktop' });
  const admin = await makeUser(db, { email });
  await grantProductAdmin(db, product.id, admin.id);
  return product;
}

describe('what gets announced', () => {
  it('tells the product admins about a waiting request', async () => {
    const product = await productWithAdmin();
    const applicant = await makeUser(db, { identifier: 'ada' });
    await makeEnrollment(db, product.id, applicant.id, { status: 'pending' });

    const result = await service.notify();

    expect(result).toMatchObject({ products: 1, requests: 1 });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.to).toEqual(['admin@company.com']);
    expect(mailer.sent[0]?.subject).toContain('Atlas Desktop');
    expect(mailer.sent[0]?.text).toContain('ada');
    expect(mailer.sent[0]?.text).toContain(product.slug);
  });

  it('says nothing at all when nothing is waiting', async () => {
    await productWithAdmin();
    expect(await service.notify()).toMatchObject({ products: 0, requests: 0 });
    expect(mailer.sent).toEqual([]);
  });

  it('ignores requests that have already been decided', async () => {
    const product = await productWithAdmin();
    const approved = await makeUser(db);
    await makeEnrollment(db, product.id, approved.id, { status: 'approved' });

    expect(await service.notify()).toMatchObject({ requests: 0 });
    expect(mailer.sent).toEqual([]);
  });
});

describe('a burst of registrations', () => {
  it('becomes one message per product, not one per person', async () => {
    const product = await productWithAdmin();
    for (const name of ['ada', 'bob', 'cleo', 'dmytro']) {
      const person = await makeUser(db, { identifier: name });
      await makeEnrollment(db, product.id, person.id, { status: 'pending' });
    }

    const result = await service.notify();

    expect(result).toMatchObject({ products: 1, requests: 4 });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.subject).toContain('4 people');
    for (const name of ['ada', 'bob', 'cleo', 'dmytro']) {
      expect(mailer.sent[0]?.text).toContain(name);
    }
  });

  it('keeps products apart', async () => {
    const a = await productWithAdmin('a@company.com');
    const b = await makeProduct(db, { name: 'Beta Tool' });
    const bAdmin = await makeUser(db, { email: 'b@company.com' });
    await grantProductAdmin(db, b.id, bAdmin.id);

    for (const product of [a, b]) {
      const person = await makeUser(db);
      await makeEnrollment(db, product.id, person.id, { status: 'pending' });
    }

    expect(await service.notify()).toMatchObject({ products: 2, requests: 2 });
    expect(mailer.sent.map((m) => m.to).flat().sort()).toEqual(['a@company.com', 'b@company.com']);
  });

  it('does not announce the same request twice', async () => {
    const product = await productWithAdmin();
    const person = await makeUser(db);
    await makeEnrollment(db, product.id, person.id, { status: 'pending' });

    await service.notify();
    const second = await service.notify();

    expect(second).toMatchObject({ products: 0, requests: 0 });
    expect(mailer.sent).toHaveLength(1);
  });

  it('announces only what is new on the next sweep', async () => {
    const product = await productWithAdmin();
    const first = await makeUser(db, { identifier: 'ada' });
    await makeEnrollment(db, product.id, first.id, { status: 'pending' });
    await service.notify();

    const later = await makeUser(db, { identifier: 'bob' });
    await makeEnrollment(db, product.id, later.id, { status: 'pending' });
    await service.notify();

    expect(mailer.sent).toHaveLength(2);
    expect(mailer.sent[1]?.text).toContain('bob');
    expect(mailer.sent[1]?.text).not.toContain('ada');
  });
});

describe('when delivery fails', () => {
  it('leaves the request unannounced so the next sweep tries again', async () => {
    const product = await productWithAdmin();
    const person = await makeUser(db);
    await makeEnrollment(db, product.id, person.id, { status: 'pending' });

    mailer.failNext = true;
    expect(await service.notify()).toMatchObject({ products: 0, requests: 0 });
    expect(await unannounced()).toHaveLength(1);

    expect(await service.notify()).toMatchObject({ products: 1, requests: 1 });
    expect(await unannounced()).toHaveLength(0);
  });

  it('leaves it unannounced when nobody has an address to send to', async () => {
    const product = await makeProduct(db);
    const admin = await makeUser(db, { email: null });
    await grantProductAdmin(db, product.id, admin.id);
    const person = await makeUser(db);
    await makeEnrollment(db, product.id, person.id, { status: 'pending' });

    const result = await service.notify();

    expect(result).toMatchObject({ products: 0, requests: 0, skipped: 1 });
    expect(mailer.sent).toEqual([]);
    // An admin with an address may be added tomorrow; the request must still be waiting.
    expect(await unannounced()).toHaveLength(1);
  });

  it('sends nothing at all when mail is switched off', async () => {
    const product = await productWithAdmin();
    const person = await makeUser(db);
    await makeEnrollment(db, product.id, person.id, { status: 'pending' });

    mailer.enabled = false;
    expect(await service.notify()).toMatchObject({ products: 0, requests: 0 });
    expect(await unannounced()).toHaveLength(1);
  });
});

describe('who gets told', () => {
  it('falls back to server admins when a product has no admin of its own', async () => {
    const product = await makeProduct(db);
    await makeUser(db, { isServerAdmin: true, email: 'root@company.com' });
    const person = await makeUser(db);
    await makeEnrollment(db, product.id, person.id, { status: 'pending' });

    await service.notify();

    expect(mailer.sent[0]?.to).toEqual(['root@company.com']);
  });

  it('does not fall back when the product has its own admin', async () => {
    const product = await productWithAdmin('owner@company.com');
    await makeUser(db, { isServerAdmin: true, email: 'root@company.com' });
    const person = await makeUser(db);
    await makeEnrollment(db, product.id, person.id, { status: 'pending' });

    await service.notify();

    expect(mailer.sent[0]?.to).toEqual(['owner@company.com']);
  });

  it('skips a suspended admin', async () => {
    const product = await makeProduct(db);
    const suspended = await makeUser(db, { email: 'gone@company.com', status: 'suspended' });
    await grantProductAdmin(db, product.id, suspended.id);
    await makeUser(db, { isServerAdmin: true, email: 'root@company.com' });
    const person = await makeUser(db);
    await makeEnrollment(db, product.id, person.id, { status: 'pending' });

    await service.notify();

    expect(mailer.sent[0]?.to).toEqual(['root@company.com']);
  });
});
