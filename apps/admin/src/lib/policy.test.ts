import { describe, expect, it } from 'vitest';
import { EnrollmentPolicy } from '@visnyk/schemas';
import { reconcile, toggleField, toggleRequired, validate } from './policy.js';

const policy = (over: Record<string, unknown> = {}) =>
  EnrollmentPolicy.parse({ collectFields: ['email'], ...over });

describe('reconcile', () => {
  it('leaves a consistent policy alone', () => {
    const input = policy({ collectFields: ['email'], requiredFields: ['email'] });
    const { policy: output, adjustments } = reconcile(input);
    expect(adjustments).toEqual([]);
    expect(output).toEqual(input);
  });

  it('drops a required field that is no longer collected', () => {
    const { policy: output, adjustments } = reconcile({
      ...policy(),
      collectFields: ['email'],
      requiredFields: ['email', 'phone'],
    });
    expect(output.requiredFields).toEqual(['email']);
    expect(adjustments).toContain('requiredWithoutCollect');
  });

  it('switches password login off when email stops being collected', () => {
    const { policy: output, adjustments } = reconcile({
      ...policy({ requiresPassword: true }),
      collectFields: [],
    });
    expect(output.requiresPassword).toBe(false);
    expect(adjustments).toContain('passwordNeedsEmail');
  });

  it('clears domain auto-approval when there is no email to match on', () => {
    const { policy: output, adjustments } = reconcile({
      ...policy({ autoApproveEmailDomains: ['company.com'] }),
      collectFields: [],
    });
    expect(output.autoApproveEmailDomains).toEqual([]);
    expect(adjustments).toContain('domainsNeedEmail');
  });

  it('reports every correction it made at once', () => {
    const { adjustments } = reconcile({
      ...policy({ requiresPassword: true, autoApproveEmailDomains: ['company.com'] }),
      collectFields: [],
      requiredFields: ['email'],
    });
    expect(adjustments).toEqual(
      expect.arrayContaining(['requiredWithoutCollect', 'passwordNeedsEmail', 'domainsNeedEmail']),
    );
  });

  it('always produces something the server will accept', () => {
    const { policy: output } = reconcile({
      ...policy({ requiresPassword: true, autoApproveEmailDomains: ['company.com'] }),
      collectFields: [],
      requiredFields: ['phone'],
    });
    expect(validate(output)).toEqual([]);
  });
});

describe('toggleField', () => {
  it('adds a field without duplicating it', () => {
    const once = toggleField(policy(), 'phone', true).policy;
    const twice = toggleField(once, 'phone', true).policy;
    expect(twice.collectFields).toEqual(['email', 'phone']);
  });

  it('removing a field cascades to everything that depended on it', () => {
    const start = policy({
      collectFields: ['email'],
      requiredFields: ['email'],
      requiresPassword: true,
      autoApproveEmailDomains: ['company.com'],
    });
    const { policy: output, adjustments } = toggleField(start, 'email', false);

    expect(output.collectFields).toEqual([]);
    expect(output.requiredFields).toEqual([]);
    expect(output.requiresPassword).toBe(false);
    expect(output.autoApproveEmailDomains).toEqual([]);
    expect(adjustments).toHaveLength(3);
  });
});

describe('toggleRequired', () => {
  it('marks and unmarks a collected field', () => {
    const marked = toggleRequired(policy(), 'email', true).policy;
    expect(marked.requiredFields).toEqual(['email']);
    expect(toggleRequired(marked, 'email', false).policy.requiredFields).toEqual([]);
  });

  it('refuses to require something that is not collected', () => {
    const { policy: output } = toggleRequired(policy({ collectFields: ['email'] }), 'phone', true);
    expect(output.requiredFields).toEqual([]);
  });
});
