import type { SiteTranslations } from './types';

export const tr: SiteTranslations = {
  seo: {
    title: 'Kordon | Windows için sesli sohbet ve ekran paylaşımı',
    description:
      'Windows için hızlı açılan ve düşük kaynak tüketen sesli sohbet ve ekran paylaşımı uygulaması. Gruptan bir kişi sunucuyu uygulama içinden kurar; arkadaşları davet bağlantısıyla katılır.',
    keywords:
      'kordon, sesli sohbet uygulaması, ekran paylaşımı windows, düşük ram sesli sohbet, kendi sunucunu kur, açık kaynak sesli sohbet',
  },
  nav: {
    features: 'Özellikler',
    showcase: 'Ekranlar',
    selfHost: 'Kurulum',
    faq: 'SSS',
    support: 'Destek Ol',
    github: 'GitHub',
    download: 'İndir',
    menuOpen: 'Gezinme menüsünü aç',
    menuClose: 'Gezinme menüsünü kapat',
    primaryNavLabel: 'Ana gezinme',
    languageSwitcherLabel: 'Dil seçimi',
    skipToContent: 'İçeriğe geç',
  },
  hero: {
    versionPrefix: 'v',
    title: 'Arkadaşlarınla konuş, ekranını paylaş.',
    subtitle:
      'Kordon, Windows için hızlı açılan ve düşük kaynak tüketen sesli sohbet uygulaması. Gruptan bir kişi sunucuyu uygulama içinden kurar; diğerleri uygulamayı indirip davet bağlantısıyla katılır.',
    downloadCta: 'Windows için indir',
    githubCta: 'GitHub',
    metaLine: 'Windows 10/11 64-bit · MIT Lisansı',
  },
  features: {
    title: 'Neden Kordon?',
    subtitle: 'Arkadaş grubunla her gün kullanacağın temel özellikler sade bir yapıda sunulur.',
    items: [
      {
        id: 'lightweight',
        icon: 'cpu',
        title: 'Düşük bellek tüketimi ve hızlı açılış',
        description:
          'Windows için doğrudan tasarlandığı için hızlı açılır ve arka planda bellekte az yer kaplar.',
      },
      {
        id: 'screen-share',
        icon: 'monitor',
        title: 'Ekran paylaşımı ve canlı kamera',
        description:
          'Ekranını ve uygulamalarını donanım kodlamasıyla, yayın sesiyle birlikte düşük gecikmede paylaş; istersen kamera görüntünü doğrudan ses odasına aç.',
      },
      {
        id: 'direct-access',
        icon: 'globe',
        title: 'Özel DNS ayarı gerektirmeyen kişisel sunucu',
        description:
          'Kendi Cloudflare hesabın üzerinde çalışır; özel DNS ayarı ya da ek aracı program istemez.',
      },
      {
        id: 'voice-controls',
        icon: 'mic',
        title: 'Gereken tüm oda araçları',
        description:
          'Gürültü engelleme, kişiye özel ses seviyesi, isteğe bağlı oda PIN kodu ve rol yetkileri dahildir.',
      },
    ],
  },
  showcase: {
    title: 'Uygulamadan görünümler',
    subtitle: 'Ses odaları, ekran paylaşımı ve metin kanalları tek bir pencerede toplanır.',
    tabs: [
      {
        id: 'promoVideo',
        label: 'Tanıtım Videosu',
        title: '26 saniyede Kordon',
        description:
          'Düşük bellek tüketimi, tek linkle sunucuya katılım ve 2K 60 FPS ekran paylaşımının hızlı özeti.',
        imagePath: '/media/sesli-sohbet.png',
        imageAlt: 'Kordon 2K tanıtım videosu',
        videoPath: '/media/kordon-promo-tr.mp4',
      },
      {
        id: 'screenShare',
        label: 'Ekran Paylaşımı',
        title: 'Ekran Paylaşımı',
        description:
          'Paylaşılan ekranı takip et, yayın sesini ayrı ayarla ve yayından çıkmadan yan sohbetten yazış.',
        imagePath: '/media/ekran-paylasimi.png',
        imageAlt: 'Kordon Windows uygulaması ekran paylaşımı görünümü',
      },
      {
        id: 'voiceChat',
        label: 'Ses Odaları',
        title: 'Ses odaları ve canlı kamera',
        description:
          'Odalar arasında geçiş yap, üye kartlarında kameranı açıp kapat ve üye yetkilerini yönet.',
        imagePath: '/media/sesli-sohbet.png',
        imageAlt: 'Kordon ses odaları ve üye listesi arayüzü',
      },
      {
        id: 'teamChat',
        label: 'Metin Kanalları',
        title: 'Metin Kanalları',
        description:
          'Metin kanallarında dosya paylaş, mesajlara yanıt ver ve tepki bırak.',
        imagePath: '/media/sohbet.png',
        imageAlt: 'Kordon metin kanalları ve çevrimiçi üye listesi',
      },
    ],
  },
  selfHost: {
    title: 'Uygulama içinden kendi sunucunu kur',
    subtitle: 'Kod yazmadan veya komut satırına girmeden doğrudan Kordon içinden kurulum yapabilirsin.',
    note: 'Anahtarı bu siteye değil, Kordon masaüstü uygulamasına yapıştır. Davetle gelen arkadaşlarının anahtara ihtiyacı yoktur; kurulum bittikten sonra Cloudflare panelinden anahtarı iptal edebilirsin.',
    steps: [
      {
        stepNumber: '1',
        title: 'Cloudflare anahtarı oluştur',
        description:
          'Uygulama içindeki rehberi aç, Cloudflare hesabına gir ve Edit Cloudflare Workers şablonuyla anahtar üret.',
      },
      {
        stepNumber: '2',
        title: 'Yapıştır ve kur',
        description:
          'Anahtarı Kordon masaüstü uygulamasına yapıştırıp Sunucuyu Otomatik Kur düğmesine bas; sunucun saniyeler içinde hazırlanır.',
      },
      {
        stepNumber: '3',
        title: 'Davet bağlantısını paylaş',
        description:
          'Sunucuna bir ad ver, istersen PIN belirle ve oluşan tek bağlantıyı arkadaşlarına gönder.',
      },
    ],
  },
  faq: {
    title: 'Sık sorulan sorular',
    items: [
      {
        id: 'need-coding',
        question: 'Sunucu kurmak için teknik bilgi gerekiyor mu?',
        answer:
          'Hayır. Yalnızca sunucuyu açacak kişi Kordon masaüstü uygulaması içindeki rehber adımlarını izler. Arkadaşların uygulamayı indirip gönderdiğin bağlantıyla doğrudan katılır.',
      },
      {
        id: 'how-join',
        question: 'Arkadaşlarım odaya nasıl katılır?',
        answer:
          'Sunucu menüsünden davet bağlantısını kopyalayıp paylaşman yeterli. Bağlantı doğrudan senin sunucuna bağlanır ve varsa belirlediğin oda PIN kodunu sorar.',
      },
      {
        id: 'where-data',
        question: 'Konuşmalarım ve dosyalarım nerede tutulur?',
        answer:
          'Ses ve ekran paylaşımı mümkün olduğunda doğrudan katılımcılar arasında şifreli olarak iletilir. Oda bilgileri, yazılı mesajlar ve dosya ekleri sunucuyu kuran kişinin Cloudflare hesabında saklanır. Yazılı sohbet, sunucu sahibine karşı uçtan uca şifreli değildir.',
      },
      {
        id: 'platforms',
        question: 'Hangi işletim sistemlerinde çalışır?',
        answer:
          'Şu anda Windows 10 ve Windows 11 64-bit sürümlerinde çalışır. macOS ve Linux sürümleri planlama aşamasında.',
      },
      {
        id: 'updates',
        question: 'Güncellemeler nasıl alınır?',
        answer:
          'Yeni sürüm çıktığında Kordon güncellemeyi uygulama içinden indirir ve tek tıkla yeniden başlatıp uygular.',
      },
    ],
  },
  support: {
    dialogTitle: 'Kordon geliştirmesine destek ol',
    dialogDescription:
      'Kordon açık kaynaklı ve reklamsız bir proje. Uygulamayı beğenerek kullanıyorsan geliştirmeye katkıda bulunabilirsin.',
    emptyNoticeTitle: 'Doğrudan destek bağlantıları yakında aktif',
    emptyNoticeDescription:
      'Doğrudan kart destek bağlantıları hazırlanıyor. Bu arada GitHub üzerinden projeye yıldız vermen ve arkadaşlarınla paylaşman çok yardımcı olur.',
    starCta: 'GitHub üzerinden yıldız ver',
    closeLabel: 'Kapat',
    channels: {
      githubSponsors: {
        title: 'GitHub Sponsors',
        subtitle: 'Dünya genelinde doğrudan açık kaynak desteği.',
        badge: 'Global',
      },
      buyMeACoffee: {
        title: 'Buy Me a Coffee',
        subtitle: 'Hesap açmadan uluslararası kartla hızlı destek.',
        badge: 'Global Kart',
      },
      shopier: {
        title: 'Shopier',
        subtitle: 'Türkiye banka ve kredi kartlarıyla kolay destek.',
        badge: 'Türkiye Kart',
      },
      custom: {
        title: 'Doğrudan Destek',
        subtitle: 'Geliştirici tarafından eklenen destek bağlantısı.',
        badge: 'Doğrudan',
      },
    },
  },
  footer: {
    tagline: 'Arkadaşların için hızlı ve sade sesli sohbet.',
    licenseNote: 'MIT Lisansı.',
    analyticsNote:
      'Bu web sitesinde anonim ziyaret ölçümü bulunur. Kordon masaüstü uygulamasında takip yoktur.',
    linksTitle: 'Bağlantılar',
    setupGuideLink: 'Kurulum Rehberi',
    changelogLink: 'Sürüm Notları',
    releasesLink: 'Sürümler',
    githubLink: 'GitHub',
    securityLink: 'Güvenlik',
    licenseLink: 'Lisans',
    supportLink: 'Destek Ol',
    languageLabel: 'Dil',
  },
  media: {
    heroImage: '/media/ekran-paylasimi.png',
    heroAlt: 'Kordon Windows uygulamasının ekran paylaşımı ve ses odası görünümü',
    ogImage: '/media/kordon-kapak.png',
    screenShareImage: '/media/ekran-paylasimi.png',
    voiceImage: '/media/sesli-sohbet.png',
    chatImage: '/media/sohbet.png',
  },
};
