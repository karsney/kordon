import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { toast } from "sonner";
import {
  isChannelPinErrorCode,
  resolveServerError,
  type ReactiveText,
  type TranslationKey,
  type TranslationParams,
} from "../i18n";
import type { MediaTransport } from "../types/mediaTransport";
import type {
  AppSettings,
  ClientToServerMessage,
  GameActivity,
  RejoinRequest,
  RoomSnapshot,
  SavedRoomRef,
  ServerToClientMessage,
  StreamConfig,
  UserProfile,
} from "../types/protocol";
import { emitChannelDeleteError } from "./channelDeleteEvents";
import { buildHelloForServer, resumableWatcherIds } from "./sessionHelpers";
import { syncServerClock } from "./serverClock";
import type { SignalingClient, SignalingStatus } from "./signalingClient";
import * as store from "./storage";
import { resyncVoiceSession } from "./voiceResync";

type RoomHello = Extract<ClientToServerMessage, { type: "hello" }>;
type RoomSnapshotMsg = Extract<ServerToClientMessage, { type: "room-snapshot" }>;
type RejoinPendingMsg = Extract<ServerToClientMessage, { type: "rejoin-pending" }>;
type RejoinRequestsUpdatedMsg = Extract<ServerToClientMessage, { type: "rejoin-requests-updated" }>;
type RejoinRejectedMsg = Extract<ServerToClientMessage, { type: "rejoin-rejected" }>;
type ServerErrorMsg = Extract<ServerToClientMessage, { type: "error" }>;

export interface PendingRejoinState {
  roomId: string;
  roomName: string;
}

export interface SessionHelloState {
  hello: RoomHello;
  serverUrl: string;
  roomName?: string;
}

export interface SessionMessageContext {
  roomRef: MutableRefObject<RoomSnapshot | null>;
  profileRef: MutableRefObject<UserProfile | null>;
  savedRoomsRef: MutableRefObject<SavedRoomRef[]>;
  settingsRef: MutableRefObject<AppSettings>;
  lastHelloRef: MutableRefObject<SessionHelloState | null>;
  pendingUnlockRef: MutableRefObject<{ channelId: string; kind: "text" | "voice"; selectView?: boolean } | null>;
  rejoinRequestsRef: MutableRefObject<RejoinRequest[]>;
  restorePreviousRoomRef: MutableRefObject<boolean>;
  preserveErrorOnceRef: MutableRefObject<boolean>;
  currentServerUrlRef: MutableRefObject<string>;
  localStreamingRef: MutableRefObject<boolean>;
  streamConfigRef: MutableRefObject<StreamConfig>;
  watchedRef: MutableRefObject<string[]>;
  activityRef: MutableRefObject<GameActivity | null>;
  signalingRef: MutableRefObject<SignalingClient | null>;
  rtcRef: MutableRefObject<MediaTransport | null>;
  connectToRoomRef: MutableRefObject<((hello: RoomHello, serverUrl?: string, roomNameHint?: string) => void) | null>;
  setRoom: Dispatch<SetStateAction<RoomSnapshot | null>>;
  setProfile: Dispatch<SetStateAction<UserProfile | null>>;
  setSavedRooms: Dispatch<SetStateAction<SavedRoomRef[]>>;
  setActiveRoomId: Dispatch<SetStateAction<string | null>>;
  setActiveView: Dispatch<SetStateAction<{ kind: "text" | "voice"; channelId: string }>>;
  setStatus: Dispatch<SetStateAction<SignalingStatus>>;
  setPinPrompt: Dispatch<SetStateAction<SessionHelloState | null>>;
  setChannelPinErrorState: Dispatch<SetStateAction<ReactiveText | null>>;
  setRejoinRequests: Dispatch<SetStateAction<RejoinRequest[]>>;
  setPendingRejoin: Dispatch<SetStateAction<PendingRejoinState | null>>;
  setErrorBanner: (msg: ReactiveText | null) => void;
  translateSession: (key: TranslationKey, params?: TranslationParams) => string;
  resetReachability: () => void;
  clearAllTyping: () => void;
  resetLocalVoiceUi: () => void;
  pruneWatches: (keepIds: Set<string>) => void;
  teardownSession: (clearLastHello?: boolean) => void;
  applyKickedSession: (reason: ReactiveText) => Promise<void>;
}

export async function handleRoomSnapshotMessage(
  ctx: SessionMessageContext,
  msg: RoomSnapshotMsg
): Promise<void> {
  const attempt = ctx.lastHelloRef.current;
  syncServerClock(msg.serverNow);
  ctx.restorePreviousRoomRef.current = false;
  ctx.resetReachability();
  ctx.setPinPrompt(null);
  ctx.setChannelPinErrorState(null);
  ctx.setPendingRejoin(null);
  const initialRequests = msg.snapshot.rejoinRequests ?? [];
  ctx.rejoinRequestsRef.current = initialRequests;
  ctx.setRejoinRequests(initialRequests);
  const isSameRoomReconnect = Boolean(
    ctx.roomRef.current && ctx.roomRef.current.roomId === msg.snapshot.roomId
  );
  if (ctx.roomRef.current && !isSameRoomReconnect) {
    ctx.clearAllTyping();
    ctx.resetLocalVoiceUi();
  }
  ctx.setRoom(msg.snapshot);
  ctx.pruneWatches(resumableWatcherIds(msg.snapshot, msg.you.clientId, msg.you.channelId));
  if (ctx.preserveErrorOnceRef.current) ctx.preserveErrorOnceRef.current = false;
  else ctx.setErrorBanner(null);

  const firstText = msg.snapshot.channels.find((c) => c.kind === "text")?.id || "txt-genel";
  ctx.setActiveView((prev) =>
    msg.snapshot.channels.some((c) => c.id === prev.channelId) ? prev : { kind: "text", channelId: firstText }
  );
  const srv = attempt?.serverUrl || ctx.settingsRef.current.serverUrl;
  ctx.currentServerUrlRef.current = srv;
  const nextSaved = store.upsertSavedRoom({
    roomId: msg.snapshot.roomId,
    name: msg.snapshot.name,
    inviteCode: msg.snapshot.inviteCode,
    serverUrl: srv,
    iconUrl: msg.snapshot.iconUrl,
    lastJoinedAt: Date.now(),
  });
  ctx.savedRoomsRef.current = nextSaved;
  ctx.setSavedRooms(nextSaved);
  ctx.setActiveRoomId(msg.snapshot.roomId);
  store.saveActiveRoomId(msg.snapshot.roomId);
  ctx.rtcRef.current?.setVoiceFlags(Boolean(msg.you.muted), Boolean(msg.you.deafened));

  if (msg.you.channelId) {
    await ctx.rtcRef.current?.joinVoiceChannel(
      msg.snapshot.peers.filter((p) => p.channelId === msg.you.channelId),
      isSameRoomReconnect
    );
    if (isSameRoomReconnect && attempt === ctx.lastHelloRef.current) {
      await resyncVoiceSession({
        rtc: ctx.rtcRef.current,
        send: (m) => ctx.signalingRef.current?.send(m),
        localStreaming: ctx.localStreamingRef.current,
        streamConfig: ctx.streamConfigRef.current,
        watchedPeerIds: ctx.watchedRef.current,
      });
    }
  } else if (isSameRoomReconnect) {
    await ctx.rtcRef.current?.leaveVoiceChannel();
  }
}

export async function handleServerErrorMessage(
  ctx: SessionMessageContext,
  msg: ServerErrorMsg
): Promise<void> {
  if (msg.code.startsWith("CHANNEL_DELETE_")) {
    emitChannelDeleteError({
      message: resolveServerError(msg),
      serverError: msg,
      channelId: msg.channelId,
      requestId: msg.requestId,
    });
    return;
  }
  if (isChannelPinErrorCode(msg.code, Boolean(ctx.pendingUnlockRef.current))) {
    ctx.setChannelPinErrorState({ serverError: msg });
    return;
  }
  if (msg.code === "KICKED") {
    await ctx.applyKickedSession({ serverError: msg });
    return;
  }
  if (msg.code === "INVALID_SESSION") {
    ctx.teardownSession(true);
    ctx.setErrorBanner({ serverError: msg });
    return;
  }
  ctx.setErrorBanner({ serverError: msg });
  if (msg.code === "PIN_REQUIRED" && ctx.lastHelloRef.current) {
    ctx.setPinPrompt(ctx.lastHelloRef.current);
    ctx.signalingRef.current?.disconnect();
    return;
  }
  if (ctx.restorePreviousRoomRef.current) {
    ctx.restorePreviousRoomRef.current = false;
    ctx.signalingRef.current?.disconnect();
    const curRoom = ctx.roomRef.current;
    const curProfile = ctx.profileRef.current;
    if (curRoom && curProfile) {
      ctx.preserveErrorOnceRef.current = true;
      const prevSrv = ctx.currentServerUrlRef.current || ctx.settingsRef.current.serverUrl;
      const identity = buildHelloForServer(curProfile, prevSrv, ctx.savedRoomsRef.current, (next) => {
        ctx.profileRef.current = next;
        ctx.setProfile(next);
      });
      void ctx.connectToRoomRef.current?.(
        {
          type: "hello",
          ...identity,
          activity: ctx.activityRef.current,
          action: "join",
          roomId: curRoom.roomId,
          inviteCode: curRoom.inviteCode,
        },
        prevSrv
      );
    }
  } else if (!ctx.signalingRef.current?.isRoomReady) {
    ctx.signalingRef.current?.disconnect();
  }
}

export function handleRejoinPendingMessage(
  ctx: SessionMessageContext,
  msg: RejoinPendingMsg
): void {
  ctx.restorePreviousRoomRef.current = false;
  ctx.resetReachability();
  ctx.setPinPrompt(null);
  ctx.setChannelPinErrorState(null);
  ctx.setErrorBanner(null);
  if (ctx.roomRef.current) {
    ctx.clearAllTyping();
    ctx.resetLocalVoiceUi();
    void ctx.rtcRef.current?.leaveVoiceChannel();
    ctx.setRoom(null);
  }
  ctx.rejoinRequestsRef.current = [];
  ctx.setRejoinRequests([]);
  ctx.setPendingRejoin({ roomId: msg.roomId, roomName: msg.roomName });
  ctx.setStatus("connected");
}

export function handleRejoinRequestsUpdated(
  ctx: SessionMessageContext,
  msg: RejoinRequestsUpdatedMsg
): void {
  const prev = ctx.rejoinRequestsRef.current;
  ctx.rejoinRequestsRef.current = msg.requests;
  ctx.setRejoinRequests(msg.requests);
  if (ctx.roomRef.current && msg.requests.length > prev.length) {
    const added =
      msg.requests.find((r) => !prev.some((p) => p.clientId === r.clientId)) ??
      msg.requests[msg.requests.length - 1];
    if (added) {
      toast(ctx.translateSession("modals.rejoin.toastRequested", { nickname: added.nickname }));
    }
  }
}

export function handleRejoinRejected(
  ctx: SessionMessageContext,
  msg: RejoinRejectedMsg
): void {
  ctx.setPendingRejoin(null);
  ctx.teardownSession(true);
  toast.error(ctx.translateSession("modals.rejoin.rejectedToast", { roomName: msg.roomName }));
}

export function applyVoiceMusicMessage(
  prev: RoomSnapshot | null,
  msg: Extract<ServerToClientMessage, { type: "music-updated" }>
): RoomSnapshot | null {
  syncServerClock(msg.serverNow);
  if (!prev) return prev;
  const nextMusic = { ...(prev.voiceMusic ?? {}) };
  if (msg.state) nextMusic[msg.channelId] = msg.state;
  else delete nextMusic[msg.channelId];
  return { ...prev, voiceMusic: nextMusic };
}

export function applyMusicPlaylistsMessage(
  prev: RoomSnapshot | null,
  msg: Extract<ServerToClientMessage, { type: "music-playlists-updated" }>
): RoomSnapshot | null {
  return prev ? { ...prev, musicPlaylists: msg.playlists } : prev;
}
