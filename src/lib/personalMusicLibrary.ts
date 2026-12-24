import { parseMusicSource } from "../../server-worker/shared/voiceMusic.js";
import type { MusicProvider, MusicQueueItem } from "../types/protocol";
import type { PlaylistTrackMeta } from "./youtubeEmbed";

export const PERSONAL_MUSIC_STORAGE_KEY = "kordon.personalMusic.v1";
export const MAX_LIKED_TRACKS = 500;
export const MAX_PERSONAL_PLAYLISTS = 30;
export const MAX_PERSONAL_PLAYLIST_TRACKS = 200;

export interface PersonalTrack {
  key: string;
  provider: MusicProvider;
  videoId: string;
  sourceUrl?: string;
  thumbnailUrl?: string;
  title: string;
  author: string;
  addedAt: number;
}

export interface PersonalPlaylist {
  id: string;
  name: string;
  tracks: PersonalTrack[];
  createdAt: number;
  updatedAt: number;
}

export interface PersonalMusicLibrary {
  liked: PersonalTrack[];
  playlists: PersonalPlaylist[];
}

export type PersonalPlaylistError = "invalidName" | "duplicate" | "limitReached" | null;

export function emptyPersonalLibrary(): PersonalMusicLibrary {
  return { liked: [], playlists: [] };
}

function sanitizeText(value: unknown, maxLen: number, fallback = ""): string {
  const clean = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return clean ? clean.slice(0, maxLen) : fallback;
}

function sanitizeHttpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed.startsWith("https://")) return undefined;
  try {
    return new URL(trimmed).toString();
  } catch {
    return undefined;
  }
}

export function getTrackKey(input: Partial<Pick<PersonalTrack, "provider" | "videoId" | "sourceUrl">> | null | undefined): string {
  if (!input) return "";
  const source = parseMusicSource(input.videoId || input.sourceUrl || "");
  if (!source) return "";
  if (source.provider === "youtube" && source.videoId) return `yt:${source.videoId}`;
  if (source.provider === "soundcloud" && source.sourceUrl) return `sc:${source.sourceUrl}`;
  if (source.provider === "audio" && source.sourceUrl) return `audio:${source.sourceUrl}`;
  return "";
}

export function toPersonalTrack(
  input: Partial<MusicQueueItem> | PlaylistTrackMeta | PersonalTrack | null | undefined,
  nowMs = Date.now()
): PersonalTrack | null {
  if (!input) return null;
  const sourceUrlCandidate = "sourceUrl" in input ? input.sourceUrl : undefined;
  const thumbnailCandidate = "thumbnailUrl" in input ? input.thumbnailUrl : undefined;
  const source = parseMusicSource(input.videoId || sourceUrlCandidate || "");
  if (!source) return null;

  const key =
    source.provider === "youtube" && source.videoId
      ? `yt:${source.videoId}`
      : source.provider === "soundcloud" && source.sourceUrl
        ? `sc:${source.sourceUrl}`
        : source.provider === "audio" && source.sourceUrl
          ? `audio:${source.sourceUrl}`
          : "";
  if (!key) return null;

  const fallbackTitle =
    source.provider === "youtube"
      ? `YouTube (${source.videoId})`
      : source.provider === "soundcloud"
        ? "SoundCloud"
        : "Audio";
  const thumbnailUrl = sanitizeHttpsUrl(thumbnailCandidate);

  return {
    key,
    provider: source.provider,
    videoId: source.videoId || "",
    ...(source.sourceUrl ? { sourceUrl: source.sourceUrl } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    title: sanitizeText(input.title, 120, fallbackTitle),
    author: sanitizeText(input.author, 80, ""),
    addedAt: nowMs,
  };
}

function normalizeTrackList(raw: unknown, maxLen: number): PersonalTrack[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PersonalTrack[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Partial<PersonalTrack>;
    const normalized = toPersonalTrack(obj, typeof obj.addedAt === "number" ? obj.addedAt : Date.now());
    if (!normalized || seen.has(normalized.key)) continue;
    seen.add(normalized.key);
    out.push(normalized);
    if (out.length >= maxLen) break;
  }
  return out;
}

export function loadPersonalMusicLibrary(): PersonalMusicLibrary {
  try {
    const raw = localStorage.getItem(PERSONAL_MUSIC_STORAGE_KEY);
    if (!raw) return emptyPersonalLibrary();
    const parsed = JSON.parse(raw) as Partial<PersonalMusicLibrary>;
    if (!parsed || typeof parsed !== "object") return emptyPersonalLibrary();

    const liked = normalizeTrackList(parsed.liked, MAX_LIKED_TRACKS);
    const playlists: PersonalPlaylist[] = [];
    if (Array.isArray(parsed.playlists)) {
      const seenIds = new Set<string>();
      for (const entry of parsed.playlists) {
        if (!entry || typeof entry !== "object") continue;
        const p = entry as Partial<PersonalPlaylist>;
        const id = sanitizeText(p.id, 64);
        const name = sanitizeText(p.name, 80);
        if (!id || !name || seenIds.has(id)) continue;
        seenIds.add(id);
        const now = Date.now();
        playlists.push({
          id,
          name,
          tracks: normalizeTrackList(p.tracks, MAX_PERSONAL_PLAYLIST_TRACKS),
          createdAt: typeof p.createdAt === "number" ? p.createdAt : now,
          updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : now,
        });
        if (playlists.length >= MAX_PERSONAL_PLAYLISTS) break;
      }
    }
    return { liked, playlists };
  } catch {
    return emptyPersonalLibrary();
  }
}

export function savePersonalMusicLibrary(lib: PersonalMusicLibrary): boolean {
  try {
    localStorage.setItem(PERSONAL_MUSIC_STORAGE_KEY, JSON.stringify(lib));
    return true;
  } catch {
    return false;
  }
}

export function isTrackLiked(lib: PersonalMusicLibrary, input: Partial<PersonalTrack> | null | undefined): boolean {
  const key = getTrackKey(input);
  if (!key) return false;
  return lib.liked.some((t) => t.key === key);
}

export function toggleLikedTrack(
  lib: PersonalMusicLibrary,
  track: PersonalTrack
): { library: PersonalMusicLibrary; liked: boolean; limitReached?: boolean } {
  const exists = lib.liked.some((t) => t.key === track.key);
  if (exists) {
    return {
      library: { ...lib, liked: lib.liked.filter((t) => t.key !== track.key) },
      liked: false,
    };
  }
  if (lib.liked.length >= MAX_LIKED_TRACKS) {
    return { library: lib, liked: false, limitReached: true };
  }
  return {
    library: { ...lib, liked: [track, ...lib.liked] },
    liked: true,
  };
}

export function restorePersonalPlaylist(
  lib: PersonalMusicLibrary,
  playlist: PersonalPlaylist
): PersonalMusicLibrary {
  if (lib.playlists.some((p) => p.id === playlist.id)) return lib;
  if (lib.playlists.length >= MAX_PERSONAL_PLAYLISTS) return lib;
  return { ...lib, playlists: [playlist, ...lib.playlists] };
}

function makePlaylistId(nowMs: number): string {
  return `ppl-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createPersonalPlaylist(
  lib: PersonalMusicLibrary,
  rawName: string,
  initialTrack?: PersonalTrack | null,
  nowMs = Date.now()
): { library: PersonalMusicLibrary; playlist: PersonalPlaylist | null; error: PersonalPlaylistError } {
  const name = sanitizeText(rawName, 80);
  if (!name) return { library: lib, playlist: null, error: "invalidName" };
  if (lib.playlists.length >= MAX_PERSONAL_PLAYLISTS) {
    return { library: lib, playlist: null, error: "limitReached" };
  }
  const lower = name.toLocaleLowerCase();
  if (lib.playlists.some((p) => p.name.toLocaleLowerCase() === lower)) {
    return { library: lib, playlist: null, error: "duplicate" };
  }
  const playlist: PersonalPlaylist = {
    id: makePlaylistId(nowMs),
    name,
    tracks: initialTrack ? [initialTrack] : [],
    createdAt: nowMs,
    updatedAt: nowMs,
  };
  return {
    library: { ...lib, playlists: [playlist, ...lib.playlists] },
    playlist,
    error: null,
  };
}

export function deletePersonalPlaylist(lib: PersonalMusicLibrary, playlistId: string): PersonalMusicLibrary {
  return { ...lib, playlists: lib.playlists.filter((p) => p.id !== playlistId) };
}

export function isTrackInPersonalPlaylist(
  lib: PersonalMusicLibrary,
  playlistId: string,
  input: Partial<PersonalTrack> | null | undefined
): boolean {
  const key = getTrackKey(input);
  if (!key) return false;
  const pl = lib.playlists.find((p) => p.id === playlistId);
  return Boolean(pl?.tracks.some((t) => t.key === key));
}

export function addTrackToPersonalPlaylist(
  lib: PersonalMusicLibrary,
  playlistId: string,
  track: PersonalTrack,
  nowMs = Date.now()
): { library: PersonalMusicLibrary; added: boolean; error: PersonalPlaylistError } {
  const pl = lib.playlists.find((p) => p.id === playlistId);
  if (!pl) return { library: lib, added: false, error: null };
  if (pl.tracks.some((t) => t.key === track.key)) {
    return { library: lib, added: false, error: "duplicate" };
  }
  if (pl.tracks.length >= MAX_PERSONAL_PLAYLIST_TRACKS) {
    return { library: lib, added: false, error: "limitReached" };
  }
  const updated: PersonalPlaylist = {
    ...pl,
    tracks: [...pl.tracks, track],
    updatedAt: nowMs,
  };
  return {
    library: { ...lib, playlists: lib.playlists.map((p) => (p.id === playlistId ? updated : p)) },
    added: true,
    error: null,
  };
}

export function removeTrackFromPersonalPlaylist(
  lib: PersonalMusicLibrary,
  playlistId: string,
  trackKey: string,
  nowMs = Date.now()
): PersonalMusicLibrary {
  return {
    ...lib,
    playlists: lib.playlists.map((p) =>
      p.id === playlistId
        ? { ...p, tracks: p.tracks.filter((t) => t.key !== trackKey), updatedAt: nowMs }
        : p
    ),
  };
}
