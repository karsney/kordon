/**
 * Kordon shared authentication and media-token helpers (Worker + dev server).
 */

const textEncoder = new TextEncoder();

/** Computes lowercase SHA-256 hex digest using Web Crypto. */
export async function sha256Hex(value) {
  const bytes = textEncoder.encode(String(value ?? ""));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}

/** Constant-time UTF-8 string comparison to prevent timing side-channels. */
export function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bytesA = textEncoder.encode(a);
  const bytesB = textEncoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ba = i < bytesA.length ? bytesA[i] : 0;
    const bb = i < bytesB.length ? bytesB[i] : 0;
    diff |= ba ^ bb;
  }
  return diff === 0;
}

/** Extracts a non-empty trimmed clientSecret, or empty string if absent/blank. */
export function normalizeClientSecret(raw) {
  return typeof raw === "string" && raw.trim() ? raw.trim() : "";
}

/** Verifies a raw clientSecret against its stored SHA-256 hex hash. */
export async function verifyClientSecret(raw, expectedHash) {
  const normalized = normalizeClientSecret(raw);
  if (!normalized || typeof expectedHash !== "string" || !expectedHash) {
    return false;
  }
  const actualHash = await sha256Hex(normalized);
  return constantTimeEqual(actualHash, expectedHash);
}

/** Derives a per-member HMAC-free media token from roomTokenKey and clientId. */
export async function computeMediaToken(roomTokenKey, clientId) {
  return sha256Hex(`${roomTokenKey}:${clientId}`);
}

/** Returns true if clientId is the room owner or a registered room member. */
export function isRoomMember(room, clientId) {
  if (!room || !clientId) return false;
  if (room.ownerId === clientId) return true;
  return Boolean(room.members?.some((m) => m.clientId === clientId));
}

/**
 * Verifies per-room media credentials (`cid` + `token`) for upload,
 * attachment download, and TURN ICE credential minting.
 */
export async function verifyRoomMediaAuth(room, roomTokenKey, clientId, token) {
  if (!room || !roomTokenKey || !clientId || typeof token !== "string") {
    return false;
  }
  const normalizedToken = token.trim();
  if (!normalizedToken || !isRoomMember(room, clientId)) {
    return false;
  }
  const expected = await computeMediaToken(roomTokenKey, clientId);
  return constantTimeEqual(normalizedToken, expected);
}

/**
 * Checks and records a per-member sliding-window upload rate limit.
 * Mutates `limits` in place (pruning expired entries) and returns whether allowed.
 */
export const UPLOAD_RATE_LIMIT = Object.freeze({
  maxUploads: 20,
  windowMs: 10 * 60_000,
  maxEntries: 256,
});

export function consumeUploadQuota(limits, clientId, now = Date.now()) {
  const entries = limits && typeof limits === "object" ? limits : {};
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry || now - Number(entry.windowStart || 0) >= UPLOAD_RATE_LIMIT.windowMs) {
      delete entries[key];
    }
  }
  const keys = Object.keys(entries);
  if (keys.length > UPLOAD_RATE_LIMIT.maxEntries) {
    keys.sort((a, b) => (entries[a]?.windowStart || 0) - (entries[b]?.windowStart || 0));
    for (const stale of keys.slice(0, keys.length - UPLOAD_RATE_LIMIT.maxEntries)) {
      delete entries[stale];
    }
  }
  const existing = entries[clientId];
  if (!existing || now - existing.windowStart >= UPLOAD_RATE_LIMIT.windowMs) {
    entries[clientId] = { count: 1, windowStart: now };
    return { allowed: true, remaining: UPLOAD_RATE_LIMIT.maxUploads - 1 };
  }
  if (existing.count >= UPLOAD_RATE_LIMIT.maxUploads) {
    return { allowed: false, remaining: 0 };
  }
  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, UPLOAD_RATE_LIMIT.maxUploads - existing.count),
  };
}
