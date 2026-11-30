export const KICKED_RECONNECT_CODE: string;
export const KICKED_RECONNECT_MESSAGE: string;
export function shouldMarkStreamPending(input: {
  action: string;
  previousChannelId: string | null;
  previousStreaming: boolean;
  restoredChannelId: string | null;
}): boolean;
export function isKickedReconnectBlocked(action: string, kickedAt: number | undefined): boolean;
