<div align="center">

<img src="docs/media/kordon-kapak.png" alt="Kordon — sesli sohbet ve ekran paylaşımı" width="100%" />

# Kordon

Arkadaş grupları için kendi ücretsiz Cloudflare hesabında çalışan sesli sohbet, yazılı kanallar ve 60 FPS ekran paylaşımı.

[![CI](https://github.com/karsney/kordon/actions/workflows/ci.yml/badge.svg)](https://github.com/karsney/kordon/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows-23A55A?style=flat-square)](https://github.com/karsney/kordon/releases)
[![Lisans](https://img.shields.io/badge/lisans-MIT-23A55A?style=flat-square)](LICENSE)

[English](README.md) · [Türkçe](README.tr.md) · [Kurulum rehberi](docs/ai-kurulum.md) · [Sürümler](https://github.com/karsney/kordon/releases)

</div>

## Neden Kordon?

- **Barındırma maliyeti sıfır.** Kanallar, mesajlar ve davetler kendi ücretsiz Cloudflare hesabında çalışır.
- **Doğrudan eşler arası medya.** Düşük gecikmeli WebRTC ses ve isteğe bağlı sistem sesiyle 1440p / 60 FPS'e kadar ekran paylaşımı.
- **Arkadaş grupları için.** Çoklu sunucu desteği ve isteğe bağlı oda PIN'i ile hesap açmadan katılın.
- **Açık kaynak.** İnceleyip düzenleyebileceğin ve kendin barındırabileceğin MIT lisanslı istemci ve sunucu kodu.

## Ekran Görüntüleri

<div align="center">
  <img src="docs/media/sesli-sohbet.png" alt="Kordon ses kanalı" width="860" />
</div>

| Yazılı sohbet | Ekran paylaşımı |
|:---:|:---:|
| <img src="docs/media/sohbet.png" alt="Kordon yazılı sohbet" width="420" /> | <img src="docs/media/ekran-paylasimi.png" alt="Kordon ekran paylaşımı" width="420" /> |

## Hızlı Başlangıç

### Kurulum (Windows)

[Releases](https://github.com/karsney/kordon/releases) sayfasından `Kordon_x.y.z_x64-setup.exe` dosyasını indirip kurulumu çalıştır. Windows kurulum dosyası henüz bir Windows Authenticode sertifikasıyla imzalanmadığı için ilk kurulumda **Ek bilgi → Yine de çalıştır** seçeneğini kullan.

### Bir sunucuya katıl

1. Kordon'u aç ve bir görünen ad belirle.
2. **Davetle Katıl** ekranını açıp `KRD-XXXX` davet kodunu veya tam self-hosted davet bağlantısını yapıştır.
3. Sunucu sahibi belirlediyse oda PIN'ini gir.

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
3. Çıkan `*.workers.dev` adresini Kordon'a yapıştır, bağlantıyı doğrula ve oda davetini paylaş.

</details>

## Mimari

- **Masaüstü istemcisi:** Ses, görüntü ve yerel Windows ekran/ses yakalama için Tauri v2, React, TypeScript ve WebRTC.
- **Sinyalleşme ve durum:** Odalar, mesaj geçmişi, davetler ve WebSocket sinyalleşmesi için `server-worker/` içinde Cloudflare Workers ve Durable Objects.
- **TURN aktarımı:** Doğrudan eşler arası bağlantının kurulamadığı ağlar için isteğe bağlı Cloudflare Calls TURN yapılandırması.

## Geliştirme

```bash
npm install
npm run dev
npm run verify
```

`npm run verify` komutu tüm statik denetimleri, ön yüz derlemesini, Worker tip kontrolünü ve arka uç protokol duman testlerini çalıştırır.

## Lisans ve Sorumluluk

[MIT](LICENSE) — herhangi bir garanti olmaksızın `"OLDUĞU GİBİ"` ("AS IS") sunulur. Kordon bağımsız bir açık kaynak projedir; Cloudflare ile resmi bir bağı veya sponsorluğu yoktur. Kendi sunucusunu barındıran kullanıcılar kendi örneklerini Cloudflare hizmet şartları kapsamında işletir.
