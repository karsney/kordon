import { Cpu, Globe, Mic, Monitor } from 'lucide-react';
import type { FeatureItem, SiteTranslations } from '@/i18n/types';

interface FeaturesSectionProps {
  features: SiteTranslations['features'];
}

const ICON_MAP: Record<FeatureItem['icon'], typeof Cpu> = {
  cpu: Cpu,
  monitor: Monitor,
  globe: Globe,
  mic: Mic,
};

export default function FeaturesSection({ features }: FeaturesSectionProps) {
  return (
    <section id="features" className="scroll-mt-20 py-20 sm:py-24">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-xl">
          <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            {features.title}
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-kordon-muted sm:text-base">
            {features.subtitle}
          </p>
        </div>

        <div className="mt-12 grid gap-x-12 gap-y-10 sm:grid-cols-2">
          {features.items.map((item) => {
            const Icon = ICON_MAP[item.icon];
            return (
              <article key={item.id} className="flex flex-col">
                <div className="flex items-center gap-2.5">
                  <Icon className="h-5 w-5 text-zinc-400" strokeWidth={1.75} />
                  <h3 className="text-base font-semibold text-white">{item.title}</h3>
                </div>
                <p className="mt-2.5 text-sm leading-relaxed text-kordon-muted">
                  {item.description}
                </p>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
