/**
 * Kordon oturum devamı politikası (Worker + dev sunucusu ortak).
 *
 * İki farklı "yeniden bağlanma" birbirine karıştırılmamalıdır:
 *  1. Yayıncının soketi kısa süre koptuğunda medya durumu geçici olarak
 *     bilinmez. Bu, yayıncının bilinçli "yayını durdur" (`stream-state:false`)
 *     mesajıyla aynı şey değildir; izleyen tarafın niyeti silinmemelidir.
 *  2. Atılan (kick) bir üyenin otomatik soket yeniden bağlanması, yeni ve
 *     bilinçli bir katılım değildir. Oturum devamı reddedilir; kullanıcı davet
 *     koduyla bilinçli olarak yeniden katılabilir (kalıcı ban yoktur).
 */

/** Atılan üyenin otomatik `action:"reconnect"` denemesine dönen hata. */
export const KICKED_RECONNECT_CODE = "KICKED";
export const KICKED_RECONNECT_MESSAGE =
  "Sunucudan çıkarıldın. Yeniden katılmak için davet kodunu kullan.";

/**
 * Yeniden bağlanan yayıncı için "geçici olarak yayın durumu bilinmiyor"
 * işareti konmalı mı? Yalnız aynı yetkili kanala dönen, önceden yayında olan
 * yayıncı için doğrudur.
 */
export function shouldMarkStreamPending({
  action,
  previousChannelId,
  previousStreaming,
  restoredChannelId,
}) {
  return (
    action === "reconnect" &&
    Boolean(previousStreaming) &&
    Boolean(previousChannelId) &&
    Boolean(restoredChannelId) &&
    previousChannelId === restoredChannelId
  );
}

/** Kick kaydı olan üyenin otomatik oturum devamı engellenir. */
export function isKickedReconnectBlocked(action, kickedAt) {
  return action === "reconnect" && Number.isFinite(kickedAt);
}
