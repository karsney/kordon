import type { ChatMessage, ClientToServerMessage, PeerState, RoomMember, RoomSnapshot, SavedRoomRef, StreamConfig, UserProfile } from "../types/protocol";
import { resolveClientSecretForServer, upsertSavedRoom } from "./storage";

export function mergeChannelMessages(prev: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const seen = new Set(prev.map((m) => m.id));
  return [...prev, ...incoming.filter((m) => !seen.has(m.id))].sort((a, b) => a.createdAt - b.createdAt).slice(-150);
}

export function applyOptimisticChatEdit(prev: RoomSnapshot | null, msg: ClientToServerMessage): RoomSnapshot | null {
  if (!prev) return prev;
  if (msg.type === "chat-edit") {
    const t = msg.text.trim().slice(0, 1000);
    return t ? { ...prev, messages: prev.messages.map((m) => (m.id === msg.messageId ? { ...m, text: t, editedAt: Date.now() } : m)) } : prev;
  }
  if (msg.type === "chat-delete") {
    return { ...prev, messages: prev.messages.filter((m) => m.id !== msg.messageId) };
  }
  return prev;
}

export function streamInfoOf(cfg: StreamConfig) {
  const label = cfg.preset === "source" ? `${cfg.fps} FPS` : `${cfg.preset} ${cfg.fps} FPS`;
  return { label, fps: cfg.fps, bitrateMbps: cfg.bitrateMbps, viewerCount: 0 };
}

export function upsertMember(members: RoomMember[] | undefined, peer: PeerState): RoomMember[] {
  const entry: RoomMember = {
    clientId: peer.clientId, nickname: peer.nickname, avatarColor: peer.avatarColor,
    avatarUrl: peer.avatarUrl, isOwner: peer.isOwner, role: peer.role, lastSeenAt: Date.now(),
  };
  return [entry, ...(members || []).filter((m) => m.clientId !== peer.clientId)].slice(0, 50);
}

export function applyOwnershipTransfer(
  prev: RoomSnapshot | null,
  ownerId: string,
  previousOwnerId: string
): RoomSnapshot | null {
  if (!prev) return prev;
  return {
    ...prev,
    ownerId,
    peers: prev.peers.map((p) => {
      if (p.clientId === ownerId) return { ...p, isOwner: true, role: "owner" };
      if (p.clientId === previousOwnerId) return { ...p, isOwner: false, role: "admin" };
      return p;
    }),
    members: prev.members?.map((m) => {
      if (m.clientId === ownerId) return { ...m, isOwner: true, role: "owner" };
      if (m.clientId === previousOwnerId) return { ...m, isOwner: false, role: "admin" };
      return m;
    }),
  };
}

export function patchRoomAndSaved(
  prev: RoomSnapshot | null,
  serverUrl: string,
  patch: Partial<Pick<RoomSnapshot, "name" | "iconUrl" | "hasPin" | "inviteCode">>,
  onSaved: (rooms: SavedRoomRef[]) => void
): RoomSnapshot | null {
  if (!prev) return prev;
  const next: RoomSnapshot = { ...prev, ...patch };
  onSaved(upsertSavedRoom({
    roomId: next.roomId, name: next.name, inviteCode: next.inviteCode,
    serverUrl, iconUrl: next.iconUrl, lastJoinedAt: Date.now(),
  }));
  return next;
}

export function helloIdentity(p: UserProfile, serverSecret?: string) {
  const clientSecret = serverSecret ?? p.clientSecret;
  return {
    clientId: p.clientId,
    ...(clientSecret ? { clientSecret } : {}),
    nickname: p.nickname, avatarColor: p.avatarColor,
    avatarUrl: p.avatarUrl, presenceStatus: p.presenceStatus ?? "online",
  };
}

export function buildHelloForServer(
  profile: UserProfile,
  serverUrl: string,
  savedRooms: SavedRoomRef[],
  onProfileChange: (next: UserProfile) => void
) {
  if (!serverUrl) return helloIdentity(profile);
  const resolved = resolveClientSecretForServer(profile, serverUrl, savedRooms);
  if (resolved.changed) onProfileChange(resolved.profile);
  return helloIdentity(resolved.profile, resolved.clientSecret);
}

export function resumableWatcherIds(snapshot: RoomSnapshot, selfClientId: string, voiceChannelId: string | null): Set<string> {
  return new Set(
    snapshot.peers
      .filter((p) => p.clientId !== selfClientId && p.channelId === voiceChannelId && (p.streaming || p.streamingPending))
      .map((p) => p.clientId)
  );
}
