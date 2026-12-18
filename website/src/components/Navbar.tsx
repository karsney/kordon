import { useEffect, useState } from 'react';
import { Download, Github, Heart, Menu, X } from 'lucide-react';
import { fetchLatestRelease, SITE_CONFIG } from '@/config/site';
import { getActiveSupportChannels } from '@/config/support';
import {
  LOCALE_META,
  SUPPORTED_LOCALES,
  getLocalePagePath,
  getLocalePath,
  type SupportedLocale,
} from '@/i18n/registry';
import type { SiteTranslations } from '@/i18n/types';

interface NavbarProps {
  locale: SupportedLocale;
  nav: SiteTranslations['nav'];
  downloadUrl: string;
  pageSlug?: string;
}

export default function Navbar({ locale, nav, downloadUrl, pageSlug = '' }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [liveDownloadUrl, setLiveDownloadUrl] = useState(downloadUrl);
  const hasSupportChannels = getActiveSupportChannels().length > 0;

  useEffect(() => {
    let cancelled = false;
    void fetchLatestRelease().then((latest) => {
      if (!cancelled && latest.version && latest.downloadUrl) {
        setLiveDownloadUrl(latest.downloadUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const openSupportDialog = () => {
    setMobileOpen(false);
    window.dispatchEvent(new CustomEvent('kordon:open-support'));
  };

  const homePrefix = pageSlug ? getLocalePath(locale) : '';
  const navLinks = [
    { href: `${homePrefix}#features`, label: nav.features },
    { href: `${homePrefix}#showcase`, label: nav.showcase },
    { href: `${homePrefix}#self-host`, label: nav.selfHost },
    { href: `${homePrefix}#faq`, label: nav.faq },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-kordon-border/80 bg-[#101014]/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 md:grid md:grid-cols-[1fr_auto_1fr] lg:px-8">
        <a
          href={getLocalePath(locale)}
          className="inline-flex items-center gap-2.5 justify-self-start text-base font-semibold tracking-tight text-white transition-opacity hover:opacity-90"
        >
          <img
            src="/media/kordon-logo.svg"
            alt="Kordon"
            width={28}
            height={28}
            className="h-7 w-7 rounded-lg"
          />
          <span>{SITE_CONFIG.brandName}</span>
        </a>

        <nav
          className="hidden items-center justify-center gap-7 justify-self-center md:flex"
          aria-label={nav.primaryNavLabel}
        >
          {navLinks.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="whitespace-nowrap text-sm font-medium text-kordon-muted transition-colors hover:text-white"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2 justify-self-end md:flex">
          <div
            className="inline-flex h-9 items-center rounded-lg border border-kordon-border bg-kordon-surface p-0.5"
            role="group"
            aria-label={nav.languageSwitcherLabel}
          >
            {SUPPORTED_LOCALES.map((code) => {
              const active = code === locale;
              return (
                <a
                  key={code}
                  href={getLocalePagePath(code, pageSlug)}
                  className={`inline-flex h-7 w-9 items-center justify-center rounded-md text-xs font-semibold transition-colors ${
                    active ? 'bg-[#22222a] text-white' : 'text-kordon-muted hover:text-white'
                  }`}
                  aria-current={active ? 'page' : undefined}
                >
                  {LOCALE_META[code].label}
                </a>
              );
            })}
          </div>

          {hasSupportChannels && (
            <button
              type="button"
              onClick={openSupportDialog}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-kordon-border bg-kordon-surface px-3 text-xs font-medium text-white transition-colors hover:border-[#32323d] hover:bg-kordon-surface-alt"
            >
              <Heart className="h-3.5 w-3.5 text-zinc-400" />
              <span>{nav.support}</span>
            </button>
          )}

          <a
            href={SITE_CONFIG.githubUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={nav.github}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-kordon-border bg-kordon-surface text-kordon-muted transition-colors hover:border-white/25 hover:text-white"
          >
            <Github className="h-4 w-4" />
          </a>

          <a
            href={liveDownloadUrl}
            className="inline-flex h-9 min-w-[106px] items-center justify-center gap-1.5 rounded-lg bg-kordon-crimson px-3.5 text-xs font-semibold text-white transition-colors hover:bg-kordon-crimson-hover"
          >
            <Download className="h-3.5 w-3.5 shrink-0" />
            <span>{nav.download}</span>
          </a>
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label={mobileOpen ? nav.menuClose : nav.menuOpen}
          aria-expanded={mobileOpen}
          className="inline-flex h-9 w-9 items-center justify-center justify-self-end rounded-lg border border-kordon-border bg-kordon-surface text-white md:hidden"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-kordon-border bg-[#101014] px-4 py-4 md:hidden">
          <div className="flex flex-col gap-3">
            {navLinks.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-lg px-2 py-2 text-sm font-medium text-kordon-muted hover:bg-kordon-surface hover:text-white"
              >
                {item.label}
              </a>
            ))}

            <div className="mt-1 flex items-center justify-between border-t border-kordon-border pt-3">
              <div
                className="inline-flex h-9 items-center gap-0.5 rounded-lg border border-kordon-border bg-kordon-surface p-0.5"
                role="group"
                aria-label={nav.languageSwitcherLabel}
              >
                {SUPPORTED_LOCALES.map((code) => {
                  const active = code === locale;
                  return (
                    <a
                      key={code}
                      href={getLocalePagePath(code, pageSlug)}
                      className={`inline-flex h-7 w-9 items-center justify-center rounded-md text-xs font-semibold ${
                        active ? 'bg-[#22222a] text-white' : 'text-kordon-muted'
                      }`}
                    >
                      {LOCALE_META[code].label}
                    </a>
                  );
                })}
              </div>

              {hasSupportChannels && (
                <button
                  type="button"
                  onClick={openSupportDialog}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-kordon-border bg-kordon-surface px-3 text-xs font-medium text-white"
                >
                  <Heart className="h-3.5 w-3.5 text-zinc-400" />
                  <span>{nav.support}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <a
                href={SITE_CONFIG.githubUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-kordon-border bg-kordon-surface px-3 text-xs font-semibold text-white"
              >
                <Github className="h-4 w-4" />
                <span>{nav.github}</span>
              </a>
              <a
                href={liveDownloadUrl}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-kordon-crimson px-3 text-xs font-semibold text-white"
              >
                <Download className="h-4 w-4" />
                <span>{nav.download}</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
