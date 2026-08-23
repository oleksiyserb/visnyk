export const SUPPORTED_LANGUAGES = ['en', 'uk', 'sr-Latn'] as const;

export type Language = (typeof SUPPORTED_LANGUAGES)[number];

export const DEFAULT_LANGUAGE: Language = 'en';

/** Names stay in their own language: a picker has to be readable by someone who cannot read the current one. */
export const LANGUAGES: Record<Language, { code: string; name: string }> = {
  en: { code: 'EN', name: 'English' },
  uk: { code: 'UK', name: 'Українська' },
  'sr-Latn': { code: 'SR', name: 'Srpski' },
};

const BY_BASE: Record<string, Language> = { en: 'en', uk: 'uk', sr: 'sr-Latn' };

/**
 * The first tag we can serve, matched on the base subtag alone: a browser asking for
 * sr-Cyrl-RS gets the Latin file, which is the only Serbian this console has.
 */
export function matchLanguage(tags: readonly (string | null | undefined)[]): Language | null {
  for (const tag of tags) {
    const base = tag?.toLowerCase().split('-')[0];
    if (base && base in BY_BASE) return BY_BASE[base]!;
  }
  return null;
}
