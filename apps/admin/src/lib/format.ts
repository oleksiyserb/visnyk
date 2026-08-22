import i18n from './i18n.js';

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_536_000_000],
  ['month', 2_592_000_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/**
 * Formatters follow the app language, not the browser's: an English UI showing dates in
 * whatever locale the browser happens to prefer reads as a bug.
 */
const dateFormat = () =>
  new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });

const relativeFormat = () => new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto' });

export const formatDate = (iso: string | null): string | null =>
  iso ? dateFormat().format(new Date(iso)) : null;

/** "3 hours ago" for the last-seen column, where recency matters more than precision. */
export function formatRelative(iso: string | null): string | null {
  if (!iso) return null;
  const delta = new Date(iso).getTime() - Date.now();
  const format = relativeFormat();
  for (const [unit, ms] of UNITS) {
    if (Math.abs(delta) >= ms) return format.format(Math.round(delta / ms), unit);
  }
  return format.format(Math.round(delta / 1000), 'second');
}
