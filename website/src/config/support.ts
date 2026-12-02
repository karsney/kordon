export type SupportChannelKind = 'githubSponsors' | 'buyMeACoffee' | 'shopier' | 'custom';

export interface SupportChannel {
  id: string;
  kind: SupportChannelKind;
  url: string;
  region: 'global' | 'tr';
}

/**
 * Add your verified support URLs below when ready.
 * Empty URL entries are automatically hidden from the live UI until populated.
 */
export const SUPPORT_CHANNELS: SupportChannel[] = [
  {
    id: 'github-sponsors',
    kind: 'githubSponsors',
    url: '',
    region: 'global',
  },
  {
    id: 'buy-me-a-coffee',
    kind: 'buyMeACoffee',
    url: '',
    region: 'global',
  },
  {
    id: 'shopier',
    kind: 'shopier',
    url: '',
    region: 'tr',
  },
];

export function getActiveSupportChannels(): SupportChannel[] {
  return SUPPORT_CHANNELS.filter((channel) => {
    const trimmed = channel.url.trim();
    return trimmed.startsWith('https://');
  });
}
