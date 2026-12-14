import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AppSettings } from "../types/protocol";
import { soundEngine } from "../lib/soundEngine";
import type { MediaTransport } from "../types/mediaTransport";

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

interface UseTauriEventsArgs {
  settings: AppSettings;
  rtcEngine: MediaTransport;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onVisibilityChange: (hidden: boolean) => void;
}

export function useTauriEvents({
  settings,
  rtcEngine,
  onToggleMute,
  onToggleDeafen,
  onVisibilityChange,
}: UseTauriEventsArgs): void {
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    if (!isTauriEnv) return;
    void invoke("set_hotkeys", {
      bindings: {
        ptt_vk: settings.pttHotkey?.vk ?? null,
        mute_vk: settings.muteHotkey?.vk ?? null,
        deafen_vk: settings.deafenHotkey?.vk ?? null,
        ptt_enabled: settings.micMode === "ptt",
      },
    }).catch(() => {});
  }, [
    settings.pttHotkey,
    settings.muteHotkey,
    settings.deafenHotkey,
    settings.micMode,
  ]);

  useEffect(() => {
    if (!isTauriEnv) return;
    const unlisteners: Array<() => void> = [];

    void listen<{ active: boolean }>("hotkey://ptt", (ev) => {
      const pressed = ev.payload.active;
      rtcEngine.setPttPressed(pressed);
      if (settingsRef.current.micMode === "ptt") {
        soundEngine.play(pressed ? "ptt_on" : "ptt_off");
      }
    }).then((fn) => unlisteners.push(fn));

    void listen("hotkey://toggle-mute", () => {
      onToggleMute();
    }).then((fn) => unlisteners.push(fn));

    void listen("hotkey://toggle-deafen", () => {
      onToggleDeafen();
    }).then((fn) => unlisteners.push(fn));

    void listen<{ visible: boolean }>("kordon://visibility", (ev) => {
      const hidden = !ev.payload.visible;
      onVisibilityChange(hidden);
      rtcEngine.setWindowHidden(hidden);
    }).then((fn) => unlisteners.push(fn));

    void listen<{ focused: boolean }>("kordon://focus", (ev) => {
      rtcEngine.setWindowFocused?.(ev.payload.focused);
    }).then((fn) => unlisteners.push(fn));

    return () => {
      for (const fn of unlisteners) fn();
    };
  }, [rtcEngine, onToggleMute, onToggleDeafen, onVisibilityChange]);

  useEffect(() => {
    const onVis = () => {
      const hidden = document.hidden;
      onVisibilityChange(hidden);
      rtcEngine.setWindowHidden(hidden);
    };
    const onFocus = () => rtcEngine.setWindowFocused?.(true);
    const onBlur = () => rtcEngine.setWindowFocused?.(false);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, [rtcEngine, onVisibilityChange]);
}
