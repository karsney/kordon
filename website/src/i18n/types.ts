import type { SupportChannelKind } from '@/config/support';

export interface FeatureItem {
  id: string;
  icon: 'cpu' | 'monitor' | 'globe' | 'mic';
  title: string;
  description: string;
}

export interface ShowcaseTabItem {
  id: 'promoVideo' | 'screenShare' | 'voiceChat' | 'teamChat';
  label: string;
  title: string;
  description: string;
  imagePath: string;
  imageAlt: string;
  videoPath?: string;
}

export interface SelfHostStep {
  stepNumber: string;
  title: string;
  description: string;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface LocaleMediaMap {
  heroImage: string;
  heroAlt: string;
  ogImage: string;
  screenShareImage: string;
  voiceImage: string;
  chatImage: string;
}

export interface SupportChannelCopy {
  title: string;
  subtitle: string;
  badge: string;
}

export interface SiteTranslations {
  seo: {
    title: string;
    description: string;
    keywords: string;
  };
  nav: {
    features: string;
    showcase: string;
    selfHost: string;
    faq: string;
    support: string;
    github: string;
    download: string;
    menuOpen: string;
    menuClose: string;
    primaryNavLabel: string;
    languageSwitcherLabel: string;
    skipToContent: string;
  };
  hero: {
    versionPrefix: string;
    title: string;
    subtitle: string;
    downloadCta: string;
    githubCta: string;
    metaLine: string;
  };
  features: {
    title: string;
    subtitle: string;
    items: FeatureItem[];
  };
  showcase: {
    title: string;
    subtitle: string;
    tabs: ShowcaseTabItem[];
  };
  selfHost: {
    title: string;
    subtitle: string;
    note: string;
    steps: SelfHostStep[];
  };
  faq: {
    title: string;
    items: FaqItem[];
  };
  support: {
    dialogTitle: string;
    dialogDescription: string;
    emptyNoticeTitle: string;
    emptyNoticeDescription: string;
    starCta: string;
    closeLabel: string;
    channels: Record<SupportChannelKind, SupportChannelCopy>;
  };
  footer: {
    tagline: string;
    licenseNote: string;
    analyticsNote: string;
    linksTitle: string;
    setupGuideLink: string;
    changelogLink: string;
    releasesLink: string;
    githubLink: string;
    securityLink: string;
    licenseLink: string;
    supportLink: string;
    languageLabel: string;
  };
  media: LocaleMediaMap;
}
