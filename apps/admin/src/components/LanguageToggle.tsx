import { useTranslation } from 'react-i18next';
import { setLanguage } from '../lib/i18n.js';
import { LANGUAGES, SUPPORTED_LANGUAGES } from '../lib/languages.js';

export function LanguageToggle() {
  const { t, i18n } = useTranslation();
  const current = i18n.resolvedLanguage ?? i18n.language;

  return (
    <div
      role="radiogroup"
      aria-label={t('nav.language')}
      className="inline-flex rounded-[--radius-md] border border-line bg-surface p-0.5"
    >
      {SUPPORTED_LANGUAGES.map((option) => (
        <button
          key={option}
          role="radio"
          aria-checked={current === option}
          lang={option}
          title={LANGUAGES[option].name}
          onClick={() => setLanguage(option)}
          className={
            'h-6 rounded-[--radius-sm] px-1.5 text-[0.6875rem] font-medium transition-colors ' +
            (current === option ? 'bg-accent-soft text-accent' : 'text-faint hover:text-ink')
          }
        >
          {LANGUAGES[option].code}
        </button>
      ))}
    </div>
  );
}
