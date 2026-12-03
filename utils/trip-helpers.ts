import type { Trip, Destination, CityTransportMode } from '@/types/voyage';
import { pt, en, es, fr, de, it, type Translations } from '../i18n';

const ALL_TRANSLATIONS: Translations[] = [pt, en, es, fr, de, it];

export function generateId(): string {
  return Math.random().toString(36).substring(2) + Date.now().toString(36);
}

/** Great-circle distance between two coordinates, in meters. */
export function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const MONTHS_SHORT: Record<string, string[]> = {
  pt: ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  es: ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'],
  fr: ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Jun', 'Jul', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'],
  de: ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'],
  it: ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'],
};

const MONTHS_FULL: Record<string, string[]> = {
  pt: ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  es: ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'],
  fr: ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'],
  de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  it: ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'],
};

const WEEKDAYS_SHORT: Record<string, string[]> = {
  pt: ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  es: ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'],
  fr: ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'],
  de: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],
  it: ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'],
};

function dateLangKey(lang?: string): string {
  const code = lang?.slice(0, 2).toLowerCase();
  return code && MONTHS_SHORT[code] ? code : 'pt';
}

export function formatDate(dateStr: string, format: 'short' | 'medium' | 'long' = 'medium', lang?: string): string {
  const date = new Date(dateStr);
  const key = dateLangKey(lang);
  const months = MONTHS_SHORT[key];
  const monthsFull = MONTHS_FULL[key];
  const days = WEEKDAYS_SHORT[key];

  if (format === 'short') {
    return `${date.getDate()} ${months[date.getMonth()]}`;
  }
  if (format === 'medium') {
    return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`;
  }
  return `${days[date.getDay()]}, ${date.getDate()} de ${monthsFull[date.getMonth()]} de ${date.getFullYear()}`;
}

export function getDayOfWeek(dateStr: string, lang?: string): string {
  const date = new Date(dateStr);
  return WEEKDAYS_SHORT[dateLangKey(lang)][date.getDay()];
}

export function getDaysUntil(dateStr: string): number {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const target = new Date(dateStr);
  target.setHours(0, 0, 0, 0);
  const diff = target.getTime() - now.getTime();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

export function getDaysSince(dateStr: string): number {
  return -getDaysUntil(dateStr);
}

export function isTripUpcoming(trip: Trip): boolean {
  return getDaysUntil(trip.startDate) > 0;
}

export function isTripPast(trip: Trip): boolean {
  return getDaysUntil(trip.endDate) < 0;
}

export function isTripOngoing(trip: Trip): boolean {
  const daysUntilStart = getDaysUntil(trip.startDate);
  const daysUntilEnd = getDaysUntil(trip.endDate);
  return daysUntilStart <= 0 && daysUntilEnd >= 0;
}

export function getTripBadge(trip: Trip, t?: Translations): string {
  const daysUntil = getDaysUntil(trip.startDate);
  const daysSince = getDaysSince(trip.endDate);
  const common = t?.common;

  if (daysUntil > 0) {
    return common ? common.inDays.replace('{n}', String(daysUntil)) : `em ${daysUntil} dias`;
  } else if (daysSince > 0) {
    return common ? common.daysAgo.replace('{n}', String(daysSince)) : `há ${daysSince} dias`;
  } else {
    return common ? common.today : 'hoje';
  }
}

// ─── Creative Trip Name Generator ─────────────────────────────────────────────

const CREATIVE_PREFIXES_SINGLE = [
  'Explorando', 'Descobrindo', 'Vivendo', 'Sonhando em', 'Apaixonado por',
  'Encantado por', 'Aventura em', 'Maravilhas de', 'Memórias em', 'Roteiro em',
];

const CREATIVE_PREFIXES_MULTI = [
  'Grand Tour:', 'Rota Europeia:', 'Expedição:', 'Aventura por', 'Descobrindo',
  'Explorando', 'Viagem por', 'Passagem por',
];

/**
 * Builds the same "X Days in Y" (single destination) / "A + B" (multiple
 * destinations) string create-trip-sheet.tsx stamps onto a brand-new trip's
 * `name`, but for an arbitrary language — so it can be recomputed on demand
 * instead of only once, at creation time.
 */
function buildAutoTripName(totalDays: number, destinations: Destination[], t: Translations): string {
  if (destinations.length === 1) {
    const dayLabel = totalDays === 1 ? t.trip.oneDay : t.trip.multiDay.replace('{days}', String(totalDays));
    return `${dayLabel} ${t.trip.in} ${destinations[0].name}`;
  }
  return destinations.map((d) => d.name).join(' + ');
}

/**
 * A multi-destination auto name ("Paris + Rome") has no language-specific
 * words, so it's already language-neutral. A single-destination one
 * ("3 Days in Geneva") does — detect it by checking whether `name` matches
 * the auto-generated pattern in ANY of the 6 supported languages (covers a
 * trip created while the app was in a different language than it is now).
 * There's no manual trip-rename feature today, so every `trip.name` is
 * still algorithmic — this never risks overwriting user-chosen text.
 */
function isAutoTripName(name: string, totalDays: number, destinations: Destination[]): boolean {
  if (destinations.length !== 1) {
    return name === destinations.map((d) => d.name).join(' + ');
  }
  return ALL_TRANSLATIONS.some((tr) => buildAutoTripName(totalDays, destinations, tr) === name);
}

export function getTripName(trip: Trip, t?: Translations): string {
  if (trip.name) {
    if (t && isAutoTripName(trip.name, trip.totalDays, trip.destinations)) {
      return buildAutoTripName(trip.totalDays, trip.destinations, t);
    }
    return trip.name;
  }
  const dests = trip.destinations;
  if (dests.length === 0) return `Viagem de ${trip.totalDays} Dias`;

  if (dests.length === 1) {
    const prefix = CREATIVE_PREFIXES_SINGLE[
      Math.abs(hashString(dests[0].name)) % CREATIVE_PREFIXES_SINGLE.length
    ];
    return `${prefix} ${dests[0].name}`;
  }

  if (dests.length === 2) {
    return `${dests[0].name} & ${dests[1].name}`;
  }

  // 3+ destinations
  const prefix = CREATIVE_PREFIXES_MULTI[
    Math.abs(hashString(dests.map((d) => d.name).join())) % CREATIVE_PREFIXES_MULTI.length
  ];
  const names = dests.map((d) => d.name).join(', ');
  return `${prefix} ${names}`;
}

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

export function getInitials(name: string): string {
  return name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .substring(0, 2);
}

// ─── Currency Helpers ─────────────────────────────────────────────────────────

/** Every currency code the app recognizes, mapped to its display symbol. */
export const CURRENCY_SYMBOLS: Record<string, string> = {
    BRL: 'R$',
    USD: '$',
    EUR: '€',
    GBP: '£',
    JPY: '¥',
    ARS: '$',
    CLP: '$',
    MXN: '$',
    CAD: 'CA$',
    AUD: 'A$',
    CHF: 'Fr',
    NOK: 'kr',
    SEK: 'kr',
    DKK: 'kr',
    NZD: 'NZ$',
    SGD: 'S$',
    HKD: 'HK$',
    THB: '฿',
    IDR: 'Rp',
    MYR: 'RM',
    PHP: '₱',
    INR: '₹',
    ZAR: 'R',
    AED: 'د.إ',
    TRY: '₺',
    PLN: 'zł',
    CZK: 'Kč',
    HUF: 'Ft',
    RON: 'lei',
    ILS: '₪',
    KRW: '₩',
    TWD: 'NT$',
    VND: '₫',
    EGP: 'E£',
    MAD: 'MAD',
    COP: '$',
    PEN: 'S/',
    UYU: '$U',
    BOB: 'Bs',
    PYG: '₲',
    CNY: '¥',
};

export function getCurrencySymbol(currency: string): string {
  return CURRENCY_SYMBOLS[currency] || currency;
}

/** All recognized currency codes, alphabetically. */
export function getAllCurrencyCodes(): string[] {
  return Object.keys(CURRENCY_SYMBOLS).sort();
}

/** Pinned at the top of any currency picker, in this order. */
export const COMMON_CURRENCIES = ['BRL', 'USD', 'EUR', 'GBP', 'ARS', 'JPY', 'CAD', 'AUD'];

const INTL_LOCALE_BY_LANGUAGE: Record<string, string> = {
  pt: 'pt-BR',
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  it: 'it-IT',
};

/** Formats a money amount as a localized currency string (e.g. "R$ 1.234,56" in pt, "$1,234.56" in en). */
export function formatMoney(amount: number, currency: string, language: string): string {
  const locale = INTL_LOCALE_BY_LANGUAGE[language] || 'en-US';
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
  } catch {
    // Unrecognized/non-ISO currency code — fall back to our own symbol map.
    return `${getCurrencySymbol(currency)} ${amount.toFixed(2)}`;
  }
}

// Map country name → currency code
const COUNTRY_CURRENCY: Record<string, string> = {
  // South America
  'Brasil': 'BRL',
  'Brazil': 'BRL',
  'Argentina': 'ARS',
  'Chile': 'CLP',
  'Colômbia': 'COP',
  'Colombia': 'COP',
  'Peru': 'PEN',
  'Uruguai': 'UYU',
  'Uruguay': 'UYU',
  'Bolívia': 'BOB',
  'Bolivia': 'BOB',
  'Paraguai': 'PYG',
  'Paraguay': 'PYG',
  // North America
  'Estados Unidos': 'USD',
  'United States': 'USD',
  'EUA': 'USD',
  'USA': 'USD',
  'Canadá': 'CAD',
  'Canada': 'CAD',
  'México': 'MXN',
  'Mexico': 'MXN',
  // Europe
  'França': 'EUR',
  'France': 'EUR',
  'Alemanha': 'EUR',
  'Germany': 'EUR',
  'Itália': 'EUR',
  'Italy': 'EUR',
  'Espanha': 'EUR',
  'Spain': 'EUR',
  'Portugal': 'EUR',
  'Grécia': 'EUR',
  'Greece': 'EUR',
  'Holanda': 'EUR',
  'Netherlands': 'EUR',
  'Bélgica': 'EUR',
  'Belgium': 'EUR',
  'Áustria': 'EUR',
  'Austria': 'EUR',
  'Finlândia': 'EUR',
  'Finland': 'EUR',
  'Irlanda': 'EUR',
  'Ireland': 'EUR',
  'Luxemburgo': 'EUR',
  'Luxembourg': 'EUR',
  'Malta': 'EUR',
  'Eslováquia': 'EUR',
  'Slovakia': 'EUR',
  'Eslovênia': 'EUR',
  'Slovenia': 'EUR',
  'Croácia': 'EUR',
  'Croatia': 'EUR',
  'Reino Unido': 'GBP',
  'United Kingdom': 'GBP',
  'Suíça': 'CHF',
  'Switzerland': 'CHF',
  'Noruega': 'NOK',
  'Norway': 'NOK',
  'Suécia': 'SEK',
  'Sweden': 'SEK',
  'Dinamarca': 'DKK',
  'Denmark': 'DKK',
  'República Tcheca': 'CZK',
  'Czech Republic': 'CZK',
  'Hungria': 'HUF',
  'Hungary': 'HUF',
  'Polônia': 'PLN',
  'Poland': 'PLN',
  'Romênia': 'RON',
  'Romania': 'RON',
  'Turquia': 'TRY',
  'Turkey': 'TRY',
  // Asia
  'Japão': 'JPY',
  'Japan': 'JPY',
  'China': 'CNY',
  'Coreia do Sul': 'KRW',
  'South Korea': 'KRW',
  'Tailândia': 'THB',
  'Thailand': 'THB',
  'Indonésia': 'IDR',
  'Indonesia': 'IDR',
  'Malásia': 'MYR',
  'Malaysia': 'MYR',
  'Filipinas': 'PHP',
  'Philippines': 'PHP',
  'Índia': 'INR',
  'India': 'INR',
  'Singapura': 'SGD',
  'Singapore': 'SGD',
  'Cingapura': 'SGD',
  'Hong Kong': 'HKD',
  'Taiwan': 'TWD',
  'Vietnã': 'VND',
  'Vietnam': 'VND',
  'Emirados Árabes': 'AED',
  'United Arab Emirates': 'AED',
  'UAE': 'AED',
  'Israel': 'ILS',
  // Africa & Oceania
  'África do Sul': 'ZAR',
  'South Africa': 'ZAR',
  'Marrocos': 'MAD',
  'Morocco': 'MAD',
  'Egito': 'EGP',
  'Egypt': 'EGP',
  'Austrália': 'AUD',
  'Australia': 'AUD',
  'Nova Zelândia': 'NZD',
  'New Zealand': 'NZD',
};

export function getCurrencyForCountry(country: string): string {
  if (COUNTRY_CURRENCY[country]) return COUNTRY_CURRENCY[country];
  // Fuzzy match: try each part of a compound string like "Ilhas Baleares, Espanha"
  const parts = country.split(',').map((p) => p.trim());
  for (const part of parts.reverse()) {
    if (COUNTRY_CURRENCY[part]) return COUNTRY_CURRENCY[part];
    // Try partial key match
    const key = Object.keys(COUNTRY_CURRENCY).find((k) =>
      part.toLowerCase().includes(k.toLowerCase()) || k.toLowerCase().includes(part.toLowerCase())
    );
    if (key) return COUNTRY_CURRENCY[key];
  }
  return 'USD';
}

/**
 * Returns unique currencies for all destinations in a trip.
 * Each entry: { currency: 'EUR', flag: '🇫🇷', symbol: '€' }
 */
export function getTripCurrencies(destinations: Destination[]): Array<{ currency: string; flag: string; symbol: string; country: string }> {
  const seen = new Set<string>();
  const result: Array<{ currency: string; flag: string; symbol: string; country: string }> = [];

  for (const dest of destinations) {
    const currency = dest.currency || getCurrencyForCountry(dest.country);
    if (!seen.has(currency)) {
      seen.add(currency);
      result.push({
        currency,
        flag: getCountryFlag(dest.country),
        symbol: getCurrencySymbol(currency),
        country: dest.country,
      });
    }
  }

  return result;
}

// ─── Flag Helpers ─────────────────────────────────────────────────────────────

export function getCountryFlag(country: string): string {
  const flags: Record<string, string> = {
    'Brasil': '🇧🇷', 'Brazil': '🇧🇷',
    'Estados Unidos': '🇺🇸', 'United States': '🇺🇸', 'EUA': '🇺🇸', 'USA': '🇺🇸',
    'França': '🇫🇷', 'France': '🇫🇷',
    'Itália': '🇮🇹', 'Italy': '🇮🇹',
    'Reino Unido': '🇬🇧', 'United Kingdom': '🇬🇧',
    'Japão': '🇯🇵', 'Japan': '🇯🇵',
    'Espanha': '🇪🇸', 'Spain': '🇪🇸',
    'Portugal': '🇵🇹',
    'Alemanha': '🇩🇪', 'Germany': '🇩🇪',
    'Argentina': '🇦🇷',
    'México': '🇲🇽', 'Mexico': '🇲🇽',
    'Canadá': '🇨🇦', 'Canada': '🇨🇦',
    'Austrália': '🇦🇺', 'Australia': '🇦🇺',
    'China': '🇨🇳',
    'Coreia do Sul': '🇰🇷', 'South Korea': '🇰🇷',
    'Índia': '🇮🇳', 'India': '🇮🇳',
    'Tailândia': '🇹🇭', 'Thailand': '🇹🇭',
    'Indonésia': '🇮🇩', 'Indonesia': '🇮🇩',
    'Singapura': '🇸🇬', 'Singapore': '🇸🇬', 'Cingapura': '🇸🇬',
    'Emirados Árabes': '🇦🇪', 'United Arab Emirates': '🇦🇪', 'UAE': '🇦🇪',
    'Holanda': '🇳🇱', 'Netherlands': '🇳🇱',
    'Bélgica': '🇧🇪', 'Belgium': '🇧🇪',
    'Suíça': '🇨🇭', 'Switzerland': '🇨🇭',
    'Áustria': '🇦🇹', 'Austria': '🇦🇹',
    'Grécia': '🇬🇷', 'Greece': '🇬🇷',
    'Turquia': '🇹🇷', 'Turkey': '🇹🇷',
    'Marrocos': '🇲🇦', 'Morocco': '🇲🇦',
    'África do Sul': '🇿🇦', 'South Africa': '🇿🇦',
    'Nova Zelândia': '🇳🇿', 'New Zealand': '🇳🇿',
    'Chile': '🇨🇱',
    'Colômbia': '🇨🇴', 'Colombia': '🇨🇴',
    'Peru': '🇵🇪',
    'Noruega': '🇳🇴', 'Norway': '🇳🇴',
    'Suécia': '🇸🇪', 'Sweden': '🇸🇪',
    'Dinamarca': '🇩🇰', 'Denmark': '🇩🇰',
    'Polônia': '🇵🇱', 'Poland': '🇵🇱',
    'República Tcheca': '🇨🇿', 'Czech Republic': '🇨🇿',
    'Hungria': '🇭🇺', 'Hungary': '🇭🇺',
    'Israel': '🇮🇱',
    'Filipinas': '🇵🇭', 'Philippines': '🇵🇭',
    'Vietnã': '🇻🇳', 'Vietnam': '🇻🇳',
    'Malásia': '🇲🇾', 'Malaysia': '🇲🇾',
    'Hong Kong': '🇭🇰',
    'Taiwan': '🇹🇼',
    'Egito': '🇪🇬', 'Egypt': '🇪🇬',
    'Irlanda': '🇮🇪', 'Ireland': '🇮🇪',
    'Croácia': '🇭🇷', 'Croatia': '🇭🇷',
  };
  if (flags[country]) return flags[country];
  // Fuzzy match: try each part of a compound string like "Ilhas Baleares, Espanha"
  const parts = country.split(',').map((p) => p.trim());
  for (const part of parts.reverse()) {
    if (flags[part]) return flags[part];
    const key = Object.keys(flags).find((k) =>
      part.toLowerCase().includes(k.toLowerCase()) || k.toLowerCase().includes(part.toLowerCase())
    );
    if (key) return flags[key];
  }
  return '🌍';
}

// ─── City Transport Mode ──────────────────────────────────────────────────────

// Older trips may have been saved with one of these now-retired options;
// they all fold into 'car' so existing data keeps working.
const LEGACY_CITY_TRANSPORT_MODES = new Set(['uber', 'walk', 'bike', 'taxi']);

export function normalizeCityTransportMode(mode?: string): CityTransportMode | undefined {
  if (!mode) return undefined;
  if (LEGACY_CITY_TRANSPORT_MODES.has(mode)) return 'car';
  if (mode === 'public' || mode === 'car') return mode;
  return undefined;
}

export function getCityTransportLabel(mode: CityTransportMode): string {
  const labels: Record<CityTransportMode, string> = {
    car: 'Carro',
    public: 'Transporte Público',
  };
  return labels[mode] || mode;
}

export function getCityTransportIcon(mode: CityTransportMode): string {
  const icons: Record<CityTransportMode, string> = {
    car: 'car-outline',
    public: 'bus-outline',
  };
  return icons[mode] || 'navigate-outline';
}

// ─── Expense / Spot Helpers ───────────────────────────────────────────────────

export function getTotalExpenses(trip: Trip): number {
  return trip.expenses.reduce((sum, e) => sum + e.amount, 0);
}

export function getTotalSpots(trip: Trip): number {
  return trip.places.length;
}
