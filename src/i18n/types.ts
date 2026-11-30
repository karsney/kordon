import type { en } from "./locales/en/index.ts";

export type Locale = "en" | "tr";
export type LanguagePreference = "auto" | Locale;
export type TranslationParams = Record<string, string | number>;

type DeepString<T> = {
  readonly [K in keyof T]: T[K] extends string ? string : DeepString<T[K]>;
};

export type TranslationDict = DeepString<typeof en>;

type NestedKeyOf<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : `${K}.${NestedKeyOf<T[K]>}`;
}[keyof T & string];

export type TranslationKey = NestedKeyOf<TranslationDict>;
