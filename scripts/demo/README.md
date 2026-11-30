# Kurulum videolarını ve GIF dosyalarını yeniden üretme

Playwright, gerçek Kordon web arayüzünü yerel sinyal sunucusuyla kaydeder. [HyperFrames](https://github.com/heygen-com/hyperframes) bölüm rozetlerini, Kordon logosunu, yerelleştirilmiş altyazıları ve alt kırmızı ilerleme çubuğunu 30 fps H.264 MP4 videoya işler. FFmpeg ise MP4 dosyasından 960 px genişlikte animasyonlu GitHub GIF dosyası üretir.

Windows üzerinde Node.js 22.19 veya üzeri ve Microsoft Edge ile depo kökünde çalıştır:

```powershell
npm ci
$env:KORDON_DEMO_TOOLS = Join-Path $env:TEMP 'kordon-demo-tools'
npm install --prefix $env:KORDON_DEMO_TOOLS hyperframes@0.10.1 playwright-core@1.65.1 ffmpeg-static@5.3.0 @ffprobe-installer/win32-x64@5.1.0 gsap@3.15.0
node (Join-Path $env:KORDON_DEMO_TOOLS 'node_modules/playwright-core/cli.js') install ffmpeg
node scripts/demo/render.mjs --lang all
```

## Dil seçenekleri

- `node scripts/demo/render.mjs --lang all` varsayılan moddur ve hem İngilizce hem Türkçe çıktıları üretir.
- `node scripts/demo/render.mjs --lang en` yalnızca İngilizce MP4 ve GIF çıktısını üretir.
- `node scripts/demo/render.mjs --lang tr` yalnızca Türkçe MP4 ve GIF çıktısını üretir.
- Aynı ham kayıt klasörüyle altyazı tasarımını yeniden işlemek için `node scripts/demo/render.mjs --lang tr --recording <kayıt-klasörü>` çalıştır.

## Çıktılar ve kayıt notları

- GitHub GIF çıktıları `docs/media/setup-demo-en.gif` ve `docs/media/kurulum-demosu.gif` yollarına yazılır.
- Yüksek kaliteli MP4 çıktıları depo dışında tutulan `demo_videos` klasörüne `kordon-demo-en.mp4` ve `kordon-demo-tr.mp4` adlarıyla yazılır; hedef klasör `KORDON_DEMO_MP4_DIR` ile değiştirilebilir.
- Geçici kayıt dosyaları sistem geçici klasöründe işlenir ve işlem sonunda otomatik temizlenir.
- Kayıtta Cloudflare düğmesinin açacağı adres doğrulanır ve sunucu bağlantısı yerel örnek üzerinden gösterilir. Konuk profili davet koduyla katılır; kopyalanan davetin sunucu adresi gizlenir, alanda yalnızca kod görünür. Ekran paylaşımında `scripts/demo/screen-share-mock.png` örnek görüntüsü kullanılır.
