import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { APP_CONFIG } from "../config/appConfig";
import {
  normalizeReactiveError, resolveLocale, resolveReactiveText,
  translate, type ReactiveText, type TranslationKey, type TranslationParams,
} from "../i18n";
import type {
  AppSettings, ClientToServerMessage, GameActivity, PeerState, PresenceStatus,
  RejoinRequest, SavedRoomRef, ServerToClientMessage, StreamConfig, UserProfile,
} from "../types/protocol";
import * as store from "../lib/storage";
import { applyProfileBackup, type ProfileBackup } from "../lib/profileBackup";
import { parseInviteInput } from "../lib/inviteCode";
import { applyOptimisticChatEdit, applyOwnershipTransfer, buildHelloForServer, helloIdentity, mergeChannelMessages, patchRoomAndSaved, streamInfoOf } from "../lib/sessionHelpers";
import {
  applyMusicPlaylistsMessage, applyVoiceMusicMessage, handleRejoinPendingMessage, handleRejoinRejected, handleRejoinRequestsUpdated,
  handleRoomSnapshotMessage, handleServerErrorMessage, type PendingRejoinState, type SessionMessageContext,
} from "../lib/sessionMessageHandlers";
import { handlePeerJoined, handlePeerLeft, handlePeerResumed, handlePeerUpdated, type PeerMessageContext } from "../lib/sessionPeerHandlers";
import { soundEngine } from "../lib/soundEngine";
import { connectRoomSignaling, SignalingClient, type SignalingStatus } from "../lib/signalingClient";
import { type RemoteStreamEntry, type StreamStatsSnapshot } from "../lib/rtcEngine";
import { createSessionRtcEngine } from "../lib/sessionRtcFactory";
import type { MediaTransport } from "../types/mediaTransport";
import { useTauriEvents } from "./useTauriEvents";
import { useTypingIndicators } from "./useTypingIndicators";
import { useSessionUnread } from "./useSessionUnread";
import { useGameActivity } from "./useGameActivity";
import { useAutoAfk } from "./useAutoAfk";
import { useWatchIntent } from "./useWatchIntent";
import { useRoomSnapshot } from "./useRoomSnapshot";
import { useServerReachability } from "./useServerReachability";
import { useCameraControls } from "./useCameraControls";

type RoomHello = Extract<ClientToServerMessage, { type: "hello" }>;
export interface PinPromptState { hello: RoomHello; serverUrl: string; roomName?: string }

export function useKordonSession() {
  const [profile, setProfile] = useState<UserProfile | null>(() => store.loadProfile());
  const [savedRooms, setSavedRooms] = useState<SavedRoomRef[]>(() => store.loadSavedRooms());
  const [activeRoomId, setActiveRoomId] = useState<string | null>(() => store.loadActiveRoomId());
  const [settings, setSettings] = useState<AppSettings>(() => store.loadSettings());
  const [streamConfig, setStreamConfig] = useState<StreamConfig>(() => store.loadStreamConfig());
  const [peerVolumes, setPeerVolumes] = useState<Record<string, number>>(() => store.loadPeerVolumes());
  const [voicePingMs, setVoicePingMs] = useState<number | null>(null);
  const { markTyping, clearPeerTyping, clearAllTyping, getTypingNames } =
    useTypingIndicators();
  const activityRef = useRef<GameActivity | null>(null);
  const gameActivity = useGameActivity((next) => {
    activityRef.current = next;
    signalingRef.current?.send({
      type: "presence-update",
      presenceStatus: profileRef.current?.presenceStatus ?? "online",
      activity: next,
    });
  });

  const { room, roomRef, setRoom } = useRoomSnapshot();
  const { serverUnreachable, recordFailure, resetReachability } = useServerReachability();
  const [activeView, setActiveView] = useState<{ kind: "text" | "voice"; channelId: string }>({ kind: "text", channelId: "txt-genel" });
  const [status, setStatus] = useState<SignalingStatus>("disconnected");
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [errorBannerState, setErrorBannerState] = useState<ReactiveText | null>(null);
  const [pinPrompt, setPinPrompt] = useState<PinPromptState | null>(null);
  const [channelPinErrorState, setChannelPinErrorState] = useState<ReactiveText | null>(null);
  const [rejoinRequests, setRejoinRequests] = useState<RejoinRequest[]>([]);
  const [pendingRejoin, setPendingRejoin] = useState<PendingRejoinState | null>(null);
  const rejoinRequestsRef = useRef<RejoinRequest[]>([]);
  const lastHelloRef = useRef<PinPromptState | null>(null);
  const [speakingIds, setSpeakingIds] = useState<Record<string, boolean>>({});
  const [remoteStreams, setRemoteStreams] = useState<RemoteStreamEntry[]>([]);
  const [streamStats, setStreamStats] = useState<StreamStatsSnapshot>({ local: null, remote: {} });
  const [localStreaming, setLocalStreaming] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [localPreviewVisible, setLocalPreviewVisible] = useState(true);
  const [localViewerCount, setLocalViewerCount] = useState(0);
  const [windowHidden, setWindowHidden] = useState(false);
  const [failedPeerIds, setFailedPeerIds] = useState<string[]>([]);
  const signalingRef = useRef<SignalingClient | null>(null);
  if (!signalingRef.current) signalingRef.current = new SignalingClient();
  const rtcRef = useRef<MediaTransport | null>(null);
  const sendRef = useRef<((msg: ClientToServerMessage) => void) | null>(null);
  sendRef.current = (msg) => signalingRef.current?.send(msg);
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const setErrorBanner = useCallback((msg: ReactiveText | null) => {
    setErrorBannerState(msg === null ? null : normalizeReactiveError(msg, resolveLocale(settingsRef.current.language ?? "auto")));
  }, []);
  const cam = useCameraControls({
    rtcRef, cameraDeviceId: settings.cameraDeviceId,
    cameraShareAudio: settings.cameraShareAudio, cameraAudioDeviceId: settings.cameraAudioDeviceId, setErrorBanner,
  });
  const {
    watchedPeerIds, watchedRef, requestWatch, watchPeer, unwatchPeer,
    retryWatchPeer, dropWatch, pruneWatches, clearWatches,
  } = useWatchIntent({ rtcRef, sendRef, remoteStreams });
  if (!rtcRef.current) {
    rtcRef.current = createSessionRtcEngine({
      signalingRef, rtcRef, settings, setSpeakingIds, setVoicePingMs, setRemoteStreams,
      setRemoteCameraStreams: cam.setRemoteCameraStreams, onLocalCameraStopped: cam.onLocalCameraStopped,
      setStreamStats, setLocalViewerCount, setLocalStreaming, setLocalStream,
      setErrorBanner: (msg) => setErrorBanner(msg), setFailedPeerIds,
    });
  }

  const you: PeerState | null = useMemo(
    () => (room && profile ? room.peers.find((p) => p.clientId === profile.clientId) || null : null),
    [room, profile]
  );

  const youRef = useRef<PeerState | null>(null); youRef.current = you;
  const profileRef = useRef(profile); profileRef.current = profile;
  const savedRoomsRef = useRef(savedRooms); savedRoomsRef.current = savedRooms;
  const translateSession = useCallback(
    (key: TranslationKey, params?: TranslationParams) =>
      translate(resolveLocale(settingsRef.current.language ?? "auto"), key, params),
    []
  );
  const activeViewRef = useRef(activeView); activeViewRef.current = activeView;
  const windowHiddenRef = useRef(windowHidden); windowHiddenRef.current = windowHidden;
  const localStreamingRef = useRef(localStreaming); localStreamingRef.current = localStreaming;
  const streamConfigRef = useRef(streamConfig); streamConfigRef.current = streamConfig;
  const restorePreviousRoomRef = useRef(false);
  const pendingUnlockRef = useRef<{ channelId: string; kind: "text" | "voice"; selectView?: boolean } | null>(null);
  const preserveErrorOnceRef = useRef(false);
  const currentServerUrlRef = useRef(settings.serverUrl);
  const connectToRoomRef = useRef<((hello: RoomHello, serverUrl?: string) => void) | null>(null);

  const updatePresenceStatus = useCallback((presenceStatus: PresenceStatus) => {
    const cur = profileRef.current;
    if (!cur) return;
    const next: UserProfile = { ...cur, presenceStatus };
    store.saveProfile(next); setProfile(next);
    signalingRef.current?.send({ type: "presence-update", presenceStatus, activity: activityRef.current });
  }, []);

  useAutoAfk(profile?.presenceStatus ?? "online", Boolean(you?.channelId), updatePresenceStatus);

  useEffect(() => {
    soundEngine.applySettings(settings);
    soundEngine.setDnd(profile?.presenceStatus === "dnd");
  }, [settings, profile?.presenceStatus]);

  useEffect(() => { rtcRef.current?.setPeerVolumes(peerVolumes); }, [peerVolumes]);

  useEffect(() => {
    rtcRef.current?.setLocalPreviewActive(localStreaming && localPreviewVisible && activeView.kind === "voice");
  }, [localStreaming, localPreviewVisible, activeView.kind]);

  const { unreadByChannel, serverMentionCounts, markChannelRead, clearRoom: clearUnreadRoom, recordIncomingMessage } = useSessionUnread({ roomId: room?.roomId ?? null, activeView, windowHidden });

  useEffect(() => {
    if (!room || !profile) return;
    const srv = currentServerUrlRef.current || settingsRef.current.serverUrl;
    const scopedSecret = srv ? profile.serverSecrets?.[store.serverOriginKey(srv)] : undefined;
    signalingRef.current?.updateHello({
      type: "hello", ...helloIdentity(profile, scopedSecret), activity: activityRef.current,
      action: "reconnect", roomId: room.roomId, inviteCode: room.inviteCode,
      voiceChannelId: you?.channelId ?? null,
      muted: you?.muted ?? false,
      deafened: you?.deafened ?? false,
    });
  }, [room?.roomId, room?.inviteCode, profile, you?.channelId, you?.muted, you?.deafened, gameActivity]);

  const resetLocalVoiceUi = useCallback(() => {
    setLocalStreaming(false); setLocalStream(null); clearWatches(); setVoicePingMs(null); setStreamStats({ local: null, remote: {} });
    setFailedPeerIds([]); cam.resetCameraState();
    rtcRef.current?.setLocalPreviewActive(false);
  }, [clearWatches, cam.resetCameraState]);

  const teardownSession = useCallback((clearLastHello = true) => {
    clearAllTyping(); resetLocalVoiceUi(); void rtcRef.current?.leaveVoiceChannel();
    signalingRef.current?.disconnect(); setStatus("disconnected"); setRoom(null);
    setPinPrompt(null); setChannelPinErrorState(null);
    rejoinRequestsRef.current = []; setRejoinRequests([]); setPendingRejoin(null);
    if (clearLastHello) {
      lastHelloRef.current = null; pendingUnlockRef.current = null;
      restorePreviousRoomRef.current = false; resetReachability();
    }
  }, [clearAllTyping, resetLocalVoiceUi, resetReachability, setRoom]);

  /** Kick/oturum geçersizleşmesi: medya, izleme ve otomatik reconnect kapanır. */
  const applyKickedSession = useCallback(async (reason: ReactiveText) => {
    const roomId = roomRef.current?.roomId;
    if (roomId) clearUnreadRoom(roomId);
    teardownSession(false);
    setErrorBanner(reason);
  }, [clearUnreadRoom, teardownSession, setErrorBanner]);

  const applyVoiceFlags = useCallback((muted: boolean, deafened: boolean) => {    rtcRef.current?.setVoiceFlags(muted, deafened);
    signalingRef.current?.send({ type: "voice-state", muted, deafened });
  }, []);

  const toggleMute = useCallback(() => {
    const cur = youRef.current;
    if (!cur) return;
    soundEngine.play(!cur.muted ? "mute" : "unmute");
    applyVoiceFlags(!cur.muted, cur.deafened);
  }, [applyVoiceFlags]);

  const toggleDeafen = useCallback(() => {
    const cur = youRef.current;
    if (!cur) return;
    const nextDeafened = !cur.deafened;
    soundEngine.play(nextDeafened ? "deafen" : "undeafen");
    applyVoiceFlags(nextDeafened ? true : cur.muted, nextDeafened);
  }, [applyVoiceFlags]);

  useTauriEvents({
    settings, rtcEngine: rtcRef.current,
    onToggleMute: toggleMute, onToggleDeafen: toggleDeafen, onVisibilityChange: setWindowHidden,
  });

  useEffect(() => {
    if (status !== "connected" || windowHidden) return;
    const measure = () => signalingRef.current?.send({ type: "ping", ts: Date.now() });
    measure();
    const id = window.setInterval(measure, APP_CONFIG.server.pingIntervalMs);
    return () => window.clearInterval(id);
  }, [status, windowHidden]);

  const handleServerMessage = useCallback(async (msg: ServerToClientMessage) => {
    const peerContext: PeerMessageContext = {
      rtc: () => rtcRef.current,
      you: () => roomRef.current?.peers.find((p) => p.clientId === profileRef.current?.clientId) ?? null,
      peer: (clientId) => roomRef.current?.peers.find((p) => p.clientId === clientId) ?? null,
      watched: () => watchedRef.current,
      setRoom: (updater) => setRoom(updater),
      setActiveView: (view) => setActiveView(view),
      setFailedPeerIds: (updater) => setFailedPeerIds(updater),
      requestWatch,
      dropWatch,
      resetLocalVoiceUi,
      clearPeerTyping,
    };
    const sessionCtx: SessionMessageContext = {
      roomRef, profileRef, savedRoomsRef, settingsRef, lastHelloRef, pendingUnlockRef, rejoinRequestsRef,
      restorePreviousRoomRef, preserveErrorOnceRef, currentServerUrlRef, localStreamingRef,
      streamConfigRef, watchedRef, activityRef, signalingRef, rtcRef, connectToRoomRef,
      setRoom, setProfile, setSavedRooms, setActiveRoomId, setActiveView, setStatus,
      setPinPrompt, setChannelPinErrorState, setRejoinRequests, setPendingRejoin, setErrorBanner, translateSession, resetReachability,
      clearAllTyping, resetLocalVoiceUi, pruneWatches, teardownSession, applyKickedSession,
    };
    switch (msg.type) {
      case "room-snapshot":
        await handleRoomSnapshotMessage(sessionCtx, msg);
        break;
      case "peer-joined":
        handlePeerJoined(peerContext, msg.peer);
        break;
      case "peer-resumed":
        handlePeerResumed(peerContext, msg.peer);
        break;
      case "peer-updated":
        handlePeerUpdated(peerContext, msg.peer);
        break;
      case "peer-left":
        handlePeerLeft(peerContext, msg.clientId);
        break;
      case "channels-updated":
        setRoom((prev) => (prev ? { ...prev, channels: msg.channels } : prev));
        break;
      case "channel-unlocked": {
        setChannelPinErrorState(null);
        setRoom((prev) => (prev ? { ...prev, messages: mergeChannelMessages(prev.messages, msg.messages) } : prev));
        const pending = pendingUnlockRef.current;
        if (pending && pending.channelId === msg.channelId) {
          pendingUnlockRef.current = null;
          const selectView = pending.selectView !== false;
          if (selectView) setActiveView({ kind: pending.kind, channelId: msg.channelId });
          if (selectView && pending.kind === "voice" && roomRef.current) {
            const attempt = lastHelloRef.current;
            signalingRef.current?.send({ type: "join-channel", channelId: msg.channelId });
            await rtcRef.current?.joinVoiceChannel(roomRef.current.peers.filter((p) => p.channelId === msg.channelId));
            if (attempt !== lastHelloRef.current) return;
          }
        }
        break;
      }
      case "members-updated":
        setRoom((prev) => (prev ? { ...prev, members: msg.members } : prev));
        break;
      case "rejoin-pending":
        handleRejoinPendingMessage(sessionCtx, msg);
        break;
      case "rejoin-requests-updated":
        handleRejoinRequestsUpdated(sessionCtx, msg);
        break;
      case "rejoin-rejected":
        handleRejoinRejected(sessionCtx, msg);
        break;
      case "ownership-transferred":
        setRoom((prev) => applyOwnershipTransfer(prev, msg.ownerId, msg.previousOwnerId));
        break;
      case "room-updated":
        setRoom((prev) => patchRoomAndSaved(prev, currentServerUrlRef.current || settingsRef.current.serverUrl, { name: msg.name, iconUrl: msg.iconUrl, ...(msg.hasPin !== undefined ? { hasPin: msg.hasPin } : {}) }, setSavedRooms));
        break;
      case "invite-rotated":
        setRoom((prev) => patchRoomAndSaved(prev, currentServerUrlRef.current || settingsRef.current.serverUrl, { inviteCode: msg.inviteCode }, setSavedRooms));
        break;
      case "chat-message": {
        clearPeerTyping(msg.message.clientId);
        const me = profileRef.current;
        const roomId = roomRef.current?.roomId;
        if (me && roomId) {
          recordIncomingMessage(
            roomId,
            msg.message, me.clientId, me.nickname,
            activeViewRef.current, windowHiddenRef.current, me.presenceStatus ?? "online",
            settingsRef.current
          );
        }
        setRoom((prev) => (prev ? { ...prev, messages: [...prev.messages.slice(-149), msg.message] } : prev));
        break;
      }
      case "chat-updated": setRoom((prev) => prev ? { ...prev, messages: prev.messages.map((m) => (m.id === msg.message.id ? msg.message : m)) } : prev); break;
      case "chat-deleted": setRoom((prev) => prev ? { ...prev, messages: prev.messages.filter((m) => m.id !== msg.messageId) } : prev); break;
      case "music-updated": setRoom((prev) => applyVoiceMusicMessage(prev, msg)); break;
      case "music-playlists-updated": setRoom((prev) => applyMusicPlaylistsMessage(prev, msg)); break;
      case "peer-typing":
        markTyping(msg.channelId, msg.clientId, msg.nickname);
        break;
      case "stream-watch-request":
        soundEngine.play("viewer_join");
        await rtcRef.current?.handleViewerWatchRequest(msg.viewerId);
        break;
      case "stream-unwatch-request":
        soundEngine.play("viewer_leave");
        rtcRef.current?.handleViewerUnwatchRequest(msg.viewerId);
        break;
      case "rtc-signal":
        await rtcRef.current?.handleSignal(msg.fromPeerId, msg.payload);
        break;
      case "kicked":
        await applyKickedSession({ kicked: msg });
        break;
      case "error":
        await handleServerErrorMessage(sessionCtx, msg);
        break;
      case "pong":
        setPingMs(Math.max(1, Date.now() - msg.ts));
        break;
    }
  }, [clearAllTyping, clearPeerTyping, markTyping, resetLocalVoiceUi, dropWatch, requestWatch, pruneWatches, teardownSession, applyKickedSession, recordIncomingMessage, resetReachability, setErrorBanner, setRoom]);

  const connectToRoom = useCallback(
    (hello: RoomHello, overrideServerUrl?: string, roomNameHint?: string) => {
      const srv = overrideServerUrl || settingsRef.current.serverUrl;
      if (!srv) { setErrorBanner({ key: "errors.noServerUrl" }); return; }
      resetReachability();
      lastHelloRef.current = { hello, serverUrl: srv, roomName: roomNameHint };
      pendingUnlockRef.current = null;
      rejoinRequestsRef.current = []; setRejoinRequests([]); setPendingRejoin(null);
      setPingMs(null);
      // Sunucu değişiminde eski sokete açık çıkışı bildir.
      if (youRef.current?.channelId) {
        signalingRef.current?.send({ type: "join-channel", channelId: null });
      }
      if (roomRef.current) { clearAllTyping(); resetLocalVoiceUi(); }
      const previousVoice = roomRef.current ? rtcRef.current?.leaveVoiceChannel() : undefined;
      connectRoomSignaling(signalingRef.current, { serverUrl: srv, hello, onMessage: (m) => void handleServerMessage(m), onStatus: setStatus, onConnectAttemptFailed: recordFailure }, rtcRef.current, previousVoice);
    },
    [handleServerMessage, clearAllTyping, resetLocalVoiceUi, resetReachability, recordFailure]
  );
  connectToRoomRef.current = connectToRoom;

  const connectWithProfile = (
    p: UserProfile,
    params: Omit<RoomHello, "type" | "clientId" | "nickname" | "avatarColor">,
    overrideServerUrl?: string,
    roomNameHint?: string
  ) => {
    const srv = overrideServerUrl || settingsRef.current.serverUrl;
    const identity = buildHelloForServer(p, srv, savedRoomsRef.current, (next) => {
      profileRef.current = next; setProfile(next);
    });
    connectToRoom({ type: "hello", ...identity, activity: activityRef.current, ...params }, overrideServerUrl, roomNameHint);
  };

  useEffect(() => {
    if (profile && activeRoomId) {
      const saved = savedRooms.find((r) => r.roomId === activeRoomId);
      if (saved) connectWithProfile(profile, { action: "join", roomId: saved.roomId, inviteCode: saved.inviteCode }, saved.serverUrl, saved.name);
    }
    return () => signalingRef.current?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leaveServer = (roomId: string) => {
    setSavedRooms(store.removeSavedRoom(roomId));
    clearUnreadRoom(roomId);
    const isAttempt = lastHelloRef.current?.hello.roomId === roomId || activeRoomId === roomId;
    if (roomRef.current?.roomId !== roomId && !isAttempt) return;
    if (lastHelloRef.current?.hello.roomId === roomId) lastHelloRef.current = null;
    resetReachability();
    if (roomRef.current?.roomId === roomId) {
      if (youRef.current?.channelId) signalingRef.current?.send({ type: "join-channel", channelId: null });
      signalingRef.current?.send({ type: "leave-room" });
      resetLocalVoiceUi(); void rtcRef.current?.leaveVoiceChannel(); signalingRef.current?.disconnectSoon(80);
    } else {
      resetLocalVoiceUi(); void rtcRef.current?.leaveVoiceChannel(); signalingRef.current?.disconnect();
    }
    setRoom(null); setActiveRoomId(null); store.saveActiveRoomId(null);
    rejoinRequestsRef.current = []; setRejoinRequests([]); setPendingRejoin(null);
  };
  const unreachableRoomId = lastHelloRef.current?.hello.roomId ?? room?.roomId ?? activeRoomId ?? null;
  const unreachableServerName = lastHelloRef.current?.roomName ?? savedRooms.find((r) => r.roomId === unreachableRoomId)?.name ?? room?.name;

  return {
    profile, savedRooms, activeRoomId, settings, streamConfig, peerVolumes,
    pendingRoomId: status === "connecting" && !serverUnreachable ? lastHelloRef.current?.hello.roomId : undefined,
    room, you, activeView, setActiveView, status, pingMs, voicePingMs, rejoinRequests, pendingRejoin,
    respondRejoinRequest: (targetClientId: string, approve: boolean) => signalingRef.current?.send({ type: "rejoin-decision", targetClientId, approve }),
    cancelPendingRejoin: () => { teardownSession(true); setActiveRoomId(null); store.saveActiveRoomId(null); },
    serverUnreachable, unreachableServerName,
    activeServerUrl: currentServerUrlRef.current || settings.serverUrl,
    getTypingNames: (channelId: string) => getTypingNames(channelId, (clientId) => room?.peers.find((peer) => peer.clientId === clientId)?.nickname),
    unreadByChannel, serverMentionCounts, markChannelRead,
    errorBanner: resolveReactiveText(errorBannerState, translateSession), setErrorBanner, pinPrompt, speakingIds, remoteStreams, streamStats,
    channelPinError: resolveReactiveText(channelPinErrorState, translateSession),
    clearChannelPinError: () => { pendingUnlockRef.current = null; setChannelPinErrorState(null); },
    submitPinPrompt: (pin: string) => { if (pinPrompt) { setErrorBanner(null); void connectToRoom({ ...pinPrompt.hello, pin: pin.trim() }, pinPrompt.serverUrl, pinPrompt.roomName); } },
    cancelPinPrompt: () => { setPinPrompt(null); setErrorBanner(null); },
    watchedPeerIds, localStreaming, localStream, localPreviewVisible, localViewerCount,
    localCameraOn: cam.localCameraOn, localCameraStream: cam.localCameraStream, remoteCameraStreams: cam.remoteCameraStreams,
    failedPeerIds, toggleCamera: cam.toggleCamera,
    sendSignalMessage: (msg: ClientToServerMessage) => {
      if (msg.type === "chat-edit" || msg.type === "chat-delete") setRoom((p) => applyOptimisticChatEdit(p, msg));
      signalingRef.current?.send(msg);
    },
    saveUserProfile: (nickname: string, avatarColor: string, avatarUrl?: string) => {
      const nextUrl = avatarUrl === undefined ? profile?.avatarUrl : avatarUrl || undefined;
      const next: UserProfile = {
        clientId: profile?.clientId || store.createClientId(),
        clientSecret: profile?.clientSecret || store.createClientSecret(),
        ...(profile?.serverSecrets ? { serverSecrets: profile.serverSecrets } : {}),
        nickname, avatarColor, avatarUrl: nextUrl, presenceStatus: profile?.presenceStatus ?? "online",
      };
      store.saveProfile(next); setProfile(next);
      signalingRef.current?.send({ type: "update-profile", nickname, avatarColor, avatarUrl: nextUrl ?? "" });
    },
    restoreBackup: (backup: ProfileBackup) => {
      const applied = applyProfileBackup(backup);
      if (youRef.current?.channelId) signalingRef.current?.send({ type: "join-channel", channelId: null });
      teardownSession(); setErrorBanner(null);
      savedRoomsRef.current = applied.savedRooms; profileRef.current = applied.profile;
      setProfile(applied.profile); setSavedRooms(applied.savedRooms); setSettings(applied.settings);
      setActiveRoomId(applied.activeRoomId); void rtcRef.current?.updateSettings(applied.settings);
      const first = applied.savedRooms[0];
      if (first) connectWithProfile(applied.profile, { action: "join", roomId: first.roomId, inviteCode: first.inviteCode }, first.serverUrl, first.name);
    },
    resetProfile: () => {
      if (youRef.current?.channelId) signalingRef.current?.send({ type: "join-channel", channelId: null });
      teardownSession(); setErrorBanner(null);
      store.resetLocalProfile();
      savedRoomsRef.current = []; profileRef.current = null;
      setSavedRooms([]); setActiveRoomId(null); setPeerVolumes({}); setProfile(null);
    },
    updatePresenceStatus,
    createRoom: (roomName: string, overrideServerUrl?: string) => {
      if (!profile) return;
      restorePreviousRoomRef.current = Boolean(roomRef.current);
      connectWithProfile(
        profile,
        { action: "create", roomName, locale: resolveLocale(settingsRef.current.language ?? "auto") },
        overrideServerUrl
      );
    },
    joinByCode: (rawInput: string, pin?: string) => {
      const parsed = parseInviteInput(rawInput);
      if (!profile || !parsed) { setErrorBanner({ key: "errors.invalidInvite" }); return; }
      restorePreviousRoomRef.current = Boolean(roomRef.current);
      connectWithProfile(profile, { action: "join", inviteCode: parsed.inviteCode, pin: pin?.trim() || undefined }, parsed.serverUrl);
    },
    selectSavedRoom: (saved: SavedRoomRef) => {
      if (!profile || (room?.roomId === saved.roomId && status === "connected")) return;
      if (!serverUnreachable && status === "connecting" && lastHelloRef.current?.hello.roomId === saved.roomId) return;
      setPinPrompt(null);
      restorePreviousRoomRef.current = Boolean(roomRef.current && roomRef.current.roomId !== saved.roomId);
      connectWithProfile(profile, { action: "join", roomId: saved.roomId, inviteCode: saved.inviteCode }, saved.serverUrl, saved.name);
    },
    moveSavedRoom: (roomId: string, targetId: string, side: "before" | "after") =>
      setSavedRooms(store.moveSavedRoom(roomId, targetId, side)),
    leaveServer,
    retryConnection: () => {
      resetReachability();
      if (lastHelloRef.current) {
        connectToRoom(lastHelloRef.current.hello, lastHelloRef.current.serverUrl, lastHelloRef.current.roomName);
        return;
      }
      const saved = savedRooms.find((r) => r.roomId === activeRoomId);
      if (profile && saved) connectWithProfile(profile, { action: "join", roomId: saved.roomId, inviteCode: saved.inviteCode }, saved.serverUrl, saved.name);
    },
    leaveUnreachableServer: () => {
      if (unreachableRoomId) { leaveServer(unreachableRoomId); return; }
      lastHelloRef.current = null; resetReachability(); signalingRef.current?.disconnect();
    },
    transferOwnership: (targetClientId: string) => signalingRef.current?.send({ type: "transfer-ownership", targetClientId }),
    selectVoiceChannel: async (channelId: string) => {
      if (!room || status !== "connected") return;
      const ch = room.channels.find((c) => c.id === channelId);
      if (ch?.hasPin && !ch?.unlocked) return;
      setActiveView({ kind: "voice", channelId });
      if (you?.channelId === channelId) return;
      signalingRef.current?.send({ type: "join-channel", channelId });
      await rtcRef.current?.joinVoiceChannel((roomRef.current?.peers ?? room.peers).filter((p) => p.channelId === channelId));
    },
    unlockChannel: (channelId: string, kind: "text" | "voice", pin: string, options?: { selectView?: boolean }) => {
      setChannelPinErrorState(null);
      pendingUnlockRef.current = { channelId, kind, selectView: options?.selectView !== false };
      signalingRef.current?.send({ type: "channel-unlock", channelId, pin: pin.trim() });
    },
    leaveVoice: async () => {
      resetLocalVoiceUi(); await rtcRef.current?.leaveVoiceChannel();
      signalingRef.current?.send({ type: "join-channel", channelId: null });
      signalingRef.current?.send({ type: "stream-state", streaming: false });
      setActiveView({ kind: "text", channelId: room?.channels.find((c) => c.kind === "text")?.id || "txt-genel" });
    },
    toggleMute, toggleDeafen,
    startStream: async (cfg: StreamConfig) => {
      store.saveStreamConfig(cfg); setStreamConfig(cfg);
      if (!(await rtcRef.current?.startScreenShare(cfg))) return;
      setLocalStream(rtcRef.current?.getLocalStream() ?? null); setLocalPreviewVisible(true);
      rtcRef.current?.setLocalPreviewActive(true); setLocalStreaming(true); soundEngine.play("stream_on", { force: true });
      signalingRef.current?.send({ type: "stream-state", streaming: true, streamInfo: streamInfoOf(cfg) });
    },
    stopStream: async () => {
      await rtcRef.current?.stopScreenShare();
      setLocalStreaming(false); setLocalStream(null); rtcRef.current?.setLocalPreviewActive(false);
      soundEngine.play("stream_off", { force: true }); signalingRef.current?.send({ type: "stream-state", streaming: false });
    },
    toggleLocalPreview: () => setLocalPreviewVisible((p) => { rtcRef.current?.setLocalPreviewActive(!p); return !p; }),
    retryMicrophone: async () => { const ok = (await rtcRef.current?.retryMicrophone()) ?? false; if (ok) setErrorBanner(null); return ok; },
    watchPeer,
    retryWatchPeer,
    unwatchPeer,
    updateAppSettings: (next: AppSettings, { reconnectActiveRoom = true } = {}) => {
      const serverChanged = next.serverUrl !== settings.serverUrl;
      store.saveSettings(next); setSettings(next); void rtcRef.current?.updateSettings(next);
      if (reconnectActiveRoom && serverChanged && profile && roomRef.current) connectWithProfile(profile, { action: "join", roomId: roomRef.current.roomId, inviteCode: roomRef.current.inviteCode }, next.serverUrl);
    },
    updatePeerVolume: (peerId: string, pct: number) => { setPeerVolumes(store.savePeerVolume(peerId, pct)); rtcRef.current?.setPeerVolume(peerId, pct); },
  };
}
