export const MAX_MUSIC_QUEUE = 100;
export const MAX_MUSIC_HISTORY = 50;
export const MAX_SAVED_PLAYLISTS = 10;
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

function unescapeJsonString(str) {
  return String(str || "").replace(
    /\\u([0-9a-fA-F]{4})|\\(["\\/bfnrt])/g,
    (_, hex, esc) => {
      if (hex) return String.fromCharCode(parseInt(hex, 16));
      switch (esc) {
        case '"':
          return '"';
        case "\\":
          return "\\";
        case "/":
          return "/";
        case "b":
          return "\b";
        case "f":
          return "\f";
        case "n":
          return "\n";
        case "r":
          return "\r";
        case "t":
          return "\t";
        default:
          return esc;
      }
    }
  );
}

/**
 * Parses YouTube playlist HTML `playlistVideoRenderer` blocks into normalized
 * track metadata items using bounded string scanning (never JSON.parse on full HTML).
 * @param {string} html
 * @param {number} [maxItems]
 * @returns {Array<{ provider: "youtube", videoId: string, title: string, author: string }>}
 */
export function parseYouTubePlaylistHtml(html, maxItems = MAX_MUSIC_QUEUE) {
  if (typeof html !== "string" || !html) return [];
  const limit = Math.max(1, Math.min(MAX_MUSIC_QUEUE, Number(maxItems) || MAX_MUSIC_QUEUE));
  const items = [];
  const seen = new Set();
  const marker = '"playlistVideoRenderer":{';
  let cursor = 0;

  while (items.length < limit) {
    const start = html.indexOf(marker, cursor);
    if (start === -1) break;
    const blockEnd = Math.min(html.length, start + 4096);
    const nextMarker = html.indexOf(marker, start + marker.length);
    const sliceEnd = nextMarker !== -1 && nextMarker < blockEnd ? nextMarker : blockEnd;
    const block = html.slice(start, sliceEnd);
    cursor = start + marker.length;

    const vidMatch = block.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
    if (!vidMatch) continue;
    const videoId = vidMatch[1];
    if (seen.has(videoId)) continue;
    seen.add(videoId);

    const titleRunsMatch = block.match(/"title":\{"runs":\[\{"text":"((?:\\.|[^"\\])*)"/);
    const titleSimpleMatch = !titleRunsMatch
      ? block.match(/"title":\{"simpleText":"((?:\\.|[^"\\])*)"/)
      : null;
    const rawTitle = titleRunsMatch
      ? unescapeJsonString(titleRunsMatch[1])
      : titleSimpleMatch
        ? unescapeJsonString(titleSimpleMatch[1])
        : "";

    const bylineMatch = block.match(/"shortBylineText":\{"runs":\[\{"text":"((?:\\.|[^"\\])*)"/);
    const rawAuthor = bylineMatch ? unescapeJsonString(bylineMatch[1]) : "";

    items.push({
      provider: "youtube",
      videoId,
      title: sanitizeText(rawTitle, 120, `YouTube (${videoId})`),
      author: sanitizeText(rawAuthor, 80, ""),
    });
  }

  return items;
}

/**
 * Parses YouTube watch-page radio mix `playlistPanelVideoRenderer` blocks into
 * similar track metadata items using bounded string scanning.
 * @param {string} html
 * @param {string} [seedVideoId]
 * @param {number} [maxItems]
 * @returns {Array<{ provider: "youtube", videoId: string, title: string, author: string }>}
 */
export function parseYouTubeRadioHtml(html, seedVideoId = "", maxItems = 25) {
  if (typeof html !== "string" || !html) return [];
  const limit = Math.max(1, Math.min(MAX_MUSIC_QUEUE, Number(maxItems) || 25));
  const items = [];
  const seen = new Set();
  if (VIDEO_ID_RE.test(seedVideoId)) seen.add(seedVideoId);
  const marker = '"playlistPanelVideoRenderer":{';
  let cursor = 0;

  while (items.length < limit) {
    const start = html.indexOf(marker, cursor);
    if (start === -1) break;
    const blockEnd = Math.min(html.length, start + 4096);
    const nextMarker = html.indexOf(marker, start + marker.length);
    const sliceEnd = nextMarker !== -1 && nextMarker < blockEnd ? nextMarker : blockEnd;
    const block = html.slice(start, sliceEnd);
    cursor = start + marker.length;

    const vidMatch = block.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
    if (!vidMatch) continue;
    const videoId = vidMatch[1];
    if (seen.has(videoId)) continue;
    seen.add(videoId);

    const titleSimpleMatch = block.match(/"title":\{[\s\S]{0,400}?"simpleText":"((?:\\.|[^"\\])*)"/);
    const titleRunsMatch = !titleSimpleMatch
      ? block.match(/"title":\{"runs":\[\{"text":"((?:\\.|[^"\\])*)"/)
      : null;
    const rawTitle = titleSimpleMatch
      ? unescapeJsonString(titleSimpleMatch[1])
      : titleRunsMatch
        ? unescapeJsonString(titleRunsMatch[1])
        : "";

    const longBylineMatch = block.match(/"longBylineText":\{"runs":\[\{"text":"((?:\\.|[^"\\])*)"/);
    const shortBylineMatch = !longBylineMatch
      ? block.match(/"shortBylineText":\{"runs":\[\{"text":"((?:\\.|[^"\\])*)"/)
      : null;
    const rawAuthor = longBylineMatch
      ? unescapeJsonString(longBylineMatch[1])
      : shortBylineMatch
        ? unescapeJsonString(shortBylineMatch[1])
        : "";

    items.push({
      provider: "youtube",
      videoId,
      title: sanitizeText(rawTitle, 120, `YouTube (${videoId})`),
      author: sanitizeText(rawAuthor, 80, ""),
    });
  }

  return items;
}

/**
 * Parses YouTube Music (`WEB_REMIX`) or YouTube (`WEB`) InnerTube
 * `/youtubei/v1/next` JSON responses for radio mixes.
 * @param {any} data
 * @param {string} [seedVideoId]
 * @param {number} [maxItems]
 * @returns {Array<{ provider: "youtube", videoId: string, title: string, author: string }>}
 */
export function parseYouTubeRadioJson(data, seedVideoId = "", maxItems = 25) {
  const ytmContents =
    data?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
      ?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents;
  const webContents =
    data?.contents?.twoColumnWatchNextResults?.playlist?.playlist?.contents;
  const contents =
    Array.isArray(ytmContents) && ytmContents.length > 0 ? ytmContents : webContents;
  if (!Array.isArray(contents)) return [];

  const limit = Math.max(1, Math.min(MAX_MUSIC_QUEUE, Number(maxItems) || 25));
  const seen = new Set();
  if (VIDEO_ID_RE.test(seedVideoId)) seen.add(seedVideoId);

  const candidates = [];
  for (const entry of contents) {
    const renderer = entry?.playlistPanelVideoRenderer;
    const videoId = typeof renderer?.videoId === "string" ? renderer.videoId : "";
    if (!VIDEO_ID_RE.test(videoId) || seen.has(videoId)) continue;
    seen.add(videoId);

    const rawTitle =
      typeof renderer?.title?.simpleText === "string"
        ? renderer.title.simpleText
        : typeof renderer?.title?.runs?.[0]?.text === "string"
          ? renderer.title.runs[0].text
          : "";
    const rawAuthor =
      typeof renderer?.longBylineText?.runs?.[0]?.text === "string"
        ? renderer.longBylineText.runs[0].text
        : typeof renderer?.shortBylineText?.runs?.[0]?.text === "string"
          ? renderer.shortBylineText.runs[0].text
          : "";

    candidates.push({
      provider: "youtube",
      videoId,
      title: sanitizeText(rawTitle, 120, `YouTube (${videoId})`),
      author: sanitizeText(rawAuthor, 80, ""),
    });
  }

  // Prefer artist diversity first (up to 4 tracks per artist), then backfill if needed.
  const picked = [];
  const overflow = [];
  const artistCounts = new Map();
  for (const item of candidates) {
    const key = item.author.toLowerCase();
    const count = key ? artistCounts.get(key) || 0 : 0;
    if (!key || count < 4) {
      if (key) artistCounts.set(key, count + 1);
      picked.push(item);
      if (picked.length >= limit) break;
    } else {
      overflow.push(item);
    }
  }
  while (picked.length < limit && overflow.length > 0) {
    picked.push(overflow.shift());
  }
  return picked;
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

function getHistory(state) {
  return Array.isArray(state?.history) ? state.history : [];
}

function pushHistory(prevHistory, item) {
  const base = Array.isArray(prevHistory) ? prevHistory : [];
  if (!item) return base;
  const next = [...base, item];
  return next.length > MAX_MUSIC_HISTORY ? next.slice(next.length - MAX_MUSIC_HISTORY) : next;
}

function advanceQueue(currentState, nowMs) {
  const queue = Array.isArray(currentState?.queue) ? currentState.queue : [];
  const nextHistory = pushHistory(getHistory(currentState), currentState?.current);
  if (queue.length === 0) {
    if (nextHistory.length === 0) return null;
    return {
      current: null,
      queue: [],
      history: nextHistory,
      playing: false,
      positionSec: 0,
      updatedAt: nowMs,
    };
  }
  const [nextItem, ...rest] = queue;
  return {
    current: nextItem,
    queue: rest,
    history: nextHistory,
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
      const history = getHistory(base);
      if (!base?.current) {
        return {
          changed: true,
          state: { current: item, queue: [], history, playing: true, positionSec: 0, updatedAt: nowMs },
        };
      }
      return { changed: true, state: { ...base, queue: [...existingQueue, item], history } };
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
      const history = getHistory(base);
      if (base?.current) {
        const available = Math.max(0, MAX_MUSIC_QUEUE - existingQueue.length);
        if (available === 0) {
          return { changed: false, state: base, error: "MUSIC_QUEUE_FULL" };
        }
        return {
          changed: true,
          state: { ...base, queue: [...existingQueue, ...valid.slice(0, available)], history },
        };
      }
      const [first, ...rest] = valid;
      return {
        changed: true,
        state: {
          current: first,
          queue: rest.slice(0, MAX_MUSIC_QUEUE),
          history,
          playing: true,
          positionSec: 0,
          updatedAt: nowMs,
        },
      };
    }

    case "replace-batch": {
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
      const nextHistory = pushHistory(getHistory(base), base?.current);
      const [first, ...rest] = valid;
      return {
        changed: true,
        state: {
          current: first,
          queue: rest.slice(0, MAX_MUSIC_QUEUE),
          history: nextHistory,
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
      const expectedItemId = typeof actionMsg?.expectedItemId === "string" ? actionMsg.expectedItemId : "";
      if (expectedItemId && base.current.id !== expectedItemId) {
        return { changed: false, state: base };
      }
      return { changed: true, state: advanceQueue(base, nowMs) };
    }

    case "ended": {
      const endedId = String(actionMsg?.itemId || "");
      if (!base?.current || !endedId || endedId !== base.current.id) {
        return { changed: false, state: base };
      }
      return { changed: true, state: advanceQueue(base, nowMs) };
    }

    case "jump": {
      if (!base) return { changed: false, state: base };
      const itemId = String(actionMsg?.itemId || "");
      if (!itemId) return { changed: false, state: base };

      if (base.current?.id === itemId) {
        return {
          changed: true,
          state: { ...base, playing: true, positionSec: 0, updatedAt: nowMs },
        };
      }

      const existingQueue = Array.isArray(base.queue) ? base.queue : [];
      const qIdx = existingQueue.findIndex((item) => item.id === itemId);
      if (qIdx !== -1) {
        const target = existingQueue[qIdx];
        const nextQueue = existingQueue.filter((item) => item.id !== itemId);
        const nextHistory = pushHistory(getHistory(base), base.current);
        return {
          changed: true,
          state: {
            current: target,
            queue: nextQueue,
            history: nextHistory,
            playing: true,
            positionSec: 0,
            updatedAt: nowMs,
          },
        };
      }

      const existingHistory = getHistory(base);
      const hIdx = existingHistory.findIndex((item) => item.id === itemId);
      if (hIdx !== -1) {
        const target = existingHistory[hIdx];
        const replayed = { ...target, id: makeItemId(nowMs, 0) };
        const filteredHistory = existingHistory.filter((_, idx) => idx !== hIdx);
        const nextHistory = pushHistory(filteredHistory, base.current);
        return {
          changed: true,
          state: {
            current: replayed,
            queue: existingQueue,
            history: nextHistory,
            playing: true,
            positionSec: 0,
            updatedAt: nowMs,
          },
        };
      }

      return { changed: false, state: base };
    }

    case "play-next": {
      const existingQueue = Array.isArray(base?.queue) ? base.queue : [];
      const history = getHistory(base);
      const itemId = typeof actionMsg?.itemId === "string" ? actionMsg.itemId : "";
      if (itemId) {
        const idx = existingQueue.findIndex((item) => item.id === itemId);
        if (idx === -1) return { changed: false, state: base };
        if (idx === 0) return { changed: false, state: base };
        const target = existingQueue[idx];
        const nextQueue = [target, ...existingQueue.filter((_, i) => i !== idx)];
        return { changed: true, state: { ...base, queue: nextQueue, history } };
      }

      const built = buildQueueItem(actionMsg, actor, nowMs, 0);
      if (!built) {
        return { changed: false, state: base, error: "INVALID_MUSIC_URL" };
      }
      if (!base?.current) {
        return {
          changed: true,
          state: { current: built, queue: [], history, playing: true, positionSec: 0, updatedAt: nowMs },
        };
      }
      const nextQueue = [built, ...existingQueue].slice(0, MAX_MUSIC_QUEUE);
      return { changed: true, state: { ...base, queue: nextQueue, history } };
    }

    case "reorder": {
      if (!base) return { changed: false, state: base };
      const itemId = String(actionMsg?.itemId || "");
      const targetItemId = String(actionMsg?.targetItemId || "");
      const position = actionMsg?.position === "after" ? "after" : "before";
      if (!itemId || !targetItemId || itemId === targetItemId) {
        return { changed: false, state: base };
      }
      const existingQueue = Array.isArray(base.queue) ? base.queue : [];
      const fromIdx = existingQueue.findIndex((item) => item.id === itemId);
      const targetIdx = existingQueue.findIndex((item) => item.id === targetItemId);
      if (fromIdx === -1 || targetIdx === -1) {
        return { changed: false, state: base };
      }
      const moving = existingQueue[fromIdx];
      const without = existingQueue.filter((_, i) => i !== fromIdx);
      const newTargetIdx = without.findIndex((item) => item.id === targetItemId);
      const insertAt = position === "after" ? newTargetIdx + 1 : newTargetIdx;
      const nextQueue = [...without.slice(0, insertAt), moving, ...without.slice(insertAt)];
      if (nextQueue.every((item, i) => item.id === existingQueue[i].id)) {
        return { changed: false, state: base };
      }
      return { changed: true, state: { ...base, queue: nextQueue } };
    }

    case "shuffle": {
      const existingQueue = Array.isArray(base?.queue) ? base.queue : [];
      if (!base || existingQueue.length < 2) return { changed: false, state: base };
      const shuffled = [...existingQueue];
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      if (shuffled.every((item, i) => item.id === existingQueue[i].id)) {
        [shuffled[0], shuffled[1]] = [shuffled[1], shuffled[0]];
      }
      return { changed: true, state: { ...base, queue: shuffled } };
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

    case "clear-history": {
      if (!base) return { changed: false, state: null };
      const history = getHistory(base);
      if (history.length === 0) return { changed: false, state: base };
      const existingQueue = Array.isArray(base.queue) ? base.queue : [];
      if (!base.current && existingQueue.length === 0) {
        return { changed: true, state: null };
      }
      return { changed: true, state: { ...base, history: [] } };
    }

    case "clear": {
      if (!base) return { changed: false, state: null };
      const history = getHistory(base);
      if (!base.current && (!Array.isArray(base.queue) || base.queue.length === 0)) {
        return { changed: false, state: base };
      }
      if (history.length === 0) {
        return { changed: true, state: null };
      }
      return {
        changed: true,
        state: {
          current: null,
          queue: [],
          history,
          playing: false,
          positionSec: 0,
          updatedAt: nowMs,
        },
      };
    }

    default:
      return { changed: false, state: base, error: "INVALID_MUSIC_ACTION" };
  }
}

/**
 * Detects a valid saved playlist/bookmark source: YouTube/YT Music playlists,
 * SoundCloud tracks/sets, or direct HTTPS audio/stream links.
 * @param {unknown} raw
 * @returns {{ kind: "youtube-playlist" | "soundcloud" | "audio", url: string, listId?: string } | null}
 */
export function parseSavedPlaylistSource(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const listId = parseYouTubePlaylistId(trimmed);
  if (listId) {
    return {
      kind: "youtube-playlist",
      listId,
      url: `https://www.youtube.com/playlist?list=${listId}`,
    };
  }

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
      return { kind: "soundcloud", url: parsed.toString() };
    }
    return null;
  }

  if (DIRECT_AUDIO_EXT_RE.test(parsed.pathname)) {
    return { kind: "audio", url: parsed.toString() };
  }

  return null;
}

/**
 * Pure reducer for lightweight server-saved playlists and audio links.
 * @param {Array<any> | null | undefined} playlists
 * @param {any} actionMsg
 * @param {{ clientId: string, nickname: string }} actor
 * @param {"owner" | "admin" | "member"} callerRole
 * @param {number} [nowMs]
 */
export function applySavedPlaylistAction(
  playlists,
  actionMsg,
  actor,
  callerRole,
  nowMs = Date.now()
) {
  const list = Array.isArray(playlists) ? playlists : [];
  const action = String(actionMsg?.action || "").trim();
  const isMod = callerRole === "owner" || callerRole === "admin";

  switch (action) {
    case "save": {
      if (list.length >= MAX_SAVED_PLAYLISTS) {
        return { changed: false, playlists: list, error: "PLAYLIST_LIMIT_REACHED" };
      }
      const name = sanitizeText(actionMsg?.name, 80, "");
      if (!name) {
        return { changed: false, playlists: list, error: "INVALID_PLAYLIST_NAME" };
      }
      const rawUrl = typeof actionMsg?.url === "string" ? actionMsg.url.trim() : "";
      const parsed = parseSavedPlaylistSource(rawUrl);
      if (!parsed) {
        return { changed: false, playlists: list, error: "INVALID_PLAYLIST_URL" };
      }
      const isDup = parsed.listId
        ? list.some((p) => p.listId === parsed.listId)
        : list.some((p) => p.url === parsed.url);
      if (isDup) {
        return { changed: false, playlists: list, error: "PLAYLIST_DUPLICATE" };
      }
      const entry = {
        id: `pl-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        url: parsed.url,
        kind: parsed.kind,
        ...(parsed.listId ? { listId: parsed.listId } : {}),
        addedBy: sanitizeText(actor?.nickname, 40, "Member"),
        addedByClientId: String(actor?.clientId || ""),
        createdAt: nowMs,
      };
      return { changed: true, playlists: [...list, entry] };
    }

    case "rename": {
      const id = String(actionMsg?.id || "");
      const target = list.find((p) => p.id === id);
      if (!target) return { changed: false, playlists: list };
      if (!isMod && target.addedByClientId !== actor?.clientId) {
        return { changed: false, playlists: list, error: "FORBIDDEN" };
      }
      const name = sanitizeText(actionMsg?.name, 80, "");
      if (!name) {
        return { changed: false, playlists: list, error: "INVALID_PLAYLIST_NAME" };
      }
      if (target.name === name) return { changed: false, playlists: list };
      return {
        changed: true,
        playlists: list.map((p) => (p.id === id ? { ...p, name } : p)),
      };
    }

    case "delete": {
      const id = String(actionMsg?.id || "");
      const target = list.find((p) => p.id === id);
      if (!target) return { changed: false, playlists: list };
      if (!isMod && target.addedByClientId !== actor?.clientId) {
        return { changed: false, playlists: list, error: "FORBIDDEN" };
      }
      return { changed: true, playlists: list.filter((p) => p.id !== id) };
    }

    default:
      return { changed: false, playlists: list, error: "INVALID_PLAYLIST_ACTION" };
  }
}
