import type { SiteTranslations } from '@/i18n/types';

interface SelfHostSectionProps {
  selfHost: SiteTranslations['selfHost'];
}

export default function SelfHostSection({ selfHost }: SelfHostSectionProps) {
  return (
    <section id="self-host" className="scroll-mt-20 py-20 sm:py-24">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-xl">
          <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            {selfHost.title}
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-kordon-muted sm:text-base">
            {selfHost.subtitle}
          </p>
        </div>

        <div className="mt-10 grid gap-8 md:grid-cols-3">
          {selfHost.steps.map((step) => (
            <div key={step.stepNumber} className="border-t border-white/10 pt-5">
              <span className="font-mono text-xs font-medium text-zinc-500">
                {step.stepNumber}
              </span>
              <h3 className="mt-3 text-base font-semibold text-white">{step.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-kordon-muted">
                {step.description}
              </p>
            </div>
          ))}
        </div>

        <p className="mt-8 text-xs text-kordon-muted">{selfHost.note}</p>
      </div>
    </section>
  );
}
