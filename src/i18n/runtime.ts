import {
  SUPPORTED_LOCALES,
  getLocaleEntry,
  isSupportedLocale,
} from "./registry.ts";
import type {
  LanguagePreference,
  Locale,
  TranslationDict,
  TranslationKey,
  TranslationParams,
} from "./types.ts";

const FALLBACK_LOCALE: Locale = "en";
const pluralRulesCache = new Map<Locale, Intl.PluralRules>();

function getPluralRules(locale: Locale): Intl.PluralRules {
  let rules = pluralRulesCache.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRulesCache.set(locale, rules);
  }
  return rules;
}

/** Resolves `"auto"` or undefined preference against the host navigator languages. */
export function resolveLocale(pref?: LanguagePreference): Locale {
  if (pref && pref !== "auto" && isSupportedLocale(pref)) return pref;
  if (typeof navigator !== "undefined") {
    const candidates =
      Array.isArray(navigator.languages) && navigator.languages.length > 0
        ? navigator.languages
        : navigator.language
          ? [navigator.language]
          : [];
    for (const rawLang of candidates) {
      if (typeof rawLang !== "string") continue;
      const normalized = rawLang.trim().toLowerCase();
      if (!normalized) continue;
      const match = SUPPORTED_LOCALES.find((entry) => {
        const code = entry.code.toLowerCase();
        return (
          normalized === code ||
          normalized.startsWith(`${code}-`) ||
          normalized.startsWith(`${code}_`)
        );
      });
      if (match) return match.code;
    }
  }
  return FALLBACK_LOCALE;
}

let activeLocale: Locale = resolveLocale();

/** Returns the active locale for non-React modules (e.g. `src/lib/*`). */
export function getCurrentLocale(): Locale {
  return activeLocale;
}

/** Updates the active module-level locale when the provider state changes. */
export function setActiveLocale(locale: Locale): void {
  activeLocale = locale;
}

/** Returns the BCP 47 date formatting locale (e.g. `"en-US"`, `"tr-TR"`). */
export function getDateLocale(locale: Locale = activeLocale): string {
  return getLocaleEntry(locale).dateLocale;
}

function lookupPath(dict: TranslationDict, key: string): string | undefined {
  const parts = key.split(".");
  let cursor: unknown = dict;
  for (const part of parts) {
    if (typeof cursor !== "object" || cursor === null || !(part in cursor)) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === "string" ? cursor : undefined;
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match
  );
}

/** Translates a typed key for an explicit locale, falling back to English. */
export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams
): string {
  const dict = getLocaleEntry(locale).messages;
  const fallbackDict = getLocaleEntry(FALLBACK_LOCALE).messages;
  const template =
    lookupPath(dict, key) ?? lookupPath(fallbackDict, key) ?? key;
  return interpolate(template, params);
}

/** Translates a pluralized key for an explicit locale via `Intl.PluralRules`. */
export function translatePlural(
  locale: Locale,
  count: number,
  oneKey: TranslationKey,
  otherKey: TranslationKey,
  params?: TranslationParams
): string {
  const category = getPluralRules(locale).select(count);
  const key = category === "one" ? oneKey : otherKey;
  return translate(locale, key, { ...params, count });
}

/** Standalone translator for non-React modules using the current active locale. */
export function t(key: TranslationKey, params?: TranslationParams): string {
  return translate(activeLocale, key, params);
}

/** Standalone pluralized translator using `Intl.PluralRules` for the active locale. */
export function plural(
  count: number,
  oneKey: TranslationKey,
  otherKey: TranslationKey,
  params?: TranslationParams
): string {
  return translatePlural(activeLocale, count, oneKey, otherKey, params);
}
