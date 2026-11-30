import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t } from "../i18n";
import type { TranslationKey } from "../i18n/types";
import type { GameActivity } from "../types/protocol";

const CS2_MODE_KEYS: Record<string, TranslationKey> = {
  Competitive: "voice.gameActivity.modes.competitive",
  Rekabetçi: "voice.gameActivity.modes.competitive",
  Wingman: "voice.gameActivity.modes.wingman",
  Yoldaş: "voice.gameActivity.modes.wingman",
  Casual: "voice.gameActivity.modes.casual",
  "Basit Eğlence": "voice.gameActivity.modes.casual",
  Deathmatch: "voice.gameActivity.modes.deathmatch",
  "Ölüm Maçı": "voice.gameActivity.modes.deathmatch",
  "Arms Race": "voice.gameActivity.modes.armsRace",
  "Silah Yarışı": "voice.gameActivity.modes.armsRace",
  Custom: "voice.gameActivity.modes.custom",
  Özel: "voice.gameActivity.modes.custom",
  "In Match": "voice.gameActivity.modes.inMatch",
  Maçta: "voice.gameActivity.modes.inMatch",
};

/** Localizes CS2 GSI activity strings (supports canonical English and legacy Turkish payloads). */
export function formatGameActivityDetail(
  detail: string | undefined,
  translateFn: typeof t = t
): string | undefined {
  if (!detail) return undefined;
  if (detail === "In Menu" || detail === "Menüde") {
    return translateFn("voice.gameActivity.inMenu");
  }
  const parts = detail.split(" • ");
  if (parts.length !== 3) return detail;
  const [rawMode, mapLabel, rawTail] = parts;
  const modeKey = CS2_MODE_KEYS[rawMode];
  if (!modeKey) return detail;
  const modeLabel = translateFn(modeKey);
  let tailLabel = rawTail;
  if (rawTail === "Warmup" || rawTail === "Isınma") {
    tailLabel = translateFn("voice.gameActivity.warmup");
  } else if (rawTail.endsWith(" (Ended)")) {
    tailLabel = translateFn("voice.gameActivity.endedScore", {
      score: rawTail.slice(0, -" (Ended)".length),
    });
  } else if (rawTail.endsWith(" (Bitti)")) {
    tailLabel = translateFn("voice.gameActivity.endedScore", {
      score: rawTail.slice(0, -" (Bitti)".length),
    });
  } else if (rawTail.endsWith(" · Ended")) {
    tailLabel = translateFn("voice.gameActivity.endedScore", {
      score: rawTail.slice(0, -" · Ended".length),
    });
  } else if (rawTail.endsWith(" · Bitti")) {
    tailLabel = translateFn("voice.gameActivity.endedScore", {
      score: rawTail.slice(0, -" · Bitti".length),
    });
  }
  return `${modeLabel} • ${mapLabel} • ${tailLabel}`;
}

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const POLL_INTERVAL_MS = 10_000;

interface DetectedGamePayload {
  name: string;
  detail?: string | null;
}

export function formatElapsedMinutes(
  startedAt: number,
  now = Date.now(),
  translateFn: typeof t = t
): string {
  const mins = Math.max(1, Math.floor((now - startedAt) / 60_000));
  if (mins < 60) return translateFn("common.time.minutesShort", { mins });
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0
    ? translateFn("common.time.hoursMinutesShort", { hours, mins: rem })
    : translateFn("common.time.hoursShort", { hours });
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
