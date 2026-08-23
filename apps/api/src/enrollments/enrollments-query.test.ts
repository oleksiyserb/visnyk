import { describe, expect, it } from 'vitest';
import { ListQuery } from './enrollments.controller.js';

/**
 * The service is tested against a database; this tests the wire. Zod strips a key it does
 * not recognise, so a filter renamed on one side of the request silently stops working
 * and every service-level test still passes.
 */
describe('the enrollment list query', () => {
  it('carries every filter the service reads', () => {
    expect(ListQuery.parse({ q: 'ada', access: 'granted', status: 'pending', channel: 'beta' }))
      .toEqual({ q: 'ada', access: 'granted', status: 'pending', channel: 'beta' });
  });

  it('accepts a request with no filters at all', () => {
    expect(ListQuery.parse({})).toEqual({});
  });

  it('drops a key nobody asked for rather than passing it through', () => {
    expect(ListQuery.parse({ q: 'ada', productId: 'somebody-elses' })).toEqual({ q: 'ada' });
  });

  it('refuses a value the service has no branch for', () => {
    expect(() => ListQuery.parse({ access: 'maybe' })).toThrow();
    expect(() => ListQuery.parse({ status: 'deleted' })).toThrow();
    expect(() => ListQuery.parse({ channel: 'nightly' })).toThrow();
  });
});
