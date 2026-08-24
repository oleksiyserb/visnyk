import { EnrollmentPolicy, type EnrollmentField } from '@visnyk/schemas';

export type Policy = EnrollmentPolicy;

/** Keys into the `settings.adjusted.*` translations, so this stays language-free. */
export type Adjustment =
  'requiredWithoutCollect' | 'passwordNeedsEmail' | 'domainsNeedEmail' | 'oidcNeedsEmail';

export interface Reconciled {
  policy: Policy;
  adjustments: Adjustment[];
}

/**
 * Keeps a policy internally consistent as the admin edits it, instead of letting them
 * build something the server will reject on save. Every correction is reported so the
 * UI can say what it changed and why.
 */
export function reconcile(draft: Policy): Reconciled {
  const adjustments: Adjustment[] = [];
  const collectFields = [...draft.collectFields];
  const collects = (field: EnrollmentField) => collectFields.includes(field);

  const requiredFields = draft.requiredFields.filter((field) => collects(field));
  if (requiredFields.length !== draft.requiredFields.length) {
    adjustments.push('requiredWithoutCollect');
  }

  let requiresPassword = draft.requiresPassword;
  if (requiresPassword && !collects('email')) {
    requiresPassword = false;
    adjustments.push('passwordNeedsEmail');
  }

  let allowOidc = draft.allowOidc;
  if (allowOidc && !collects('email')) {
    allowOidc = false;
    adjustments.push('oidcNeedsEmail');
  }

  let autoApproveEmailDomains = draft.autoApproveEmailDomains;
  if (autoApproveEmailDomains.length > 0 && !collects('email')) {
    autoApproveEmailDomains = [];
    adjustments.push('domainsNeedEmail');
  }

  return {
    policy: {
      ...draft,
      collectFields,
      requiredFields,
      requiresPassword,
      allowOidc,
      autoApproveEmailDomains,
    },
    adjustments,
  };
}

/** Same schema the server validates with, so the two can never drift apart. */
export function validate(policy: Policy): string[] {
  const result = EnrollmentPolicy.safeParse(policy);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

export function toggleField(policy: Policy, field: EnrollmentField, collect: boolean): Reconciled {
  const collectFields = collect
    ? [...new Set([...policy.collectFields, field])]
    : policy.collectFields.filter((f) => f !== field);
  return reconcile({ ...policy, collectFields });
}

export function toggleRequired(
  policy: Policy,
  field: EnrollmentField,
  required: boolean,
): Reconciled {
  const requiredFields = required
    ? [...new Set([...policy.requiredFields, field])]
    : policy.requiredFields.filter((f) => f !== field);
  return reconcile({ ...policy, requiredFields });
}
