import { useTranslation } from 'react-i18next';
import { useTheme, type Mode } from '../theme/theme.jsx';

const MODES: Mode[] = ['light', 'system', 'dark'];
const GLYPHS: Record<Mode, string> = { light: '☀', system: '◐', dark: '☾' };

export function ThemeToggle() {
  const { t } = useTranslation();
  const { mode, setMode } = useTheme();

  return (
    <div
      role="radiogroup"
      aria-label={t('nav.theme')}
      className="inline-flex rounded-[--radius-md] border border-line bg-surface p-0.5"
    >
      {MODES.map((option) => (
        <button
          key={option}
          role="radio"
          aria-checked={mode === option}
          title={t(`nav.theme${option[0]!.toUpperCase()}${option.slice(1)}`)}
          onClick={() => setMode(option)}
          className={
            'size-6 rounded-[--radius-sm] text-xs transition-colors ' +
            (mode === option ? 'bg-accent-soft text-accent' : 'text-faint hover:text-ink')
          }
        >
          {GLYPHS[option]}
        </button>
      ))}
    </div>
  );
}
