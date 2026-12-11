/**
 * Kordon sunucu ici ozel mesaj (DM) kanal politikasi ve tasma korumasi.
 *
 * Worker, yerel dev sunucu, istemci ve testler ayni kurallari kullanir:
 * - DM kanal kimligi iki katilimcinin sirali kimliginden olusur: `dm:<idA>:<idB>`.
 * - Sunucu sahibi/yoneticisi dahil yalnizca iki katilimci bu mesajlari gorebilir.
 * - Cloudflare ucretsiz kota/DO boyutunu korumak icin genel kanallar 150, tek DM
 *   sohbeti 50 ve oda geneli toplam DM mesaji 200 mesajla sinirlidir.
 */
export const DM_PREFIX = "dm:";
export const MAX_ROOM_CHANNEL_MESSAGES = 150;
export const MAX_DM_MESSAGES_PER_THREAD = 50;
export const MAX_TOTAL_DM_MESSAGES = 200;

/** Iki benzersiz uye kimliginden deterministik DM kanal kimligi uretir. */
export function makeDmChannelId(clientA, clientB) {
  const a = typeof clientA === "string" ? clientA.trim() : "";
  const b = typeof clientB === "string" ? clientB.trim() : "";
  if (!a || !b || a === b || a.includes(":") || b.includes(":")) return null;
  const [first, second] = a < b ? [a, b] : [b, a];
  return `${DM_PREFIX}${first}:${second}`;
}

/** Gecerli bir DM kanal kimliginden iki katilimci kimligini cozer. */
export function parseDmChannelId(channelId) {
  if (typeof channelId !== "string" || !channelId.startsWith(DM_PREFIX)) return null;
  const rest = channelId.slice(DM_PREFIX.length);
  const parts = rest.split(":");
  if (parts.length !== 2) return null;
  const [a, b] = parts;
  if (!a || !b || a === b) return null;
  return [a, b];
}

export function isDmChannelId(channelId) {
  return parseDmChannelId(channelId) !== null;
}

export function isDmParticipant(channelId, clientId) {
  if (!clientId) return false;
  const pair = parseDmChannelId(channelId);
  return Boolean(pair && (pair[0] === clientId || pair[1] === clientId));
}

export function otherDmParticipant(channelId, myClientId) {
  const pair = parseDmChannelId(channelId);
  if (!pair || !myClientId) return null;
  if (pair[0] === myClientId) return pair[1];
  if (pair[1] === myClientId) return pair[0];
  return null;
}

/**
 * Oda mesaj listesini genel kanal ve DM kotasina gore budar.
 * Kronolojik sirayi korur ve cikarilan mesajlari (ek temizligi icin) dondurur.
 */
export function pruneRoomMessages(messages) {
  const publicIndices = [];
  const dmByThread = new Map();
  const evictedSet = new Set();

  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (isDmChannelId(m.channelId)) {
      let arr = dmByThread.get(m.channelId);
      if (!arr) {
        arr = [];
        dmByThread.set(m.channelId, arr);
      }
      arr.push(i);
    } else {
      publicIndices.push(i);
    }
  }

  if (publicIndices.length > MAX_ROOM_CHANNEL_MESSAGES) {
    const dropCount = publicIndices.length - MAX_ROOM_CHANNEL_MESSAGES;
    for (let i = 0; i < dropCount; i += 1) evictedSet.add(publicIndices[i]);
  }

  const remainingDmIndices = [];
  for (const indices of dmByThread.values()) {
    const dropCount = Math.max(0, indices.length - MAX_DM_MESSAGES_PER_THREAD);
    for (let i = 0; i < indices.length; i += 1) {
      if (i < dropCount) evictedSet.add(indices[i]);
      else remainingDmIndices.push(indices[i]);
    }
  }

  if (remainingDmIndices.length > MAX_TOTAL_DM_MESSAGES) {
    remainingDmIndices.sort((a, b) => a - b);
    const globalDrop = remainingDmIndices.length - MAX_TOTAL_DM_MESSAGES;
    for (let i = 0; i < globalDrop; i += 1) evictedSet.add(remainingDmIndices[i]);
  }

  const kept = [];
  const evicted = [];
  for (let i = 0; i < messages.length; i += 1) {
    if (evictedSet.has(i)) evicted.push(messages[i]);
    else kept.push(messages[i]);
  }
  return { kept, evicted };
}
