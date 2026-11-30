import { describe, it, expect } from 'vitest';
import { getTranslations, pt, en, es, fr, de, it as itTranslations } from '../i18n';

const LOCALES = { en, es, fr, de, it: itTranslations } as const;

function flattenKeys(obj: unknown, prefix = ''): string[] {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
  return Object.entries(obj as Record<string, unknown>).flatMap(([key, value]) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? flattenKeys(value, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

describe('i18n', () => {
  // A key that exists in pt but not in another locale silently falls back to
  // `undefined` at the call site, which is how half-translated screens (and
  // hardcoded Portuguese sitting next to English UI) creep in.
  it('every locale defines exactly the same keys as pt', () => {
    const base = flattenKeys(pt).sort();
    for (const [name, dict] of Object.entries(LOCALES)) {
      const keys = flattenKeys(dict).sort();
      expect({ locale: name, missing: base.filter((k) => !keys.includes(k)) })
        .toEqual({ locale: name, missing: [] });
      expect({ locale: name, extra: keys.filter((k) => !base.includes(k)) })
        .toEqual({ locale: name, extra: [] });
    }
  });

  it('resolves a language code, including a regional one, to its locale', () => {
    expect(getTranslations('pt')).toBe(pt);
    expect(getTranslations('pt-BR')).toBe(pt);
    expect(getTranslations('en')).toBe(en);
    expect(getTranslations('en-US')).toBe(en);
    expect(getTranslations('de')).toBe(de);
  });

  it('falls back to Portuguese for an unknown or empty language', () => {
    expect(getTranslations('zz')).toBe(pt);
    expect(getTranslations('')).toBe(pt);
    expect(getTranslations(undefined as unknown as string)).toBe(pt);
  });

  it('keeps both placeholders in the allocated-days template', () => {
    // This string used to be assembled as `{n} de {total} ${t.daysAllocated}`,
    // which hardcoded the Portuguese "de" into every language.
    for (const [name, dict] of Object.entries({ pt, ...LOCALES })) {
      expect(`${name}:${dict.tripEdit.daysAllocatedOf}`).toContain('{allocated}');
      expect(`${name}:${dict.tripEdit.daysAllocatedOf}`).toContain('{total}');
    }
  });
});
