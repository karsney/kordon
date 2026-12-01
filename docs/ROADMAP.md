# Kordon: Yol Haritası

## Faz 0: İlk Çalışan Sürüm, Tamamlandı ✅
- [x] Tauri v2 + NSIS `Setup.exe`, yaklaşık 4.8 MB, ve `.msi` kurulum paketleri
- [x] Cloudflare Workers + Durable Objects + Ücretsiz TURN canlı yayını
- [x] Koyu Onyx/Ash arayüzü, çerçevesiz pencere, metin ve ses kanalları
- [x] CS2 güvenli Mouse 4/5 ve klavye global kısayolları + Single-Instance Sistem Tepsisi
- [x] Uygulama içi ekran ve uygulama seçici, sıfır izleyici uyku moduyla

## Faz 1: Modüler Mimari, Hafıza ve Otomasyon, Tamamlandı ✅
- [x] `AGENTS.md` anti-amnezi ve modüler ağaç kuralları
- [x] `docs/ARCHITECTURE_TREE.md`, `docs/DECISION_LOG.md`, `docs/ROADMAP.md`
- [x] `src/config/appConfig.ts` merkezi ayar kayıt defteri
- [x] `npm run verify`: 6 otomatik kalite kapısı + GitHub CI

## Faz 2: Donanım Medya Motoru ve Güvenlik, v1.0.0 / v1.0.1 Tamamlandı ✅
- [x] **Event-Driven Windows Graphics Capture:** `windows-capture` v2.0 ile sarı çerçevesiz, olay tabanlı yakalama ve sıfır izleyici uyku modu
- [x] **GPU H.264 Kodlama ve WebCodecs Akışı:** D3D11 NV12 dönüştürme, MediaFoundation donanım H.264 kodlayıcı ve `kordon-h264` DataChannel aktarımı
- [x] **Oyun ve Uygulama Sesi Ayrıştırma:** WASAPI Application Loopback ile yalnızca seçili uygulamanın sesini aktarma, yankı engelleme
- [x] **Modüler Medya Taşıyıcı:** P2P + TURN altyapısı üzerinde `MediaTransport` soyutlaması
- [x] **GitHub Releases Otomatik Güncelleyici:** `karsney/kordon` üzerinden imzalı güncelleme kanalı ve sürüm kontrolü
- [x] **Güvenlik Sertleştirmesi ve Sunucu Uyku Modu:** Oda ve sunucu bazlı güvenlik kontrolleri ile boşta kalan sunucularda uyku davranışı

## Faz 3: İleri Adımlar, Planlanıyor 🎯
- [ ] Çoklu izleyici gerçek saha metrikleri: grup maçlarında FPS, ping, kare kaybı ve ağ istatistiklerinin ölçümü
- [ ] İsteğe bağlı kendi kendine barındırılan SFU sunucu modu, 6 ve üzeri izleyici senaryoları için
- [ ] Windows Code Signing sertifikası ile SmartScreen uyarısının kaldırılması
