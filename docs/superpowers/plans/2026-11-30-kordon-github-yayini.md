# Kordon GitHub Yayını

**Amaç** Windows kullanıcıları Kordon’u bir kere indirir, sonraki sürümleri uygulama içinden yükler. Sunucu kurucusu ve davetle gelen kullanıcı için ayrı başlangıç yolları bulunur.

## 1. GitHub Actions ve imzalı taslak yayın

- [x] Etiket yalnızca masaüstü sürümüyle eşleştiğinde yayına hazırlanır. GitHub sürümünün Tauri güncelleme adresi deponun adresinden üretilir.
- [x] Actions kök ve Worker bağımlılıklarını kilit dosyalarıyla kurar, genel doğrulamayı çalıştırır ve Tauri imzalı Windows paketleriyle `latest.json` içeren bir taslak yayın oluşturur.
- [ ] Yayından önce uzak depo, yetkiler, mevcut güncelleyici açık anahtarıyla eşleşen imzalama sırrı ve yayınlanacak dosyalar kontrol edilir. Yerel sunucu değerleri, geliştiriciye özgü yapılandırmalar ve yayın çıktıları gönderilecek dosyalar üzerinden gözden geçirilir.
- [ ] Taslakta NSIS, MSI ve manifest doğrulanır. Yayımlanan kararlı sürüm GitHub’ın kararlı sürüm adresinden görünür olmalıdır.

Kabul ölçütü. Hatalı etiket derlemeyi başlatmaz. Uygun etiket kendiliğinden herkese açık yayın oluşturmaz. İndirilen güncelleme paketi manifest imzasıyla doğrulanır.

## 2. Windows kurulumu ve güncelleme geçişi

- [ ] Temiz Windows profiline ana NSIS paketini kur. Mevcut Kordon profilini, sunucu sırasını, davet linkini ve otomatik güncelleme davranışını kontrol et.
- [ ] Eski Worker kanalındaki kullanıcıların imzalı geçiş sürümünü almasını sağla. Geçiş sürümü sonraki güncellemeleri GitHub Releases’ten arar.
- [ ] GitHub üzerinden bir sonraki imzalı sürüme uygulama içinden geç. Bildirimi, indirme ilerlemesini, yeniden açılmayı ve profil verisinin korunmasını doğrula.
- [ ] İki istemciyle daveti, sesi ve ekran paylaşımını, gerçek Windows istemcisinde sunucu sürüklemeyi ve HDR tam ekran imlecini kontrol et.

Kabul ölçütü. Kullanıcı sonraki sürüm için yeniden kurulum dosyası aramaz. İlk Windows kurulumunda görülebilecek SmartScreen uyarısı README’de anlatılır.

## 3. Sunucu kurucusu ve davetle katılan kullanıcı

- [ ] Uygulamada **Davetle Katıl** ve **Kendi Sunucumu Kur** girişlerini ayır.
- [ ] Cloudflare dağıtım düğmesini temiz bir hesapta dene. Worker paketinin ortak kaynakları ve Durable Objects yapılandırmasını içerdiğini doğrula. Komutla kurulum yolunu belgede tut.
- [ ] Sunucu adresini kaydetmeden önce bağlantıyı doğrula. Başarılı doğrulamadan sonra sunucu oluşturmayı ve davet kopyalamayı doğrudan sun.
- [ ] Kurucu rehberine PIN, roller, davet ve kurucunun kendi Worker’ını hangi durumlarda güncellemesi gerektiğini ekle.

Kabul ölçütü. Yeni bir kurucu rehberle davet oluşturur. İkinci istemci Cloudflare hesabı açmadan davetle katılır. Geçersiz adres, erişilemeyen sunucu ve Kordon dışı uç nokta anlaşılır hata verir.

## 4. Tanıtım ve README

- [ ] Kordon düğümü ve uygulamanın amacını anlatan kısa bir başlıkla vektör GitHub kapak afişi hazırla. PNG önizlemesini görsel denetimden geçir.
- [ ] Sahte profillerle sohbet ve ekran paylaşımı görüntülerini çek. Kısa demoda kurucunun davet kopyalamasını ve arkadaşının tek linkle katılmasını göster.
- [ ] README’ye Windows indirme bağlantısı, kurulum gereksinimleri, güncellemelerin nereden geldiği ve sohbet ile eklerin nerede saklandığını ekle.

Kabul ölçütü. İlk kez gören biri Windows paketini bulur, Kordon’un ne işe yaradığını anlar ve kendisine uygun başlangıç yolunu seçer.
