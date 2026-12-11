import {
  isDmChannelId,
  isDmParticipant,
  makeDmChannelId,
  otherDmParticipant,
  parseDmChannelId,
} from "../../server-worker/shared/dmChannel.js";
import type { ChannelInfo, PeerState, PresenceStatus, RoomSnapshot } from "../types/protocol";

export {
  isDmChannelId,
  isDmParticipant,
  makeDmChannelId,
  otherDmParticipant,
  parseDmChannelId,
};

export interface DmThread {
  channelId: string;
  peerId: string;
  nickname: string;
  avatarColor?: string;
  avatarUrl?: string;
  presenceStatus: PresenceStatus;
  online: boolean;
  lastMessageAt: number;
}

export function buildDmChannelInfo(channelId: string, peerNickname: string): ChannelInfo {
  return {
    id: channelId,
    name: peerNickname,
    kind: "text",
    order: 999,
  };
}

export function resolveDmPeerProfile(
  room: RoomSnapshot,
  peerId: string
): Omit<DmThread, "channelId" | "lastMessageAt"> {
  const peer = room.peers.find((p) => p.clientId === peerId);
  if (peer) {
    const online = peer.presenceStatus !== "invisible";
    return {
      peerId,
      nickname: peer.nickname,
      avatarColor: peer.avatarColor,
      avatarUrl: peer.avatarUrl,
      presenceStatus: peer.presenceStatus ?? "online",
      online,
    };
  }
  const member = room.members?.find((m) => m.clientId === peerId);
  if (member) {
    return {
      peerId,
      nickname: member.nickname,
      avatarColor: member.avatarColor,
      avatarUrl: member.avatarUrl,
      presenceStatus: "invisible",
      online: false,
    };
  }
  const msg = [...room.messages].reverse().find((m) => m.clientId === peerId);
  return {
    peerId,
    nickname: msg?.nickname || peerId.slice(0, 8),
    avatarColor: msg?.avatarColor,
    presenceStatus: "invisible",
    online: false,
  };
}

export function collectDmThreads(
  room: RoomSnapshot,
  myClientId: string,
  openDmIds: string[]
): DmThread[] {
  const latestByChannel = new Map<string, number>();

  for (const id of openDmIds) {
    if (isDmParticipant(id, myClientId) && !latestByChannel.has(id)) {
      latestByChannel.set(id, 0);
    }
  }
  for (const m of room.messages) {
    if (isDmParticipant(m.channelId, myClientId)) {
      const prev = latestByChannel.get(m.channelId) ?? 0;
      if (m.createdAt > prev) latestByChannel.set(m.channelId, m.createdAt);
    }
  }

  const threads: DmThread[] = [];
  for (const [channelId, lastMessageAt] of latestByChannel) {
    const peerId = otherDmParticipant(channelId, myClientId);
    if (!peerId) continue;
    threads.push({
      channelId,
      lastMessageAt,
      ...resolveDmPeerProfile(room, peerId),
    });
  }

  threads.sort((a, b) => b.lastMessageAt - a.lastMessageAt || a.nickname.localeCompare(b.nickname));
  return threads;
}

export function listDmCandidates(room: RoomSnapshot, myClientId: string): PeerState[] {
  const byId = new Map<string, PeerState>();
  for (const p of room.peers) {
    if (p.clientId !== myClientId) byId.set(p.clientId, p);
  }
  for (const m of room.members ?? []) {
    if (m.clientId === myClientId || byId.has(m.clientId)) continue;
    byId.set(m.clientId, {
      clientId: m.clientId,
      nickname: m.nickname,
      avatarColor: m.avatarColor,
      avatarUrl: m.avatarUrl,
      channelId: null,
      muted: false,
      deafened: false,
      streaming: false,
      isOwner: m.isOwner,
      role: m.role,
      presenceStatus: "invisible",
    });
  }
  return Array.from(byId.values()).sort((a, b) => {
    const aOn = a.presenceStatus !== "invisible" ? 0 : 1;
    const bOn = b.presenceStatus !== "invisible" ? 0 : 1;
    return aOn - bOn || a.nickname.localeCompare(b.nickname);
  });
}
