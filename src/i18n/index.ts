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
  resolveLocale,
  setActiveLocale,
  t,
  translate,
} from "./runtime";
import type {
  LanguagePreference,
  Locale,
  TranslationKey,
  TranslationParams,
} from "./types";

export { getCurrentLocale, resolveLocale, t, translate } from "./runtime";
export {
  isChannelPinErrorCode,
  resolveHttpUploadError,
  resolveKickedMessage,
  resolveServerError,
} from "./serverErrors";
export type {
  LanguagePreference,
  Locale,
  TranslationDict,
  TranslationKey,
  TranslationParams,
} from "./types";

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface I18nContextValue {
  locale: Locale;
  preference: LanguagePreference;
  setLanguage: (pref: LanguagePreference) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: getCurrentLocale(),
  preference: "auto",
  setLanguage: () => {},
  t,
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

  // Sync module-level locale before children read `getCurrentLocale()` on render.
  setActiveLocale(locale);

  useEffect(() => {
    setActiveLocale(locale);
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
    if (isTauriEnv) {
      void invoke("set_tray_language", { lang: locale }).catch(() => {});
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

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      preference,
      setLanguage,
      t: translateForLocale,
    }),
    [locale, preference, setLanguage, translateForLocale]
  );

  return createElement(I18nContext.Provider, { value }, children);
}

/** Returns the active locale, preference, setter, and translator bound to React state. */
export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
