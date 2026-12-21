import { ko } from './ko';
import { en } from './en';
import type { Language } from '../../shared/types';

export type Locale = 'ko' | 'en';
export type MessageKey = keyof typeof ko;

const DICTS: Record<Locale, Record<MessageKey, string>> = { ko, en };

let current: Locale = resolveLocale('auto');

export function resolveLocale(setting?: Language, navLang?: string): Locale {
  if (setting === 'ko' || setting === 'en') return setting;
  const raw = navLang ?? (typeof navigator !== 'undefined' ? navigator.language : 'ko');
  return raw.toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

export function setLocale(setting?: Language, navLang?: string): Locale {
  current = resolveLocale(setting, navLang);
  if (typeof document !== 'undefined') document.documentElement.lang = current;
  return current;
}

export const getLocale = (): Locale => current;
export const intlLocale = (): string => (current === 'en' ? 'en-US' : 'ko-KR');

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const text = DICTS[current][key] ?? DICTS.ko[key] ?? key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) => (Object.hasOwn(vars, name) ? String(vars[name]) : match));
}
