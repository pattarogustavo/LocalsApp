/**
 * App language code → BCP-47 locale for `Intl`/`Date` formatting. Shared so
 * every screen that formats a date (weekday/month names, etc.) respects the
 * app's current language instead of the device's default locale or a
 * hardcoded one.
 */
const DATE_LOCALE_MAP: Record<string, string> = {
  pt: 'pt-BR',
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  it: 'it-IT',
};

export function toDateLocale(lang?: string): string {
  const code = lang?.slice(0, 2).toLowerCase();
  return (code && DATE_LOCALE_MAP[code]) || 'pt-BR';
}

const SHORT_MONTH_NAMES: Record<string, string[]> = {
  pt: ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'],
  en: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
  fr: ['jan', 'fév', 'mar', 'avr', 'mai', 'jun', 'jul', 'aoû', 'sep', 'oct', 'nov', 'déc'],
  de: ['jan', 'feb', 'mär', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'],
  it: ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'],
};

/**
 * "30 jan" — day + short month name in the app's language. `iso` is read
 * via plain `Date` getters (device-local), which is exactly what makes a
 * NAIVE (no Z/offset) datetime string round-trip correctly regardless of
 * the device's current timezone — see shared/flight-time.ts.
 */
export function formatShortDate(iso: string | undefined, lang?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const code = lang?.slice(0, 2).toLowerCase();
  const months = (code && SHORT_MONTH_NAMES[code]) || SHORT_MONTH_NAMES.pt;
  return `${day} ${months[d.getMonth()]}`;
}

/** "07:20" — same device-local-getter round-trip property as formatShortDate. */
export function formatNaiveLocalTime(iso: string | undefined): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '--:--';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "30 jan · 07:20" */
export function formatShortDateTime(iso: string | undefined, lang?: string): string {
  if (!iso) return '';
  return `${formatShortDate(iso, lang)} · ${formatNaiveLocalTime(iso)}`;
}
