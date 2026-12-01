import { invoke } from "@tauri-apps/api/core";
import type { HotkeyBinding } from "../types/protocol";

/** Captures a single keyboard hotkey binding in Tauri or browser mode. */
export async function captureHotkeyBinding(isTauriEnv: boolean): Promise<HotkeyBinding | null> {
  if (!isTauriEnv) {
    return new Promise((resolve) => {
      const handler = (e: KeyboardEvent) => {
        e.preventDefault();
        window.removeEventListener("keydown", handler);
        resolve({ vk: e.keyCode, name: e.code || e.key });
      };
      window.addEventListener("keydown", handler, { once: true });
    });
  }
  try {
    return await invoke<HotkeyBinding | null>("capture_hotkey");
  } catch {
    return null;
  }
}
