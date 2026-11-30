/**
 * Kordon PIN deneme sınırlayıcısı (saf durum geçişleri).
 *
 * Worker, yerel dev sunucu ve testler aynı eşikleri/sözleşmeyi paylaşır.
 * Durum anahtarı ağ kimliğinden türetilmiş opak bir dizedir; ham adres
 * saklanmaz. Girdiler pencere/lock süresi dolunca temizlenir ve toplam
 * girdi sayısı `maxEntries` ile sınırlıdır.
 */
export const PIN_RATE_LIMIT = Object.freeze({
  maxFailures: 5,
  windowMs: 10 * 60_000,
  lockMs: 60_000,
  maxEntries: 128,
});

export const PIN_RATE_LIMITED_MESSAGE =
  "Çok fazla hatalı PIN denemesi. Lütfen 1 dakika sonra tekrar deneyin.";

export const PIN_ERROR_CODES = Object.freeze({
  required: "PIN_REQUIRED",
  invalid: "PIN_INVALID",
  rateLimited: "PIN_RATE_LIMITED",
  channelPinRequired: "CHANNEL_PIN_REQUIRED",
  channelPinInvalid: "CHANNEL_PIN_INVALID",
});

/** Boş, JSON ile saklanabilir sınırlayıcı durumu. */
export function createPinLimitState() {
  return { entries: {} };
}

function freshEntry(now) {
  return { count: 0, windowStart: now, lockedUntil: 0 };
}

/** Süresi dolmuş girdileri yok sayar; kilit penceresi bitince sayaç sıfırlanır. */
function liveEntry(entry, now) {
  if (!entry || typeof entry !== "object") return null;
  const count = Number(entry.count) || 0;
  const windowStart = Number(entry.windowStart) || 0;
  const lockedUntil = Number(entry.lockedUntil) || 0;
  if (lockedUntil > 0) return now < lockedUntil ? { count, windowStart, lockedUntil } : null;
  if (now - windowStart >= PIN_RATE_LIMIT.windowMs) return null;
  return { count, windowStart, lockedUntil: 0 };
}

function pruneEntries(entries, now) {
  const alive = Object.entries(entries).filter(([, entry]) => liveEntry(entry, now));
  if (alive.length <= PIN_RATE_LIMIT.maxEntries) return Object.fromEntries(alive);
  alive.sort((a, b) => a[1].windowStart - b[1].windowStart);
  return Object.fromEntries(alive.slice(alive.length - PIN_RATE_LIMIT.maxEntries));
}

export function hasPinLimitEntry(state, key) {
  return Boolean(state?.entries && Object.prototype.hasOwnProperty.call(state.entries, key));
}

/**
 * @returns {{ allowed: boolean, retryAfterMs: number, remaining: number }}
 */
export function pinLimitCheck(state, key, now = Date.now()) {
  const entry = liveEntry(state?.entries?.[key], now);
  if (!entry) {
    return { allowed: true, retryAfterMs: 0, remaining: PIN_RATE_LIMIT.maxFailures };
  }
  if (entry.lockedUntil > now) {
    return { allowed: false, retryAfterMs: entry.lockedUntil - now, remaining: 0 };
  }
  return {
    allowed: true,
    retryAfterMs: 0,
    remaining: Math.max(0, PIN_RATE_LIMIT.maxFailures - entry.count),
  };
}

/** Bir hatalı denemeyi kaydeder; eşiğe ulaşınca kısa süreli kilit başlatır. */
export function pinLimitFailure(state, key, now = Date.now()) {
  const entries = { ...(state?.entries || {}) };
  const previous = liveEntry(entries[key], now);
  const base = previous || freshEntry(now);
  const count = base.count + 1;
  entries[key] = {
    count,
    windowStart: base.windowStart,
    lockedUntil: count >= PIN_RATE_LIMIT.maxFailures ? now + PIN_RATE_LIMIT.lockMs : 0,
  };
  return { entries: pruneEntries(entries, now) };
}

/** Başarılı giriş, kimliğin hata geçmişini temizler. */
export function pinLimitSuccess(state, key) {
  const entries = { ...(state?.entries || {}) };
  delete entries[key];
  return { entries };
}

/** Hatalı denemede kısa Türkçe metin; kilit mesajından ayrıdır. */
export function pinFailureMessage(remaining) {
  const left = Number(remaining) || 0;
  return left > 0 ? `PIN kodu hatalı. Kalan deneme: ${left}.` : "PIN kodu hatalı.";
}

/** Builds a WebSocket error payload carrying both machine code and remaining count. */
export function pinAttemptErrorPayload(code, remaining, extra = {}) {
  const left = Number(remaining) || 0;
  return {
    type: "error",
    code,
    remaining: left,
    message: pinFailureMessage(left),
    ...extra,
  };
}
