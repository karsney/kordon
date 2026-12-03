import * as Tabs from '@radix-ui/react-tabs';
import type { SiteTranslations } from '@/i18n/types';

interface ShowcaseSectionProps {
  showcase: SiteTranslations['showcase'];
}

export default function ShowcaseSection({ showcase }: ShowcaseSectionProps) {
  const defaultTab =
    showcase.tabs.find((tab) => tab.id === 'promoVideo')?.id ??
    showcase.tabs[0]?.id ??
    'voiceChat';

  return (
    <section id="showcase" className="scroll-mt-20 py-20 sm:py-24">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-xl text-center">
          <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            {showcase.title}
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-kordon-muted sm:text-base">
            {showcase.subtitle}
          </p>
        </div>

        <Tabs.Root defaultValue={defaultTab} className="mt-8">
          <div className="flex justify-center">
            <Tabs.List
              aria-label={showcase.title}
              className="inline-flex flex-wrap justify-center gap-1 rounded-lg border border-white/10 bg-kordon-surface p-1"
            >
              {showcase.tabs.map((tab) => (
                <Tabs.Trigger
                  key={tab.id}
                  value={tab.id}
                  className="rounded-md px-4 py-2 text-xs font-medium text-kordon-muted transition-colors hover:text-white data-[state=active]:bg-[#22222a] data-[state=active]:text-white sm:text-sm"
                >
                  {tab.label}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
          </div>

          {showcase.tabs.map((tab) => (
            <Tabs.Content
              key={tab.id}
              value={tab.id}
              forceMount
              className="mt-6 outline-none data-[state=inactive]:hidden"
            >
              <div className="overflow-hidden rounded-xl border border-white/10 shadow-2xl shadow-black/50">
                <div className="aspect-[16/9] w-full bg-[#0b0b0f]">
                  {tab.videoPath ? (
                    <video
                      src={tab.videoPath}
                      poster={tab.imagePath}
                      controls
                      playsInline
                      preload="metadata"
                      aria-label={tab.imageAlt}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <img
                      src={tab.imagePath}
                      alt={tab.imageAlt}
                      width={1280}
                      height={720}
                      loading="eager"
                      decoding="sync"
                      className="h-full w-full object-contain"
                    />
                  )}
                </div>
              </div>
              <p className="mt-4 text-center text-sm text-kordon-muted">
                {tab.description}
              </p>
            </Tabs.Content>
          ))}
        </Tabs.Root>
      </div>
    </section>
  );
}
