# Kordon — Mimari Ağacı (Kökler ve Dallar)

Bu dosya, kod yazmayı bilmeyen birinin bile **"Hangi özellik nerede duruyor, bir hata çıkarsa nereye bakılmalı?"** sorusunu 10 saniyede görebilmesi için hazırlanmıştır.

```text
kordon/
├── AGENTS.md                        <-- Yapay zekâ kuralları (otomatik yüklenir, hafıza kaybını önler)
├── .agents/skills/                  <-- obra/superpowers mühendislik becerileri (15 skill)
├── docs/                            <-- Canlı proje hafızası
│   ├── ARCHITECTURE_TREE.md         <-- Bu dosya (kök-dal haritası)
│   ├── DECISION_LOG.md              <-- Alınan mühendislik kararları ve sebepleri (ADR)
│   └── ROADMAP.md                   <-- Faz 0, Faz 1, Faz 2, Faz 3 yol haritası
│
├── server-worker/shared/            <-- İstemci + Worker + dev sunucusu ortak sözleşmesi
│   ├── pin.js                       <-- 4 haneli yeni PIN ve eski PIN eşleştirme kuralları
│   └── membershipGrace.js           <-- Kısa kopma / gerçek çıkış ayrımı (5 sn üyelik penceresi)
│
├── src/config/                      <-- KÖK: Tüm sabit ayarlar (URL, kalite profilleri, limitler)
│   └── appConfig.ts                 <-- Tek kaynak (hardcoded değer yasak!)
│
├── src/types/                       <-- KÖK: İstemci <-> Sunucu mesaj sözleşmesi
│   ├── protocol.ts
│   └── mediaTransport.ts            <-- Modüler P2P / SFU medya taşıyıcı arayüzü
│
├── src/lib/                         <-- DALLAR (Motorlar - Arayüzden bağımsız)
│   ├── storage.ts                   <-- Profil, sunucu listesi, kullanıcı ses seviyeleri (localStorage)
│   ├── signalingClient.ts           <-- Otomatik bağlanan WebSocket + ICE/TURN istemcisi
│   ├── signalingLiveness.ts         <-- Ping/pong, gecikmiş ölçüm ve kopma kararı (saf)
│   ├── rtcEngine.ts                 <-- WebRTC oturum ve yayın yöneticisi
│   ├── rtcNegotiation.ts            <-- SDP, bitrate ve WebRTC sinyal uzlaşma yardımcıları
│   ├── peerAudioPlayback.ts         <-- Karşı taraf sesi (%0-200 Gain, ses çıkış cihazı, konuşma ölçeri)
│   ├── localMicPipeline.ts          <-- Mikrofon yakalama, VAD eşiği ve PTT kapısı
│   ├── nativeCaptureBridge.ts       <-- Rust yerel kare akışı <-> WebRTC video köprüsü
│   ├── pin.ts                       <-- Paylaşılan PIN doğrulama sözleşmesinin istemci girişi
│   ├── soundEngine.ts               <-- TS3 tarzı ses efektleri (sıfır harici dosya)
│   └── imageCompressor.ts           <-- Ctrl+V görselleri <=100KB WebP sıkıştırma
│
├── src/hooks/                       <-- DALLAR (Uygulama Yaşam Döngüsü)
│   ├── useKordonSession.ts          <-- Oda, kanal, ses ve yayın durum yönetimi
│   ├── useTypingIndicators.ts       <-- Yazıyor (...) göstergesi zamanlayıcısı
│   ├── useMicTest.ts                <-- Ayarlarda canlı mikrofon geri-dinleme testi
│   ├── useReactionPickerAnchor.ts   <-- Tepki popover'ının mesaj/kanal anchor yaşam döngüsü
│   ├── useChannelDeleteFlow.ts      <-- Kanal silme onayı, PIN gönderimi ve hata durumu
│   ├── useChannelPinPrompt.ts       <-- Sidebar + yan sohbet ortak kanal PIN kapısı
│   └── useTauriEvents.ts            <-- Rust kısayolları ve Sistem Tepsisi olay dinleyicisi
│
├── src/components/ui/               <-- DALLAR (Radix UI + Tailwind v4 temel parçaları)
│   └── dialog, slider, switch, select, tabs, tooltip, popover
│
├── src/components/chat/             <-- ORTAK SOHBET (ana metin + ses yan paneli)
│   ├── ChatPane.tsx                 <-- Kanal bağlı tek sohbet düzeni
│   ├── ChatMessageList.tsx          <-- Mesaj listesi, eylemler, tepki/yanıt/düzenle/sil
│   └── ChatComposer.tsx             <-- Composer, emoji, @öneri, ek, yanıt çubuğu
│
├── src/components/                  <-- YAPRAKLAR (Discord Onyx/Ash Ekranları)
│   ├── Titlebar.tsx                 <-- Çerçevesiz Windows üst çubuğu
│   ├── WelcomeScreen.tsx            <-- İlk açılış profil + sunucu kur/katıl ekranı
│   ├── ServerRail.tsx               <-- En sol sunucu ikon şeridi
│   ├── ChannelSidebar.tsx           <-- Metin (#) & Ses (🔊) kanalları + ses bağlı çubuğu
│   ├── ChannelMemberItem.tsx        <-- Ses kanalındaki üye satırı + tıklanabilir profil kartı
│   ├── MemberListSidebar.tsx        <-- Sağ panel çevrimiçi üye listesi
│   ├── UserProfilePopover.tsx       <-- Ortak Discord tarzı tıklanabilir profil kartı
│   ├── TextChannelView.tsx          <-- Ana metin sohbeti başlığı + ortak ChatPane
│   ├── VoiceStageView.tsx           <-- Ses odası kartları + yayın izleme sahnesi
│   ├── VoiceSideChat.tsx            <-- Ses sahnesi yan sohbeti; aynı ChatPane + kanal seçici
│   ├── DeleteChannelDialog.tsx      <-- Ortak kanal silme uyarısı + PIN doğrulama
│   ├── UpdateBanner.tsx             <-- İmzalı otomatik güncelleme bildirimi
│   ├── ScreenShareModal.tsx         <-- Uygulamalar / Ekranlar + çözünürlük/FPS seçici
│   └── SettingsModal.tsx            <-- Tam ekran kullanıcı ayarları
│
├── src-tauri/src/                   <-- KÖK: Yerel Windows (Rust) Çekirdeği
│   ├── lib.rs                       <-- Single-Instance kilidi, Sistem Tepsisi, pencere yönetimi
│   ├── webview_setup.rs             <-- WebView2 yerel kilitleme (sağ tık kapalı, oto mikrofon izni)
│   ├── hotkeys.rs                   <-- CS2/Faceit güvenli global kısayollar (Mouse4/5 + klavye)
│   ├── capture.rs                   <-- Ekran/pencere listeleme (xcap) ve yakalama kontrolcüsü
│   ├── wgc_capture.rs               <-- Event-driven Windows Graphics Capture (sarı çerçevesiz)
│   └── audio_capture.rs             <-- WASAPI PID bazlı oyun sesi yakalama (echo-free)
│
├── server-worker/                   <-- KÖK: 0 TL 7/24 Cloudflare Sunucusu
│   └── src/index.ts                 <-- RoomHub & InviteRegistry Durable Objects + Free TURN
│
├── server-dev/                      <-- Yerel Test Sunucusu & Duman Testi
│   ├── dev-server.mjs
│   ├── pin-test.mjs                 <-- 4 haneli yeni PIN / eski PIN birim testleri
│   └── smoke-test.mjs
│
└── scripts/                         <-- Otomasyon ve Derleme
    ├── verify-all.mjs               <-- 6 aşamalı otomatik denetim kapısı (`npm run verify`)
    └── build-desktop.bat            <-- Portable MSVC ile Setup.exe / .msi derleyici
```

## Sorun Çıkarsa Nereye Bakılır?
* **Bağlantı / Oda / Davet Kodu:** `server-worker/src/index.ts` ve `src/lib/signalingClient.ts`
* **Mikrofon / Ses Kalitesi / Karşı Tarafın Sesi (%0-200):** `src/lib/rtcEngine.ts`
* **CS2 Bas-Konuş / Mouse 4-5:** `src-tauri/src/hotkeys.rs`
* **Ekran Paylaşımı / FPS / Yakalama:** `src-tauri/src/capture.rs` ve `src/components/ScreenShareModal.tsx`
* **Çarpıya Basınca Tepsiye İnme / Tek Pencere:** `src-tauri/src/lib.rs`
* **Sunucu Adresi / Kalite Limitleri / Renkler:** `src/config/appConfig.ts`
* **Sunucu ve Kanal PIN Kuralları:** `server-worker/shared/pin.js` (istemci, Worker ve dev sunucusu aynı dosyayı kullanır)
