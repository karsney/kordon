import { useEffect, useRef } from "react";
import type { PresenceStatus } from "../types/protocol";

const AFK_TIMEOUT_MS = 8 * 60 * 1000;

/**
 * Automatically switches presence from "online" to "idle" ("Boşta") after 8 minutes of inactivity,
 * strictly disabled while the user is connected to any voice channel.
 */
export function useAutoAfk(
  currentStatus: PresenceStatus,
  inVoice: boolean,
  onStatusChange: (next: PresenceStatus) => void
): void {
  const autoIdleRef = useRef(false);
  const statusRef = useRef(currentStatus);
  statusRef.current = currentStatus;
  const inVoiceRef = useRef(inVoice);
  inVoiceRef.current = inVoice;
  const onChangeRef = useRef(onStatusChange);
  onChangeRef.current = onStatusChange;

  useEffect(() => {
    if (inVoice && autoIdleRef.current) {
      autoIdleRef.current = false;
      onChangeRef.current("online");
    }
  }, [inVoice]);

  useEffect(() => {
    let timer: number | null = null;
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!inVoiceRef.current && statusRef.current === "online") {
          autoIdleRef.current = true;
          onChangeRef.current("idle");
        }
      }, AFK_TIMEOUT_MS);
    };

    const onActivity = () => {
      if (autoIdleRef.current && statusRef.current === "idle") {
        autoIdleRef.current = false;
        onChangeRef.current("online");
      }
      schedule();
    };

    schedule();
    const events = ["mousemove", "mousedown", "keydown", "wheel"] as const;
    for (const ev of events) window.addEventListener(ev, onActivity, { passive: true });
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      for (const ev of events) window.removeEventListener(ev, onActivity);
    };
  }, []);
}
