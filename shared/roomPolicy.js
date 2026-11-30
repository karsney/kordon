/**
 * Kordon kanal/rol erişim politikası.
 *
 * Worker, yerel dev sunucu ve testler bu tek kaynağı kullanır; böylece
 * rol görünürlüğü, PIN kilidi ve ses kanalı erişimi aynı kurallarla
 * değerlendirilir. `clientId` kalıcı üye kimliğidir.
 */
export function roleOf(room, clientId) {
  if (room.ownerId === clientId) return "owner";
  if (room.adminIds?.includes(clientId)) return "admin";
  return "member";
}

export function roleRank(role) {
  return role === "owner" ? 3 : role === "admin" ? 2 : 1;
}

export function canSeeChannel(role, minRole) {
  if (!minRole || minRole === "everyone") return true;
  if (minRole === "admin") return role === "owner" || role === "admin";
  return role === "owner";
}

export function canAccessChannel(room, clientId, ch) {
  if (!ch || !canSeeChannel(roleOf(room, clientId), ch.minRole)) return false;
  if (!ch.pin) return true;
  return room.ownerId === clientId || Boolean(ch.unlockedBy?.includes(clientId));
}

/** Yeniden bağlanırken yalnızca politikaya uygun ses kanalı geri yüklenir. */
export function canRestoreVoiceChannel(room, clientId, channelId) {
  if (!channelId) return false;
  const ch = room.channels.find((c) => c.id === channelId && c.kind === "voice");
  return Boolean(ch && canAccessChannel(room, clientId, ch));
}

/**
 * İki eş arasında ses sinyali taşınabilir mi?
 *
 * - Aynı ses kanalındaki eşler her zaman geçerlidir.
 * - Katılma anında yeni eş henüz kanala yazılmamış olabilir; iki taraftan
 *   birinin kanalı varsa ve gönderen o kanala yetkiliyse geçerlidir.
 * - Farklı ses kanalları arasında veya yetkisi olunmayan kanala sinyal taşınmaz.
 */
export function canPeerSignal(room, from, to) {
  if (!from || !to || from.clientId === to.clientId) return false;
  const channelId = to.channelId || from.channelId;
  if (!channelId) return false;
  if (from.channelId && to.channelId && from.channelId !== to.channelId) return false;
  const ch = room.channels.find((c) => c.id === channelId && c.kind === "voice");
  if (!ch) return false;
  if (!canAccessChannel(room, from.clientId, ch)) return false;
  if (to.channelId && !canAccessChannel(room, to.clientId, ch)) return false;
  return true;
}

/**
 * Yetkili (sahip/yönetici) başka bir üye üzerinde yönetim eylemi uygulayabilir
 * mi? Rol hiyerarşisi korunur: eşit veya daha yüksek rol hedeflenemez.
 * `voice-disconnect` ve benzeri sunucu eylemlerinin tek yetki kaynağıdır.
 */
export function canModeratePeer(room, actorId, targetId) {
  if (!targetId || targetId === actorId) return false;
  const actorRole = roleOf(room, actorId);
  if (actorRole === "member") return false;
  return roleRank(actorRole) > roleRank(roleOf(room, targetId));
}
