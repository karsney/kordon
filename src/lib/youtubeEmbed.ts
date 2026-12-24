import {
  parseMusicSource,
  parseYouTubePlaylistId,
  parseYouTubeVideoId,
  type MusicProvider,
} from "../../server-worker/shared/voiceMusic.js";
import { serverHttpBase } from "./fileAttachment";

export { parseMusicSource, parseYouTubePlaylistId, parseYouTubeVideoId };
export type { MusicProvider };

const YOUTUBE_EMBED_ORIGIN = "https://www.youtube.com";
const SOUNDCLOUD_WIDGET_ORIGIN = "https://w.soundcloud.com";

export interface TrackMeta {
  title: string;
  author: string;
  thumbnailUrl?: string;
}

export interface PlaylistTrackMeta {
  provider: "youtube";
  videoId: string;
  title: string;
  author: string;
}

export interface PlaylistFetchResult {
  items: PlaylistTrackMeta[];
  source: "html" | "rss";
}

export function buildYouTubeEmbedUrl(videoId: string): string {
  const params = new URLSearchParams({
    enablejsapi: "1",
    playsinline: "1",
    rel: "0",
    controls: "0",
    modestbranding: "1",
  });
  if (typeof window !== "undefined" && window.location.origin.startsWith("http")) {
    params.set("origin", window.location.origin);
  }
  return `${YOUTUBE_EMBED_ORIGIN}/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
}

export function buildSoundCloudEmbedUrl(sourceUrl: string): string {
  const params = new URLSearchParams({
    url: sourceUrl,
    auto_play: "false",
    hide_related: "true",
    show_comments: "false",
    show_user: "false",
    show_reposts: "false",
    show_teaser: "false",
    visual: "false",
  });
  return `${SOUNDCLOUD_WIDGET_ORIGIN}/player/?${params.toString()}`;
}

export function getYouTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;
}

export function deriveAudioTitle(sourceUrl: string): string {
  try {
    const parsed = new URL(sourceUrl);
    const seg = parsed.pathname.split("/").filter(Boolean).pop() || "";
    const decoded = decodeURIComponent(seg).replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim();
    return decoded ? decoded.slice(0, 120) : parsed.hostname;
  } catch {
    return "Audio";
  }
}

export async function fetchYouTubeTrackMeta(videoId: string): Promise<TrackMeta> {
  const fallback: TrackMeta = { title: `YouTube (${videoId})`, author: "" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    const oembedUrl = `${YOUTUBE_EMBED_ORIGIN}/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
    const res = await fetch(oembedUrl, { signal: controller.signal });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { title?: unknown; author_name?: unknown };
    const title = typeof data.title === "string" && data.title.trim() ? data.title.trim().slice(0, 120) : fallback.title;
    const author = typeof data.author_name === "string" ? data.author_name.trim().slice(0, 80) : "";
    return { title, author };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchSoundCloudMeta(sourceUrl: string): Promise<TrackMeta> {
  const fallback: TrackMeta = { title: deriveAudioTitle(sourceUrl), author: "SoundCloud" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const oembedUrl = `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(sourceUrl)}`;
    const res = await fetch(oembedUrl, { signal: controller.signal });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { title?: unknown; author_name?: unknown; thumbnail_url?: unknown };
    const title = typeof data.title === "string" && data.title.trim() ? data.title.trim().slice(0, 120) : fallback.title;
    const author = typeof data.author_name === "string" ? data.author_name.trim().slice(0, 80) : "SoundCloud";
    const thumbnailUrl =
      typeof data.thumbnail_url === "string" && data.thumbnail_url.startsWith("https://")
        ? data.thumbnail_url
        : undefined;
    return { title, author, thumbnailUrl };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchYouTubePlaylist(
  serverUrl: string,
  playlistId: string
): Promise<PlaylistFetchResult> {
  const base = serverHttpBase(String(serverUrl || "").trim()).replace(/\/+$/, "");
  if (!base.startsWith("http")) return { items: [], source: "rss" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${base}/api/music/playlist?list=${encodeURIComponent(playlistId)}`, {
      signal: controller.signal,
    });
    if (!res.ok) return { items: [], source: "rss" };
    const data = (await res.json()) as { items?: unknown; source?: unknown };
    if (!Array.isArray(data.items)) return { items: [], source: "rss" };
    const items = data.items.filter(
      (item): item is PlaylistTrackMeta =>
        Boolean(item) &&
        typeof (item as PlaylistTrackMeta).videoId === "string" &&
        typeof (item as PlaylistTrackMeta).title === "string"
    );
    return { items, source: data.source === "html" ? "html" : "rss" };
  } catch {
    return { items: [], source: "rss" };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchYouTubeRadio(
  serverUrl: string,
  videoId: string
): Promise<PlaylistTrackMeta[]> {
  const base = serverHttpBase(String(serverUrl || "").trim()).replace(/\/+$/, "");
  if (!base.startsWith("http") || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${base}/api/music/radio?v=${encodeURIComponent(videoId)}`, {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: unknown };
    if (!Array.isArray(data.items)) return [];
    return data.items.filter(
      (item): item is PlaylistTrackMeta =>
        Boolean(item) &&
        typeof (item as PlaylistTrackMeta).videoId === "string" &&
        typeof (item as PlaylistTrackMeta).title === "string"
    );
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export function sendYouTubeCommand(
  iframe: HTMLIFrameElement | null,
  func: string,
  args: unknown[] = []
): void {
  const win = iframe?.contentWindow;
  if (!win) return;
  try {
    win.postMessage(JSON.stringify({ event: "command", func, args }), YOUTUBE_EMBED_ORIGIN);
  } catch {
    // ignore unreachable iframe
  }
}

export function sendSoundCloudCommand(
  iframe: HTMLIFrameElement | null,
  method: string,
  value?: unknown
): void {
  const win = iframe?.contentWindow;
  if (!win) return;
  try {
    const payload = value === undefined ? { method } : { method, value };
    win.postMessage(JSON.stringify(payload), SOUNDCLOUD_WIDGET_ORIGIN);
  } catch {
    // ignore unreachable iframe
  }
}

export function formatMusicTime(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const secStr = secs < 10 ? `0${secs}` : String(secs);
  if (hrs > 0) {
    const minStr = mins < 10 ? `0${mins}` : String(mins);
    return `${hrs}:${minStr}:${secStr}`;
  }
  return `${mins}:${secStr}`;
}
