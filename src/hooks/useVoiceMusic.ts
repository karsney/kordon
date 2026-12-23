import { useCallback, useEffect, useState } from "react";
import type { ClientToServerMessage, RoomSnapshot, VoiceMusicState } from "../types/protocol";
import {
  deriveAudioTitle,
  fetchSoundCloudMeta,
  fetchYouTubePlaylist,
  fetchYouTubeTrackMeta,
  parseMusicSource,
  parseYouTubePlaylistId,
  parseYouTubeVideoId,
} from "../lib/youtubeEmbed";

const MUSIC_VOLUME_KEY = "kordon.musicVolume.v1";
const DEFAULT_MUSIC_VOLUME = 30;

function loadMusicVolume(): number {
  try {
    const raw = localStorage.getItem(MUSIC_VOLUME_KEY);
    if (raw === null) return DEFAULT_MUSIC_VOLUME;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_MUSIC_VOLUME;
    return Math.max(0, Math.min(100, Math.round(parsed)));
  } catch {
    return DEFAULT_MUSIC_VOLUME;
  }
}

function saveMusicVolume(volume: number): void {
  try {
    localStorage.setItem(MUSIC_VOLUME_KEY, String(volume));
  } catch {
    // ignore storage errors
  }
}

interface UseVoiceMusicOptions {
  room: RoomSnapshot | null;
  channelId: string | null;
  serverUrl: string;
  sendSignalMessage: (msg: ClientToServerMessage) => void;
}

export interface VoiceMusicController {
  activeMusic: VoiceMusicState | null;
  volume: number;
  localMuted: boolean;
  adding: boolean;
  inputError: "invalidUrl" | "queueFull" | null;
  embedError: boolean;
  durationSec: number;
  livePositionSec: number;
  setVolume: (next: number) => void;
  toggleMuted: () => void;
  setEmbedError: (value: boolean) => void;
  setPlayerProgress: (positionSec: number, durationSec: number) => void;
  clearInputError: () => void;
  enqueueUrl: (rawUrl: string) => Promise<boolean>;
  play: () => void;
  pause: () => void;
  seek: (positionSec: number) => void;
  skip: () => void;
  removeItem: (itemId: string) => void;
  clear: () => void;
  reportEnded: (itemId: string) => void;
}

export function useVoiceMusic({
  room,
  channelId,
  serverUrl,
  sendSignalMessage,
}: UseVoiceMusicOptions): VoiceMusicController {
  const [volume, setVolumeState] = useState<number>(() => loadMusicVolume());
  const [localMuted, setLocalMuted] = useState(false);
  const [adding, setAdding] = useState(false);
  const [inputError, setInputError] = useState<"invalidUrl" | "queueFull" | null>(null);
  const [embedError, setEmbedError] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [livePositionSec, setLivePositionSec] = useState(0);

  const activeMusic = (channelId && room?.voiceMusic?.[channelId]) || null;
  const activeItemId = activeMusic?.current?.id ?? null;

  useEffect(() => {
    setEmbedError(false);
    setDurationSec(0);
    setLivePositionSec(activeMusic?.positionSec ?? 0);
  }, [activeItemId, channelId]);

  const setVolume = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(next)));
    setVolumeState(clamped);
    saveMusicVolume(clamped);
    if (clamped > 0) setLocalMuted(false);
  }, []);

  const toggleMuted = useCallback(() => setLocalMuted((prev) => !prev), []);

  const setPlayerProgress = useCallback((positionSec: number, nextDurationSec: number) => {
    if (Number.isFinite(positionSec) && positionSec >= 0) setLivePositionSec(positionSec);
    if (Number.isFinite(nextDurationSec) && nextDurationSec > 0) setDurationSec(nextDurationSec);
  }, []);

  const clearInputError = useCallback(() => setInputError(null), []);

  const sendAction = useCallback(
    (payload: Omit<Extract<ClientToServerMessage, { type: "music-action" }>, "type" | "channelId">) => {
      if (!channelId) return;
      sendSignalMessage({ type: "music-action", channelId, ...payload });
    },
    [channelId, sendSignalMessage]
  );

  const enqueueUrl = useCallback(
    async (rawUrl: string): Promise<boolean> => {
      if (!channelId) return false;
      const trimmed = rawUrl.trim();
      const playlistId = parseYouTubePlaylistId(trimmed);
      const singleSource = parseMusicSource(trimmed);

      if (!playlistId && !singleSource) {
        setInputError("invalidUrl");
        return false;
      }
      if (activeMusic?.current && activeMusic.queue.length >= 25) {
        setInputError("queueFull");
        return false;
      }

      setInputError(null);
      setAdding(true);
      try {
        if (playlistId) {
          const listItems = await fetchYouTubePlaylist(serverUrl, playlistId);
          if (listItems.length > 0) {
            const startVideoId = parseYouTubeVideoId(trimmed);
            const ordered = startVideoId
              ? [
                  ...listItems.filter((item) => item.videoId === startVideoId),
                  ...listItems.filter((item) => item.videoId !== startVideoId),
                ]
              : listItems;
            sendAction({ action: "enqueue-batch", items: ordered });
            return true;
          }
        }

        if (!singleSource) {
          setInputError("invalidUrl");
          return false;
        }

        if (singleSource.provider === "youtube" && singleSource.videoId) {
          const meta = await fetchYouTubeTrackMeta(singleSource.videoId);
          sendAction({ action: "enqueue", videoId: singleSource.videoId, title: meta.title, author: meta.author });
          return true;
        }

        if (singleSource.provider === "soundcloud" && singleSource.sourceUrl) {
          const meta = await fetchSoundCloudMeta(singleSource.sourceUrl);
          sendAction({
            action: "enqueue",
            sourceUrl: singleSource.sourceUrl,
            title: meta.title,
            author: meta.author,
            thumbnailUrl: meta.thumbnailUrl,
          });
          return true;
        }

        if (singleSource.provider === "audio" && singleSource.sourceUrl) {
          sendAction({
            action: "enqueue",
            sourceUrl: singleSource.sourceUrl,
            title: deriveAudioTitle(singleSource.sourceUrl),
            author: new URL(singleSource.sourceUrl).hostname,
          });
          return true;
        }

        setInputError("invalidUrl");
        return false;
      } finally {
        setAdding(false);
      }
    },
    [activeMusic, channelId, sendAction, serverUrl]
  );

  const play = useCallback(() => sendAction({ action: "play" }), [sendAction]);
  const pause = useCallback(() => sendAction({ action: "pause" }), [sendAction]);
  const seek = useCallback(
    (positionSec: number) => {
      const clamped = Math.max(0, positionSec);
      setLivePositionSec(clamped);
      sendAction({ action: "seek", positionSec: clamped });
    },
    [sendAction]
  );
  const skip = useCallback(() => sendAction({ action: "skip" }), [sendAction]);
  const removeItem = useCallback((itemId: string) => sendAction({ action: "remove", itemId }), [sendAction]);
  const clear = useCallback(() => sendAction({ action: "clear" }), [sendAction]);
  const reportEnded = useCallback((itemId: string) => sendAction({ action: "ended", itemId }), [sendAction]);

  return {
    activeMusic,
    volume,
    localMuted,
    adding,
    inputError,
    embedError,
    durationSec,
    livePositionSec,
    setVolume,
    toggleMuted,
    setEmbedError,
    setPlayerProgress,
    clearInputError,
    enqueueUrl,
    play,
    pause,
    seek,
    skip,
    removeItem,
    clear,
    reportEnded,
  };
}
