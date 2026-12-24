import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { applyVoiceMusicAction, MAX_MUSIC_QUEUE, MAX_SAVED_PLAYLISTS, parseSavedPlaylistSource } from "../../server-worker/shared/voiceMusic.js";
import { useI18n } from "../i18n";
import { getServerNowMs } from "../lib/serverClock";
import type { PersonalTrack } from "../lib/personalMusicLibrary";
import type { ClientToServerMessage, RoomSnapshot, SavedMusicPlaylist, VoiceMusicState } from "../types/protocol";
import { deriveAudioTitle, fetchSoundCloudMeta, fetchYouTubePlaylist, fetchYouTubeRadio, fetchYouTubeTrackMeta, parseMusicSource, parseYouTubePlaylistId, parseYouTubeVideoId, type PlaylistTrackMeta } from "../lib/youtubeEmbed";
import { usePersonalMusic, type PersonalMusicController } from "./usePersonalMusic";

const MUSIC_VOLUME_KEY = "kordon.musicVolume.v1";
const DEFAULT_MUSIC_VOLUME = 30;

function loadMusicVolume(): number {
  try {
    const raw = localStorage.getItem(MUSIC_VOLUME_KEY);
    if (raw === null) return DEFAULT_MUSIC_VOLUME;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? Math.max(0, Math.min(100, Math.round(parsed))) : DEFAULT_MUSIC_VOLUME;
  } catch { return DEFAULT_MUSIC_VOLUME; }
}

function saveMusicVolume(volume: number): void {
  try { localStorage.setItem(MUSIC_VOLUME_KEY, String(volume)); } catch { /* ignore */ }
}

function shuffleItems<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function toQueuePayload(track: PersonalTrack) {
  return {
    provider: track.provider,
    ...(track.videoId ? { videoId: track.videoId } : {}),
    ...(track.sourceUrl ? { sourceUrl: track.sourceUrl } : {}),
    ...(track.thumbnailUrl ? { thumbnailUrl: track.thumbnailUrl } : {}),
    title: track.title,
    author: track.author,
  };
}

function computeAddedCount(state: VoiceMusicState | null, total: number, mode: "replace" | "append" | "shuffle"): number {
  if (total <= 0) return 0;
  if (mode === "append" && state?.current) return Math.min(total, Math.max(0, MAX_MUSIC_QUEUE - state.queue.length));
  return Math.min(total, MAX_MUSIC_QUEUE + 1);
}

export interface MusicProgressSnapshot { positionSec: number; durationSec: number; }
export type MusicPlaybackTarget = "solo" | "room";
export type MusicInputError = "invalidUrl" | "queueFull" | null;
export type PlaylistFormError = "invalidName" | "invalidUrl" | "duplicate" | "limitReached" | null;

interface UseVoiceMusicOptions {
  room: RoomSnapshot | null;
  channelId: string | null;
  currentClientId?: string | null;
  currentNickname?: string | null;
  serverUrl: string;
  sendSignalMessage: (msg: ClientToServerMessage) => void;
}

export interface VoiceMusicController {
  inVoiceChannel: boolean;
  playbackTarget: MusicPlaybackTarget;
  setPlaybackTarget: (target: MusicPlaybackTarget) => void;
  isSoloMode: boolean;
  hasRoom: boolean;
  roomMusic: VoiceMusicState | null;
  activeMusic: VoiceMusicState | null;
  savedPlaylists: SavedMusicPlaylist[];
  personal: PersonalMusicController;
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
  playTracksBatch: (tracks: PersonalTrack[], mode: "replace" | "append" | "shuffle") => boolean;
  enqueuePersonalTrack: (track: PersonalTrack, mode: "append" | "next" | "now") => void;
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
  room, channelId, currentClientId = null, currentNickname = null, serverUrl, sendSignalMessage,
}: UseVoiceMusicOptions): VoiceMusicController {
  const { t } = useI18n();
  const personal = usePersonalMusic();
  const [soloMusic, setSoloMusic] = useState<VoiceMusicState | null>(null);
  const soloMusicRef = useRef<VoiceMusicState | null>(null);
  const [playbackTargetState, setPlaybackTargetState] = useState<MusicPlaybackTarget>("room");
  const [volume, setVolumeState] = useState<number>(() => loadMusicVolume());
  const [localMuted, setLocalMuted] = useState(false);
  const [adding, setAdding] = useState(false);
  const [radioLoading, setRadioLoading] = useState(false);
  const [inputError, setInputError] = useState<MusicInputError>(null);
  const [embedError, setEmbedError] = useState(false);

  const progressRef = useRef<MusicProgressSnapshot>({ positionSec: 0, durationSec: 0 });
  const progressListenersRef = useRef(new Set<(snapshot: MusicProgressSnapshot) => void>());
  const roomId = room?.roomId ?? null;
  const inVoiceChannel = Boolean(channelId);
  const roomMusic = (channelId && room?.voiceMusic?.[channelId]) || null;
  const roomHasMusic = Boolean(roomMusic?.current);
  const playbackTarget: MusicPlaybackTarget = inVoiceChannel ? playbackTargetState : "solo";
  const isSoloMode = !inVoiceChannel || playbackTarget === "solo";

  const roomIdRef = useRef<string | null>(roomId);
  const channelIdRef = useRef<string | null>(channelId);
  const targetRef = useRef<MusicPlaybackTarget>(playbackTarget);
  const prevChannelIdRef = useRef<string | null>(channelId);
  const contextVersionRef = useRef(0);

  if (roomIdRef.current !== roomId || channelIdRef.current !== channelId || targetRef.current !== playbackTarget) {
    contextVersionRef.current += 1;
    roomIdRef.current = roomId;
    channelIdRef.current = channelId;
    targetRef.current = playbackTarget;
  }

  const activeMusic = isSoloMode ? soloMusic : roomMusic;
  const activeMusicRef = useRef<VoiceMusicState | null>(activeMusic);
  activeMusicRef.current = activeMusic;
  const activeItemId = activeMusic?.current?.id ?? null;
  const activeItemIdRef = useRef<string | null>(activeItemId);
  activeItemIdRef.current = activeItemId;
  const savedPlaylists = useMemo(() => room?.musicPlaylists ?? [], [room?.musicPlaylists]);

  const updateSolo = useCallback((next: VoiceMusicState | null) => {
    soloMusicRef.current = next;
    setSoloMusic(next);
  }, []);

  const pauseSoloIfPlaying = useCallback(() => {
    if (!soloMusicRef.current?.current || !soloMusicRef.current.playing) return;
    const res = applyVoiceMusicAction(
      soloMusicRef.current, "solo", { action: "pause" },
      { clientId: currentClientId || "local", nickname: currentNickname || "You" },
      getServerNowMs()
    );
    if (res.changed) updateSolo(res.state as VoiceMusicState | null);
  }, [currentClientId, currentNickname, updateSolo]);

  const setPlaybackTarget = useCallback((next: MusicPlaybackTarget) => {
    const resolved: MusicPlaybackTarget = !channelIdRef.current ? "solo" : next;
    if (resolved === "room") pauseSoloIfPlaying();
    targetRef.current = resolved;
    setPlaybackTargetState(resolved);
  }, [pauseSoloIfPlaying]);

  useEffect(() => {
    const prevChannel = prevChannelIdRef.current;
    prevChannelIdRef.current = channelId;
    if (!prevChannel && channelId) {
      if (roomHasMusic) {
        pauseSoloIfPlaying();
        targetRef.current = "room";
        setPlaybackTargetState("room");
      } else if (!soloMusicRef.current?.playing) {
        targetRef.current = "room";
        setPlaybackTargetState("room");
      } else {
        targetRef.current = "solo";
        setPlaybackTargetState("solo");
      }
    } else if (prevChannel && !channelId) {
      targetRef.current = "solo";
      setPlaybackTargetState("solo");
    } else if (channelId && roomHasMusic && playbackTargetState === "solo" && !soloMusicRef.current?.playing && roomMusic?.playing) {
      targetRef.current = "room";
      setPlaybackTargetState("room");
    }
  }, [channelId, pauseSoloIfPlaying, playbackTargetState, roomHasMusic, roomMusic?.playing]);

  const captureContext = () => ({ roomId: roomIdRef.current, channelId: channelIdRef.current, target: targetRef.current, version: contextVersionRef.current });
  const isContextCurrent = (tok: { roomId: string | null; channelId: string | null; target: MusicPlaybackTarget; version: number }) => (
    roomIdRef.current === tok.roomId && channelIdRef.current === tok.channelId && targetRef.current === tok.target && contextVersionRef.current === tok.version
  );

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
    progressRef.current = { positionSec: activeMusicRef.current?.positionSec ?? 0, durationSec: 0 };
    notifyProgress();
  }, [activeItemId, channelId, playbackTarget, notifyProgress]);

  const getProgress = useCallback(() => progressRef.current, []);
  const subscribeProgress = useCallback((listener: (snapshot: MusicProgressSnapshot) => void) => {
    progressListenersRef.current.add(listener);
    listener(progressRef.current);
    return () => { progressListenersRef.current.delete(listener); };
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
    (payload: Omit<Extract<ClientToServerMessage, { type: "music-action" }>, "type" | "channelId">, explicitTarget?: MusicPlaybackTarget, targetChannel?: string | null): boolean => {
      const target = explicitTarget ?? targetRef.current;
      const ch = targetChannel === undefined ? channelIdRef.current : targetChannel;
      if (target === "solo" || !ch) {
        const res = applyVoiceMusicAction(
          soloMusicRef.current, "solo", payload,
          { clientId: currentClientId || "local", nickname: currentNickname || "You" },
          getServerNowMs()
        );
        if (res.error) {
          toast.error(res.error === "MUSIC_QUEUE_FULL" ? t("voice.music.queueFull") : t("voice.music.invalidUrl"));
          return false;
        }
        if (res.changed) updateSolo(res.state as VoiceMusicState | null);
        return true;
      }
      sendSignalMessage({ type: "music-action", channelId: ch, ...payload });
      return true;
    },
    [currentClientId, currentNickname, sendSignalMessage, t, updateSolo]
  );

  const checkQueueSlot = useCallback((state: VoiceMusicState | null = activeMusicRef.current): boolean => {
    if (state?.current && state.queue.length >= MAX_MUSIC_QUEUE) { toast.error(t("voice.music.queueFull")); return false; }
    return true;
  }, [t]);

  const enqueueSingleItem = useCallback((payload: Record<string, unknown>, mode: "append" | "next" | "now") => {
    const currentState = activeMusicRef.current;
    if (!currentState?.current) {
      if (sendAction({ action: "enqueue", ...payload } as Omit<Extract<ClientToServerMessage, { type: "music-action" }>, "type" | "channelId">)) {
        toast.success(mode === "now" ? t("voice.music.toastTrackPlaying") : t("voice.music.toastTrackAdded"));
      }
      return;
    }
    if (!checkQueueSlot(currentState)) return;
    if (mode === "now") {
      const expectedItemId = currentState.current.id;
      if (!sendAction({ action: "play-next", ...payload } as Omit<Extract<ClientToServerMessage, { type: "music-action" }>, "type" | "channelId">)) return;
      sendAction({ action: "skip", expectedItemId });
      toast.success(t("voice.music.toastTrackPlaying"));
    } else if (mode === "next") {
      if (sendAction({ action: "play-next", ...payload } as Omit<Extract<ClientToServerMessage, { type: "music-action" }>, "type" | "channelId">)) toast.success(t("voice.music.toastMovedNext"));
    } else if (sendAction({ action: "enqueue", ...payload } as Omit<Extract<ClientToServerMessage, { type: "music-action" }>, "type" | "channelId">)) {
      toast.success(t("voice.music.toastTrackAdded"));
    }
  }, [checkQueueSlot, sendAction, t]);

  const enqueueUrl = useCallback(async (rawUrl: string): Promise<boolean> => {
    const tok = captureContext();
    const trimmed = rawUrl.trim();
    const playlistId = parseYouTubePlaylistId(trimmed);
    const singleSource = parseMusicSource(trimmed);
    if (!playlistId && !singleSource) { setInputError("invalidUrl"); return false; }
    if (activeMusicRef.current?.current && activeMusicRef.current.queue.length >= MAX_MUSIC_QUEUE) { setInputError("queueFull"); return false; }
    setInputError(null); setAdding(true);
    try {
      if (playlistId && serverUrl) {
        const { items: listItems } = await fetchYouTubePlaylist(serverUrl, playlistId);
        if (!isContextCurrent(tok)) return false;
        if (listItems.length > 0) {
          const startVideoId = parseYouTubeVideoId(trimmed);
          const ordered = startVideoId ? [...listItems.filter((i) => i.videoId === startVideoId), ...listItems.filter((i) => i.videoId !== startVideoId)] : listItems;
          const addedCount = computeAddedCount(activeMusicRef.current, ordered.length, "append");
          if (addedCount === 0) { setInputError("queueFull"); return false; }
          if (!sendAction({ action: "enqueue-batch", items: ordered }, tok.target, tok.channelId)) return false;
          toast.success(t("voice.music.toastPlaylistAdded", { count: addedCount }));
          return true;
        }
      }
      if (!singleSource) { setInputError("invalidUrl"); return false; }
      if (singleSource.provider === "youtube" && singleSource.videoId) {
        const meta = await fetchYouTubeTrackMeta(singleSource.videoId);
        if (!isContextCurrent(tok)) return false;
        if (!sendAction({ action: "enqueue", videoId: singleSource.videoId, title: meta.title, author: meta.author }, tok.target, tok.channelId)) return false;
        toast.success(t("voice.music.toastTrackAdded")); return true;
      }
      if (singleSource.provider === "soundcloud" && singleSource.sourceUrl) {
        const meta = await fetchSoundCloudMeta(singleSource.sourceUrl);
        if (!isContextCurrent(tok)) return false;
        if (!sendAction({ action: "enqueue", sourceUrl: singleSource.sourceUrl, title: meta.title, author: meta.author, thumbnailUrl: meta.thumbnailUrl }, tok.target, tok.channelId)) return false;
        toast.success(t("voice.music.toastTrackAdded")); return true;
      }
      if (singleSource.provider === "audio" && singleSource.sourceUrl) {
        if (!sendAction({ action: "enqueue", sourceUrl: singleSource.sourceUrl, title: deriveAudioTitle(singleSource.sourceUrl), author: new URL(singleSource.sourceUrl).hostname }, tok.target, tok.channelId)) return false;
        toast.success(t("voice.music.toastTrackAdded")); return true;
      }
      setInputError("invalidUrl"); return false;
    } finally { setAdding(false); }
  }, [sendAction, serverUrl, t]);

  const playPlaylistUrl = useCallback(async (rawUrl: string, mode: "replace" | "append" | "shuffle"): Promise<boolean> => {
    const tok = captureContext();
    const parsed = parseSavedPlaylistSource(rawUrl.trim());
    if (!parsed) { setInputError("invalidUrl"); return false; }
    if (mode === "append" && activeMusicRef.current?.current && activeMusicRef.current.queue.length >= MAX_MUSIC_QUEUE) { setInputError("queueFull"); return false; }
    setInputError(null); setAdding(true);
    try {
      if (parsed.kind === "youtube-playlist" && parsed.listId) {
        const { items } = await fetchYouTubePlaylist(serverUrl, parsed.listId);
        if (!isContextCurrent(tok)) return false;
        if (items.length === 0) { setInputError("invalidUrl"); return false; }
        const addedCount = computeAddedCount(activeMusicRef.current, items.length, mode);
        if (addedCount === 0) { setInputError("queueFull"); return false; }
        const ordered = mode === "shuffle" && items.length > 1 ? shuffleItems(items) : [...items];
        if (!sendAction({ action: mode === "append" ? "enqueue-batch" : "replace-batch", items: ordered }, tok.target, tok.channelId)) return false;
        toast.success(mode === "shuffle" ? t("voice.music.toastPlaylistShuffled", { count: addedCount }) : mode === "replace" ? t("voice.music.toastPlaylistPlaying", { count: addedCount }) : t("voice.music.toastPlaylistAdded", { count: addedCount }));
        return true;
      }
      const item = parsed.kind === "soundcloud"
        ? await fetchSoundCloudMeta(parsed.url).then((meta) => ({ provider: "soundcloud" as const, sourceUrl: parsed.url, title: meta.title, author: meta.author, thumbnailUrl: meta.thumbnailUrl }))
        : { provider: "audio" as const, sourceUrl: parsed.url, title: deriveAudioTitle(parsed.url), author: new URL(parsed.url).hostname };
      if (!isContextCurrent(tok)) return false;
      if (mode === "append" && !checkQueueSlot(activeMusicRef.current)) return false;
      if (!sendAction(mode === "append" ? { action: "enqueue", ...item } : { action: "replace-batch", items: [item] }, tok.target, tok.channelId)) return false;
      toast.success(mode === "append" ? t("voice.music.toastTrackAdded") : t("voice.music.toastTrackPlaying"));
      return true;
    } finally { setAdding(false); }
  }, [checkQueueSlot, sendAction, serverUrl, t]);

  const playTracksBatch = useCallback((tracks: PersonalTrack[], mode: "replace" | "append" | "shuffle"): boolean => {
    if (tracks.length === 0) return false;
    const addedCount = computeAddedCount(activeMusicRef.current, tracks.length, mode);
    if (addedCount === 0) { toast.error(t("voice.music.queueFull")); return false; }
    const ordered = mode === "shuffle" && tracks.length > 1 ? shuffleItems(tracks) : tracks;
    const items = ordered.slice(0, addedCount).map(toQueuePayload);
    if (!sendAction({ action: mode === "append" ? "enqueue-batch" : "replace-batch", items })) return false;
    toast.success(mode === "shuffle" ? t("voice.music.toastPlaylistShuffled", { count: items.length }) : mode === "replace" ? t("voice.music.toastPlaylistPlaying", { count: items.length }) : t("voice.music.toastPlaylistAdded", { count: items.length }));
    return true;
  }, [sendAction, t]);

  const enqueuePersonalTrack = useCallback((track: PersonalTrack, mode: "append" | "next" | "now") => enqueueSingleItem(toQueuePayload(track), mode), [enqueueSingleItem]);
  const shuffleQueue = useCallback(() => { if (activeMusicRef.current && activeMusicRef.current.queue.length >= 2 && sendAction({ action: "shuffle" })) toast.success(t("voice.music.toastShuffled")); }, [sendAction, t]);

  const startRadio = useCallback(async (): Promise<boolean> => {
    const tok = captureContext();
    const seedItemId = activeMusicRef.current?.current?.id || "";
    const seedVideoId = activeMusicRef.current?.current?.videoId || "";
    if (!seedItemId || !seedVideoId || radioLoading || !serverUrl) return false;
    setRadioLoading(true);
    try {
      const items = await fetchYouTubeRadio(serverUrl, seedVideoId);
      if (!isContextCurrent(tok) || activeItemIdRef.current !== seedItemId) return false;
      const existing = new Set<string>([seedVideoId, ...(activeMusicRef.current?.queue ?? []).map((q) => q.videoId).filter(Boolean)]);
      const fresh = items.filter((item) => !existing.has(item.videoId));
      if (fresh.length === 0) { toast.error(t("voice.music.toastRadioEmpty")); return false; }
      const addedCount = computeAddedCount(activeMusicRef.current, fresh.length, "append");
      if (addedCount === 0) { toast.error(t("voice.music.queueFull")); return false; }
      if (!sendAction({ action: "enqueue-batch", items: fresh.slice(0, addedCount) }, tok.target, tok.channelId)) return false;
      toast.success(t("voice.music.toastRadioStarted", { count: addedCount }));
      return true;
    } finally { setRadioLoading(false); }
  }, [radioLoading, sendAction, serverUrl, t]);

  const enqueueTrackAppend = useCallback((track: PlaylistTrackMeta) => enqueueSingleItem({ provider: "youtube", videoId: track.videoId, title: track.title, author: track.author }, "append"), [enqueueSingleItem]);
  const enqueueTrackNow = useCallback((track: PlaylistTrackMeta) => enqueueSingleItem({ provider: "youtube", videoId: track.videoId, title: track.title, author: track.author }, "now"), [enqueueSingleItem]);
  const enqueueTrackNext = useCallback((track: PlaylistTrackMeta) => enqueueSingleItem({ provider: "youtube", videoId: track.videoId, title: track.title, author: track.author }, "next"), [enqueueSingleItem]);
  const play = useCallback(() => { sendAction({ action: "play" }); }, [sendAction]);
  const pause = useCallback(() => { sendAction({ action: "pause" }); }, [sendAction]);
  const seek = useCallback((positionSec: number) => {
    const clamped = Math.max(0, positionSec);
    progressRef.current = { ...progressRef.current, positionSec: clamped };
    notifyProgress(); sendAction({ action: "seek", positionSec: clamped });
  }, [notifyProgress, sendAction]);
  const skip = useCallback(() => { sendAction({ action: "skip", expectedItemId: activeItemIdRef.current ?? undefined }); }, [sendAction]);
  const jumpToItem = useCallback((itemId: string) => { sendAction({ action: "jump", itemId }); }, [sendAction]);
  const playNextItem = useCallback((itemId: string) => { if (sendAction({ action: "play-next", itemId })) toast.success(t("voice.music.toastMovedNext")); }, [sendAction, t]);
  const reorderQueue = useCallback((itemId: string, targetItemId: string, position: "before" | "after") => { sendAction({ action: "reorder", itemId, targetItemId, position }); }, [sendAction]);
  const removeItem = useCallback((itemId: string) => { if (sendAction({ action: "remove", itemId })) toast.success(t("voice.music.toastTrackRemovedFromQueue")); }, [sendAction, t]);
  const clear = useCallback(() => { if (sendAction({ action: "clear" })) toast.success(t("voice.music.toastQueueCleared")); }, [sendAction, t]);
  const clearHistory = useCallback(() => { if (sendAction({ action: "clear-history" })) toast.success(t("voice.music.toastHistoryCleared")); }, [sendAction, t]);
  const reportEnded = useCallback((itemId: string) => { sendAction({ action: "ended", itemId }); }, [sendAction]);

  const savePlaylist = useCallback((rawName: string, rawUrl: string): PlaylistFormError => {
    const name = rawName.trim().slice(0, 80);
    if (!name) return "invalidName";
    const parsed = parseSavedPlaylistSource(rawUrl.trim());
    if (!parsed) return "invalidUrl";
    if (savedPlaylists.length >= MAX_SAVED_PLAYLISTS) return "limitReached";
    if (parsed.listId ? savedPlaylists.some((p) => p.listId === parsed.listId) : savedPlaylists.some((p) => p.url === parsed.url)) return "duplicate";
    sendSignalMessage({ type: "music-playlist", action: "save", name, url: rawUrl.trim() });
    toast.success(t("voice.music.toastPlaylistSaved")); return null;
  }, [savedPlaylists, sendSignalMessage, t]);
  const deletePlaylist = useCallback((id: string) => { sendSignalMessage({ type: "music-playlist", action: "delete", id }); toast.success(t("voice.music.toastPlaylistDeleted")); }, [sendSignalMessage, t]);
  const canDeletePlaylist = useCallback((playlist: SavedMusicPlaylist) => isModerator || Boolean(currentClientId && playlist.addedByClientId === currentClientId), [currentClientId, isModerator]);
  const fetchPlaylistTracks = useCallback(async (listId: string): Promise<PlaylistTrackMeta[]> => (await fetchYouTubePlaylist(serverUrl, listId)).items, [serverUrl]);

  return {
    inVoiceChannel, playbackTarget, setPlaybackTarget, isSoloMode, hasRoom: Boolean(room), roomMusic, activeMusic, savedPlaylists, personal,
    serverUrl, volume, localMuted, adding, radioLoading, inputError, embedError, maxQueue: MAX_MUSIC_QUEUE, maxSavedPlaylists: MAX_SAVED_PLAYLISTS,
    getProgress, subscribeProgress, setVolume, toggleMuted, setEmbedError, setPlayerProgress, clearInputError,
    enqueueUrl, playPlaylistUrl, playTracksBatch, enqueuePersonalTrack, shuffleQueue, startRadio,
    enqueueTrackAppend, enqueueTrackNow, enqueueTrackNext, play, pause, seek, skip, jumpToItem, playNextItem,
    reorderQueue, removeItem, clear, clearHistory, reportEnded, savePlaylist, deletePlaylist, canDeletePlaylist, fetchPlaylistTracks,
  };
}
