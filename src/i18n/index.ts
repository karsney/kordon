import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { loadSettings, saveSettings } from "../lib/storage";
import {
  getCurrentLocale,
  getDateLocale,
  plural,
  resolveLocale,
  setActiveLocale,
  t,
  translate,
  translatePlural,
} from "./runtime";
import type {
  LanguagePreference,
  Locale,
  TranslationKey,
  TranslationParams,
} from "./types";

export {
  SUPPORTED_LOCALES,
  getLocaleEntry,
  isSupportedLocale,
} from "./registry";
export {
  getCurrentLocale,
  getDateLocale,
  plural,
  resolveLocale,
  t,
  translate,
  translatePlural,
} from "./runtime";
export {
  isChannelPinErrorCode,
  resolveHttpUploadError,
  resolveKickedMessage,
  resolveServerError,
} from "./serverErrors";
export {
  normalizeReactiveError,
  resolveReactiveText,
  type ReactiveText,
} from "./reactiveErrors";
export type {
  LanguagePreference,
  Locale,
  LocaleEntry,
  TranslationDict,
  TranslationKey,
  TranslationParams,
} from "./types";

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface I18nContextValue {
  locale: Locale;
  dateLocale: string;
  preference: LanguagePreference;
  setLanguage: (pref: LanguagePreference) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
  plural: (
    count: number,
    oneKey: TranslationKey,
    otherKey: TranslationKey,
    params?: TranslationParams
  ) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: getCurrentLocale(),
  dateLocale: getDateLocale(),
  preference: "auto",
  setLanguage: () => {},
  t,
  plural,
});

export interface I18nProviderProps {
  children: ReactNode;
  preference?: LanguagePreference;
  onChangePreference?: (pref: LanguagePreference) => void;
}

/** Provides live reactive localization state and syncs DOM/Tauri language metadata. */
export function I18nProvider({
  children,
  preference: controlledPreference,
  onChangePreference,
}: I18nProviderProps) {
  const [internalPreference, setInternalPreference] =
    useState<LanguagePreference>(
      () => controlledPreference ?? loadSettings().language ?? "auto"
    );

  const preference = controlledPreference ?? internalPreference;
  const locale = resolveLocale(preference);
  const dateLocale = getDateLocale(locale);

  // Sync module-level locale before children read `getCurrentLocale()` on render.
  setActiveLocale(locale);

  useEffect(() => {
    setActiveLocale(locale);
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
    if (isTauriEnv) {
      const showLabel = translate(locale, "common.trayShow");
      const quitLabel = translate(locale, "common.trayQuit");
      void invoke("set_tray_labels", { showLabel, quitLabel }).catch(() => {});
    }
  }, [locale]);

  const setLanguage = useCallback(
    (next: LanguagePreference) => {
      setInternalPreference(next);
      setActiveLocale(resolveLocale(next));
      if (onChangePreference) {
        onChangePreference(next);
      } else {
        saveSettings({ ...loadSettings(), language: next });
      }
    },
    [onChangePreference]
  );

  const translateForLocale = useCallback(
    (key: TranslationKey, params?: TranslationParams) =>
      translate(locale, key, params),
    [locale]
  );

  const pluralForLocale = useCallback(
    (
      count: number,
      oneKey: TranslationKey,
      otherKey: TranslationKey,
      params?: TranslationParams
    ) => translatePlural(locale, count, oneKey, otherKey, params),
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      dateLocale,
      preference,
      setLanguage,
      t: translateForLocale,
      plural: pluralForLocale,
    }),
    [locale, dateLocale, preference, setLanguage, translateForLocale, pluralForLocale]
  );

  return createElement(I18nContext.Provider, { value }, children);
}

/** Returns the active locale, preference, setter, and translator bound to React state. */
export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
