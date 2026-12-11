export declare const DM_PREFIX: string;
export declare const MAX_ROOM_CHANNEL_MESSAGES: number;
export declare const MAX_DM_MESSAGES_PER_THREAD: number;
export declare const MAX_TOTAL_DM_MESSAGES: number;

export function makeDmChannelId(clientA: string, clientB: string): string | null;
export function parseDmChannelId(channelId: string): [string, string] | null;
export function isDmChannelId(channelId: string): boolean;
export function isDmParticipant(channelId: string, clientId: string): boolean;
export function otherDmParticipant(channelId: string, myClientId: string): string | null;
export function pruneRoomMessages<T extends { channelId: string }>(
  messages: T[]
): { kept: T[]; evicted: T[] };
