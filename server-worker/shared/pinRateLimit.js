/**
 * Kordon PIN deneme sinirlayicisi (saf durum gecisleri).
 *
 * Worker, yerel dev sunucu ve testler ayni esikleri/sozlesmeyi paylasir.
 * Durum anahtari ag kimliginden turetilmis opak bir dizedir; ham adres
 * saklanmaz. Girdiler pencere/lock suresi dolunca temizlenir ve toplam
 * girdi sayisi `maxEntries` ile sinirlidir.
 */
export const PIN_RATE_LIMIT = Object.freeze({
  maxFailures: 5,
  windowMs: 10 * 60_000,
  lockMs: 60_000,
  maxEntries: 128,
});

export const GLOBAL_PIN_CONFIG = Object.freeze({
  maxFailures: 20,
  windowMs: 10 * 60_000,
  lockMs: 5 * 60_000,
  maxEntries: 128,
});

export const PIN_RATE_LIMITED_MESSAGE =
  "Çok fazla hatalı PIN denemesi. Lütfen 1 dakika sonra tekrar deneyin.";

export const PIN_GLOBAL_RATE_LIMITED_MESSAGE =
  "Çok fazla hatalı PIN denemesi. Lütfen 5 dakika sonra tekrar deneyin.";

export function pinRateLimitedMessage(retryAfterMs) {
  return Number(retryAfterMs) > PIN_RATE_LIMIT.lockMs
    ? PIN_GLOBAL_RATE_LIMITED_MESSAGE
    : PIN_RATE_LIMITED_MESSAGE;
}

export const PIN_ERROR_CODES = Object.freeze({
  required: "PIN_REQUIRED",
  invalid: "PIN_INVALID",
  rateLimited: "PIN_RATE_LIMITED",
  channelPinRequired: "CHANNEL_PIN_REQUIRED",
  channelPinInvalid: "CHANNEL_PIN_INVALID",
});

/** Bos, JSON ile saklanabilir sinirlayici durumu. */
export function createPinLimitState() {
  return { entries: {} };
}

function freshEntry(now) {
  return { count: 0, windowStart: now, lockedUntil: 0 };
}

/** Suresi dolmus girdileri yok sayar; kilit penceresi bitince sayac sifirlanir. */
function liveEntry(entry, now, config = PIN_RATE_LIMIT) {
  if (!entry || typeof entry !== "object") return null;
  const count = Number(entry.count) || 0;
  const windowStart = Number(entry.windowStart) || 0;
  const lockedUntil = Number(entry.lockedUntil) || 0;
  if (lockedUntil > 0) return now < lockedUntil ? { count, windowStart, lockedUntil } : null;
  if (now - windowStart >= config.windowMs) return null;
  return { count, windowStart, lockedUntil: 0 };
}

function pruneEntries(entries, now, config = PIN_RATE_LIMIT) {
  const maxEntries = config.maxEntries || PIN_RATE_LIMIT.maxEntries;
  const alive = Object.entries(entries).filter(([, entry]) => {
    const entryConfig = Number(entry?.lockMs) > PIN_RATE_LIMIT.lockMs ? GLOBAL_PIN_CONFIG : PIN_RATE_LIMIT;
    return liveEntry(entry, now, entryConfig);
  });
  if (alive.length <= maxEntries) return Object.fromEntries(alive);
  alive.sort((a, b) => a[1].windowStart - b[1].windowStart);
  return Object.fromEntries(alive.slice(alive.length - maxEntries));
}

export function hasPinLimitEntry(state, key) {
  return Boolean(state?.entries && Object.prototype.hasOwnProperty.call(state.entries, key));
}

/**
 * @returns {{ allowed: boolean, retryAfterMs: number, remaining: number }}
 */
export function pinLimitCheck(state, key, now = Date.now(), config = PIN_RATE_LIMIT) {
  const entry = liveEntry(state?.entries?.[key], now, config);
  if (!entry) {
    return { allowed: true, retryAfterMs: 0, remaining: config.maxFailures };
  }
  if (entry.lockedUntil > now) {
    return { allowed: false, retryAfterMs: entry.lockedUntil - now, remaining: 0 };
  }
  return {
    allowed: true,
    retryAfterMs: 0,
    remaining: Math.max(0, config.maxFailures - entry.count),
  };
}

/** Bir hatali denemeyi kaydeder; esige ulasinca kisa sureli kilit baslatir. */
export function pinLimitFailure(state, key, now = Date.now(), config = PIN_RATE_LIMIT) {
  const entries = { ...(state?.entries || {}) };
  const previous = liveEntry(entries[key], now, config);
  const base = previous || freshEntry(now);
  const count = base.count + 1;
  entries[key] = {
    count,
    windowStart: base.windowStart,
    lockedUntil: count >= config.maxFailures ? now + config.lockMs : 0,
    lockMs: config.lockMs,
  };
  return { entries: pruneEntries(entries, now, config) };
}

/** Basarili giris, kimligin hata gecmisini temizler. */
export function pinLimitSuccess(state, key) {
  const entries = { ...(state?.entries || {}) };
  delete entries[key];
  return { entries };
}

/** Hatali denemede kisa Turkce metin; kilit mesajindan ayridir. */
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

/**
 * Evaluates and updates both per-IP and room-global PIN rate limit buckets.
 * Returns `{ state: "ok" | "invalid" | "locked", remaining, retryAfterMs, lockMs, nextState }`.
 */
export function evaluateDualPinAttempt(
  limitState,
  ipKey,
  globalKey,
  verify,
  now = Date.now()
) {
  const globalGate = pinLimitCheck(limitState, globalKey, now, GLOBAL_PIN_CONFIG);
  if (!globalGate.allowed) {
    return {
      state: "locked",
      remaining: 0,
      retryAfterMs: globalGate.retryAfterMs,
      lockMs: GLOBAL_PIN_CONFIG.lockMs,
      nextState: null,
    };
  }
  const ipGate = pinLimitCheck(limitState, ipKey, now, PIN_RATE_LIMIT);
  if (!ipGate.allowed) {
    return {
      state: "locked",
      remaining: 0,
      retryAfterMs: ipGate.retryAfterMs,
      lockMs: PIN_RATE_LIMIT.lockMs,
      nextState: null,
    };
  }
  if (!verify()) {
    let nextState = pinLimitFailure(limitState, ipKey, now, PIN_RATE_LIMIT);
    nextState = pinLimitFailure(nextState, globalKey, now, GLOBAL_PIN_CONFIG);
    const afterGlobal = pinLimitCheck(nextState, globalKey, now, GLOBAL_PIN_CONFIG);
    if (!afterGlobal.allowed) {
      return {
        state: "locked",
        remaining: 0,
        retryAfterMs: GLOBAL_PIN_CONFIG.lockMs,
        lockMs: GLOBAL_PIN_CONFIG.lockMs,
        nextState,
      };
    }
    const afterIp = pinLimitCheck(nextState, ipKey, now, PIN_RATE_LIMIT);
    if (!afterIp.allowed) {
      return {
        state: "locked",
        remaining: 0,
        retryAfterMs: PIN_RATE_LIMIT.lockMs,
        lockMs: PIN_RATE_LIMIT.lockMs,
        nextState,
      };
    }
    return {
      state: "invalid",
      remaining: Math.min(afterIp.remaining, afterGlobal.remaining),
      retryAfterMs: 0,
      lockMs: 0,
      nextState,
    };
  }
  const nextState = hasPinLimitEntry(limitState, ipKey)
    ? pinLimitSuccess(limitState, ipKey)
    : null;
  return {
    state: "ok",
    remaining: 0,
    retryAfterMs: 0,
    lockMs: 0,
    nextState,
  };
}
