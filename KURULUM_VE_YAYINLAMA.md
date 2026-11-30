# Kordon — Kurulum, 0 TL Bulut Yayını ve Otomatik Güncelleme Rehberi

## 1. Arkadaşlarına Kurulum Dosyasını Gönderme
- Derlenen kurulum sihirbazı şuradadır:
  - `src-tauri/target/release/bundle/nsis/Kordon_0.1.0_x64-setup.exe` *(Önerilen: Next -> Next -> Kur sihirbazı, Türkçe/İngilizce, Masaüstü & Başlat Menüsü kısayolu)*
  - `src-tauri/target/release/bundle/msi/Kordon_0.1.0_x64_en-US.msi`
- İlk kez açıldığında arkadaşlarından sadece **Takma Ad (Nickname)** ister.
- Pencerenin **X** kapatma tuşuna basıldığında uygulama kapanmaz; sağ alt **Sistem Tepsisi'ne (Tray)** iner ve arayüz çizimini durdurup `0% GPU / ~0% CPU` uyku moduna geçer.

---

## 2. 7/24 Açık PC Olmadan 0 TL Bulut Sunucusu (Cloudflare Workers)
`server-worker/` klasörü **Cloudflare Workers + Durable Objects** ücretsiz katmanında 7/24 çalışır, İstanbul kenar sunucularından düşük pingle bağlanır ve port 443 HTTPS/WSS kullandığı için GoodbyeDPI gerektirmez.

1. Ücretsiz bir Cloudflare hesabı aç (kart istemez).
2. Terminalde `server-worker/` klasörüne girip dağıt:
   ```powershell
   cd server-worker
   npm install
   npx wrangler login
   npx wrangler deploy
   ```
3. Çıktıdaki `https://kordon-worker.<kullanici-adin>.workers.dev` adresini al ve Kordon içinde **Ayarlar -> Sinyal Sunucusu** alanına `wss://kordon-worker.<kullanici-adin>.workers.dev/ws` olarak yapıştır.
4. *(İsteğe bağlı — CGNAT arkasındaki arkadaşlar için ücretsiz 1 TB/ay Cloudflare TURN)*:
   Cloudflare Dashboard -> **Calls -> TURN Keys** bölümünden ücretsiz bir TURN Token ID + API Token oluşturup şu komutlarla ekle:
   ```powershell
   npx wrangler secret put CF_TURN_TOKEN_ID
   npx wrangler secret put CF_TURN_API_TOKEN
   ```

---

## 3. GitHub Releases ile Otomatik Güncelleme
- İmza anahtarı `~/.tauri/kordon.key` konumunda oluşturulur (`.pub` anahtarı `src-tauri/tauri.conf.json` içindedir).
- `src-tauri/tauri.conf.json` içindeki `OWNER/kordon` adresini kendi GitHub kullanıcı/repo adınla değiştir.
- GitHub Repo -> **Settings -> Secrets and variables -> Actions** altına:
  - Secret: `TAURI_SIGNING_PRIVATE_KEY` (`~/.tauri/kordon.key` içeriği)
  - Variable: `KORDON_SERVER_URL` (`wss://kordon-worker.<kullanici>.workers.dev/ws`)
- Yeni sürüm yayınlamak için sadece `git tag v0.1.1 && git push origin v0.1.1` çalıştırman yeterlidir; arkadaşların **Ayarlar -> Güncellemeleri Denetle** veya açılışta otomatik güncellenir.
