import type { en } from "./locales/en/index.ts";
import type { SUPPORTED_LOCALES } from "./registry.ts";

export type Locale = (typeof SUPPORTED_LOCALES)[number]["code"];
export type LanguagePreference = "auto" | Locale;
export type TranslationParams = Record<string, string | number>;

type DeepString<T> = {
  readonly [K in keyof T]: T[K] extends string ? string : DeepString<T[K]>;
};

export type TranslationDict = DeepString<typeof en>;

export interface LocaleEntry<Code extends string = string> {
  readonly code: Code;
  readonly nativeLabel: string;
  readonly shortCode: string;
  readonly dateLocale: string;
  readonly messages: TranslationDict;
}

type NestedKeyOf<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : `${K}.${NestedKeyOf<T[K]>}`;
}[keyof T & string];

export type TranslationKey = NestedKeyOf<TranslationDict>;
