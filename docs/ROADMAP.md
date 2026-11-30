# Kordon — Yol Haritası (Roadmap)

## Faz 0 — İlk Çalışan Sürüm (Tamamlandı ✅)
- [x] Tauri v2 + NSIS `Setup.exe` (3.72 MB) ve `.msi` kurulum paketleri
- [x] Cloudflare Workers + Durable Objects + Ücretsiz TURN canlı yayını (`wss://kordon-worker.traniti57.workers.dev/ws`)
- [x] Discord Onyx/Ash arayüzü (`Tailwind v4 + Radix UI`), çerçevesiz pencere, metin + ses kanalları
- [x] CS2 güvenli Mouse 4/5 & klavye global kısayolları + Single-Instance Sistem Tepsisi
- [x] Uygulama içi Discord tarzı ekran/uygulama seçici (sıfır izleyici uyku moduyla)

## Faz 1 — Modüler Mimari, Hafıza ve Otomasyon (Tamamlandı ✅)
- [x] `AGENTS.md` anti-amnezi ve modüler ağaç kuralları
- [x] `docs/ARCHITECTURE_TREE.md`, `docs/DECISION_LOG.md`, `docs/ROADMAP.md`
- [x] `src/config/appConfig.ts` merkezi ayar kayıt defteri (sıfır hardcoding)
- [x] `npm run verify` (`scripts/verify-all.mjs`): 6 otomatik kalite kapısı + GitHub CI

## Faz 2 — Gerçek Endüstri Standardı Medya Motoru (0 TL) (Devam Ediyor 🎯)
- [x] **Event-Driven Windows Graphics Capture (WGC + Sarı Çerçevesiz Yakalama):** `windows-capture` v2.0 ile olay tabanlı düşük ek yüklü yakalama ve sıfır izleyici uyku modu (`xcap` fallback ile)
- [ ] **Tam GPU Sıfır-Kopya Kodlama (D3D11 + NVENC/AMF):** Kareleri WebView2 IPC'den tamamen çıkarıp doğrudan Rust içinde donanım kodlamalı akış
- [x] **Oyun/Uygulama Sesi Ayrıştırma (WASAPI Application Loopback):** Sadece CS2 veya seçili pencerenin sesini karşıya verme (Discord sesinin geri sekmesini önleme)
- [x] **Modüler Medya Taşıyıcı (`MediaTransport`):** Şu an P2P+TURN (0 TL) çalışırken, ileride tek satırla SFU (LiveKit) sunucusuna geçebilen temiz soyutlama
- [ ] **Arkadaş Grubu Gerçek Saha Testi:** CS2 maçında FPS, ping ve ses netliği ölçümü

## Faz 3 — Halka Açılış Hazırlığı (İleride 🚀)
- [ ] Hesap/Oturum güvenliği (kalıcı token + davet linki yetkileri + spam/rate-limit)
- [ ] Otomatik GitHub Releases güncelleme kanalını (`OWNER/kordon`) gerçek repoya bağlama
- [ ] İsteğe bağlı kendi kendine barındırılan (Self-Hosted) SFU sunucu modu
- [ ] Windows Code Signing sertifikası (SmartScreen uyarısını kaldırma)
