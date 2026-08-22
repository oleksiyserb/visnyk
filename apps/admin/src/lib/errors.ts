import type { TFunction } from 'i18next';
import { ApiError } from './api.js';

/** The server sends codes, never prose — the message is chosen here. */
export function messageFor(error: unknown, t: TFunction): string {
  if (error instanceof ApiError) {
    const key = `error.${error.code}`;
    const translated = t(key);
    return translated === key ? t('error.fallback', { code: error.code }) : translated;
  }
  return t('error.internal.error');
}
