import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../locales/en.json';
import srLatn from '../locales/sr-Latn.json';
import uk from '../locales/uk.json';
import { DEFAULT_LANGUAGE, matchLanguage, type Language } from './languages.js';

const STORAGE_KEY = 'visnyk.language';

const initial =
  matchLanguage([localStorage.getItem(STORAGE_KEY), ...navigator.languages]) ?? DEFAULT_LANGUAGE;

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    uk: { translation: uk },
    'sr-Latn': { translation: srLatn },
  },
  lng: initial,
  fallbackLng: DEFAULT_LANGUAGE,
  interpolation: { escapeValue: false },
  returnNull: false,
});

// Hyphenation, spell-checking and screen readers all read this, so it has to follow the switcher.
const applyDocumentLanguage = (language: string) => {
  document.documentElement.lang = language;
};
i18n.on('languageChanged', applyDocumentLanguage);
applyDocumentLanguage(i18n.language);

export function setLanguage(language: Language): void {
  localStorage.setItem(STORAGE_KEY, language);
  void i18n.changeLanguage(language);
}

export default i18n;
