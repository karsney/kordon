import type { TranslationDict } from "../../types.ts";

export const chat: TranslationDict["chat"] = {
  mentions: {
    matchingProfiles: "Aynı adlı profiller",
    you: "Sen",
    offline: "Çevrimdışı",
  },
  composer: {
    attachFileAria: "Dosya Ekle",
    uploadingPlaceholder: "Dosya yükleniyor...",
    compactPlaceholder: "Mesaj gönder",
    channelPlaceholder: "#{channel} kanalına mesaj gönder",
    dmPlaceholder: "@{peer} kullanıcısına mesaj gönder",
    sendAria: "Gönder",
    typingOne: "{name} yazıyor...",
    typingTwo: "{name1} ve {name2} yazıyor...",
    typingMany: "{count} kişi yazıyor...",
  },
  list: {
    emptyCompact: "#{channel} kanalında henüz mesaj yok.",
    addReactionAria: "Tepki Ekle",
    replyAria: "Yanıtla",
    copyAria: "Kopyala",
    editAria: "Düzenle",
    deleteAria: "Sil",
    openProfileAria: "{name} profilini aç",
  },
  contextMenu: {
    reply: "Yanıtla",
    copySelectedText: "Seçili Metni Kopyala",
    copyMessage: "Mesajı Kopyala",
    copyImage: "Görseli Kopyala",
    saveImage: "Görseli Kaydet",
    edit: "Düzenle",
    delete: "Sil",
    cut: "Kes",
    copy: "Kopyala",
    paste: "Yapıştır",
    selectAll: "Tümünü Seç",
    moreEmojiAria: "Daha fazla emoji",
  },
  attachments: {
    imageAlt: "Görsel",
    pendingAlt: "Ek",
    fullSizeAlt: "Tam Boyut",
    copyImage: "Görseli Kopyala",
    defaultDownloadName: "kordon-gorsel.webp",
  },
  attachmentUnavailable: "Bu dosya artık mevcut değil veya indirilemedi.",
  reply: {
    attachmentOrImage: "Ek veya görsel",
    replyingAttachmentOrImage: "Ek veya görsel yanıtlanıyor",
    cancelReplyAria: "Yanıtı İptal Et",
  },
  text: {
    edited: "düzenlendi",
  },
  reactions: {
    countTitleOne: "{count} tepki",
    countTitleOther: "{count} tepki",
  },
  emoji: {
    addAria: "Emoji Ekle",
    searchPlaceholder: "Emoji ara",
    frequent: "En Sık Kullanılanlar",
    all: "Tüm Emojiler",
    notFound: "Emoji bulunamadı.",
    searchKeywords:
      "gülümse happy|sırıt grin|kahkaha laugh tears|kahkaha rofl|ter sweat|gülümse smile|duygulu tears|aşk kalp love|gözlük cool|yıldız star|parti party|sırıt smirk|düşün thinking|kaş şüphe skeptical|ifadesiz neutral|uyku sleep|göz devir roll eyes|şaşkın surprise|patlayan zihin mind blown|utanç blush|yalvar plead|ağla cry|kızgın sinir öfke angry|küfür öfke swear rage|kusma vomit|hapşır sneeze|soğuk cold|sıcak hot|palyaço clown|hayalet ghost|kafatası skull|kafatası kemik skull bones|beğen onay thumbs up|beğenme thumbs down|alkış clap|eller kutlama raised hands|tokalaş handshake|dua teşekkür pray|kas güçlü muscle|kalp eller heart hands|selam salute|barış zafer peace victory|şans fingers crossed|tamam ok|parmaklar fingers|gözler eyes|beyin brain|kalp kırmızı heart|kırık kalp broken heart|yüz hundred|ateş fire|şimşek lightning|patlama explosion|parıltı sparkles|öfke anger|konfeti kutlama party|kupa trophy|madalya gold medal|hedef dart target|oyun kumanda game|joystick oyun|bomba bomb|kalkan shield|kılıç sword|roket rocket|kulaklık headphone|mikrofon microphone|bilgisayar computer|onay tik check|çarpı hayır cross|kahve coffee|pizza",
  },
};
