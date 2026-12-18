import { en } from './en';
import { tr } from './tr';
import type { SiteTranslations } from './types';

export const SUPPORTED_LOCALES = ['en', 'tr'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export interface LocaleMeta {
  code: SupportedLocale;
  label: string;
  nativeLabel: string;
  hreflang: string;
  ogLocale: string;
  pathPrefix: string;
}

export const LOCALE_META: Record<SupportedLocale, LocaleMeta> = {
  en: {
    code: 'en',
    label: 'EN',
    nativeLabel: 'English',
    hreflang: 'en',
    ogLocale: 'en_US',
    pathPrefix: '',
  },
  tr: {
    code: 'tr',
    label: 'TR',
    nativeLabel: 'Türkçe',
    hreflang: 'tr',
    ogLocale: 'tr_TR',
    pathPrefix: '/tr',
  },
};

export const TRANSLATIONS: Record<SupportedLocale, SiteTranslations> = {
  en,
  tr,
};

export function getTranslations(locale: SupportedLocale): SiteTranslations {
  return TRANSLATIONS[locale] ?? TRANSLATIONS.en;
}

export function getLocalePath(locale: SupportedLocale): string {
  const prefix = LOCALE_META[locale].pathPrefix;
  return prefix === '' ? '/' : `${prefix}/`;
}

export function getLocalePagePath(locale: SupportedLocale, slug = ''): string {
  const cleaned = slug.replace(/^\/+|\/+$/g, '');
  if (!cleaned) return getLocalePath(locale);
  const prefix = LOCALE_META[locale].pathPrefix;
  return `${prefix}/${cleaned}/`;
}
