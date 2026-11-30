<div align="center">

<img src="docs/media/kordon-kapak.png" alt="Kordon — arkadaşlarınla sesli sohbet ve ekran paylaşımı" width="100%" />

# Kordon

**Arkadaş grubun için kendi sunucunda çalışan sesli sohbet, yazılı sohbet ve ekran paylaşımı.**
Hesap açmadan, reklamsız. Bir kişi sunucuyu kurar; herkes davet kodu veya bağlantısıyla katılır.

[![Sürüm](https://img.shields.io/github/v/release/karsney/kordon?style=flat-square&color=DC2626)](https://github.com/karsney/kordon/releases)
[![CI](https://github.com/karsney/kordon/actions/workflows/ci.yml/badge.svg)](https://github.com/karsney/kordon/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%20%C2%B7%20Linux%2FmacOS%20planl%C4%B1-23A55A?style=flat-square)](#platformlar)
[![Lisans](https://img.shields.io/badge/lisans-MIT-23A55A?style=flat-square)](LICENSE)
[![Teknoloji](https://img.shields.io/badge/stack-React%20%C2%B7%20TypeScript%20%C2%B7%20WebRTC%20%C2%B7%20Cloudflare-2B2D31?style=flat-square)](#mimari)

[Türkçe](README.md) · [English](README.en.md) · [Kurulum rehberi (EN)](docs/ai-kurulum.md) · [Sürümler](https://github.com/karsney/kordon/releases) · [Yol haritası](docs/ROADMAP.md)

</div>

---

Kordon, arkadaş grupları için yazılmış açık kaynak bir iletişim uygulamasıdır. Merkezi sohbet platformlarının aksine arada bir aracı yok: sunucu, senin Cloudflare hesabında çalışır; mesaj geçmişi ve üyelik senin elindedir. Ses ve görüntü doğrudan cihazlar arasında akar, sunucu yalnızca eşleşmeyi kurar ve gerekirse TURN üzerinden aktarır.

Masaüstü uygulamasıdır: Windows x64 kurulum paketi ve Ed25519/minisign ile imzalı Tauri otomatik güncellemesi hazır; Linux ve macOS yol haritasında. Windows Authenticode kod imzalama sertifikası henüz bulunmadığından ilk kurulumda SmartScreen uyarısı çıkması normaldir.

## Neden Kordon?

- **Sunucu sende.** Kanallar, mesajlar ve üyeler senin Cloudflare Workers hesabında. Kimse verini toplamıyor.
- **Kurulum tek tık.** Uygulama içindeki **Cloudflare’da Kur** hesabını bağlar, adresi doğrular ve odayı açar. Arkadaşların Cloudflare hesabı açmaz.
- **Hesap yok, davet var.** Profil cihazda kalır; varsayılan veya aynı sunucuda kısa `KRD-XXXX` kodu, kendi sunucunda (self-hosted) ise sunucu adresini de taşıyan kopyalanmış davet bağlantısı yeterlidir. İstersen odaya PIN ekle.
- **Hafif ve düşük gecikmeli.** WebRTC P2P medya, uyarlanabilir bit hızı, 1440p / kaynak çözünürlük, 60 FPS’e kadar ekran paylaşımı.

## 30 saniyede Kordon

<div align="center">
  <img src="docs/media/kurulum-demosu.gif" alt="Kordon kurulum demosu: profil, sunucu kurma, davet kodu, ses kanalı ve ekran paylaşımı" width="860" />
  <br />
  <sub>Profil → sunucu kurulumu → davet kodu → ses kanalı → ekran paylaşımı</sub>
</div>

## Özellikler

### Ses
- WebRTC ile düşük gecikmeli ses; doğrudan bağlantı kurulamazsa Cloudflare TURN yedeği.
- Bas-konuş veya sesle konuş, mikrofon/hoparlör seçimi, bireysel ses seviyesi.
- Gürültü engelleme, sağırlaştırma ve ses kanalında canlı süre.
- Ses kanalının yanında yazılı sohbet; kanaldan ayrılmadan konuş.

### Ekran paylaşımı
- 720p / 1080p / 1440p / kaynak çözünürlük; 30 veya 60 FPS.
- Uygulama veya ekran seçimi, isteğe bağlı sistem/uygulama sesi (Windows).
- HDR → SDR ton eşleme, uyarlanabilir bit hızı ve izleyiciye göre kalite.
- Tam ekran izleme, “CANLI” durumu ve izleyici sayısı.

### Sohbet
- Metin kanalları, yanıtla, düzenle/sil, dosya ekleri.
- Emoji seçici (sık kullanılanlar + arama), `@etiket`ler ve okunmamış rozetleri.
- Sunucu bazlı bildirim modu, kanal susturma, masaüstü uyarıları ve ses ipuçları.

### Sunucu ve moderasyon
- Benzersiz `KRD-XXXX` davet kodları (kendi sunucunda sunucu adresini de taşıyan davet bağlantısı) ve isteğe bağlı oda PIN’i.
- Kanal oluşturma/yeniden adlandırma, sunucu simgesi ve sürükle-bırak sıralama.
- Yetkili taşıma, ses bağlantısını kesme ve sunucudan atma.
- Kısa kopmalarda oturumu koruyan 5 saniyelik üyelik penceresi.

### Masaüstü (Windows)
- Sistem tepsisi, tek örnek ve Windows ile başlatma.
- Global bas-konuş kısayolları (oyun içi güvenli tuşlar).
- Ed25519/minisign ile imzalı otomatik güncelleme (Tauri updater).

## Ekran görüntüleri

<div align="center">
  <img src="docs/media/sesli-sohbet.png" alt="Kordon’da dört kişilik ses odası" width="860" />
</div>

| Yazılı sohbet | Ekran paylaşımı |
|:---:|:---:|
| <img src="docs/media/sohbet.png" alt="Kordon yazılı sohbet" width="420" /> | <img src="docs/media/ekran-paylasimi.png" alt="Kordon ekran paylaşımı" width="420" /> |

Ekran paylaşımındaki harita verileri © [OpenStreetMap katkıcıları](https://www.openstreetmap.org/copyright).

<details>
<summary>Tanıtım afişi (1080×1350)</summary>
<img src="docs/media/kordon-duyuru.png" alt="Kordon tanıtım afişi" width="420" />
</details>

## Hızlı başlangıç

### Davetle katıl
1. Daveti al: varsayılan veya aynı sunucuda kısa `KRD-XXXX` kodu; kendi sunucunda (self-hosted) **Daveti Kopyala** ile paylaşılan ve sunucu adresini de taşıyan davet bağlantısı.
2. Kordon’u aç → **Davetle Katıl** → kodu veya tam davet bağlantısını yapıştır.
3. İstersen oda PIN’ini gir ve **Katıl**’a bas.

### Windows’a kur
[Releases](https://github.com/karsney/kordon/releases) bölümünden `Kordon_x.y.z_x64-setup.exe` dosyasını indir, kur ve profilini oluştur. Kurulum ve uygulama içi güncelleme Windows 11 x64 üzerinde doğrulandı. Windows Authenticode sertifikası bulunmadığı için ilk kurulumda SmartScreen uyarısı çıkması normaldir; uygulama içi güncellemeler Tauri updater tarafından Ed25519/minisign ile doğrulanır.

### Kendi sunucunu kur
Gruptan **bir kişinin** kurması yeterli:

1. Kordon’da **Kendi Sunucunu Kur** → **Cloudflare’da Kur**.
2. Cloudflare hesabını seç ve dağıtımı onayla.
3. Cloudflare’ın verdiği `*.workers.dev` adresini yapıştır, **Bağlantıyı Test Et**’e bas.
4. Sunucuya bir ad ver ve **Daveti Kopyala** ile sunucu adresini de taşıyan davet bağlantısını arkadaşlarına gönder.

<details>
<summary><strong>Komut satırıyla kurulum</strong></summary>

1. Node.js kur ve ücretsiz bir [Cloudflare hesabı](https://dash.cloudflare.com/sign-up) aç.
2. Depo kökünde:
   ```bash
   cd server-worker
   npm ci
   npx wrangler login
   npx wrangler deploy
   ```
3. Çıkan `*.workers.dev` adresini Kordon’a yapıştır ve **Bağlantıyı Test Et**’e bas.
4. Sunucuyu adlandır, odayı aç ve **Daveti Kopyala** ile davet bağlantısını paylaş.

</details>

<details>
<summary><strong>Sunucu sınırları</strong></summary>

- Oda başına son **150 mesaj** tutulur.
- Ekler ayrı depolanır: oda başına **20 dosya**, dosya başına **1,5 MB**.
- Cloudflare Workers Free planı küçük arkadaş grupları için yeterlidir; yoğun kullanımda limitleri kontrol et.

</details>

## Platformlar

| Platform | Durum | Notlar |
|---|:---:|---|
| **Windows 10/11 x64** | ✅ | Uygulama seçici, sistem sesi, HDR→SDR, tepsi, imzalı güncelleme |
| **Linux** | 🚧 | Planlı; ekran yakalama katmanı Windows’a özel |
| **macOS** | 🚧 | Planlı |

Masaüstü özellikleri (uygulama seçici, sistem sesi, global kısayollar, otomatik güncelleme) tüm platformlarda hedeflenir; şu an yalnızca Windows paketi doğrulandı.

## Mimari

| Katman | Teknoloji |
|---|---|
| Arayüz | React 19 · TypeScript · Vite · Tailwind CSS v4 · Radix UI |
| Masaüstü | Tauri v2 (Rust): Windows Graphics Capture, WASAPI, HDR→SDR, updater |
| Medya | WebRTC (P2P) + Cloudflare TURN · uyarlanabilir bit hızı |
| Sunucu | Cloudflare Workers · Durable Objects · WebSocket |
| Depolama | Durable Objects (SQLite); profil ve tercihler cihazda `localStorage` |

Ayrıntılar: [mimari ağacı](docs/ARCHITECTURE_TREE.md) · [karar günlüğü](docs/DECISION_LOG.md).

## Yol haritası

- [x] Metin ve ses kanalları, davet kodları, PIN, moderasyon
- [x] Ekran paylaşımı, sistem sesi, HDR→SDR
- [x] Bildirimler, okunmamış rozetleri, emoji seçici
- [x] Windows masaüstü paketi ve imzalı otomatik güncelleme
- [ ] Linux ve macOS masaüstü paketleri
- [ ] GPU sıfır-kopya kodlama (NVENC/AMF)
- [ ] Windows kod imzalama sertifikası (SmartScreen)

Tam liste: [docs/ROADMAP.md](docs/ROADMAP.md).

## Geliştirme

```powershell
npm ci
npm --prefix server-worker ci
npm run verify
```

`npm run verify` altı kalite kapısını çalıştırır: sabit değer denetimi, arayüz denetimi, modül boyutu, TypeScript + Vite derlemesi, Worker tip kontrolü ve protokol/depolama duman testi.

Masaüstü uygulamasını geliştirme modunda açmak için `npm run tauri dev` kullanılır.

Ek testler: `npm run test:rtc`, `npm run test:unread`, `npm run test:update-state`.

## Katkı

Issue ve pull request’ler açık. Büyük değişikliklerden önce kısa bir issue açıp yaklaşımı netleştir. Güvenlik açığı bulursan herkese açık issue yerine doğrudan depo sahibine ulaş.

## Lisans ve sorumluluk

[MIT](LICENSE) · Copyright (c) 2026 Kordon Contributors

Bu yazılım MIT lisansı kapsamında "olduğu gibi" ve herhangi bir garanti olmaksızın sunulur. Kordon bağımsız bir açık kaynak projedir; Cloudflare veya diğer üçüncü parti servislerle resmi bir bağı, ortaklığı ya da sponsorluğu yoktur. Kendi sunucusunu kuran her kullanıcı, barındırdığı örnekten ve kullandığı üçüncü parti servislerin kullanım koşullarına uymaktan kendisi sorumludur.

<div align="center">
  <sub>Tanıtım afişi: <a href="docs/media/kordon-duyuru.png">1080×1350 PNG</a> · <a href="docs/media/kordon-duyuru.svg">SVG</a></sub>
</div>
