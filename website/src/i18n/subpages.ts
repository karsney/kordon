import { EN_CHANGELOG_RELEASES, TR_CHANGELOG_RELEASES } from './changelogReleases';
import type { SupportedLocale } from './registry';

export interface SetupStepDetail {
  stepNumber: string;
  title: string;
  description: string;
  tip: string;
}

export interface SetupNote {
  title: string;
  description: string;
}

export interface ChangelogRelease {
  version: string;
  date: string;
  summary: string;
  highlights: string[];
}

export interface SubpageTranslations {
  setup: {
    seoTitle: string;
    seoDescription: string;
    badge: string;
    title: string;
    subtitle: string;
    steps: SetupStepDetail[];
    notesTitle: string;
    notes: SetupNote[];
    downloadCta: string;
    changelogCta: string;
    backHomeCta: string;
  };
  changelog: {
    seoTitle: string;
    seoDescription: string;
    badge: string;
    title: string;
    subtitle: string;
    latestLabel: string;
    downloadCta: string;
    githubReleasesCta: string;
    setupGuideCta: string;
    releases: ChangelogRelease[];
  };
}

const EN_SUBPAGES: SubpageTranslations = {
  setup: {
    seoTitle: 'Setup Guide | Kordon',
    seoDescription:
      'Step by step guide to installing Kordon on Windows, launching a free Cloudflare Workers server inside the app, and inviting friends.',
    badge: 'Setup Guide',
    title: 'Get your private server running in two minutes',
    subtitle:
      'No terminal, no GitHub fork, and no monthly hosting bill. Only the server host completes step 2; friends install Kordon and click your invite link.',
    steps: [
      {
        stepNumber: '1',
        title: 'Install Kordon on Windows',
        description:
          'Download the latest Windows installer and run it on Windows 10 or Windows 11 64 bit. Kordon installs cleanly and updates automatically when new versions ship.',
        tip: 'Every friend who wants to join installs the same desktop app. No account registration is required.',
      },
      {
        stepNumber: '2',
        title: 'Deploy a free Cloudflare Workers server',
        description:
          'Open Create Server inside Kordon, select Automatic Setup, and paste a Cloudflare API token created with the Edit Cloudflare Workers template. Click deploy and wait a few seconds for the health check to succeed.',
        tip: 'Your API token stays in memory during deployment and is never written to disk.',
      },
      {
        stepNumber: '3',
        title: 'Share a single invite link',
        description:
          'Choose a server name, add an optional 4 digit room PIN, and copy the generated invite link. When friends click the link, Kordon connects straight to your server.',
        tip: 'Friends joining with an invite link do not need a Cloudflare account or token.',
      },
      {
        stepNumber: '4',
        title: 'Configure roles, channels, and stream quality',
        description:
          'Create public, admin only, or owner only voice and text channels. Add optional channel PINs and adjust screen share presets up to 1440p at 60 FPS with HDR tone mapping.',
        tip: 'Server owners can manage roles, transfer ownership, and delete PIN protected channels without entering the channel PIN.',
      },
    ],
    notesTitle: 'Network, privacy, and performance details',
    notes: [
      {
        title: 'Peer to peer media path',
        description:
          'Voice, camera, and screen streams flow directly between friends over WebRTC whenever possible, keeping ping low and avoiding central media server costs.',
      },
      {
        title: 'Data stays on the host account',
        description:
          'Room metadata, text messages, and file attachments reside inside the server host Cloudflare Workers account. The desktop client contains zero telemetry.',
      },
      {
        title: 'Low background footprint',
        description:
          'Hardware accelerated capture uses Windows Graphics Capture and GPU encoding while background throttling lowers idle CPU and memory usage during heavy tasks or games.',
      },
      {
        title: 'Clean automatic updates',
        description:
          'New releases are cryptographically verified inside the desktop app with built in SHA256 checksums available on every GitHub Release.',
      },
    ],
    downloadCta: 'Download for Windows',
    changelogCta: 'View Changelog',
    backHomeCta: 'Back to Home',
  },
  changelog: {
    seoTitle: 'Changelog | Kordon',
    seoDescription:
      'Release history and user facing highlights for Kordon desktop voice chat, camera, direct messages, and 2K 60 FPS screen sharing.',
    badge: 'Changelog',
    title: 'Release history',
    subtitle:
      'Every Kordon update ships through signed GitHub Releases and updates automatically inside the desktop app.',
    latestLabel: 'Latest',
    downloadCta: 'Download latest for Windows',
    githubReleasesCta: 'All GitHub Releases',
    setupGuideCta: 'Setup Guide',
    releases: EN_CHANGELOG_RELEASES,
  },
};

const TR_SUBPAGES: SubpageTranslations = {
  setup: {
    seoTitle: 'Kurulum Rehberi | Kordon',
    seoDescription:
      'Kordon uygulamasını Windows bilgisayara kurma, uygulama içinden ücretsiz Cloudflare Workers sunucusu açma ve arkadaşlarını davet etme rehberi.',
    badge: 'Kurulum Rehberi',
    title: 'Kişisel sunucunu iki dakikada ayağa kaldır',
    subtitle:
      'Terminal yok, teknik bilgi şartı yok ve aylık sunucu ücreti yok. İkinci adımı yalnızca sunucuyu açan kişi yapar; arkadaşların uygulamayı kurup davet bağlantısına tıklar.',
    steps: [
      {
        stepNumber: '1',
        title: 'Kordon uygulamasını Windows için kur',
        description:
          'Güncel Windows kurulum dosyasını indirip Windows 10 veya Windows 11 64 bit sisteminde çalıştır. Yeni sürümler çıktığında uygulama kendini otomatik olarak günceller.',
        tip: 'Katılmak isteyen her arkadaşın aynı masaüstü uygulamasını kurması yeterli. Hesap açma zorunluluğu yok.',
      },
      {
        stepNumber: '2',
        title: 'Ücretsiz Cloudflare Workers sunucusunu kur',
        description:
          'Kordon içinde Sunucu Oluştur ekranından Otomatik Kurulum sekmesini aç, Edit Cloudflare Workers şablonuyla aldığın API anahtarını yapıştır ve dağıt düğmesine bas.',
        tip: 'API anahtarın yalnızca kurulum sırasında bellekte tutulur, diske asla kaydedilmez.',
      },
      {
        stepNumber: '3',
        title: 'Tek davet bağlantısını paylaş',
        description:
          'Sunucuna bir isim ver, istersen 4 haneli oda PIN kodu ekle ve davet bağlantısını kopyala. Arkadaşların bağlantıya tıkladığında doğrudan sunucuna bağlanır.',
        tip: 'Davet bağlantısıyla katılan arkadaşlarının Cloudflare hesabı veya anahtarı açması gerekmez.',
      },
      {
        stepNumber: '4',
        title: 'Rolleri, kanalları ve yayın kalitesini ayarla',
        description:
          'Herkese açık, yalnızca yöneticilerin görebileceği veya sadece sahibin görebileceği ses ve metin kanalları oluştur. HDR ton eşleme desteğiyle 1440p 60 FPS ekran paylaş.',
        tip: 'Sunucu sahibi olarak rolleri yönetebilir, sahipliği devredebilir ve PIN korumalı kanalları şifre girmeden silebilirsin.',
      },
    ],
    notesTitle: 'Ağ, gizlilik ve performans ayrıntıları',
    notes: [
      {
        title: 'Doğrudan eşler arası bağlantı',
        description:
          'Ses, kamera ve ekran paylaşımı mümkün olduğunda katılımcılar arasında doğrudan WebRTC ile akar; gecikme düşük kalır ve ek sunucu maliyeti oluşmaz.',
      },
      {
        title: 'Veriler sunucu sahibinin hesabında kalır',
        description:
          'Oda bilgileri, yazılı mesajlar ve dosya ekleri sunucuyu kuran kişinin Cloudflare Workers hesabında tutulur. Masaüstü uygulamasında takip kodu yoktur.',
      },
      {
        title: 'Düşük arka plan tüketimi',
        description:
          'Donanım hızlandırmalı yakalama ve arka planda sakin çalışma modu sayesinde yoğun işler veya oyunlar sırasında işlemci ve bellek tüketimi düşük kalır.',
      },
      {
        title: 'Doğrulanmış otomatik güncellemeler',
        description:
          'Her yeni sürüm uygulama içinde kriptografik imza kontrolünden geçer ve GitHub Sürümler sayfasında SHA256 doğrulama özetleriyle paylaşılır.',
      },
    ],
    downloadCta: 'Windows için indir',
    changelogCta: 'Sürüm Notlarını Gör',
    backHomeCta: 'Ana Sayfaya Dön',
  },
  changelog: {
    seoTitle: 'Sürüm Notları | Kordon',
    seoDescription:
      'Kordon masaüstü uygulamasının sesli sohbet, kamera, özel mesaj ve 2K 60 FPS ekran paylaşımı sürüm geçmişi.',
    badge: 'Sürüm Notları',
    title: 'Sürüm geçmişi',
    subtitle:
      'Her Kordon güncellemesi imzalı GitHub Releases üzerinden yayınlanır ve uygulama içinden otomatik olarak indirilir.',
    latestLabel: 'Güncel',
    downloadCta: 'Güncel Windows sürümünü indir',
    githubReleasesCta: 'Tüm GitHub Sürümleri',
    setupGuideCta: 'Kurulum Rehberi',
    releases: TR_CHANGELOG_RELEASES,
  },
};

export function getSubpageTranslations(locale: SupportedLocale): SubpageTranslations {
  return locale === 'tr' ? TR_SUBPAGES : EN_SUBPAGES;
}
