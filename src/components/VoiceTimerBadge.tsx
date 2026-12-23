import { useEffect, useState } from "react";

interface VoiceTimerBadgeProps {
  startedAt?: number | null;
  className?: string;
}

function formatDuration(totalSec: number): string {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Live ticking elapsed-duration pill paused while the app is unfocused or hidden. */
export function VoiceTimerBadge({ startedAt, className = "" }: VoiceTimerBadgeProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!startedAt) return;
    let id: number | null = null;

    const stop = () => {
      if (id !== null) {
        window.clearInterval(id);
        id = null;
      }
    };

    const start = () => {
      if (document.hidden || !document.hasFocus()) {
        stop();
        return;
      }
      setNow(Date.now());
      if (id === null) {
        id = window.setInterval(() => setNow(Date.now()), 1000);
      }
    };

    start();
    document.addEventListener("visibilitychange", start);
    window.addEventListener("focus", start);
    window.addEventListener("blur", stop);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", start);
      window.removeEventListener("focus", start);
      window.removeEventListener("blur", stop);
    };
  }, [startedAt]);

  if (!startedAt) return null;
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  return (
    <span className={`font-mono text-[11px] tabular-nums text-kordon-green ${className}`}>
      {formatDuration(elapsed)}
    </span>
  );
}
