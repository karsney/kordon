import { useCallback, useEffect, useState, type RefObject } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

let desktopOwner: HTMLDivElement | null = null;
let windowTransition = Promise.resolve();

function setDesktopFullscreen(fullscreen: boolean) {
  // A quick exit or a tile unmount must run after any pending entry.
  windowTransition = windowTransition
    .then(() => getCurrentWindow().setFullscreen(fullscreen))
    .catch((error: unknown) => console.error("Stream window fullscreen transition failed", error));
}

export function useStreamFullscreen(
  target: RefObject<HTMLDivElement | null>,
  isPrimaryForHotkey: boolean
) {
  const desktop = isTauri();
  const [isFullscreen, setIsFullscreen] = useState(false);

  const toggleFullscreen = useCallback(() => {
    const tile = target.current;
    if (!tile) return;
    if (desktop) {
      if (desktopOwner && desktopOwner !== tile) return;
      const next = desktopOwner !== tile;
      desktopOwner = next ? tile : null;
      setIsFullscreen(next);
      setDesktopFullscreen(next);
      return;
    }
    if (document.fullscreenElement === tile) {
      void document.exitFullscreen();
    } else if (!document.fullscreenElement) {
      void tile.requestFullscreen();
    }
  }, [desktop, target]);

  useEffect(() => {
    const tile = target.current;
    if (desktop) {
      return () => {
        if (tile && desktopOwner === tile) {
          desktopOwner = null;
          setDesktopFullscreen(false);
        }
      };
    }
    const onChange = () => setIsFullscreen(Boolean(tile && document.fullscreenElement === tile));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [desktop, target]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape" && isFullscreen) {
        event.preventDefault();
        toggleFullscreen();
        return;
      }
      if ((!isPrimaryForHotkey && !isFullscreen) || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key.toLowerCase() !== "f") return;
      if (!isFullscreen && (desktop ? desktopOwner : document.fullscreenElement)) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && (active.matches("input, textarea, select") || active.isContentEditable)) return;
      event.preventDefault();
      toggleFullscreen();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [desktop, isFullscreen, isPrimaryForHotkey, toggleFullscreen]);

  return { isFullscreen, isDesktopFullscreen: desktop && isFullscreen, toggleFullscreen };
}
