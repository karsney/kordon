export type PolicyRole = "owner" | "admin" | "member";

export interface PolicyChannel {
  id: string;
  kind: string;
  minRole?: string;
  pin?: string;
  unlockedBy?: string[];
}

export interface PolicyRoom {
  ownerId: string;
  adminIds?: string[];
  channels: PolicyChannel[];
}

export interface PolicyPeer {
  clientId: string;
  channelId: string | null;
}

export function roleOf(room: PolicyRoom, clientId: string): PolicyRole;
export function roleRank(role: PolicyRole): number;
export function canSeeChannel(role: PolicyRole, minRole?: string): boolean;
export function canAccessChannel(
  room: PolicyRoom,
  clientId: string,
  ch: PolicyChannel | undefined
): boolean;
export function canRestoreVoiceChannel(
  room: PolicyRoom,
  clientId: string,
  channelId: string | null | undefined
): boolean;
export function canPeerSignal(
  room: PolicyRoom,
  from: PolicyPeer,
  to: PolicyPeer
): boolean;
export function canModeratePeer(
  room: PolicyRoom,
  actorId: string,
  targetId: string
): boolean;
