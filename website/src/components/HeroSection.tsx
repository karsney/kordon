import { useEffect, useState } from 'react';
import { Download, Github, Star } from 'lucide-react';
import { fetchLatestRelease, SITE_CONFIG, type ReleaseInfo } from '@/config/site';
import type { SiteTranslations } from '@/i18n/types';

interface HeroSectionProps {
  hero: SiteTranslations['hero'];
  media: SiteTranslations['media'];
  initialRelease: ReleaseInfo;
}

export default function HeroSection({ hero, media, initialRelease }: HeroSectionProps) {
  const [release, setRelease] = useState<ReleaseInfo>(initialRelease);

  useEffect(() => {
    let cancelled = false;
    void fetchLatestRelease().then((latest) => {
      if (cancelled) return;
      if (latest.version || latest.starsCount !== null) {
        setRelease((prev) => ({
          version: latest.version ?? prev.version,
          downloadUrl: latest.version ? latest.downloadUrl : prev.downloadUrl,
          releasePageUrl: latest.version ? latest.releasePageUrl : prev.releasePageUrl,
          starsCount: latest.starsCount ?? prev.starsCount,
        }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="pb-16 pt-16 sm:pb-24 sm:pt-24">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <h1 className="text-3xl font-bold tracking-tight text-white sm:text-5xl">
            {hero.title}
          </h1>

          <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-kordon-muted sm:text-lg">
            {hero.subtitle}
          </p>

          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <a
              href={release.downloadUrl}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-kordon-crimson px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-kordon-crimson-hover sm:w-auto"
            >
              <Download className="h-4 w-4" />
              <span>
                {hero.downloadCta}
                {release.version ? ` ${hero.versionPrefix}${release.version}` : ''}
              </span>
            </a>

            <a
              href={SITE_CONFIG.githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-kordon-surface px-4 py-3 text-sm font-medium text-white transition-colors hover:border-white/20 hover:bg-kordon-surface-alt sm:w-auto"
            >
              <Github className="h-4 w-4 text-zinc-400" />
              <span>{hero.githubCta}</span>
              {release.starsCount !== null && (
                <span className="inline-flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5 text-xs text-kordon-muted">
                  <Star className="h-3 w-3 text-zinc-400" />
                  <span>{release.starsCount}</span>
                </span>
              )}
            </a>
          </div>

          <p className="mt-5 text-xs text-kordon-muted">{hero.metaLine}</p>
        </div>

        <div className="mx-auto mt-12 max-w-5xl overflow-hidden rounded-xl border border-white/10 shadow-2xl shadow-black/50">
          <img
            src={media.heroImage}
            alt={media.heroAlt}
            loading="eager"
            decoding="async"
            className="aspect-[16/9] w-full object-cover object-top"
          />
        </div>
      </div>
    </section>
  );
}
