import { createInstance } from 'i18next';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LANGUAGES, type Language } from '../lib/languages.js';
import en from './en.json';
import srLatn from './sr-Latn.json';
import uk from './uk.json';

type Tree = { [key: string]: string | Tree };

const BUNDLES: Record<Language, Tree> = { en, uk, 'sr-Latn': srLatn };
const TRANSLATED = SUPPORTED_LANGUAGES.filter((language) => language !== 'en');

function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const flat = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') flat.set(path, value);
    else for (const [nested, text] of flatten(value, path)) flat.set(nested, text);
  }
  return flat;
}

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const stem = (key: string): string => key.replace(PLURAL_SUFFIX, '');
const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]!).sort();

const strings = (language: Language) => flatten(BUNDLES[language]);
const stems = (language: Language) => new Set([...strings(language).keys()].map(stem));

/** Keys the app calls with a count, so every language owes them its own set of forms. */
const PLURAL_STEMS = [...strings('en').keys()].filter((key) => PLURAL_SUFFIX.test(key)).map(stem);

describe('every language says the same things', () => {
  it.each(TRANSLATED)('%s covers every key English has', (language) => {
    const missing = [...stems('en')].filter((key) => !stems(language).has(key));
    expect(missing).toEqual([]);
  });

  it.each(TRANSLATED)('%s carries no key English has dropped', (language) => {
    const extra = [...stems(language)].filter((key) => !stems('en').has(key));
    expect(extra).toEqual([]);
  });

  it.each(TRANSLATED)('%s keeps every placeholder, in every plural form', (language) => {
    const expected = new Map(
      [...strings('en')].map(([key, text]) => [stem(key), placeholders(text)]),
    );
    for (const [key, text] of strings(language)) {
      expect(placeholders(text), key).toEqual(expected.get(stem(key)));
    }
  });
});

describe('plural forms', () => {
  it.each(SUPPORTED_LANGUAGES)('%s has every form its grammar needs', (language) => {
    const categories = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
    const keys = strings(language);
    for (const key of PLURAL_STEMS) {
      for (const category of categories) {
        expect(keys.has(`${key}_${category}`), `${language}: ${key}_${category}`).toBe(true);
      }
    }
  });
});

/** The JSON being complete proves nothing if i18next cannot resolve the language tag. */
describe('i18next serves them', () => {
  const instance = async (language: Language) => {
    const i18n = createInstance();
    // No fallback: a missing form must fail here rather than quietly render English.
    await i18n.init({
      resources: Object.fromEntries(
        SUPPORTED_LANGUAGES.map((code) => [code, { translation: BUNDLES[code] }]),
      ),
      lng: language,
      fallbackLng: false,
      interpolation: { escapeValue: false },
    });
    return i18n;
  };

  it.each(SUPPORTED_LANGUAGES)('%s resolves a plural for every count', async (language) => {
    const i18n = await instance(language);
    for (const count of [0, 1, 2, 5, 21, 101]) {
      const text = i18n.t('enrollments.pendingCount', { count });
      expect(text, `${language} @ ${count}`).toContain(String(count));
      expect(text).not.toBe('enrollments.pendingCount');
    }
  });

  /**
   * The repository this is published from is configuration, because it can change hands.
   * A placeholder misspelt in one language ships that language a literal `{{repo}}`.
   */
  it.each(SUPPORTED_LANGUAGES)(
    '%s puts the repository into the publishing note',
    async (language) => {
      const i18n = await instance(language);
      const text = i18n.t('integration.notPublished', { repo: 'someone/visnyk' });
      expect(text, language).toContain('someone/visnyk');
      expect(text, language).not.toContain('{{');
    },
  );

  it('picks the Ukrainian form the number actually calls for', async () => {
    const i18n = await instance('uk');
    const at = (count: number) => i18n.t('enrollments.pendingCount', { count });
    expect(at(1)).toContain('очікує на');
    expect(at(21)).toContain('очікує на');
    expect(at(2)).toContain('очікують');
    expect(at(5)).toContain('очікують');
  });

  it('picks the Serbian paucal, which no English rule would', async () => {
    const i18n = await instance('sr-Latn');
    const at = (count: number) => i18n.t('enrollments.pendingCount', { count });
    expect(at(2)).toContain('čekaju');
    expect(at(5)).toContain('čeka odobrenje');
    expect(at(1)).toContain('čeka odobrenje');
  });
});
