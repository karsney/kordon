import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAX_MUSIC_QUEUE, MAX_SAVED_PLAYLISTS } from "../../server-worker/shared/voiceMusic.js";
import type {
  ClientToServerMessage,
  RoomSnapshot,
  SavedMusicPlaylist,
  VoiceMusicState,
} from "../types/protocol";
import {
  deriveAudioTitle,
  fetchSoundCloudMeta,
  fetchYouTubePlaylist,
  fetchYouTubeTrackMeta,
  parseMusicSource,
  parseYouTubePlaylistId,
  parseYouTubeVideoId,
  type PlaylistTrackMeta,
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

export type MusicInputError = "invalidUrl" | "queueFull" | null;
export type PlaylistFormError = "invalidName" | "invalidUrl" | "duplicate" | "limitReached" | null;

interface UseVoiceMusicOptions {
  room: RoomSnapshot | null;
  channelId: string | null;
  currentClientId?: string | null;
  serverUrl: string;
  sendSignalMessage: (msg: ClientToServerMessage) => void;
}

export interface VoiceMusicController {
  activeMusic: VoiceMusicState | null;
  savedPlaylists: SavedMusicPlaylist[];
  serverUrl: string;
  volume: number;
  localMuted: boolean;
  adding: boolean;
  inputError: MusicInputError;
  embedError: boolean;
  durationSec: number;
  livePositionSec: number;
  maxQueue: number;
  maxSavedPlaylists: number;
  setVolume: (next: number) => void;
  toggleMuted: () => void;
  setEmbedError: (value: boolean) => void;
  setPlayerProgress: (positionSec: number, durationSec: number) => void;
  clearInputError: () => void;
  enqueueUrl: (rawUrl: string) => Promise<boolean>;
  playPlaylistUrl: (rawUrl: string, mode: "replace" | "append") => Promise<boolean>;
  enqueueTrackNow: (track: PlaylistTrackMeta) => void;
  enqueueTrackNext: (track: PlaylistTrackMeta) => void;
  play: () => void;
  pause: () => void;
  seek: (positionSec: number) => void;
  skip: () => void;
  jumpToItem: (itemId: string) => void;
  playNextItem: (itemId: string) => void;
  reorderQueue: (itemId: string, targetItemId: string, position: "before" | "after") => void;
  removeItem: (itemId: string) => void;
  clear: () => void;
  clearHistory: () => void;
  reportEnded: (itemId: string) => void;
  savePlaylist: (name: string, rawUrl: string) => PlaylistFormError;
  deletePlaylist: (id: string) => void;
  canDeletePlaylist: (playlist: SavedMusicPlaylist) => boolean;
  fetchPlaylistTracks: (listId: string) => Promise<PlaylistTrackMeta[]>;
}

export function useVoiceMusic({
  room,
  channelId,
  currentClientId = null,
  serverUrl,
  sendSignalMessage,
}: UseVoiceMusicOptions): VoiceMusicController {
  const [volume, setVolumeState] = useState<number>(() => loadMusicVolume());
  const [localMuted, setLocalMuted] = useState(false);
  const [adding, setAdding] = useState(false);
  const [inputError, setInputError] = useState<MusicInputError>(null);
  const [embedError, setEmbedError] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [livePositionSec, setLivePositionSec] = useState(0);

  const channelIdRef = useRef<string | null>(channelId);
  channelIdRef.current = channelId;

  const activeMusic = (channelId && room?.voiceMusic?.[channelId]) || null;
  const savedPlaylists = useMemo(() => room?.musicPlaylists ?? [], [room?.musicPlaylists]);
  const activeItemId = activeMusic?.current?.id ?? null;

  const isModerator = useMemo(() => {
    if (!room || !currentClientId) return false;
    if (room.ownerId === currentClientId) return true;
    const peer = room.peers.find((p) => p.clientId === currentClientId);
    if (peer?.isOwner || peer?.role === "owner" || peer?.role === "admin") return true;
    const member = room.members?.find((m) => m.clientId === currentClientId);
    return Boolean(member?.isOwner || member?.role === "owner" || member?.role === "admin");
  }, [currentClientId, room]);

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
    (payload: Omit<Extract<ClientToServerMessage, { type: "music-action" }>, "type" | "channelId">, targetChannel?: string | null) => {
      const ch = targetChannel ?? channelIdRef.current;
      if (!ch) return;
      sendSignalMessage({ type: "music-action", channelId: ch, ...payload });
    },
    [sendSignalMessage]
  );

  const enqueueUrl = useCallback(
    async (rawUrl: string): Promise<boolean> => {
      const requestChannelId = channelIdRef.current;
      if (!requestChannelId) return false;
      const trimmed = rawUrl.trim();
      const playlistId = parseYouTubePlaylistId(trimmed);
      const singleSource = parseMusicSource(trimmed);

      if (!playlistId && !singleSource) {
        setInputError("invalidUrl");
        return false;
      }
      if (activeMusic?.current && activeMusic.queue.length >= MAX_MUSIC_QUEUE) {
        setInputError("queueFull");
        return false;
      }

      setInputError(null);
      setAdding(true);
      try {
        if (playlistId) {
          const { items: listItems } = await fetchYouTubePlaylist(serverUrl, playlistId);
          if (channelIdRef.current !== requestChannelId) return false;
          if (listItems.length > 0) {
            const startVideoId = parseYouTubeVideoId(trimmed);
            const ordered = startVideoId
              ? [
                  ...listItems.filter((item) => item.videoId === startVideoId),
                  ...listItems.filter((item) => item.videoId !== startVideoId),
                ]
              : listItems;
            sendAction({ action: "enqueue-batch", items: ordered }, requestChannelId);
            return true;
          }
        }

        if (!singleSource) {
          setInputError("invalidUrl");
          return false;
        }

        if (singleSource.provider === "youtube" && singleSource.videoId) {
          const meta = await fetchYouTubeTrackMeta(singleSource.videoId);
          if (channelIdRef.current !== requestChannelId) return false;
          sendAction(
            { action: "enqueue", videoId: singleSource.videoId, title: meta.title, author: meta.author },
            requestChannelId
          );
          return true;
        }

        if (singleSource.provider === "soundcloud" && singleSource.sourceUrl) {
          const meta = await fetchSoundCloudMeta(singleSource.sourceUrl);
          if (channelIdRef.current !== requestChannelId) return false;
          sendAction(
            {
              action: "enqueue",
              sourceUrl: singleSource.sourceUrl,
              title: meta.title,
              author: meta.author,
              thumbnailUrl: meta.thumbnailUrl,
            },
            requestChannelId
          );
          return true;
        }

        if (singleSource.provider === "audio" && singleSource.sourceUrl) {
          sendAction(
            {
              action: "enqueue",
              sourceUrl: singleSource.sourceUrl,
              title: deriveAudioTitle(singleSource.sourceUrl),
              author: new URL(singleSource.sourceUrl).hostname,
            },
            requestChannelId
          );
          return true;
        }

        setInputError("invalidUrl");
        return false;
      } finally {
        setAdding(false);
      }
    },
    [activeMusic, sendAction, serverUrl]
  );

  const playPlaylistUrl = useCallback(
    async (rawUrl: string, mode: "replace" | "append"): Promise<boolean> => {
      const requestChannelId = channelIdRef.current;
      if (!requestChannelId) return false;
      const listId = parseYouTubePlaylistId(rawUrl.trim());
      if (!listId) {
        setInputError("invalidUrl");
        return false;
      }
      if (mode === "append" && activeMusic?.current && activeMusic.queue.length >= MAX_MUSIC_QUEUE) {
        setInputError("queueFull");
        return false;
      }
      setInputError(null);
      setAdding(true);
      try {
        const { items } = await fetchYouTubePlaylist(serverUrl, listId);
        if (channelIdRef.current !== requestChannelId) return false;
        if (items.length === 0) {
          setInputError("invalidUrl");
          return false;
        }
        sendAction(
          { action: mode === "replace" ? "replace-batch" : "enqueue-batch", items },
          requestChannelId
        );
        return true;
      } finally {
        setAdding(false);
      }
    },
    [activeMusic, sendAction, serverUrl]
  );

  const enqueueTrackNow = useCallback(
    (track: PlaylistTrackMeta) => {
      sendAction({
        action: "replace-batch",
        items: [{ provider: "youtube", videoId: track.videoId, title: track.title, author: track.author }],
      });
    },
    [sendAction]
  );

  const enqueueTrackNext = useCallback(
    (track: PlaylistTrackMeta) => {
      sendAction({
        action: "play-next",
        videoId: track.videoId,
        title: track.title,
        author: track.author,
      });
    },
    [sendAction]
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
  const skip = useCallback(() => {
    sendAction({ action: "skip", expectedItemId: activeItemId ?? undefined });
  }, [activeItemId, sendAction]);
  const jumpToItem = useCallback((itemId: string) => sendAction({ action: "jump", itemId }), [sendAction]);
  const playNextItem = useCallback((itemId: string) => sendAction({ action: "play-next", itemId }), [sendAction]);
  const reorderQueue = useCallback(
    (itemId: string, targetItemId: string, position: "before" | "after") => {
      sendAction({ action: "reorder", itemId, targetItemId, position });
    },
    [sendAction]
  );
  const removeItem = useCallback((itemId: string) => sendAction({ action: "remove", itemId }), [sendAction]);
  const clear = useCallback(() => sendAction({ action: "clear" }), [sendAction]);
  const clearHistory = useCallback(() => sendAction({ action: "clear-history" }), [sendAction]);
  const reportEnded = useCallback((itemId: string) => sendAction({ action: "ended", itemId }), [sendAction]);

  const savePlaylist = useCallback(
    (rawName: string, rawUrl: string): PlaylistFormError => {
      const name = rawName.trim().slice(0, 80);
      if (!name) return "invalidName";
      const listId = parseYouTubePlaylistId(rawUrl.trim());
      if (!listId) return "invalidUrl";
      if (savedPlaylists.length >= MAX_SAVED_PLAYLISTS) return "limitReached";
      if (savedPlaylists.some((p) => p.listId === listId)) return "duplicate";
      sendSignalMessage({ type: "music-playlist", action: "save", name, url: rawUrl.trim() });
      return null;
    },
    [savedPlaylists, sendSignalMessage]
  );

  const deletePlaylist = useCallback(
    (id: string) => {
      sendSignalMessage({ type: "music-playlist", action: "delete", id });
    },
    [sendSignalMessage]
  );

  const canDeletePlaylist = useCallback(
    (playlist: SavedMusicPlaylist) => {
      if (isModerator) return true;
      return Boolean(currentClientId && playlist.addedByClientId === currentClientId);
    },
    [currentClientId, isModerator]
  );

  const fetchPlaylistTracks = useCallback(
    async (listId: string): Promise<PlaylistTrackMeta[]> => {
      const { items } = await fetchYouTubePlaylist(serverUrl, listId);
      return items;
    },
    [serverUrl]
  );

  return {
    activeMusic,
    savedPlaylists,
    serverUrl,
    volume,
    localMuted,
    adding,
    inputError,
    embedError,
    durationSec,
    livePositionSec,
    maxQueue: MAX_MUSIC_QUEUE,
    maxSavedPlaylists: MAX_SAVED_PLAYLISTS,
    setVolume,
    toggleMuted,
    setEmbedError,
    setPlayerProgress,
    clearInputError,
    enqueueUrl,
    playPlaylistUrl,
    enqueueTrackNow,
    enqueueTrackNext,
    play,
    pause,
    seek,
    skip,
    jumpToItem,
    playNextItem,
    reorderQueue,
    removeItem,
    clear,
    clearHistory,
    reportEnded,
    savePlaylist,
    deletePlaylist,
    canDeletePlaylist,
    fetchPlaylistTracks,
  };
}
