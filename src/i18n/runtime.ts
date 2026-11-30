import { en } from "./locales/en/index.ts";
import { tr } from "./locales/tr/index.ts";
import type {
  LanguagePreference,
  Locale,
  TranslationDict,
  TranslationKey,
  TranslationParams,
} from "./types.ts";

const dictionaries: Record<Locale, TranslationDict> = { en, tr };

/** Resolves `"auto"` or undefined preference against the host navigator language. */
export function resolveLocale(pref?: LanguagePreference): Locale {
  if (pref === "en" || pref === "tr") return pref;
  if (typeof navigator !== "undefined") {
    return navigator.language?.toLowerCase().startsWith("tr") ? "tr" : "en";
  }
  return "en";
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
  const template =
    lookupPath(dictionaries[locale], key) ??
    lookupPath(dictionaries.en, key) ??
    key;
  return interpolate(template, params);
}

/** Standalone translator for non-React modules using the current active locale. */
export function t(key: TranslationKey, params?: TranslationParams): string {
  return translate(activeLocale, key, params);
}
