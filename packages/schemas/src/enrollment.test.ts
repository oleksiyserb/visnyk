import { describe, expect, it } from 'vitest';
import { EnrollmentPolicy, validateAgainstPolicy } from './enrollment.js';

const policy = (over: Record<string, unknown>) => EnrollmentPolicy.parse(over);

describe('EnrollmentPolicy', () => {
  it('rejects a required field that is not collected', () => {
    expect(() => policy({ collectFields: ['email'], requiredFields: ['phone'] })).toThrow();
  });

  it('rejects domain auto-approval without an email to match on', () => {
    expect(() => policy({ autoApproveEmailDomains: ['company.com'] })).toThrow();
  });

  it('rejects password login without an email, which would make recovery impossible', () => {
    expect(() => policy({ requiresPassword: true })).toThrow();
  });

  it('defaults to the cautious combination: approval required, no password', () => {
    const p = policy({});
    expect(p.requiresApproval).toBe(true);
    expect(p.requiresPassword).toBe(false);
    expect(p.defaultChannel).toBe('stable');
  });
});

describe('validateAgainstPolicy', () => {
  it('drops fields the Product did not ask for', () => {
    const result = validateAgainstPolicy(policy({ collectFields: ['company'] }), {
      company: 'Analytical Engines',
      phone: '+380000000000',
    });
    expect(result).toEqual({ ok: true, value: { company: 'Analytical Engines' } });
  });

  it('reports every missing required field at once', () => {
    const p = policy({
      collectFields: ['email', 'phone', 'company'],
      requiredFields: ['email', 'company'],
    });
    expect(validateAgainstPolicy(p, { phone: '+380000000000' })).toEqual({
      ok: false,
      missing: ['email', 'company'],
    });
  });
});
