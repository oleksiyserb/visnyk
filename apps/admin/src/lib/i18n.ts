import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../locales/en.json';

/**
 * English ships in v1; `uk` and `sr-Latn` are translation files added later. Every string
 * goes through t() from the first commit so that stays a translation job, not a refactor.
 */
export const SUPPORTED_LANGUAGES = ['en'] as const;

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
});

export default i18n;
