export const MAX_MUSIC_QUEUE: number;
export const MAX_MUSIC_HISTORY: number;
export const MAX_SAVED_PLAYLISTS: number;
export const MAX_MUSIC_DURATION_SEC: number;

export type MusicProvider = "youtube" | "soundcloud" | "audio";

export interface ParsedMusicSource {
  provider: MusicProvider;
  videoId?: string;
  sourceUrl?: string;
}

export interface MusicTrackInput {
  provider?: MusicProvider;
  videoId?: string;
  url?: string;
  sourceUrl?: string;
  thumbnailUrl?: string;
  title?: string;
  author?: string;
}

export interface MusicQueueItemData {
  id: string;
  provider?: MusicProvider;
  videoId: string;
  sourceUrl?: string;
  thumbnailUrl?: string;
  title: string;
  author: string;
  addedById: string;
  addedByName: string;
  addedAt: number;
}

export type SavedPlaylistKind = "youtube-playlist" | "soundcloud" | "audio";

export interface SavedMusicPlaylistData {
  id: string;
  name: string;
  url: string;
  listId?: string;
  kind?: SavedPlaylistKind;
  addedBy: string;
  addedByClientId: string;
  createdAt: number;
}

export interface VoiceMusicStateData {
  current: MusicQueueItemData | null;
  queue: MusicQueueItemData[];
  history?: MusicQueueItemData[];
  playing: boolean;
  positionSec: number;
  updatedAt: number;
}

export interface VoiceMusicActionInput {
  action:
    | "enqueue"
    | "enqueue-batch"
    | "replace-batch"
    | "play"
    | "pause"
    | "seek"
    | "skip"
    | "jump"
    | "play-next"
    | "reorder"
    | "shuffle"
    | "remove"
    | "clear"
    | "clear-history"
    | "ended";
  videoId?: string;
  url?: string;
  sourceUrl?: string;
  thumbnailUrl?: string;
  title?: string;
  author?: string;
  items?: MusicTrackInput[];
  positionSec?: number;
  itemId?: string;
  expectedItemId?: string;
  targetItemId?: string;
  position?: "before" | "after";
}

export interface SavedPlaylistActionInput {
  action: "save" | "rename" | "delete";
  id?: string;
  name?: string;
  url?: string;
}

export interface VoiceMusicActor {
  clientId: string;
  nickname: string;
}

export function parseYouTubeVideoId(raw: unknown): string | null;
export function parseYouTubePlaylistId(raw: unknown): string | null;
export function parseSavedPlaylistSource(
  raw: unknown
): { kind: SavedPlaylistKind; url: string; listId?: string } | null;
export function parseMusicSource(raw: unknown): ParsedMusicSource | null;
export function parseYouTubePlaylistXml(
  xml: string,
  maxItems?: number
): Array<{ provider: "youtube"; videoId: string; title: string; author: string }>;
export function parseYouTubePlaylistHtml(
  html: string,
  maxItems?: number
): Array<{ provider: "youtube"; videoId: string; title: string; author: string }>;
export function parseYouTubeRadioHtml(
  html: string,
  seedVideoId?: string,
  maxItems?: number
): Array<{ provider: "youtube"; videoId: string; title: string; author: string }>;
export function parseYouTubeRadioJson(
  data: unknown,
  seedVideoId?: string,
  maxItems?: number
): Array<{ provider: "youtube"; videoId: string; title: string; author: string }>;

export function computeMusicPosition(
  state: Pick<VoiceMusicStateData, "playing" | "positionSec" | "updatedAt"> | null | undefined,
  nowMs?: number
): number;

export function applyVoiceMusicAction(
  currentState: VoiceMusicStateData | null | undefined,
  channelId: string,
  actionMsg: VoiceMusicActionInput,
  actor: VoiceMusicActor,
  nowMs?: number
): { changed: boolean; state: VoiceMusicStateData | null; error?: string };

export function applySavedPlaylistAction(
  playlists: SavedMusicPlaylistData[] | null | undefined,
  actionMsg: SavedPlaylistActionInput,
  actor: VoiceMusicActor,
  callerRole: "owner" | "admin" | "member",
  nowMs?: number
): { changed: boolean; playlists: SavedMusicPlaylistData[]; error?: string };
