<div align="center">

<img src="docs/media/kordon-kapak.png" alt="Kordon sesli sohbet ve ekran paylaşımı" width="100%" />

# Kordon

Kordon, arkadaş grupları için sesli sohbet, kamera yayını, yazılı kanallar ve ekran paylaşımı sunan hafif bir Windows masaüstü uygulamasıdır. Gruptan bir kişi sunucuyu kendi Cloudflare hesabında barındırır. Diğer herkes Kordon'u indirir ve hesap açmadan davet bağlantısıyla katılır.

[![CI](https://github.com/karsney/kordon/actions/workflows/ci.yml/badge.svg)](https://github.com/karsney/kordon/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-23A55A?style=flat-square)](https://github.com/karsney/kordon/releases/latest)
[![Lisans](https://img.shields.io/badge/lisans-MIT-23A55A?style=flat-square)](LICENSE)

[**Web Sitesi**](https://kordon.karzni.com/tr/) · [**Tanıtım Videosu**](https://kordon.karzni.com/tr/#showcase) · [**Windows için İndir**](https://github.com/karsney/kordon/releases/latest) · [**Kendi sunucunu kur**](#kendi-sunucunu-kur) · [English](README.md) / [Türkçe](README.tr.md) · [Katkı Rehberi](CONTRIBUTING.md)

</div>

## Neden Kordon?

- **Ücretsiz plan dostu.** Küçük gruplar Cloudflare'ın ücretsiz planıyla başlayabilir. Kullanım sınırları ve isteğe bağlı TURN medya aktarımı maliyetleri sunucuyu barındıran kişinin Cloudflare hesabına bağlıdır.
- **Hafif masaüstü uygulaması ve doğrudan medya.** Windows x64 kurucusu yaklaşık 4,8 MB boyutundadır. Ses ve canlı kamera görüntüsü düşük gecikmeli eşler arası WebRTC üzerinden çalışır; donanım hızlandırmalı ekran paylaşımı GPU, ağ ve izleyici sayısına bağlı olarak 1440p ve 60 FPS hedefler, stereo sistem sesi ve daha akıcı canlı video sunar.
- **Arkadaş grupları için tasarlandı.** Çoklu sunucu desteği, isteğe bağlı oda PIN kodu, `Ctrl + K` hızlı geçiş, yerel profil yedekleme ve geri yükleme, sahiplik devri, sahipler ve yöneticiler için atılan üyelere yeniden katılma onayı, uygulama genelinde tutarlı işlem onayları ve otomatik İngilizce ve Türkçe dil desteği içerir.
- **Açık kaynak.** İnceleyip düzenleyebileceğin ve kendi hesabında barındırabileceğin MIT lisanslı istemci ve Worker sunucu kodu.

## Ekran Görüntüleri

> **[26 saniyelik 2K tanıtım videosunu izle (kordon.karzni.com/tr)](https://kordon.karzni.com/tr/#showcase)**

<div align="center">
  <img src="docs/media/sesli-sohbet.png" alt="Kordon ses kanalı" width="860" />
  <p><em>Bağlı arkadaşları, konuşma göstergelerini ve hızlı ses denetimlerini gösteren ses kanalı sahnesi.</em></p>
</div>

| Yazılı sohbet | Ekran paylaşımı |
|:---:|:---:|
| <img src="docs/media/sohbet.png" alt="Kordon yazılı sohbet" width="420" /> | <img src="docs/media/ekran-paylasimi.png" alt="Kordon ekran paylaşımı" width="420" /> |
| *Mesaj geçmişi, dosya ekleri, yanıtlar ve üye listesiyle yazılı sohbet kanalı.* | *Ses ve kalite önayarlarıyla pencere veya monitör seçimi sunan donanım hızlandırmalı ekran paylaşımı.* |

## Hızlı Başlangıç

### Windows kurulumu

Resmi [GitHub Releases](https://github.com/karsney/kordon/releases/latest) sayfasından `_x64-setup.exe` kurucusunu indir; istersen dosya bütünlüğünü `SHA256SUMS.txt` ile doğrulayabilirsin. `.sig` ve `latest.json` uzantılı dosyalar yalnızca uygulama içi otomatik güncelleyici tarafından kullanılır. Kurucu henüz Authenticode sertifikasıyla imzalanmadığı için ilk açılışta Windows SmartScreen tanınmayan yayıncı uyarısı gösterebilir.

### Bir sunucuya katıl

1. Kordon'u aç ve bir görünen ad belirle.
2. **Davetle Katıl** ekranını açıp ilk katılımda sunucu sahibinin paylaştığı **tam davet bağlantısını** yapıştır. Kısa `KRD-XXXX` kodu, Kordon aynı sunucuya zaten bağlıyken çalışır.
3. Sunucu sahibi belirlediyse oda PIN kodunu gir; içeri girdikten sonra oda, kanal ve sunucular arasında `Ctrl + K` ile hızlıca geçiş yapabilirsin.

### Kendi sunucunu kur

Gruptan yalnızca bir kişinin sunucu kurması yeterlidir:

1. Kordon'da **Kendi Sunucunu Kur** penceresini açıp **Cloudflare Anahtarı Al** düğmesine tıkla.
2. Cloudflare'e giriş yapıp **Create Token** düğmesine tıkla, **Edit Cloudflare Workers** şablonunu seç ve **Token name** alanına bir ad yaz.
3. **Continue to summary** düğmesine bas. **Edit Zone policy** alanında **All zones** seçip tekrar **Continue to summary** düğmesine tıkla, ardından **Edit Account policy** alanında **All accounts** seçip **Continue to summary** ve **Create Token** adımlarını tamamla.
4. Anahtarı Kordon'a yapıştırıp **Sunucuyu Otomatik Kur** düğmesine bas. Kordon sunucunu doğrudan Cloudflare hesabına kurar ve bağlantıyı hazırlar.
5. Sunucuna ad ver, oluştur ve **Daveti Kopyala** ile aldığın davet bağlantısını arkadaşlarınla paylaş.

Halihazırda çalışan bir Worker sunucun varsa **Mevcut Sunucu** sekmesine geçip `*.workers.dev` adresini doğrulayarak bağlanabilirsin. Sorun giderme ve elle kurulum ayrıntıları için [İngilizce kurulum rehberi](docs/ai-kurulum.md) sayfasına bakabilirsin.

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
3. Çıkan `*.workers.dev` adresini Kordon'da **Mevcut Sunucu** sekmesine yapıştır, bağlantıyı test et ve oda davetini paylaş.

</details>

### Cloudflare sunucunu güncelleme

Masaüstü uygulamasının otomatik güncellemeleri Cloudflare Worker sunucunu kendiliğinden güncellemez. Mevcut sunucunu yeni sürüme taşımak için Kordon'da **Kendi Sunucunu Kur** altındaki **Otomatik Kurulum** akışını bir Cloudflare anahtarıyla yeniden çalıştırabilir veya güncel kodu çekip `server-worker` klasöründen yeniden dağıtabilirsin:

```bash
git pull
cd server-worker
npx wrangler deploy
```

## Verilerin nerede duruyor?

- **Yerel profil ve yedekler:** Profil ayarların cihazında yerel olarak saklanır; görünen adın, avatarın ve sunucuya özel oturum anahtarın ise bağlandığın sunuculara gönderilir. `.kordon` yedek dosyaları oturum kimlik bilgilerini ve kayıtlı davetlerini içeren şifresiz JSON dosyalarıdır; bu nedenle asla herkese açık paylaşma.
- **Mesajlar ve dosya ekleri:** Yazılı mesajlar ve yüklenen dosyalar sunucuyu barındıran kişinin Cloudflare Worker oda depolamasında tutulur ve sunucu sahibine karşı uçtan uca şifreli değildir. Her odada en güncel 150 mesaj ve 20 dosya yüklemesi saklanır.
- **Ses ve ekran paylaşımı:** Medya mümkün olduğunda doğrudan eşler arası WebRTC üzerinden akar; yalnızca sunucu sahibinin sunucusunda yapılandırılmışsa TURN aktarımına geçer. Eşler arası bağlantı kurulumu sırasında ağ adreslerini bulmak için herkese açık Cloudflare ve Google STUN sunucuları kullanılabilir; ses ve görüntü medyası Google üzerinden geçmez.
- **Uygulama güncellemeleri:** Otomatik güncelleme denetimleri yalnızca GitHub Releases uç noktasını sorgular.
- **Üçüncü taraf adları:** Etkinlik durumunda gösterilen oyun adları ilgili sahiplerine aittir.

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

Dakikalar içinde yeni bir arayüz dili eklemek, özellik veya PR katkısında bulunmak ya da Kordon'u kendi sunucun için geliştirmek istersen modüler dil yapısını ve yerel doğrulama kapılarını anlatan [CONTRIBUTING.md](CONTRIBUTING.md) rehberine, topluluk ilkeleri için [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) dosyasına ve özel güvenlik bildirimleri için [SECURITY.md](SECURITY.md) politikasına göz at.

## Lisans ve Sorumluluk

[MIT](LICENSE) kapsamında herhangi bir garanti olmaksızın `"OLDUĞU GİBİ"` sunulur. Kordon bağımsız bir açık kaynak projedir; Cloudflare ile resmi bir bağı veya sponsorluğu yoktur. Kendi sunucusunu barındıran kullanıcılar kendi örneklerini Cloudflare hizmet şartları kapsamında işletir.
