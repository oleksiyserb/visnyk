# Translations

`en.json` is the original; every other file is a translation of it. `locales.test.ts` holds
all three to the same shape, so a missing key or a dropped `{{count}}` fails the build
rather than reaching a reader as English text in the middle of a Ukrainian sentence.

## Adding a language

1. Copy `en.json` and translate the values. Leave the keys alone.
2. Add the tag to `SUPPORTED_LANGUAGES` in `../lib/languages.ts`, give it an entry in
   `LANGUAGES`, and map its base subtag in `BY_BASE` so a browser asking for it is
   recognised.
3. Register the file in `../lib/i18n.ts`.
4. Run `pnpm --filter @visnyk/admin test`. It will tell you exactly what is missing.

## Two rules the test enforces

**Every plural form the language's grammar needs.** English has two, Serbian has three,
Ukrainian has four. `Intl.PluralRules` decides which — not the translator, and not the
English file. A form that is absent does not fall back to a near-enough form; i18next
serves English instead, which is how "5 очікує" ships unnoticed.

**Every placeholder, in every form.** `{{count}}` has to survive into the singular too,
even where the sentence would read more naturally without it.

## Terms that were decided, not looked up

| English | Українська | Srpski | Why |
| --- | --- | --- | --- |
| Target | Платформа | Platforma | `windows-x64`, `esp32`. "Ціль" is the literal word and means nothing to a reader. |
| CI credential | Облікові дані CI | CI kredencijal | It is not an account and not only a token. |
| Yank | Відкликати | Povuci | A published release pulled back, not deleted. |
| Installation | Встановлення | Instalacija | The copy running on one machine, not the act of installing. |
| Serial | Серійний № | Serijski br. | The manifest's monotonic counter, a column heading. |
| Slug | Slug | Slug | Left untranslated: it appears verbatim in URLs and CI config. |

Visnyk is **Вісник** in Ukrainian and **Visnyk** in Serbian — Serbian here is written in
Latin script throughout (ekavian), which is what `sr-Latn` means. A browser set to
`sr-Cyrl` still gets these files: Latin is the only Serbian the console has.

Product names, key ids, environment variables and code samples are never translated.
