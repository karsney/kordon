import type { ChatMessage, ClientToServerMessage, PeerState, RoomMember, RoomSnapshot, StreamConfig, UserProfile } from "../types/protocol";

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
    avatarUrl: peer.avatarUrl, isOwner: peer.isOwner, lastSeenAt: Date.now(),
  };
  return [entry, ...(members || []).filter((m) => m.clientId !== peer.clientId)].slice(0, 50);
}

export function helloIdentity(p: UserProfile) {
  return {
    clientId: p.clientId, nickname: p.nickname, avatarColor: p.avatarColor,
    avatarUrl: p.avatarUrl, presenceStatus: p.presenceStatus ?? "online",
  };
}
