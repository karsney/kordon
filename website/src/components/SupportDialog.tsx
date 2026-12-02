import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Coffee, CreditCard, ExternalLink, Heart, Star, X } from 'lucide-react';
import { SITE_CONFIG } from '@/config/site';
import { getActiveSupportChannels, type SupportChannelKind } from '@/config/support';
import type { SiteTranslations } from '@/i18n/types';

interface SupportDialogProps {
  support: SiteTranslations['support'];
}

function ChannelIcon({ kind }: { kind: SupportChannelKind }) {
  if (kind === 'githubSponsors') return <Heart className="h-4 w-4 text-zinc-400" />;
  if (kind === 'buyMeACoffee') return <Coffee className="h-4 w-4 text-zinc-400" />;
  return <CreditCard className="h-4 w-4 text-zinc-400" />;
}

export default function SupportDialog({ support }: SupportDialogProps) {
  const [open, setOpen] = useState(false);
  const channels = getActiveSupportChannels();

  useEffect(() => {
    const handleOpen = () => setOpen(true);
    window.addEventListener('kordon:open-support', handleOpen);
    return () => window.removeEventListener('kordon:open-support', handleOpen);
  }, []);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-kordon-border bg-[#14141a] p-6 shadow-2xl outline-none">
          <div className="flex items-start justify-between gap-4">
            <Dialog.Title className="text-base font-bold text-white">
              {support.dialogTitle}
            </Dialog.Title>
            <Dialog.Close
              aria-label={support.closeLabel}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-kordon-border bg-kordon-surface text-kordon-muted transition-colors hover:text-white"
            >
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>

          <Dialog.Description className="mt-2.5 text-sm leading-relaxed text-kordon-muted">
            {support.dialogDescription}
          </Dialog.Description>

          <div className="mt-5 space-y-3">
            {channels.length > 0 ? (
              channels.map((channel) => {
                const copy = support.channels[channel.kind];
                return (
                  <a
                    key={channel.id}
                    href={channel.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-4 rounded-lg border border-kordon-border bg-kordon-surface p-3.5 transition-colors hover:border-[#32323d] hover:bg-kordon-surface-alt"
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 shrink-0">
                        <ChannelIcon kind={channel.kind} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-white">{copy.title}</span>
                          <span className="rounded border border-kordon-border bg-[#101014] px-1.5 py-0.5 text-[11px] text-kordon-muted">
                            {copy.badge}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-kordon-muted">{copy.subtitle}</p>
                      </div>
                    </div>
                    <ExternalLink className="h-4 w-4 shrink-0 text-kordon-muted" />
                  </a>
                );
              })
            ) : (
              <div className="rounded-lg border border-kordon-border bg-kordon-surface p-4">
                <h4 className="text-sm font-medium text-white">{support.emptyNoticeTitle}</h4>
                <p className="mt-1.5 text-xs leading-relaxed text-kordon-muted">
                  {support.emptyNoticeDescription}
                </p>
              </div>
            )}

            <a
              href={SITE_CONFIG.githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-kordon-crimson px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-kordon-crimson-hover"
            >
              <Star className="h-4 w-4" />
              <span>{support.starCta}</span>
            </a>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
