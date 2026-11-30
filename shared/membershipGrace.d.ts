export const MEMBER_RECONNECT_GRACE_MS: number;
export function memberReconnectGraceMs(isStreaming: boolean): number;
export function isWithinReconnectGrace(
  leftAt: number,
  now: number,
  graceMs?: number
): boolean;
