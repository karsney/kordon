let serverClockOffsetMs = 0;

/** Updates the local estimate of `serverNow - Date.now()` for cross-PC sync. */
export function syncServerClock(serverNow?: number): void {
  if (typeof serverNow !== "number" || !Number.isFinite(serverNow) || serverNow <= 0) return;
  serverClockOffsetMs = serverNow - Date.now();
}

/** Returns current timestamp aligned to the signaling server clock. */
export function getServerNowMs(): number {
  return Date.now() + serverClockOffsetMs;
}
