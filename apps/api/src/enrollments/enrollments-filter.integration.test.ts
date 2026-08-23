import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, resetTestDb, testDb, type TestDatabase } from '../test/db.js';
import { makeEnrollment, makeInstallation, makeProduct, makeUser } from '../test/factories.js';
import { EnrollmentsService } from './enrollments.service.js';

let db: TestDatabase;
let service: EnrollmentsService;
let productId: string;
let otherProductId: string;

beforeAll(async () => {
  db = await testDb();
});
afterAll(closeTestDb);

beforeEach(async () => {
  await resetTestDb();
  service = new EnrollmentsService(db);
  productId = (await makeProduct(db)).id;
  otherProductId = (await makeProduct(db)).id;
});

async function enrol(
  identifier: string,
  over: {
    status?: 'pending' | 'approved' | 'suspended' | 'revoked';
    channel?: 'stable' | 'beta';
    email?: string | null;
    userStatus?: 'active' | 'suspended';
    product?: string;
  } = {},
) {
  const user = await makeUser(db, {
    identifier,
    ...(over.email !== undefined ? { email: over.email } : {}),
    ...(over.userStatus ? { status: over.userStatus } : {}),
  });
  await makeEnrollment(db, over.product ?? productId, user.id, {
    ...(over.status ? { status: over.status } : {}),
    ...(over.channel ? { channel: over.channel } : {}),
  });
  return user;
}

const identifiers = async (filter: Parameters<EnrollmentsService['list']>[1]) =>
  (await service.list(productId, filter)).map((row) => row.identifier).sort();

describe('who can install right now', () => {
  beforeEach(async () => {
    await enrol('ada', { status: 'approved' });
    await enrol('bohdan', { status: 'pending' });
    await enrol('cleo', { status: 'suspended' });
    await enrol('dmytro', { status: 'revoked' });
    await enrol('olena', { status: 'approved', userStatus: 'suspended' });
  });

  it('counts an approved member of a suspended account as denied', async () => {
    // Their record says approved and their credentials are refused, so listing them under
    // "has access" would answer the question an administrator did not ask.
    expect(await identifiers({ access: 'granted' })).toEqual(['ada']);
    expect(await identifiers({ access: 'denied' })).toEqual(['bohdan', 'cleo', 'dmytro', 'olena']);
  });

  it('still reports the record itself when asked for a status', async () => {
    expect(await identifiers({ status: 'approved' })).toEqual(['ada', 'olena']);
  });

  it('returns everyone when asked for nothing', async () => {
    expect(await identifiers({})).toHaveLength(5);
    expect(await identifiers(undefined)).toHaveLength(5);
  });
});

describe('searching', () => {
  beforeEach(async () => {
    await enrol('ada-lovelace', { email: 'ada@company.com' });
    await enrol('bohdan', { email: 'bohdan@other.org' });
    await enrol('cleo', { email: null });
  });

  it('matches part of a login', async () => {
    expect(await identifiers({ q: 'love' })).toEqual(['ada-lovelace']);
  });

  it('matches part of an email', async () => {
    expect(await identifiers({ q: 'other.org' })).toEqual(['bohdan']);
  });

  it('ignores case', async () => {
    expect(await identifiers({ q: 'ADA' })).toEqual(['ada-lovelace']);
  });

  it('does not drop people who have no email', async () => {
    // A null email must not make the OR reject the row on the identifier match.
    expect(await identifiers({ q: 'cleo' })).toEqual(['cleo']);
  });

  it('ignores surrounding whitespace', async () => {
    expect(await identifiers({ q: '  bohdan  ' })).toEqual(['bohdan']);
  });
});

describe('narrowing further', () => {
  it('filters by channel', async () => {
    await enrol('ada', { channel: 'beta' });
    await enrol('bohdan', { channel: 'stable' });
    expect(await identifiers({ channel: 'beta' })).toEqual(['ada']);
  });

  it('combines a filter with a search', async () => {
    await enrol('ada', { status: 'pending' });
    await enrol('adam', { status: 'approved' });
    expect(await identifiers({ q: 'ada', access: 'granted' })).toEqual(['adam']);
  });

  it('never reaches into another product', async () => {
    await enrol('ada', { product: otherProductId });
    expect(await identifiers({ q: 'ada' })).toEqual([]);
  });
});

describe('which platform somebody is on', () => {
  async function enrolWith(identifier: string, targets: string[]) {
    const user = await makeUser(db, { identifier });
    const enrollment = await makeEnrollment(db, productId, user.id);
    for (const target of targets) await makeInstallation(db, enrollment.id, { target });
    return user;
  }

  it('finds the people running it', async () => {
    await enrolWith('ada', ['windows-x64']);
    await enrolWith('bohdan', ['linux-x64']);
    expect(await identifiers({ target: 'windows-x64' })).toEqual(['ada']);
  });

  it('names a person once however many machines match', async () => {
    await enrolWith('ada', ['windows-x64', 'windows-x64']);
    expect(await identifiers({ target: 'windows-x64' })).toEqual(['ada']);
  });

  it('counts somebody who runs it anywhere, not only everywhere', async () => {
    await enrolWith('ada', ['linux-x64', 'windows-x64']);
    expect(await identifiers({ target: 'windows-x64' })).toEqual(['ada']);
  });

  it('ignores a machine that was revoked', async () => {
    const user = await makeUser(db, { identifier: 'ada' });
    const enrollment = await makeEnrollment(db, productId, user.id);
    await makeInstallation(db, enrollment.id, { target: 'windows-x64', status: 'revoked' });
    expect(await identifiers({ target: 'windows-x64' })).toEqual([]);
  });

  it('offers only the platforms somebody actually runs', async () => {
    await enrolWith('ada', ['windows-x64']);
    await enrolWith('bohdan', ['linux-x64', 'windows-x64']);
    expect(await service.targets(productId)).toEqual(['linux-x64', 'windows-x64']);
  });
});
