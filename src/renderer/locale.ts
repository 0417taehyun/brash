import { useSyncExternalStore } from 'react';

export type Locale = 'ko' | 'en';
export type LocalePreference = Locale | 'system';
const key = 'brash.ui.languagePreference';
const legacyKey = 'brash.ui.locale';
const listeners = new Set<() => void>();
export function resolveLocale(preference: LocalePreference, languages: readonly string[]): Locale {
  if (preference !== 'system') return preference;
  for (const language of languages) {
    const base = language.toLowerCase().split('-')[0];
    if (base === 'ko' || base === 'en') return base;
  }
  return 'en';
}
function savedPreference(): LocalePreference {
  try {
    if (typeof window === 'undefined') return 'system';
    const value = window.localStorage.getItem(key);
    if (value === 'system' || value === 'ko' || value === 'en') return value;
    const legacy = window.localStorage.getItem(legacyKey);
    return legacy === 'ko' || legacy === 'en' ? legacy : 'system';
  } catch {
    return 'system';
  }
}
function resolved(preference: LocalePreference): Locale {
  return resolveLocale(preference, typeof navigator === 'undefined' ? [] : navigator.languages);
}
const initialPreference = savedPreference();
let snapshot = {
  preference: initialPreference,
  locale: resolved(initialPreference),
  persistenceError: false,
};
function publish(preference: LocalePreference, persistenceError = false): void {
  snapshot = { preference, locale: resolved(preference), persistenceError };
  if (typeof document !== 'undefined') document.documentElement.lang = snapshot.locale;
  for (const listener of listeners) listener();
}
export function t(korean: string, english: string): string {
  return snapshot.locale === 'ko' ? korean : english;
}
function setPreference(preference: LocalePreference): void {
  let failed = false;
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, preference);
      window.localStorage.setItem(legacyKey, resolved(preference));
    }
  } catch {
    failed = true;
  }
  publish(preference, failed);
}
function setLocale(locale: Locale): void {
  setPreference(locale);
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === legacyKey || event.key === null)
      publish(savedPreference());
  });
  window.addEventListener('languagechange', () => {
    if (snapshot.preference === 'system') publish('system');
  });
  document.documentElement.lang = snapshot.locale;
}
export function useLocale() {
  const current = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
  return { ...current, setLocale, setPreference, t };
}
