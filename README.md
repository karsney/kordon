# Kordon

[English](README.en.md) · [Kurulum rehberi](docs/ai-kurulum.md)

![Kordon — Sesli sohbet ve ekran paylaşımı](docs/media/kordon-kapak.png)

Kordon, Windows’ta arkadaş grupları için açık kaynak bir sesli sohbet, yazılı sohbet ve ekran paylaşımı uygulamasıdır. Bir kişi Cloudflare Workers üzerinde kendi sunucusunu kurar. Diğerleri davet bağlantısıyla katılır.

## İndir ve katıl

[GitHub Releases](https://github.com/karsney/kordon/releases) bölümünde bir Windows x64 sürümü yayımlanmışsa `_x64-setup.exe` dosyasını indir. Uygulamayı kur, profilini oluştur ve arkadaşından aldığın bağlantıyı **Davetle Katıl** ekranına yapıştır. Windows 11 x64 üzerinde kurulum ve uygulama içi güncelleme doğrulandı.

## Öne Çıkan Özellikler
- **Kendi sunucunu barındır:** Sunucunu Cloudflare Workers Free üzerinde kurup arkadaşlarını davet edebilirsin. Davetle gelen arkadaşların Cloudflare hesabı açmaz.
- **Tek bağlantıyla davet:** Sunucu sahibi **Davet Bağlantısını Kopyala** ile `kordon://` davetini gönderir. Arkadaşları sunucu adresini ayrı girmez.
- **İsteğe Bağlı Oda PIN Kilidi & Benzersiz Kodlar:** `InviteRegistry` ile çakışmasız `KRD-XXXX` davet kodu ve oda içi PIN koruması.
- **Ekran ve sistem sesi paylaşımı:** Windows Graphics Capture, HDR’dan SDR’a ton eşleme ve WASAPI sistem sesi yakalama.
- **Konfor:** Sunucu profil fotoğrafı, kanal yeniden adlandırma, mesaja yanıtla, emoji seçici, ses sahnesi yan sohbeti, sürüklenebilir paneller, görev çubuğu uyarısı ve Windows ile başlatma.

## Uygulamadan görüntüler

![Kordon ses odasında örnek ekran paylaşımı](docs/media/ekran-paylasimi.png)

[Yazılı sohbet ekranı](docs/media/sohbet.png) · [15 saniyelik kurulum demosu](docs/media/kurulum-demosu.gif) · [MP4 video](docs/media/kurulum-demosu.mp4)

## Kendi Sunucunu Kur
**Cloudflare’da Kur** düğmesi varsa Cloudflare’ın kurulum ekranını açın. Hesabınızı seçip kurulumu onaylayın. Cloudflare’ın verdiği adresi Kordon’da **Bağlantıyı Test Et** ile doğrulayın ve odanızı açın.

[Kordon’un sunucu kurulum ekranı](docs/media/sunucu-kurulumu.png)

<details>
<summary>Komutla kurulum</summary>

1. Node.js kurun, Kordon kaynak kodunu indirin ve ücretsiz bir [Cloudflare hesabı](https://dash.cloudflare.com/sign-up) açın.
2. Kordon kaynak kodu klasöründe terminal açıp şu komutları çalıştırın.
   ```bash
   cd server-worker
   npm ci
   npx wrangler login
   npx wrangler deploy
   ```
3. Kordon’da **Kendi Sunucunu Kur** ekranına çıkan `*.workers.dev` adresini yapıştırın ve **Bağlantıyı Test Et**’e basın.
4. Sunucunuza bir ad verin. Sunucu menüsünden **Davet Bağlantısını Kopyala**’yı seçip arkadaşınıza gönderin. Arkadaşınız bağlantıyı **Davetle Katıl** ekranına yapıştırabilir.

</details>

## Yerel Geliştirme ve Doğrulama

Masaüstü uygulamasının Windows entegrasyonu, ekran yakalama ve sistem sesi Rust tarafında çalışır. React ve TypeScript arayüzü WebView2’de çalışır ve WebRTC bağlantısını yönetir. Ayrı Cloudflare Worker, oda ve davet işlemlerini TypeScript ile yürütür.

```powershell
npm ci
npm --prefix server-worker ci
npm run verify
```

## Güncellemeler (GitHub Releases)
GitHub Actions, sürümle eşleşen bir `vX.Y.Z` etiketi gönderildiğinde Windows kurulum dosyalarını ve paket imzasını içeren güncelleme manifestini taslak olarak hazırlar. GitHub için üretilen paket, yayımlanan kararlı sürümleri aynı deponun Releases bölümünden denetler. Kullanıcı ilk kurulumdan sonra yeni sürümleri uygulama içinden yükleyebilir.

Yayın için depoda Tauri güncelleyici açık anahtarıyla eşleşen `TAURI_SIGNING_PRIVATE_KEY` Actions sırrı gerekir. Anahtar parolalıysa `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` da tanımlanır. Taslak yayın, paketler ve `latest.json` kontrol edildikten sonra yayımlanır.

## Lisans
[MIT](./LICENSE)
