# Kurulum videosunu yeniden üretme

Playwright, gerçek Kordon web arayüzünü yerel sinyal sunucusuyla kaydeder. [HyperFrames](https://github.com/heygen-com/hyperframes) adımları, Türkçe altyazıyı ve ilerleme çizgisini videoya işler. FFmpeg MP4’ten animasyonlu GIF üretir.

Windows’ta Node.js 22.19+ ve Microsoft Edge ile, depo kökünde çalıştır:

```powershell
npm ci
$env:KORDON_DEMO_TOOLS = Join-Path $env:TEMP 'kordon-demo-tools'
npm install --prefix $env:KORDON_DEMO_TOOLS hyperframes@0.10.1 playwright-core@1.65.1 ffmpeg-static@5.3.0 @ffprobe-installer/win32-x64@5.1.0 gsap@3.15.0
node (Join-Path $env:KORDON_DEMO_TOOLS 'node_modules/playwright-core/cli.js') install ffmpeg
node scripts/demo/render.mjs
```

Çıktılar `docs/media/kurulum-demosu.mp4` ve `docs/media/kurulum-demosu.gif`. Kayıt klasörü terminalde yazılır. Altyazı tasarımını aynı ham kayıtla işlemek için `node scripts/demo/render.mjs <kayıt-klasörü>` çalıştır.

Kayıtta Cloudflare düğmesinin açacağı adres doğrulanır ve sunucu bağlantısı yerel örnek üzerinden gösterilir. Konuk profili davet koduyla katılır; kopyalanan davetin sunucu adresi kayıtta gösterilmez, alanda yalnızca kod görünür. Ses kanalı sayacı Kordon’un kendi sayacıdır. Ekran paylaşımında kullanılan Alsancak haritasının verileri © [OpenStreetMap katkıcıları](https://www.openstreetmap.org/copyright).
