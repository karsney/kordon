# Kordon

Düşük gecikmeli, hafif (~50–75 MB RAM) açık kaynak sesli iletişim ve ekran paylaşımı masaüstü uygulaması (**Tauri v2 + WebRTC + Cloudflare Workers BYOS**).

## Öne Çıkan Özellikler
- **BYOS (Bring Your Own Server):** Herkes 2 dakikada kendi ücretsiz Cloudflare Workers Free (0 TL) sunucusunu kurabilir; merkezi sunucu, üyelik veya telemetri yoktur.
- **Tek Link Davet (`kordon://`):** Sunucu sahibi `Daveti Kopyala` dediğinde `kordon://<sunucu>/<kod>` tek linki panoya alınır; arkadaşlarının adres ayarlaması gerekmez.
- **İsteğe Bağlı Oda PIN Kilidi & Benzersiz Kodlar:** `InviteRegistry` ile çakışmasız `KRD-XXXX` davet kodu ve oda içi PIN koruması.
- **Düşük Bellek & Yüksek Performans:** Windows Graphics Capture (WGC) + HDR→SDR tonemapping + WASAPI loopback sistem sesi + Opus RED / adaptif bit hızı.
- **Konfor:** Sunucu profil fotoğrafı, kanal yeniden adlandırma, mesaja yanıtla, emoji seçici, ses sahnesi yan sohbeti, sürüklenebilir paneller, görev çubuğu uyarısı ve Windows ile başlatma.

## Kendi Sunucunu Kur (2 Dakika · Ücretsiz)
1. Ücretsiz bir [Cloudflare](https://dash.cloudflare.com/sign-up) hesabı açın (Workers Free planında kart gerekmez).
2. Sinyalleşme sunucusunu dağıtın:
   ```bash
   cd server-worker
   npm install
   npx wrangler deploy
   ```
3. Kordon masaüstü uygulamasını açın → **Kendi Sunucunu 2 Dakikada Kur** üzerinden çıkan `*.workers.dev` adresini yapıştırın.
4. Oluşturduğunuz odanın davet linkini (`kordon://...`) arkadaşlarınıza gönderin.

## Yerel Geliştirme ve Doğrulama
```bash
npm install
npm run verify      # 6/6 mimari, typecheck, build ve backend smoke testleri
```

## Güncellemeler (GitHub Releases)
GitHub Actions, sürümle eşleşen bir `vX.Y.Z` etiketi gönderildiğinde Windows kurulum dosyalarını ve paket imzasını içeren güncelleme manifestini taslak olarak hazırlar. GitHub için üretilen paket, yayımlanan kararlı sürümleri aynı deponun Releases bölümünden denetler. Kullanıcı ilk kurulumdan sonra yeni sürümleri uygulama içinden yükleyebilir.

Yayın için depoda Tauri güncelleyici açık anahtarıyla eşleşen `TAURI_SIGNING_PRIVATE_KEY` Actions sırrı gerekir. Anahtar parolalıysa `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` da tanımlanır. Taslak yayın, paketler ve `latest.json` kontrol edildikten sonra yayımlanır.

## Lisans
[MIT](./LICENSE)
