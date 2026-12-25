import type { LocaleCode } from '../../core/src/types';
import { en, type TranslationKey } from './en';
import { si } from './si';
import { ta } from './ta';

export type { TranslationKey };
export { en, si, ta };

const DICTIONARIES: Readonly<Record<LocaleCode, Record<TranslationKey, string>>> = {
  en,
  si,
  ta,
};

export const SUPPORTED_LOCALES: readonly { code: LocaleCode; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'si', label: 'සිංහල' },
  { code: 'ta', label: 'தமிழ்' },
];

export function t(key: TranslationKey, locale: LocaleCode = 'en'): string {
  return DICTIONARIES[locale]?.[key] ?? en[key] ?? key;
}

export function getDictionary(locale: LocaleCode): Record<TranslationKey, string> {
  return DICTIONARIES[locale] ?? en;
}
