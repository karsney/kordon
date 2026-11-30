import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { GameActivity } from "../types/protocol";

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const POLL_INTERVAL_MS = 10_000;

interface DetectedGamePayload {
  name: string;
  detail?: string | null;
}

export function formatElapsedMinutes(startedAt: number, now = Date.now()): string {
  const mins = Math.max(1, Math.floor((now - startedAt) / 60_000));
  if (mins < 60) return `${mins} dk`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours} sa ${rem} dk` : `${hours} sa`;
}

/** Polls VAC-safe Windows process list + official CS2 GSI and notifies on changes. */
export function useGameActivity(onChange: (activity: GameActivity | null) => void) {
  const [activity, setActivity] = useState<GameActivity | null>(null);
  const currentRef = useRef<GameActivity | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!isTauriEnv) return;
    let mounted = true;

    const check = async () => {
      try {
        const res = await invoke<DetectedGamePayload | null>("detect_game_activity");
        if (!mounted) return;
        const prev = currentRef.current;
        const nextDetail = res?.detail || undefined;
        if (res && prev?.name === res.name && (prev.detail ?? undefined) === nextDetail) {
          return;
        }
        if (!res && !prev) return;
        const next: GameActivity | null = res
          ? {
              name: res.name,
              startedAt: prev?.name === res.name ? prev.startedAt : Date.now(),
              detail: nextDetail,
            }
          : null;
        currentRef.current = next;
        setActivity(next);
        onChangeRef.current(next);
      } catch {
        // Ignore transient process snapshot errors
      }
    };

    const firstId = window.setTimeout(() => void check(), 2500);
    const timerId = window.setInterval(() => void check(), POLL_INTERVAL_MS);
    return () => {
      mounted = false;
      window.clearTimeout(firstId);
      window.clearInterval(timerId);
    };
  }, []);

  return activity;
}
