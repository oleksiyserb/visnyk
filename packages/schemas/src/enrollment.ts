import { z } from 'zod';
import { Channel } from './channel.js';

/** The catalogue is fixed by design — see ADR-0005. */
export const ENROLLMENT_FIELDS = ['email', 'company', 'phone'] as const;
export const EnrollmentField = z.enum(ENROLLMENT_FIELDS);
export type EnrollmentField = z.infer<typeof EnrollmentField>;

export const ENROLLMENT_STATUSES = ['pending', 'approved', 'suspended', 'revoked'] as const;
export const EnrollmentStatus = z.enum(ENROLLMENT_STATUSES);
export type EnrollmentStatus = z.infer<typeof EnrollmentStatus>;

export const AUDIENCES = ['internal', 'external'] as const;
export const Audience = z.enum(AUDIENCES);
export type Audience = z.infer<typeof Audience>;

/**
 * An Application is installed by a person and has Members. A Firmware is flashed onto a
 * device, has none, and reaches people through the Applications that carry it. ADR-0013.
 */
export const PRODUCT_KINDS = ['application', 'firmware'] as const;
export const ProductKind = z.enum(PRODUCT_KINDS);
export type ProductKind = z.infer<typeof ProductKind>;

const EmailDomain = z
  .string()
  .min(3)
  .max(253)
  .toLowerCase()
  .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/, 'must be a domain');

export const EnrollmentPolicy = z
  .object({
    allowSelfEnrollment: z.boolean().default(true),
    /**
     * Whether this Product offers single sign-on. Off by default: an external Product has
     * no business pointing customers at the staff directory. See ADR-0015.
     */
    allowOidc: z.boolean().default(false),
    collectFields: z.array(EnrollmentField).default([]),
    requiredFields: z.array(EnrollmentField).default([]),
    requiresPassword: z.boolean().default(false),
    requiresApproval: z.boolean().default(true),
    autoApproveEmailDomains: z.array(EmailDomain).max(32).default([]),
    defaultChannel: Channel.default('stable'),
    offlineGraceDays: z.int().min(1).max(365).default(14),
    manifestTtlMinutes: z.int().min(5).max(10_080).default(720),
  })
  .refine((p) => p.requiredFields.every((f) => p.collectFields.includes(f)), {
    message: 'a required field must also be collected',
    path: ['requiredFields'],
  })
  .refine((p) => p.autoApproveEmailDomains.length === 0 || p.collectFields.includes('email'), {
    message: 'domain auto-approval needs email to be collected',
    path: ['autoApproveEmailDomains'],
  })
  .refine((p) => !p.allowOidc || p.collectFields.includes('email'), {
    message: 'single sign-on identifies people by email, so email must be collected',
    path: ['allowOidc'],
  })
  .refine((p) => !p.requiresPassword || p.collectFields.includes('email'), {
    message: 'password login needs email to be collected, so accounts can be recovered',
    path: ['requiresPassword'],
  });

export type EnrollmentPolicy = z.infer<typeof EnrollmentPolicy>;

export const DEFAULT_ENROLLMENT_POLICY: EnrollmentPolicy = EnrollmentPolicy.parse({});

export const CollectedFields = z.object({
  email: z.email().max(254).optional(),
  company: z.string().min(1).max(120).optional(),
  phone: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[+0-9 ()-]+$/)
    .optional(),
});
export type CollectedFields = z.infer<typeof CollectedFields>;

/** Validates a submission against one Product's policy rather than a fixed shape. */
export function validateAgainstPolicy(
  policy: EnrollmentPolicy,
  submitted: CollectedFields,
): { ok: true; value: CollectedFields } | { ok: false; missing: EnrollmentField[] } {
  const kept: CollectedFields = {};
  for (const field of policy.collectFields) {
    const value = submitted[field];
    if (value !== undefined) kept[field] = value;
  }
  const missing = policy.requiredFields.filter((f) => kept[f] === undefined);
  return missing.length > 0 ? { ok: false, missing } : { ok: true, value: kept };
}
