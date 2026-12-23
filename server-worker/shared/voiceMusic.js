export const MAX_MUSIC_QUEUE = 25;
export const MAX_MUSIC_DURATION_SEC = 86400;

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,64}$/;
const DIRECT_AUDIO_EXT_RE = /\.(mp3|ogg|wav|m4a|aac|flac|opus)$/i;

/**
 * Extracts a validated 11-character YouTube video ID from common URL forms
 * or a bare video ID. Returns null for any unsupported input.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function parseYouTubeVideoId(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (VIDEO_ID_RE.test(trimmed)) return trimmed;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  let candidate = null;

  if (host === "youtu.be") {
    candidate = parsed.pathname.split("/").filter(Boolean)[0] || null;
  } else if (host === "youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com") {
    const segs = parsed.pathname.split("/").filter(Boolean);
    if (segs[0] === "watch" || segs.length === 0) {
      candidate = parsed.searchParams.get("v");
    } else if (segs[0] === "shorts" || segs[0] === "embed" || segs[0] === "live" || segs[0] === "v") {
      candidate = segs[1] || null;
    }
  }

  return candidate && VIDEO_ID_RE.test(candidate) ? candidate : null;
}

/**
 * Extracts a validated YouTube playlist ID from a URL's `list` parameter.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function parseYouTubePlaylistId(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  if (host !== "youtube.com" && host !== "music.youtube.com" && host !== "youtu.be") {
    return null;
  }
  const listId = parsed.searchParams.get("list") || "";
  return PLAYLIST_ID_RE.test(listId) ? listId : null;
}

/**
 * Detects supported music sources: YouTube, SoundCloud (HTTPS), or direct HTTPS audio files.
 * @param {unknown} raw
 * @returns {{ provider: "youtube" | "soundcloud" | "audio", videoId?: string, sourceUrl?: string } | null}
 */
export function parseMusicSource(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const ytId = parseYouTubeVideoId(trimmed);
  if (ytId) return { provider: "youtube", videoId: ytId };

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");

  if (host === "soundcloud.com") {
    const segs = parsed.pathname.split("/").filter(Boolean);
    if (segs.length >= 2) {
      return { provider: "soundcloud", sourceUrl: parsed.toString() };
    }
    return null;
  }

  if (DIRECT_AUDIO_EXT_RE.test(parsed.pathname)) {
    return { provider: "audio", sourceUrl: parsed.toString() };
  }

  return null;
}

function decodeXmlEntities(text) {
  return String(text || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'");
}

/**
 * Parses YouTube's public playlist RSS XML feed into normalized track metadata items.
 * @param {string} xml
 * @param {number} [maxItems]
 * @returns {Array<{ provider: "youtube", videoId: string, title: string, author: string }>}
 */
export function parseYouTubePlaylistXml(xml, maxItems = MAX_MUSIC_QUEUE) {
  if (typeof xml !== "string" || !xml) return [];
  const limit = Math.max(1, Math.min(MAX_MUSIC_QUEUE, Number(maxItems) || MAX_MUSIC_QUEUE));
  const items = [];
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match;
  while ((match = entryRe.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const vidMatch = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/i);
    const videoId = vidMatch ? vidMatch[1].trim() : "";
    if (!VIDEO_ID_RE.test(videoId)) continue;
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const authorMatch = block.match(/<author\b[^>]*>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/i);
    const title = sanitizeText(titleMatch ? decodeXmlEntities(titleMatch[1]) : "", 120, `YouTube (${videoId})`);
    const author = sanitizeText(authorMatch ? decodeXmlEntities(authorMatch[1]) : "", 80, "");
    items.push({ provider: "youtube", videoId, title, author });
  }
  return items;
}

/**
 * Computes the current playback position in seconds at `nowMs`.
 * @param {{ playing: boolean, positionSec: number, updatedAt: number } | null | undefined} state
 * @param {number} [nowMs]
 * @returns {number}
 */
export function computeMusicPosition(state, nowMs = Date.now()) {
  if (!state) return 0;
  const base = Number.isFinite(state.positionSec) ? Math.max(0, state.positionSec) : 0;
  if (!state.playing) return base;
  const elapsedSec = Math.max(0, (nowMs - (Number(state.updatedAt) || nowMs)) / 1000);
  return Math.min(MAX_MUSIC_DURATION_SEC, base + elapsedSec);
}

function clampPosition(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(MAX_MUSIC_DURATION_SEC, num));
}

function sanitizeText(value, maxLen, fallback) {
  const clean = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!clean) return fallback;
  return clean.slice(0, maxLen);
}

function sanitizeHttpsUrl(value) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed.startsWith("https://")) return undefined;
  try {
    return new URL(trimmed).toString();
  } catch {
    return undefined;
  }
}

function makeItemId(nowMs, index = 0) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `mus-${nowMs.toString(36)}-${index.toString(36)}-${rand}`;
}

function buildQueueItem(input, actor, nowMs, index = 0) {
  const source = parseMusicSource(input?.videoId ?? input?.url ?? input?.sourceUrl);
  if (!source) return null;
  const fallbackTitle =
    source.provider === "youtube"
      ? `YouTube (${source.videoId})`
      : source.provider === "soundcloud"
        ? "SoundCloud"
        : "Audio";
  const thumbnailUrl = sanitizeHttpsUrl(input?.thumbnailUrl);
  return {
    id: makeItemId(nowMs, index),
    provider: source.provider,
    videoId: source.videoId || "",
    ...(source.sourceUrl ? { sourceUrl: source.sourceUrl } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    title: sanitizeText(input?.title, 120, fallbackTitle),
    author: sanitizeText(input?.author, 80, ""),
    addedById: String(actor?.clientId || ""),
    addedByName: sanitizeText(actor?.nickname, 40, "Member"),
    addedAt: nowMs,
  };
}

function advanceQueue(currentState, nowMs) {
  const queue = Array.isArray(currentState?.queue) ? currentState.queue : [];
  if (queue.length === 0) return null;
  const [nextItem, ...rest] = queue;
  return {
    current: nextItem,
    queue: rest,
    playing: true,
    positionSec: 0,
    updatedAt: nowMs,
  };
}

/**
 * Pure reducer for synchronized voice-channel music playback and queue state.
 * @param {any} currentState
 * @param {string} _channelId
 * @param {any} actionMsg
 * @param {{ clientId: string, nickname: string }} actor
 * @param {number} [nowMs]
 */
export function applyVoiceMusicAction(currentState, _channelId, actionMsg, actor, nowMs = Date.now()) {
  const action = String(actionMsg?.action || "").trim();
  const base = currentState || null;

  switch (action) {
    case "enqueue": {
      const existingQueue = Array.isArray(base?.queue) ? base.queue : [];
      if (base?.current && existingQueue.length >= MAX_MUSIC_QUEUE) {
        return { changed: false, state: base, error: "MUSIC_QUEUE_FULL" };
      }
      const item = buildQueueItem(actionMsg, actor, nowMs, 0);
      if (!item) {
        return { changed: false, state: base, error: "INVALID_MUSIC_URL" };
      }
      if (!base?.current) {
        return {
          changed: true,
          state: { current: item, queue: [], playing: true, positionSec: 0, updatedAt: nowMs },
        };
      }
      return { changed: true, state: { ...base, queue: [...existingQueue, item] } };
    }

    case "enqueue-batch": {
      const rawItems = Array.isArray(actionMsg?.items) ? actionMsg.items : [];
      if (rawItems.length === 0) {
        return { changed: false, state: base, error: "INVALID_MUSIC_URL" };
      }
      const valid = [];
      for (let i = 0; i < rawItems.length; i += 1) {
        const built = buildQueueItem(rawItems[i], actor, nowMs, i);
        if (built) valid.push(built);
      }
      if (valid.length === 0) {
        return { changed: false, state: base, error: "INVALID_MUSIC_URL" };
      }
      const existingQueue = Array.isArray(base?.queue) ? base.queue : [];
      if (base?.current) {
        const available = Math.max(0, MAX_MUSIC_QUEUE - existingQueue.length);
        if (available === 0) {
          return { changed: false, state: base, error: "MUSIC_QUEUE_FULL" };
        }
        return {
          changed: true,
          state: { ...base, queue: [...existingQueue, ...valid.slice(0, available)] },
        };
      }
      const [first, ...rest] = valid;
      return {
        changed: true,
        state: {
          current: first,
          queue: rest.slice(0, MAX_MUSIC_QUEUE),
          playing: true,
          positionSec: 0,
          updatedAt: nowMs,
        },
      };
    }

    case "play": {
      if (!base?.current) return { changed: false, state: base };
      const pos =
        typeof actionMsg?.positionSec === "number"
          ? clampPosition(actionMsg.positionSec)
          : clampPosition(base.positionSec);
      if (base.playing && typeof actionMsg?.positionSec !== "number") {
        return { changed: false, state: base };
      }
      return { changed: true, state: { ...base, playing: true, positionSec: pos, updatedAt: nowMs } };
    }

    case "pause": {
      if (!base?.current || !base.playing) return { changed: false, state: base };
      return {
        changed: true,
        state: { ...base, playing: false, positionSec: computeMusicPosition(base, nowMs), updatedAt: nowMs },
      };
    }

    case "seek": {
      if (!base?.current) return { changed: false, state: base };
      return { changed: true, state: { ...base, positionSec: clampPosition(actionMsg?.positionSec), updatedAt: nowMs } };
    }

    case "skip": {
      if (!base?.current) return { changed: false, state: base };
      return { changed: true, state: advanceQueue(base, nowMs) };
    }

    case "ended": {
      const endedId = String(actionMsg?.itemId || "");
      if (!base?.current || !endedId || endedId !== base.current.id) {
        return { changed: false, state: base };
      }
      return { changed: true, state: advanceQueue(base, nowMs) };
    }

    case "remove": {
      if (!base) return { changed: false, state: base };
      const itemId = String(actionMsg?.itemId || "");
      if (!itemId) return { changed: false, state: base };
      if (base.current?.id === itemId) {
        return { changed: true, state: advanceQueue(base, nowMs) };
      }
      const existingQueue = Array.isArray(base.queue) ? base.queue : [];
      const nextQueue = existingQueue.filter((item) => item.id !== itemId);
      if (nextQueue.length === existingQueue.length) {
        return { changed: false, state: base };
      }
      return { changed: true, state: { ...base, queue: nextQueue } };
    }

    case "clear": {
      if (!base) return { changed: false, state: null };
      return { changed: true, state: null };
    }

    default:
      return { changed: false, state: base, error: "INVALID_MUSIC_ACTION" };
  }
}
