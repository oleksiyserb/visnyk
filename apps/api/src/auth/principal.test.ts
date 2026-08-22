import { describe, expect, it } from 'vitest';
import { isElevated, satisfies, type Principal } from './principal.js';

const user = (over: Partial<Extract<Principal, { kind: 'user' }>> = {}): Principal => ({
  kind: 'user',
  userId: 'u1',
  identifier: 'ada',
  isServerAdmin: false,
  sessionId: 's1',
  elevatedUntil: null,
  ...over,
});

describe('satisfies', () => {
  it('lets a higher authority stand in for a lower one', () => {
    expect(satisfies('admin', 'member')).toBe(true);
    expect(satisfies('admin', 'publish')).toBe(true);
    expect(satisfies('publish', 'member')).toBe(true);
  });

  it('refuses to promote a lower authority', () => {
    expect(satisfies('member', 'publish')).toBe(false);
    expect(satisfies('publish', 'admin')).toBe(false);
    expect(satisfies('none', 'member')).toBe(false);
  });

  it('accepts an exact match', () => {
    expect(satisfies('member', 'member')).toBe(true);
    expect(satisfies('none', 'none')).toBe(true);
  });
});

describe('isElevated', () => {
  const now = new Date('2026-08-22T12:00:00Z');

  it('is false without a re-authentication window', () => {
    expect(isElevated(user(), now)).toBe(false);
  });

  it('is true inside the window and false once it lapses', () => {
    expect(isElevated(user({ elevatedUntil: new Date('2026-08-22T12:05:00Z') }), now)).toBe(true);
    expect(isElevated(user({ elevatedUntil: new Date('2026-08-22T11:59:59Z') }), now)).toBe(false);
  });

  it('is never true for a non-human principal', () => {
    const publisher: Principal = {
      kind: 'publisher',
      publisherId: 'p1',
      productId: 'prod1',
      name: 'ci',
    };
    expect(isElevated(publisher, now)).toBe(false);
  });
});
