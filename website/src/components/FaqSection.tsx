import * as Accordion from '@radix-ui/react-accordion';
import { ChevronDown } from 'lucide-react';
import type { SiteTranslations } from '@/i18n/types';

interface FaqSectionProps {
  faq: SiteTranslations['faq'];
}

export default function FaqSection({ faq }: FaqSectionProps) {
  return (
    <section id="faq" className="scroll-mt-20 py-20 sm:py-24">
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
        <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
          {faq.title}
        </h2>

        <Accordion.Root
          type="single"
          collapsible
          className="mt-8 divide-y divide-white/10"
        >
          {faq.items.map((item) => (
            <Accordion.Item key={item.id} value={item.id}>
              <Accordion.Header>
                <Accordion.Trigger className="group flex w-full items-center justify-between gap-4 py-5 text-left text-sm font-medium text-white transition-colors hover:text-zinc-200 sm:text-base">
                  <span>{item.question}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-zinc-500 transition-transform duration-200 group-data-[state=open]:rotate-180 group-data-[state=open]:text-white" />
                </Accordion.Trigger>
              </Accordion.Header>
              <Accordion.Content className="pb-5 text-sm leading-relaxed text-kordon-muted">
                {item.answer}
              </Accordion.Content>
            </Accordion.Item>
          ))}
        </Accordion.Root>
      </div>
    </section>
  );
}
