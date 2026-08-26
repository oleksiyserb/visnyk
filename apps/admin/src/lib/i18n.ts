import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { DEFAULT_LANGUAGE, matchLanguage, type Language } from './languages.js';

const STORAGE_KEY = 'visnyk.language';

/** One import per language, so a reader downloads the one they read. */
const BUNDLES: Record<Language, () => Promise<{ default: Record<string, unknown> }>> = {
  en: () => import('../locales/en.json'),
  uk: () => import('../locales/uk.json'),
  'sr-Latn': () => import('../locales/sr-Latn.json'),
};

const load = async (language: Language): Promise<void> => {
  if (i18n.hasResourceBundle(language, 'translation')) return;
  const { default: translation } = await BUNDLES[language]();
  i18n.addResourceBundle(language, 'translation', translation);
};

// Hyphenation, spell-checking and screen readers all read this, so it has to follow the switcher.
// The tab's title too: index.html can only carry one, and the product is named differently
// in Cyrillic.
const applyDocumentLanguage = (language: string) => {
  document.documentElement.lang = language;
  document.title = i18n.t('app.name');
};

export async function initI18n(): Promise<void> {
  const language =
    matchLanguage([localStorage.getItem(STORAGE_KEY), ...navigator.languages]) ?? DEFAULT_LANGUAGE;
  const { default: translation } = await BUNDLES[language]();

  await i18n.use(initReactI18next).init({
    resources: { [language]: { translation } },
    lng: language,
    /**
     * No fallback, because falling back would mean shipping English as well and undoing
     * the split. locales.test.ts holds every language to the same keys, so a gap fails in
     * CI rather than reaching a reader — and if one ever slipped through, the raw key is
     * louder than a sentence in the wrong language.
     */
    fallbackLng: false,
    interpolation: { escapeValue: false },
    returnNull: false,
  });

  i18n.on('languageChanged', applyDocumentLanguage);
  applyDocumentLanguage(i18n.language);
}

export async function setLanguage(language: Language): Promise<void> {
  localStorage.setItem(STORAGE_KEY, language);
  await load(language);
  await i18n.changeLanguage(language);
}

export default i18n;
