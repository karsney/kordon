import type { ChangelogRelease } from './subpages';

export const EN_CHANGELOG_RELEASES: ChangelogRelease[] = [
      {
        version: '1.7.3',
        date: '2026-12-29',
        summary: 'Added drag-and-drop queue reordering to the full-screen Music view.',
        highlights: [
          'Added drag-and-drop queue reordering to the full-screen Music view with a grab handle, green drop indicator bar, and smooth edge auto-scrolling.',
        ],
      },
      {
        version: '1.7.2',
        date: '2026-12-28',
        summary: 'Deep voice reliability overhaul for late-joining and fast leave-rejoin silence issues.',
        highlights: [
          'Fixed silent and one-way voice when joining an active channel late or quickly leaving and rejoining.',
          'Added a persistent bidirectional audio channel up front so slow microphone or noise suppression startup never leaves negotiations receive-only.',
          'Hardened per-peer session checks, isolated microphone updates, and enforced strict same-channel signaling on the server so old connections can never break new ones.',
          'Added a background voice health watchdog that automatically resumes paused playback and recovers missing audio output nodes even while playing fullscreen games.',
        ],
      },
      {
        version: '1.7.1',
        date: '2026-12-24',
        summary: 'Fixed shared voice-channel music playing locally when joining an empty voice room.',
        highlights: [
          'Fixed shared voice-channel music playing locally instead of broadcasting to everyone in the channel when joining an empty voice room.',
          'Ensured opening the voice channel music panel or using the sidebar Music controls always targets shared room playback.',
          'Updated the voice stage Music button indicator to reflect shared room playback state accurately.',
        ],
      },
      {
        version: '1.7.0',
        date: '2026-12-24',
        summary: 'Full-screen Music view, solo playback alongside voice, Liked Songs, and personal playlists.',
        highlights: [
          'Added a full-screen Music view from the left rail with a library sidebar, wide queue and playlist views, and a full-width bottom player bar.',
          'Added solo playback outside voice channels and while talking in a voice channel, with a Personal and Room toggle when in voice.',
          'Added private Liked Songs and custom personal playlists stored locally, with inline creation, Undo on delete, and queue-preserving Play Now.',
          'Refined Music icons, alignment, popover placement, and notification offsets above the bottom player and volume bars.',
        ],
      },
      {
        version: '1.6.7',
        date: '2026-12-24',
        summary: 'End-of-track stall fix across YouTube, SoundCloud, and direct audio players.',
        highlights: [
          'Fixed tracks stalling near the end without advancing to the next song by adding a duration-based end watchdog.',
          'Replaced the one-shot end lock with a 4-second retry cooldown so missed or delayed end events automatically retry.',
          'Clamped drift-correction seeks below the final second of each track so sync adjustments never push players past the end.',
        ],
      },
      {
        version: '1.6.6',
        date: '2026-12-24',
        summary: 'Clock-synced music playback fix, queue and playlist shuffle, and Start Radio similar tracks.',
        highlights: [
          'Fixed music looping back to the start after 1 second by syncing playback timers to the server clock, skipping drift seeks while buffering or starting up, raising the drift threshold to 4 seconds, and adding a 5-second seek cooldown.',
          'Added queue shuffling inside Up Next and a Shuffle Play button on saved playlists.',
          'Added Start Radio on the Now Playing bar and sidebar Music card to discover and queue up to 25 similar tracks.',
        ],
      },
      {
        version: '1.6.5',
        date: '2026-12-24',
        summary: 'Sidebar Music profile card, optically centered note icon, global right-click paste menu, and 1% scroll-wheel sliders.',
        highlights: [
          'Clicking the Music row under a voice channel now opens a profile-style control card with track artwork, quick playback buttons, personal music volume, and a link to the full panel.',
          'Optically centered the Music note icon inside the voice control bar and sidebar badge.',
          'Added a global right-click Cut, Copy, Paste, and Select All menu across all text inputs and textareas.',
          'Upgraded volume sliders everywhere to 1% precision with mouse-wheel adjustment and single-click focus.',
        ],
      },
      {
        version: '1.6.4',
        date: '2026-12-24',
        summary: 'Background gaming optimizations, broader voice audio reliability, and smooth queue drag scroll.',
        highlights: [
          'Reduced background CPU and GPU load during fullscreen games with adaptive hotkey polling, non-blocking game detection, paused unfocused timers, and skipped idle connection stats.',
          'Improved voice audio reliability across any room size and background joins by resuming peer playback when connections recover and keeping shared audio contexts active.',
          'Smoothed Shared Music queue auto-scrolling during drag-and-drop with proportional speed and a clearer green drop indicator bar.',
        ],
      },
      {
        version: '1.6.3',
        date: '2026-12-24',
        summary: 'Voice late-joiner fix, zero-lag Shared Music, universal saved playlists, and UI polish.',
        highlights: [
          'Fixed one-way or missing voice audio when joining active multi-person voice channels by serializing negotiation per peer and avoiding simultaneous offer collisions.',
          'Eliminated background lag during music playback by updating only the drawer progress bar and lazy-loading track thumbnails.',
          'Made saved playlists universal so YouTube playlists, SoundCloud links, and direct HTTPS audio streams can all be saved and played.',
          'Added track thumbnails and artist names in expanded playlists with explicit Add to queue, Play next, and Play now buttons.',
          'Added drag auto-scroll in the music queue, a clickable Music row under active voice channels, standardized toast feedback, and animated chevrons.',
        ],
      },
      {
        version: '1.6.2',
        date: '2026-12-24',
        summary: 'Full YouTube playlists, played history, drag-and-drop queue, and saved server playlists.',
        highlights: [
          'Loaded full YouTube playlists up to 100 tracks with automatic RSS fallback instead of the previous 15-song cap.',
          'Added a collapsible Played history above Now Playing so finished and skipped tracks stay dimmed and can be clicked to replay.',
          'Added click-to-jump playback across the queue and history, Play Next promotion, and drag-and-drop queue reordering.',
          'Added a shared Playlists tab to save up to 10 YouTube playlists per server, browse tracks, play all, add to queue, copy links, or delete your own lists.',
          'Updated the Music button in the voice control bar to match camera and screen share styling without a corner badge.',
        ],
      },
      {
        version: '1.6.1',
        date: '2026-12-24',
        summary: 'Playlist link loading fix and Shared Music layout polish.',
        highlights: [
          'Fixed YouTube and YouTube Music playlist links failing to load by converting WebSocket server addresses to HTTPS before fetching playlist tracks.',
          'Shortened the link placeholder and empty-state hint, removed the extra caption under the volume slider, and aligned the Add button cleanly.',
        ],
      },
      {
        version: '1.6.0',
        date: '2026-12-23',
        summary: 'Synchronized shared voice room music player and playlist queue.',
        highlights: [
          'Added a Shared Music panel inside voice channels so everyone in the room listens in sync with shared play, pause, seek, and skip controls.',
          'Supports YouTube videos, YouTube playlists, SoundCloud tracks, and direct HTTPS audio links, with an aligned Live badge for continuous streams.',
          'Each listener controls their own music volume independently, and queues clear automatically when the voice channel becomes empty.',
        ],
      },
      {
        version: '1.5.4',
        date: '2026-12-14',
        summary: 'Interactive message reaction details popover.',
        highlights: [
          'Clicking a message reaction opens a tabbed popover showing who reacted, including offline members.',
          'Click your own row inside the popover to remove your reaction or add a missing reaction with one click.',
          'Hovering over a reaction pill continues to display a quick tooltip of member names.',
        ],
      },
      {
        version: '1.5.3',
        date: '2026-12-14',
        summary: 'Chat message spacing fix.',
        highlights: [
          'Fixed excessive vertical gaps between consecutive grouped messages when 12 hour timestamps wrapped across two lines.',
        ],
      },
      {
        version: '1.5.2',
        date: '2026-12-14',
        summary: 'Background gaming efficiency and moderation refinements.',
        highlights: [
          'Reduced background CPU and memory activity when playing games without interrupting active voice or screen streams.',
          'Fixed automatic scrolling to the newest message at the 150 message channel history limit.',
          'Server owners can delete PIN protected channels without typing the channel PIN, with toast confirmations across key actions.',
        ],
      },
      {
        version: '1.5.1',
        date: '2026-12-11',
        summary: 'Voice channel switching reliability fix.',
        highlights: [
          'Fixed one way or missing audio when switching directly between voice channels by sending channel membership before peer negotiation.',
          'Deduplicated concurrent microphone initialization requests.',
        ],
      },
      {
        version: '1.5.0',
        date: '2026-12-11',
        summary: 'Direct messages, stream zoom, and wireless headset recovery.',
        highlights: [
          'Added private two participant direct messages inside each server with Cloudflare free tier safeguards.',
          'Added cursor centered 1x to 4x screen share zoom and pan controls.',
          'Added automatic microphone and audio recovery after wireless headset disconnects.',
        ],
      },
      {
        version: '1.4.0',
        date: '2026-12-06',
        summary: 'Live camera sharing and hybrid laptop GPU fixes.',
        highlights: [
          'Added peer to peer live camera sharing with optional capture card stereo audio and mirror toggle.',
          'Fixed black screen issues on hybrid laptop GPUs by improving H.264 stream initialization and fallback handling.',
          'Updated Windows setup installer icons and live release detection on the website.',
        ],
      },
      {
        version: '1.3.1',
        date: '2026-12-02',
        summary: 'GPU accelerated HDR to SDR tone mapping.',
        highlights: [
          'Added hardware accelerated D3D11 ACES tone mapping so HDR monitors share accurate colors for SDR viewers.',
        ],
      },
      {
        version: '1.1.0',
        date: '2026-12-02',
        summary: 'One click in app Cloudflare server deployment.',
        highlights: [
          'Introduced built in automatic server setup requiring only a Cloudflare API token without GitHub forks or terminal commands.',
        ],
      },
      {
        version: '1.0.0',
        date: '2026-12-01',
        summary: 'First public open source release.',
        highlights: [
          'Published Kordon under the MIT license with peer to peer voice, 1440p 60 FPS screen sharing, invite links, and built in auto updates.',
        ],
      },
    ];

export const TR_CHANGELOG_RELEASES: ChangelogRelease[] = [
      {
        version: '1.7.3',
        date: '2026-12-29',
        summary: 'Tam ekran Müzik görünümüne sürükle bırak sıra düzenleme eklendi.',
        highlights: [
          'Tam ekran Müzik ekranındaki sıraya tutma simgesi, yeşil hedef çizgisi ve yumuşak kenar kaydırmasıyla sürükle bırak sıralama eklendi.',
        ],
      },
      {
        version: '1.7.2',
        date: '2026-12-28',
        summary: 'Sonradan katılımda ve gir çık sırasında oluşan sessiz veya tek yönlü ses sorunu kökten düzeltildi.',
        highlights: [
          'Aktif ses kanalına sonradan katılınca veya hızlı gir çık yapınca bazı kişilerin hiç duyulmaması sorunu giderildi.',
          'Mikrofon ve gürültü azaltma geç hazırlansa bile ilk bağlantının çift yönlü ses olarak kurulması sağlandı.',
          'Eski bağlantıdan kalan sinyallerin yeni ses oturumunu bozmaması için sunucu ve istemci tarafına sıkı oturum ve kanal doğrulaması eklendi.',
          'Tam ekran oyun oynarken bile duraksayan ses çıkışlarını ve eksik oynatıcı bağlantılarını kendiliğinden onaran arka plan ses denetçisi eklendi.',
        ],
      },
      {
        version: '1.7.1',
        date: '2026-12-24',
        summary: 'Boş ses kanalına girince ortak müziğin yalnızca yerelde çalması sorunu düzeltildi.',
        highlights: [
          'Boş ses kanalına katılınca açılan müziğin odadaki herkese gitmek yerine yerelde çalması sorunu giderildi.',
          'Ses kanalındaki müzik paneli ve sol liste müzik kontrolleri artık her zaman ortak oda müziğini hedefliyor.',
          'Ses ekranındaki müzik düğmesi durumu artık ortak oda oynatma durumunu doğru yansıtıyor.',
        ],
      },
      {
        version: '1.7.0',
        date: '2026-12-24',
        summary: 'Tam ekran Müzik görünümü, konuşurken tekil oynatma, Beğenilen Şarkılar ve özel listeler.',
        highlights: [
          'Sol çubuktaki müzik simgesinden açılan tam ekran Müzik görünümü, sol kütüphane listesi ve tam genişlikli alt oynatıcı çubuğu eklendi.',
          'Ses kanalı dışında ve konuşurken kendi başına müzik dinleme desteği eklendi; ses kanalındayken Kendin veya Oda seçeneğiyle geçiş yapılabilir.',
          'Cihazda saklanan Beğenilen Şarkılar ve özel listeler eklendi; anında yeni liste oluşturma, silmede geri alma ve sırayı koruyan şimdi çal davranışı çalışır.',
          'Müzik simgeleri, hizalamalar, listeye ekle menüsü konumu ve bildirim boşlukları alt oynatıcı çubuğuyla çakışmayacak şekilde düzenlendi.',
        ],
      },
      {
        version: '1.6.7',
        date: '2026-12-24',
        summary: 'Şarkı sonunda takılma ve diğer şarkıya geçmeme sorunu düzeltildi.',
        highlights: [
          'YouTube, SoundCloud ve doğrudan ses oynatıcılarda süreye dayalı bitiş kontrolü eklenerek şarkı sonuna yakın takılma sorunu düzeltildi.',
          'Tek seferlik bitiş kilidi yerine 4 saniyelik yeniden deneme beklemesi eklendi; kaçırılan veya geciken bitiş sinyallerinde sonraki şarkıya otomatik geçilir.',
          'Senkronizasyon sarmaları şarkı bitimine en az 1 saniye kalacak şekilde sınırlandırıldı.',
        ],
      },
      {
        version: '1.6.6',
        date: '2026-12-24',
        summary: 'Sunucu saatine senkron müzik düzeltmesi, karışık çalma ve Radyo Başlat özelliği.',
        highlights: [
          'Müzik çalarken 1 saniyede başa sarma sorunu sunucu saatine senkronlama, yükleme sırasında sarmayı atlama, 4 saniye sapma eşiği ve 5 saniye bekleme süresiyle düzeltildi.',
          'Sıradakiler başlığına Karıştır düğmesi ve kayıtlı listelere Karışık Çal butonu eklendi.',
          'Şimdi Çalıyor çubuğuna ve soldaki Müzik kartına çalan şarkıya benzer 25 parçaya kadar otomatik bulan Radyo Başlat düğmesi eklendi.',
        ],
      },
      {
        version: '1.6.5',
        date: '2026-12-24',
        summary: 'Soldaki Müzik profil kartı, optik ortalanmış müzik simgesi, genel sağ tık menüsü ve %1 tekerlek destekli ses çarkları.',
        highlights: [
          'Ses kanalı altındaki Müzik satırına tıklayınca artık çalan şarkı kapağı, hızlı oynatma düğmeleri, kişisel müzik ses ayarı ve tam panel kısayolu içeren bir profil kartı açılıyor.',
          'Alt çubuktaki ve sol listedeki müzik nota simgesi görsel ağırlık merkezine göre tam ortalandı.',
          'Uygulamadaki tüm yazı ve bağlantı kutularına sağ tıkla kes, kopyala, yapıştır ve tümünü seç menüsü eklendi.',
          'Arkadaş, yayın, bildirim ve müzik ses çarklarının tamamı %1 hassasiyete, tek tıkla odaklanmaya ve fare tekerleğiyle ayara geçirildi.',
        ],
      },
      {
        version: '1.6.4',
        date: '2026-12-24',
        summary: 'Arka plan oyun optimizasyonları, daha dayanıklı ses devamlılığı ve akıcı sürükleme kaydırması.',
        highlights: [
          'Oyun sırasında arka plan işlemci ve ekran kartı yükü azaltıldı: kısayol yoklaması uyarlamalı hale getirildi, oyun algılama ana hattı bloklamadan daha seyrek çalışıyor, odak dışıyken oda süresi sayacı duruyor ve ekran paylaşmıyorken boşta bağlantı sorguları atlanıyor.',
          'Oda büyüklüğünden bağımsız olarak arka planda veya yeniden bağlantılarda sesin takılmadan devam etmesi için uzak oynatıcı ve ortak ses bağlamı otomatik sürdürülüyor.',
          'Müzik sırasında kenara sürüklerken oluşan sert sıçrama yerine yumuşak ve kontrollü hızda otomatik kaydırma ile belirgin yeşil hedef çizgisi eklendi.',
        ],
      },
      {
        version: '1.6.3',
        date: '2026-12-24',
        summary: 'Sonradan katılımda ses düzeltmesi, sıfır kasma Ortak Müzik, evrensel listeler ve arayüz cilası.',
        highlights: [
          'Çok kişili aktif ses odalarına sonradan katılınca yaşanan tek yönlü veya eksik ses sorunu, eş zamanlı teklif çakışmaları önlenerek ve müzakere sıralanarak düzeltildi.',
          'Müzik çalarken ana ekranın her saniye yenilenmesi kaldırıldı; yalnızca açık olan ilerleme çubuğu güncellenir ve küçük görseller tembel yüklenir.',
          'Kayıtlı listeler evrensel hale getirildi; YouTube listeleri, SoundCloud bağlantıları ve doğrudan HTTPS ses yayınları birlikte kaydedilip çalınabilir.',
          'Açılan liste parçalarında küçük kapak görseli ve sanatçı adı gösterilir; satıra tıklayınca doğrudan çalmak yerine sıraya ekle, sıradaki yap ve şimdi çal düğmeleri kullanılır.',
          'Sırada sürüklerken üst ve alt kenarda otomatik kaydırma, aktif ses kanalı altında tıklanabilir Müzik satırı, sağ alt toast bildirimleri ve animasyonlu açılma okları eklendi.',
        ],
      },
      {
        version: '1.6.2',
        date: '2026-12-24',
        summary: 'Tam YouTube listeleri, geçilenler geçmişi, sürükle bırak sıra ve kayıtlı sunucu listeleri.',
        highlights: [
          'YouTube oynatma listeleri artık önceki 15 şarkı sınırı yerine 100 şarkıya kadar tam olarak yükleniyor.',
          'Şimdi Çalıyor kartının üstüne açılıp kapanabilen Geçilenler bölümü eklendi; biten veya geçilen şarkılar soluk görünür ve tıklayınca tekrar çalar.',
          'Hem sırada hem geçmişte tıklanan şarkıya geçiş, sıradaki yapma ve sürükleyip bırakarak sıra düzenleme eklendi.',
          'Ortak Müzik paneline herkesin ortak görebileceği Listeler sekmesi eklendi; sunucu başına 10 YouTube listesi kaydedilebilir, tek tek şarkı seçilebilir ve kendi eklediğin listeler silinebilir.',
          'Alt kontrol çubuğundaki müzik düğmesi köşe noktası olmadan kamera ve ekran paylaşımı düğmeleriyle uyumlu hale getirildi.',
        ],
      },
      {
        version: '1.6.1',
        date: '2026-12-24',
        summary: 'Playlist bağlantısı yükleme düzeltmesi ve Ortak Müzik düzen cilası.',
        highlights: [
          'YouTube ve YouTube Music oynatma listelerinin yüklenmemesi sorunu, sunucu adresi HTTPS biçimine çevrilerek düzeltildi.',
          'Bağlantı kutusundaki uzun yazı ve boş durum metni sadeleştirildi, ses barının altındaki ekstra yazı kaldırıldı ve Ekle düğmesi hizalandı.',
        ],
      },
      {
        version: '1.6.0',
        date: '2026-12-23',
        summary: 'Ses kanallarında senkron Ortak Müzik çalar ve playlist sırası.',
        highlights: [
          'Ses odalarına herkesin aynı saniyede dinleyip birlikte kontrol edebildiği Ortak Müzik paneli eklendi.',
          'YouTube videoları, YouTube oynatma listeleri, SoundCloud parçaları ve doğrudan HTTPS ses bağlantıları destekleniyor.',
          'Her katılımcı kendi müzik sesini bağımsız ayarlar; ses kanalı boşalınca sıra kendiliğinden temizlenir.',
        ],
      },
      {
        version: '1.5.4',
        date: '2026-12-14',
        summary: 'Etkileşimli mesaj tepkisi detay penceresi.',
        highlights: [
          'Bir mesaj tepkisine tıklandığında çevrimdışı üyeler dahil kimlerin tepki verdiğini sekmeli olarak gösteren pencere eklendi.',
          'Kendi satırına tıklayarak tepkini kaldırabilir veya henüz atmadığın tepkiyi alttaki düğmeyle tek tıkla ekleyebilirsin.',
          'Fareyle tepkinin üstünde beklendiğinde hızlı isim listesi gösterimi korundu.',
        ],
      },
      {
        version: '1.5.3',
        date: '2026-12-14',
        summary: 'Ardışık sohbet mesajı boşluk düzeltmesi.',
        highlights: [
          'Aynı kişiden art arda gelen mesajlarda 12 saat etiketinin iki satıra taşmasından kaynaklanan dikey boşluk giderildi.',
        ],
      },
      {
        version: '1.5.2',
        date: '2026-12-14',
        summary: 'Oyun arka plan performansı ve yönetim iyileştirmeleri.',
        highlights: [
          'Oyun oynarken ses ve yayınları kesmeden arka plan işlemci ve bellek kullanımı düşürüldü.',
          '150 mesaj sınırında otomatik en alta kaydırma sorunu düzeltildi.',
          'Sunucu sahibinin PIN korumalı kanalları şifre girmeden silebilmesi ve işlem onay bildirimleri eklendi.',
        ],
      },
      {
        version: '1.5.1',
        date: '2026-12-11',
        summary: 'Ses kanalı geçiş kararlılığı düzeltmesi.',
        highlights: [
          'Ses kanalları arasında doğrudan geçiş yaparken yaşanan tek yönlü veya eksik ses sorunu giderildi.',
          'Eş zamanlı mikrofon başlatma istekleri tekilleştirildi.',
        ],
      },
      {
        version: '1.5.0',
        date: '2026-12-11',
        summary: 'Özel mesajlar, yayın yakınlaştırma ve kulaklık ses toparlama.',
        highlights: [
          'Sunucu içinde iki katılımcı arasında izole özel mesajlaşma ve ücretsiz plan sınır korumaları eklendi.',
          'Ekran paylaşımında imleç merkezli 1x ile 4x arası yakınlaştırma ve kaydırma desteği geldi.',
          'Kablosuz kulaklık bağlantısı kopup geri geldiğinde otomatik mikrofon ve ses toparlama eklendi.',
        ],
      },
      {
        version: '1.4.0',
        date: '2026-12-06',
        summary: 'Canlı kamera paylaşımı ve hibrit dizüstü GPU düzeltmeleri.',
        highlights: [
          'Ayna kapatma seçeneği ve isteğe bağlı yakalama kartı stereo sesiyle canlı kamera paylaşımı eklendi.',
          'Hibrit ekran kartlı dizüstü bilgisayarlarda yaşanan siyah ekran sorunu giderildi.',
          'Windows kurulum simgesi ve web sitesinde canlı sürüm algılama güncellendi.',
        ],
      },
      {
        version: '1.3.1',
        date: '2026-12-02',
        summary: 'Ekran kartı hızlandırmalı HDR ton eşleme.',
        highlights: [
          'HDR monitörlerden yapılan yayınların SDR ekranlarda doğru renklerle görünmesi için D3D11 ACES ton eşleme eklendi.',
        ],
      },
      {
        version: '1.1.0',
        date: '2026-12-02',
        summary: 'Uygulama içinden tek tıkla Cloudflare sunucu kurulumu.',
        highlights: [
          'Terminal veya GitHub kopyalama olmadan yalnızca Cloudflare API anahtarıyla otomatik sunucu kurulumu eklendi.',
        ],
      },
      {
        version: '1.0.0',
        date: '2026-12-01',
        summary: 'İlk herkese açık kaynak sürümü.',
        highlights: [
          'Kordon; eşler arası sesli sohbet, 1440p 60 FPS ekran paylaşımı, davet bağlantıları ve otomatik güncellemeyle MIT lisansı altında yayınlandı.',
        ],
      },
    ];
