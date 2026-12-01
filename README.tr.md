<div align="center">

<img src="docs/media/kordon-kapak.png" alt="Kordon sesli sohbet ve ekran paylaşımı" width="100%" />

# Kordon

Arkadaş grupları için kendi ücretsiz Cloudflare hesabında çalışan sesli sohbet, yazılı kanallar ve akıcı HD ekran paylaşımı.

[![CI](https://github.com/karsney/kordon/actions/workflows/ci.yml/badge.svg)](https://github.com/karsney/kordon/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows-23A55A?style=flat-square)](https://github.com/karsney/kordon/releases)
[![Lisans](https://img.shields.io/badge/lisans-MIT-23A55A?style=flat-square)](LICENSE)

[English](README.md) · [Türkçe](README.tr.md) · [Kurulum rehberi](docs/ai-kurulum.md) · [Katkı rehberi](CONTRIBUTING.md) · [Sürümler](https://github.com/karsney/kordon/releases)

</div>

## Neden Kordon?

- **Barındırma maliyeti sıfır.** Kanallar, mesajlar ve davetler kendi ücretsiz Cloudflare hesabında çalışır; konuklar için hesap açma zorunluluğu yoktur.
- **Hafif masaüstü uygulaması ve doğrudan medya.** Yaklaşık 4.8 MB boyutunda Windows kurulumu, düşük gecikmeli P2P WebRTC ses ve donanıma bağlı olarak 1440p ve 60 FPS hedefleyen donanım hızlandırmalı ekran paylaşımı sunar.
- **Arkadaş grupları için tasarlandı.** Çoklu sunucu desteği, isteğe bağlı oda PIN kodu, `Ctrl + K` hızlı geçiş, yerel profil yedekleme ve geri yükleme, sahiplik devri ve otomatik EN/TR dil desteği içerir.
- **Açık kaynak.** İnceleyip düzenleyebileceğin ve kendi sunucunda barındırabileceğin MIT lisanslı istemci ve Worker sunucu kodu.

## Ekran Görüntüleri

<div align="center">
  <img src="docs/media/sesli-sohbet.png" alt="Kordon ses kanalı" width="860" />
</div>

| Yazılı sohbet | Ekran paylaşımı |
|:---:|:---:|
| <img src="docs/media/sohbet.png" alt="Kordon yazılı sohbet" width="420" /> | <img src="docs/media/ekran-paylasimi.png" alt="Kordon ekran paylaşımı" width="420" /> |

## Hızlı Başlangıç

### Windows kurulumu

[Sürümler](https://github.com/karsney/kordon/releases) sayfasından `Kordon_x.y.z_x64-setup.exe` dosyasını indirip kurulumu çalıştır; kurulum dosyası henüz Authenticode sertifikasıyla imzalanmadığı için ilk açılışta Windows SmartScreen penceresinde **Ek bilgi → Yine de çalıştır** seçeneğini kullan.

### Bir sunucuya katıl

1. Kordon'u aç ve bir görünen ad belirle.
2. **Davetle Katıl** ekranını açıp `KRD-XXXX` davet kodunu veya tam self-hosted davet bağlantısını yapıştır.
3. Sunucu sahibi belirlediyse oda PIN kodunu gir; içeri girdikten sonra oda, kanal ve sunucular arasında `Ctrl + K` ile hızlıca geçiş yapabilirsin.

### Kendi sunucunu kur

Gruptan yalnızca bir kişinin sunucu kurması yeterlidir:

1. Kordon'da **Kendi Sunucunu Kur → Cloudflare'da Kur** yolunu aç.
2. Cloudflare hesabını seç ve Worker dağıtımını onayla.
3. Oluşan `*.workers.dev` adresini Kordon'a yapıştırıp bağlantıyı test et.
4. Odanı aç ve kopyalanan davet bağlantısını arkadaşlarınla paylaş.

<div align="center">
  <img src="docs/media/kurulum-demosu.gif" alt="Kordon kurulum demosu" width="860" />
</div>

<details>
<summary>Komut satırıyla kurulum</summary>

1. Node.js kur ve ücretsiz bir [Cloudflare hesabı](https://dash.cloudflare.com/sign-up) aç.
2. Depo kökünden Worker'ı dağıt:
   ```bash
   cd server-worker
   npm ci
   npx wrangler login
   npx wrangler deploy
   ```
3. Çıkan `*.workers.dev` adresini Kordon'a yapıştır, bağlantıyı test et ve oda davetini paylaş.

</details>

## Mimari ve Geliştirme

- **Masaüstü istemcisi:** `src/` ve `src-tauri/` altında Tauri v2, React, TypeScript, WebRTC ses ve yerel Windows donanım hızlandırmalı H.264 ekran yakalama.
- **Sinyalleşme ve durum:** Odalar, mesaj geçmişi, davetler ve WebSocket sinyalleşmesi için `server-worker/` içinde Cloudflare Workers ve Durable Objects.
- **TURN aktarımı:** Doğrudan eşler arası bağlantının kurulamadığı katı NAT ağları için isteğe bağlı Cloudflare Calls TURN yapılandırması.

```bash
npm install
npm run dev
npm run verify
```

## Katkı ve Topluluk

Dakikalar içinde yeni bir arayüz dili eklemek, özellik veya PR katkısında bulunmak ya da Kordon'u kendi sunucun için geliştirmek istersen modüler dil yapısını ve yerel doğrulama kapılarını anlatan [CONTRIBUTING.md](CONTRIBUTING.md) rehberine göz at.

## Lisans ve Sorumluluk

[MIT](LICENSE) kapsamında herhangi bir garanti olmaksızın `"OLDUĞU GİBİ"` sunulur. Kordon bağımsız bir açık kaynak projedir; Cloudflare ile resmi bir bağı veya sponsorluğu yoktur. Kendi sunucusunu barındıran kullanıcılar kendi örneklerini Cloudflare hizmet şartları kapsamında işletir.
