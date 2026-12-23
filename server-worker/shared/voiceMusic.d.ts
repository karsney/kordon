export const MAX_MUSIC_QUEUE: number;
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

export interface VoiceMusicStateData {
  current: MusicQueueItemData | null;
  queue: MusicQueueItemData[];
  playing: boolean;
  positionSec: number;
  updatedAt: number;
}

export interface VoiceMusicActionInput {
  action: "enqueue" | "enqueue-batch" | "play" | "pause" | "seek" | "skip" | "remove" | "clear" | "ended";
  videoId?: string;
  url?: string;
  sourceUrl?: string;
  thumbnailUrl?: string;
  title?: string;
  author?: string;
  items?: MusicTrackInput[];
  positionSec?: number;
  itemId?: string;
}

export interface VoiceMusicActor {
  clientId: string;
  nickname: string;
}

export function parseYouTubeVideoId(raw: unknown): string | null;
export function parseYouTubePlaylistId(raw: unknown): string | null;
export function parseMusicSource(raw: unknown): ParsedMusicSource | null;
export function parseYouTubePlaylistXml(
  xml: string,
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
