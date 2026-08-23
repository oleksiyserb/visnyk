import { describe, expect, it } from 'vitest';
import { matchLanguage } from './languages.js';

describe('choosing a language for a first visit', () => {
  it('honours a stored choice over anything the browser prefers', () => {
    expect(matchLanguage(['uk', 'en-GB', 'en'])).toBe('uk');
  });

  it('ignores the region', () => {
    expect(matchLanguage(['uk-UA'])).toBe('uk');
    expect(matchLanguage(['en-US'])).toBe('en');
  });

  it('serves Latin to a Cyrillic Serbian browser, that being the only Serbian there is', () => {
    expect(matchLanguage(['sr-Cyrl-RS'])).toBe('sr-Latn');
    expect(matchLanguage(['sr'])).toBe('sr-Latn');
  });

  it('skips what it cannot serve rather than stopping at it', () => {
    expect(matchLanguage(['de-DE', 'pl', 'uk'])).toBe('uk');
  });

  it('steps over an empty stored value', () => {
    // localStorage.getItem returns null for a reader who has never chosen.
    expect(matchLanguage([null, 'uk-UA'])).toBe('uk');
    expect(matchLanguage([undefined, ''])).toBeNull();
  });

  it('says nothing rather than guessing when it recognises none of them', () => {
    expect(matchLanguage(['de', 'fr'])).toBeNull();
    expect(matchLanguage([])).toBeNull();
  });
});
