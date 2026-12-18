import type { SiteTranslations } from './types';

export const en: SiteTranslations = {
  seo: {
    title: 'Kordon | Voice chat and screen sharing for Windows',
    description:
      'Fast, low-overhead Windows voice chat and screen sharing app. One person sets up the server inside the app; everyone else installs Kordon and joins with an invite link.',
    keywords:
      'kordon, voice chat app, screen sharing windows, low ram voice chat, self-hosted voice chat, open source voice app, cloudflare workers voice',
  },
  nav: {
    features: 'Features',
    showcase: 'Preview',
    selfHost: 'Setup',
    faq: 'FAQ',
    support: 'Support',
    github: 'GitHub',
    download: 'Download',
    menuOpen: 'Open navigation menu',
    menuClose: 'Close navigation menu',
    primaryNavLabel: 'Primary navigation',
    languageSwitcherLabel: 'Language selector',
    skipToContent: 'Skip to content',
  },
  hero: {
    versionPrefix: 'v',
    title: 'Talk with friends, share your screen.',
    subtitle:
      'Kordon is a fast, low-overhead Windows voice and screen sharing app. One person sets up the server inside the app; everyone else installs Kordon and joins with an invite link.',
    downloadCta: 'Download for Windows',
    githubCta: 'GitHub',
    metaLine: 'Windows 10/11 64-bit · MIT License',
  },
  features: {
    title: 'Why Kordon',
    subtitle: 'Just the essentials your group actually uses, without unnecessary overhead.',
    items: [
      {
        id: 'lightweight',
        icon: 'cpu',
        title: 'Low memory footprint and fast launch',
        description:
          'Built directly for Windows so the app opens quickly and keeps background memory usage low while you work or play.',
      },
      {
        id: 'screen-share',
        icon: 'monitor',
        title: 'Screen sharing and live camera',
        description:
          'Share your screen or any window cleanly with hardware encoding and stereo audio, or turn on your camera directly inside voice cards.',
      },
      {
        id: 'direct-access',
        icon: 'globe',
        title: 'Your own server without DNS tweaks',
        description:
          'Runs on your own Cloudflare account with no central server congestion or extra network tools.',
      },
      {
        id: 'voice-controls',
        icon: 'mic',
        title: 'Essential room controls',
        description:
          'Includes noise suppression, per-user volume sliders, optional PIN locks, and member roles.',
      },
    ],
  },
  showcase: {
    title: 'Inside the app',
    subtitle: 'Voice rooms, screen sharing, and channel chat in one clean window.',
    tabs: [
      {
        id: 'promoVideo',
        label: 'Video Demo',
        title: 'Kordon in 26 seconds',
        description:
          'Quick 2K walkthrough covering low memory usage, one-link server joining, and 1440p 60 FPS screen sharing.',
        imagePath: '/media/voice-en.png',
        imageAlt: 'Kordon 2K promo video walkthrough',
        videoPath: '/media/kordon-promo-en.mp4',
      },
      {
        id: 'screenShare',
        label: 'Screen Sharing',
        title: 'Focused stage view',
        description:
          'Watch shared screens with stereo stream audio, separate volume sliders, and side-drawer chat.',
        imagePath: '/media/screen-share-en.png',
        imageAlt: 'Kordon screen sharing stage view on Windows',
      },
      {
        id: 'voiceChat',
        label: 'Voice Rooms',
        title: 'Voice channels, camera, and roles',
        description:
          'Move across voice rooms, toggle live camera video on member cards, and manage Owner or Admin permissions.',
        imagePath: '/media/voice-en.png',
        imageAlt: 'Kordon voice rooms and member list interface',
      },
      {
        id: 'teamChat',
        label: 'Text Chat',
        title: 'Organized group channels',
        description:
          'Share text updates, file attachments, replies, and reactions inside your room.',
        imagePath: '/media/chat-en.png',
        imageAlt: 'Kordon text chat channels and online member list',
      },
    ],
  },
  selfHost: {
    title: 'Set up your own server in-app',
    subtitle: 'No terminal commands, no code editing, and no manual server hosting.',
    note: 'Paste your token into the Kordon desktop app, never into this website. Friends joining via invite link do not need a token, and you can revoke it from Cloudflare anytime.',
    steps: [
      {
        stepNumber: '1',
        title: 'Create a Cloudflare token',
        description:
          'Open the setup guide inside Kordon, sign in to your Cloudflare account, and generate an Edit Cloudflare Workers token.',
      },
      {
        stepNumber: '2',
        title: 'Paste and deploy',
        description:
          'Paste the token into the Kordon desktop app and click deploy to publish your Worker automatically.',
      },
      {
        stepNumber: '3',
        title: 'Send your invite link',
        description:
          'Name the server, set an optional PIN, and share one invite link with your friends.',
      },
    ],
  },
  faq: {
    title: 'Common questions',
    items: [
      {
        id: 'need-coding',
        question: 'Do I need coding skills to run a server?',
        answer:
          'No. Only the person creating the server follows the guided setup inside the Kordon desktop app. Everyone else installs the app and joins with your invite link.',
      },
      {
        id: 'how-join',
        question: 'How do friends join my rooms?',
        answer:
          'Copy the invite link from your server menu and send it to your friends. Clicking it connects directly to your server address and asks for your room PIN if set.',
      },
      {
        id: 'where-data',
        question: 'Where are my messages and calls kept?',
        answer:
          'Voice and screen streams travel directly between participants via WebRTC whenever possible. Room metadata, text messages, and file attachments are stored in the server host account on Cloudflare. Text chat is not end-to-end encrypted against the server host.',
      },
      {
        id: 'platforms',
        question: 'Which operating systems are supported?',
        answer:
          'Kordon runs on Windows 10 and Windows 11 64-bit systems. macOS and Linux builds are planned.',
      },
      {
        id: 'updates',
        question: 'How do app updates work?',
        answer:
          'When a new version ships, Kordon downloads and verifies the signed update inside the app and restarts cleanly.',
      },
    ],
  },
  support: {
    dialogTitle: 'Support Kordon',
    dialogDescription:
      'Kordon is free and open source. If you use it with your group, you can support ongoing development here.',
    emptyNoticeTitle: 'Direct support links coming soon',
    emptyNoticeDescription:
      'Direct card support options are being prepared. Meanwhile, starring the repository on GitHub helps others discover the project.',
    starCta: 'Star on GitHub',
    closeLabel: 'Close',
    channels: {
      githubSponsors: {
        title: 'GitHub Sponsors',
        subtitle: 'Direct open-source sponsorship worldwide.',
        badge: 'Global',
      },
      buyMeACoffee: {
        title: 'Buy Me a Coffee',
        subtitle: 'Quick international card support.',
        badge: 'Global Card',
      },
      shopier: {
        title: 'Shopier',
        subtitle: 'Local card payment option for supporters in Turkey.',
        badge: 'Turkey Card',
      },
      custom: {
        title: 'Direct Support',
        subtitle: 'Contribution link configured by the developer.',
        badge: 'Direct',
      },
    },
  },
  footer: {
    tagline: 'Fast, simple voice chat and screen sharing for your group.',
    licenseNote: 'MIT License.',
    analyticsNote:
      'This website uses anonymous visit analytics. The Kordon desktop app includes no tracking.',
    linksTitle: 'Links',
    setupGuideLink: 'Setup Guide',
    changelogLink: 'Changelog',
    releasesLink: 'Releases',
    githubLink: 'GitHub',
    securityLink: 'Security',
    licenseLink: 'License',
    supportLink: 'Support',
    languageLabel: 'Language',
  },
  media: {
    heroImage: '/media/screen-share-en.png',
    heroAlt: 'Kordon Windows application showing live screen sharing and voice stage',
    ogImage: '/media/kordon-kapak-en.png',
    screenShareImage: '/media/screen-share-en.png',
    voiceImage: '/media/voice-en.png',
    chatImage: '/media/chat-en.png',
  },
};
