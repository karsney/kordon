import { en } from "./locales/en/index.ts";
import { tr } from "./locales/tr/index.ts";
import type { Locale, LocaleEntry } from "./types.ts";

/**
 * Single source of truth for all supported interface languages.
 * Add a new locale directory under `src/i18n/locales/` and append its entry here.
 */
export const SUPPORTED_LOCALES = [
  {
    code: "en",
    nativeLabel: "English",
    shortCode: "EN",
    dateLocale: "en-US",
    messages: en,
  },
  {
    code: "tr",
    nativeLabel: "Türkçe",
    shortCode: "TR",
    dateLocale: "tr-TR",
    messages: tr,
  },
] as const satisfies readonly LocaleEntry[];

/** Type guard verifying that a runtime value matches a registered locale code. */
export function isSupportedLocale(value: unknown): value is Locale {
  return (
    typeof value === "string" &&
    SUPPORTED_LOCALES.some((entry) => entry.code === value)
  );
}

/** Returns the registry entry for a locale, falling back to the primary (`en`) entry. */
export function getLocaleEntry(
  locale: Locale
): (typeof SUPPORTED_LOCALES)[number] {
  return (
    SUPPORTED_LOCALES.find((entry) => entry.code === locale) ??
    SUPPORTED_LOCALES[0]
  );
}
