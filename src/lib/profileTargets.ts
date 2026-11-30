import type { ChatMessage, ChatReplyRef, PeerState, RoomMember } from "../types/protocol";
import { getCurrentLocale } from "../i18n/runtime.ts";
import { splitTrailingEmoji } from "./emojiText.ts";

const TRAILING_PUNCTUATION = /[.,!?;:…'"”’»)\]}]+$/u;

export interface ProfileTarget {
  peer: PeerState;
  /** The person is not currently online in this room. */
  offline: boolean;
  /** Neither an online peer nor a roster member matched; only message metadata is known. */
  legacy?: boolean;
}

const normalizeName = (value: string) => value.trim().toLocaleLowerCase(getCurrentLocale());

/** Builds an offline peer row from the room roster without inventing voice state. */
export function offlinePeerFromMember(member: RoomMember): PeerState {
  return {
    clientId: member.clientId,
    nickname: member.nickname,
    avatarColor: member.avatarColor,
    avatarUrl: member.avatarUrl,
    channelId: null,
    muted: false,
    deafened: false,
    streaming: false,
    presenceStatus: "invisible",
    isOwner: member.isOwner,
    role: member.role,
  };
}

/**
 * Safe fallback for a message whose author left the room: only the public metadata
 * that travelled with the message is used, never voice/channel/moderation state.
 */
export function fallbackPeerFromMessage(
  message: Pick<ChatMessage, "clientId" | "nickname" | "avatarColor">
): PeerState {
  return {
    clientId: message.clientId,
    nickname: message.nickname,
    avatarColor: message.avatarColor,
    avatarUrl: undefined,
    channelId: null,
    muted: false,
    deafened: false,
    streaming: false,
    presenceStatus: "invisible",
    isOwner: false,
    role: "member",
  };
}

/**
 * Resolves a message author by client id. Live peers win, then the persistent roster,
 * then the message's own public metadata. Name matching is never used here.
 */
export function resolveMessageAuthor(
  message: ChatMessage,
  peers: PeerState[],
  members: RoomMember[] = []
): ProfileTarget {
  return resolveProfileById(message.clientId, peers, members)
    ?? { peer: fallbackPeerFromMessage(message), offline: true, legacy: true };
}

export function resolveProfileById(clientId: string, peers: PeerState[], members: RoomMember[]): ProfileTarget | null {
  const livePeer = peers.find((peer) => peer.clientId === clientId);
  if (livePeer) {
    return { peer: livePeer, offline: livePeer.presenceStatus === "invisible" };
  }
  const rosterMember = members.find((member) => member.clientId === clientId);
  if (rosterMember) {
    return { peer: offlinePeerFromMember(rosterMember), offline: true };
  }
  return null;
}

export function resolveReplyNickname(reply: ChatReplyRef, parent: ChatMessage | undefined, peers: PeerState[], members: RoomMember[] = []): string {
  const clientId = parent?.clientId ?? reply.clientId;
  return (clientId ? resolveProfileById(clientId, peers, members)?.peer.nickname : undefined)
    ?? parent?.nickname ?? reply.nickname;
}

function resolveMentionTargets(
  peers: PeerState[],
  members: RoomMember[],
  nickname: string
): ProfileTarget[] {
  const target = normalizeName(nickname);
  if (!target) return [];
  const peerMatches = peers.filter((peer) => normalizeName(peer.nickname) === target);
  const peerIds = new Set(peers.map((peer) => peer.clientId));
  const memberMatches = members.filter(
    (member) => !peerIds.has(member.clientId) && normalizeName(member.nickname) === target
  );
  return [
    ...peerMatches.map((peer) => ({ peer, offline: peer.presenceStatus === "invisible" })),
    ...memberMatches.map((member) => ({ peer: offlinePeerFromMember(member), offline: true })),
  ];
}

export function resolveMentionTarget(peers: PeerState[], members: RoomMember[], nickname: string): ProfileTarget | null {
  const matches = resolveMentionTargets(peers, members, nickname);
  return matches.length === 1 ? matches[0] : null;
}

export function resolveMentionTokenTargets(
  peers: PeerState[],
  members: RoomMember[],
  token: string
): ProfileTarget[] {
  const withoutAt = token.replace(/^@/, "");
  const withoutEmoji = splitTrailingEmoji(withoutAt).head;
  const name = withoutEmoji.replace(TRAILING_PUNCTUATION, "");
  return resolveMentionTargets(peers, members, name);
}
