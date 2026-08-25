/**
 * Separated from product.tsx so the router can name the tabs without pulling the whole
 * page — and every tab component behind it — into the entry chunk.
 */
export const PRODUCT_TABS = [
  'releases',
  'enrollments',
  'installations',
  'devices',
  'stats',
  'access',
  'integration',
  'settings',
] as const;

export type ProductTab = (typeof PRODUCT_TABS)[number];
