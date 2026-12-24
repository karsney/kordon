import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  MAX_MUSIC_QUEUE,
  MAX_SAVED_PLAYLISTS,
  parseSavedPlaylistSource,
} from "../../server-worker/shared/voiceMusic.js";
import { useI18n } from "../i18n";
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
  fetchYouTubeRadio,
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
  try { localStorage.setItem(MUSIC_VOLUME_KEY, String(volume)); } catch { /* ignore */ }
}

export interface MusicProgressSnapshot {
  positionSec: number;
  durationSec: number;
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
  radioLoading: boolean;
  inputError: MusicInputError;
  embedError: boolean;
  maxQueue: number;
  maxSavedPlaylists: number;
  getProgress: () => MusicProgressSnapshot;
  subscribeProgress: (listener: (snapshot: MusicProgressSnapshot) => void) => () => void;
  setVolume: (next: number) => void;
  toggleMuted: () => void;
  setEmbedError: (value: boolean) => void;
  setPlayerProgress: (positionSec: number, durationSec: number) => void;
  clearInputError: () => void;
  enqueueUrl: (rawUrl: string) => Promise<boolean>;
  playPlaylistUrl: (rawUrl: string, mode: "replace" | "append" | "shuffle") => Promise<boolean>;
  shuffleQueue: () => void;
  startRadio: () => Promise<boolean>;
  enqueueTrackAppend: (track: PlaylistTrackMeta) => void;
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
  const { t } = useI18n();
  const [volume, setVolumeState] = useState<number>(() => loadMusicVolume());
  const [localMuted, setLocalMuted] = useState(false);
  const [adding, setAdding] = useState(false);
  const [radioLoading, setRadioLoading] = useState(false);
  const [inputError, setInputError] = useState<MusicInputError>(null);
  const [embedError, setEmbedError] = useState(false);

  const progressRef = useRef<MusicProgressSnapshot>({ positionSec: 0, durationSec: 0 });
  const progressListenersRef = useRef(new Set<(snapshot: MusicProgressSnapshot) => void>());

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

  const notifyProgress = useCallback(() => {
    const snap = progressRef.current;
    for (const listener of progressListenersRef.current) listener(snap);
  }, []);

  useEffect(() => {
    setEmbedError(false);
    progressRef.current = { positionSec: activeMusic?.positionSec ?? 0, durationSec: 0 };
    notifyProgress();
  }, [activeItemId, channelId, notifyProgress]);

  const getProgress = useCallback(() => progressRef.current, []);

  const subscribeProgress = useCallback((listener: (snapshot: MusicProgressSnapshot) => void) => {
    progressListenersRef.current.add(listener);
    listener(progressRef.current);
    return () => {
      progressListenersRef.current.delete(listener);
    };
  }, []);

  const setVolume = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(next)));
    setVolumeState(clamped);
    saveMusicVolume(clamped);
    if (clamped > 0) setLocalMuted(false);
  }, []);

  const toggleMuted = useCallback(() => setLocalMuted((prev) => !prev), []);

  const setPlayerProgress = useCallback((positionSec: number, nextDurationSec: number) => {
    const prev = progressRef.current;
    const pos = Number.isFinite(positionSec) && positionSec >= 0 ? positionSec : prev.positionSec;
    const dur = Number.isFinite(nextDurationSec) && nextDurationSec > 0 ? nextDurationSec : prev.durationSec;
    if (pos === prev.positionSec && dur === prev.durationSec) return;
    progressRef.current = { positionSec: pos, durationSec: dur };
    notifyProgress();
  }, [notifyProgress]);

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
            toast.success(t("voice.music.toastPlaylistAdded", { count: ordered.length }));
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
          toast.success(t("voice.music.toastTrackAdded"));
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
          toast.success(t("voice.music.toastTrackAdded"));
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
          toast.success(t("voice.music.toastTrackAdded"));
          return true;
        }

        setInputError("invalidUrl");
        return false;
      } finally {
        setAdding(false);
      }
    },
    [activeMusic, sendAction, serverUrl, t]
  );

  const playPlaylistUrl = useCallback(
    async (rawUrl: string, mode: "replace" | "append" | "shuffle"): Promise<boolean> => {
      const requestChannelId = channelIdRef.current;
      if (!requestChannelId) return false;
      const parsed = parseSavedPlaylistSource(rawUrl.trim());
      if (!parsed) {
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
        if (parsed.kind === "youtube-playlist" && parsed.listId) {
          const { items } = await fetchYouTubePlaylist(serverUrl, parsed.listId);
          if (channelIdRef.current !== requestChannelId) return false;
          if (items.length === 0) {
            setInputError("invalidUrl");
            return false;
          }
          const ordered = [...items];
          if (mode === "shuffle" && ordered.length > 1) {
            for (let i = ordered.length - 1; i > 0; i -= 1) {
              const j = Math.floor(Math.random() * (i + 1));
              [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
            }
          }
          sendAction(
            { action: mode === "append" ? "enqueue-batch" : "replace-batch", items: ordered },
            requestChannelId
          );
          toast.success(
            mode === "shuffle"
              ? t("voice.music.toastPlaylistShuffled", { count: ordered.length })
              : mode === "replace"
                ? t("voice.music.toastPlaylistPlaying", { count: ordered.length })
                : t("voice.music.toastPlaylistAdded", { count: ordered.length })
          );
          return true;
        }

        if (parsed.kind === "soundcloud") {
          const meta = await fetchSoundCloudMeta(parsed.url);
          if (channelIdRef.current !== requestChannelId) return false;
          const item = {
            provider: "soundcloud" as const,
            sourceUrl: parsed.url,
            title: meta.title,
            author: meta.author,
            thumbnailUrl: meta.thumbnailUrl,
          };
          if (mode === "append") sendAction({ action: "enqueue", ...item }, requestChannelId);
          else sendAction({ action: "replace-batch", items: [item] }, requestChannelId);
          toast.success(mode === "append" ? t("voice.music.toastTrackAdded") : t("voice.music.toastTrackPlaying"));
          return true;
        }

        const item = {
          provider: "audio" as const,
          sourceUrl: parsed.url,
          title: deriveAudioTitle(parsed.url),
          author: new URL(parsed.url).hostname,
        };
        if (mode === "append") sendAction({ action: "enqueue", ...item }, requestChannelId);
        else sendAction({ action: "replace-batch", items: [item] }, requestChannelId);
        toast.success(mode === "append" ? t("voice.music.toastTrackAdded") : t("voice.music.toastTrackPlaying"));
        return true;
      } finally {
        setAdding(false);
      }
    },
    [activeMusic, sendAction, serverUrl, t]
  );

  const shuffleQueue = useCallback(() => {
    if (!activeMusic || activeMusic.queue.length < 2) return;
    sendAction({ action: "shuffle" });
    toast.success(t("voice.music.toastShuffled"));
  }, [activeMusic, sendAction, t]);

  const startRadio = useCallback(async (): Promise<boolean> => {
    const requestChannelId = channelIdRef.current;
    const seedVideoId = activeMusic?.current?.videoId || "";
    if (!requestChannelId || !seedVideoId || radioLoading) return false;
    setRadioLoading(true);
    try {
      const items = await fetchYouTubeRadio(serverUrl, seedVideoId);
      if (channelIdRef.current !== requestChannelId) return false;
      const existing = new Set<string>([
        seedVideoId,
        ...(activeMusic?.queue ?? []).map((q) => q.videoId).filter(Boolean),
      ]);
      const fresh = items.filter((item) => !existing.has(item.videoId));
      if (fresh.length === 0) {
        toast.error(t("voice.music.toastRadioEmpty"));
        return false;
      }
      sendAction({ action: "enqueue-batch", items: fresh }, requestChannelId);
      toast.success(t("voice.music.toastRadioStarted", { count: fresh.length }));
      return true;
    } finally {
      setRadioLoading(false);
    }
  }, [activeMusic, radioLoading, sendAction, serverUrl, t]);

  const enqueueTrackAppend = useCallback((track: PlaylistTrackMeta) => {
    sendAction({ action: "enqueue", videoId: track.videoId, title: track.title, author: track.author });
    toast.success(t("voice.music.toastTrackAdded"));
  }, [sendAction, t]);

  const enqueueTrackNow = useCallback((track: PlaylistTrackMeta) => {
    sendAction({ action: "replace-batch", items: [{ provider: "youtube", videoId: track.videoId, title: track.title, author: track.author }] });
    toast.success(t("voice.music.toastTrackPlaying"));
  }, [sendAction, t]);

  const enqueueTrackNext = useCallback((track: PlaylistTrackMeta) => {
    sendAction({ action: "play-next", videoId: track.videoId, title: track.title, author: track.author });
    toast.success(t("voice.music.toastMovedNext"));
  }, [sendAction, t]);

  const play = useCallback(() => sendAction({ action: "play" }), [sendAction]);
  const pause = useCallback(() => sendAction({ action: "pause" }), [sendAction]);
  const seek = useCallback(
    (positionSec: number) => {
      const clamped = Math.max(0, positionSec);
      progressRef.current = { ...progressRef.current, positionSec: clamped };
      notifyProgress();
      sendAction({ action: "seek", positionSec: clamped });
    },
    [notifyProgress, sendAction]
  );
  const skip = useCallback(() => {
    sendAction({ action: "skip", expectedItemId: activeItemId ?? undefined });
  }, [activeItemId, sendAction]);
  const jumpToItem = useCallback((itemId: string) => sendAction({ action: "jump", itemId }), [sendAction]);
  const playNextItem = useCallback(
    (itemId: string) => {
      sendAction({ action: "play-next", itemId });
      toast.success(t("voice.music.toastMovedNext"));
    },
    [sendAction, t]
  );
  const reorderQueue = useCallback(
    (itemId: string, targetItemId: string, position: "before" | "after") => {
      sendAction({ action: "reorder", itemId, targetItemId, position });
    },
    [sendAction]
  );
  const removeItem = useCallback((itemId: string) => sendAction({ action: "remove", itemId }), [sendAction]);
  const clear = useCallback(() => { sendAction({ action: "clear" }); toast.success(t("voice.music.toastQueueCleared")); }, [sendAction, t]);
  const clearHistory = useCallback(() => { sendAction({ action: "clear-history" }); toast.success(t("voice.music.toastHistoryCleared")); }, [sendAction, t]);
  const reportEnded = useCallback((itemId: string) => sendAction({ action: "ended", itemId }), [sendAction]);

  const savePlaylist = useCallback(
    (rawName: string, rawUrl: string): PlaylistFormError => {
      const name = rawName.trim().slice(0, 80);
      if (!name) return "invalidName";
      const parsed = parseSavedPlaylistSource(rawUrl.trim());
      if (!parsed) return "invalidUrl";
      if (savedPlaylists.length >= MAX_SAVED_PLAYLISTS) return "limitReached";
      const isDup = parsed.listId
        ? savedPlaylists.some((p) => p.listId === parsed.listId)
        : savedPlaylists.some((p) => p.url === parsed.url);
      if (isDup) return "duplicate";
      sendSignalMessage({ type: "music-playlist", action: "save", name, url: rawUrl.trim() });
      toast.success(t("voice.music.toastPlaylistSaved"));
      return null;
    },
    [savedPlaylists, sendSignalMessage, t]
  );

  const deletePlaylist = useCallback(
    (id: string) => {
      sendSignalMessage({ type: "music-playlist", action: "delete", id });
      toast.success(t("voice.music.toastPlaylistDeleted"));
    },
    [sendSignalMessage, t]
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
    radioLoading,
    inputError,
    embedError,
    maxQueue: MAX_MUSIC_QUEUE,
    maxSavedPlaylists: MAX_SAVED_PLAYLISTS,
    getProgress,
    subscribeProgress,
    setVolume,
    toggleMuted,
    setEmbedError,
    setPlayerProgress,
    clearInputError,
    enqueueUrl,
    playPlaylistUrl,
    shuffleQueue,
    startRadio,
    enqueueTrackAppend,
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
