/**
 * Kordon üyelik geri dönüş penceresi.
 *
 * Soket kısa süreliğine koptuğunda kullanıcı ses kanalından gerçekten
 * ayrılmamıştır. Worker ve dev sunucusu, aynı yetkili üyenin bu pencere içinde
 * dönüşünü normal çıkıştan ayırır; böylece karşı tarafa gereksiz `peer-left`
 * → `peer-joined` sıçraması ve çıkış/giriş sesi gitmez.
 *
 * Yayıncıya art arda yeniden bağlanma denemeleri için daha uzun süre verilir.
 * Açık kanal bırakma ve yetkili müdahalesi bekleme penceresini kullanmaz.
 */
export const MEMBER_RECONNECT_GRACE_MS = 5000;
const STREAM_RECONNECT_GRACE_MS = 12000;

export function memberReconnectGraceMs(isStreaming) {
  return isStreaming ? STREAM_RECONNECT_GRACE_MS : MEMBER_RECONNECT_GRACE_MS;
}

/** Kopma anı hâlâ geri dönüş penceresinde mi? */
export function isWithinReconnectGrace(
  leftAt,
  now,
  graceMs = MEMBER_RECONNECT_GRACE_MS
) {
  return Number.isFinite(leftAt) && now - leftAt <= graceMs;
}
