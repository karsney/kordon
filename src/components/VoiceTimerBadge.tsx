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

/** Live ticking elapsed-duration pill displayed on active voice channels. */
export function VoiceTimerBadge({ startedAt, className = "" }: VoiceTimerBadgeProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  if (!startedAt) return null;
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  return (
    <span className={`font-mono text-[11px] tabular-nums text-kordon-green ${className}`}>
      {formatDuration(elapsed)}
    </span>
  );
}
