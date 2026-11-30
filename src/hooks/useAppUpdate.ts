import { useCallback, useEffect, useState } from "react";
import { check as checkAppUpdate, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { APP_CONFIG } from "../config/appConfig";
import {
  createUpdateUiState,
  onBannerDismissed,
  onCheckResult,
  onInstallSucceeded,
  type InstallUpdate,
  type UpdateCandidate,
} from "../lib/updateState";

export interface AvailableUpdate {
  version: string;
  install: InstallUpdate;
}

export type UpdateCheckStatus =
  | { key: "settings.app.checkingUpdates" }
  | { key: "common.update.desktopOnly" | "common.update.upToDate" | "common.update.checkFailed" }
  | { key: "common.update.installingVersion"; version: string };

export interface AppUpdateController {
  update: AvailableUpdate | null;
  dismiss: () => void;
  checkNow: () => Promise<UpdateCheckStatus>;
}

/**
 * Signed desktop auto-update: polls the manifest, owns the banner state and
 * keeps the install/relaunch flow in one place. Transitions live in
 * `src/lib/updateState.ts` so they stay fixture-testable.
 */
export function useAppUpdate(enabled: boolean): AppUpdateController {
  const [state, setState] = useState(createUpdateUiState<InstallUpdate>);

  const toCandidate = useCallback(
    (update: Update): UpdateCandidate<InstallUpdate> => ({
      version: update.version,
      currentVersion: update.currentVersion,
      payload: async (onPct) => {
        let total = 0;
        let downloaded = 0;
        await update.downloadAndInstall((ev) => {
          if (ev.event === "Started") {
            total = ev.data.contentLength ?? 0;
          } else if (ev.event === "Progress") {
            downloaded += ev.data.chunkLength;
            if (total > 0) {
              onPct(Math.min(99, Math.round((downloaded / total) * 100)));
            }
          } else if (ev.event === "Finished") {
            onPct(100);
          }
        });
        // Windows exits inside downloadAndInstall; other targets relaunch here.
        setState((prev) => onInstallSucceeded(prev));
        await relaunch();
      },
    }),
    []
  );

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const poll = async () => {
      try {
        const update = await checkAppUpdate();
        if (!active) return;
        setState((prev) =>
          onCheckResult(prev, update ? toCandidate(update) : null)
        );
      } catch {
        // Ignore transient update endpoint errors silently
      }
    };
    const startTimer = window.setTimeout(() => void poll(), 3000);
    const intervalId = window.setInterval(
      () => void poll(),
      APP_CONFIG.server.updatePollIntervalMs
    );
    return () => {
      active = false;
      window.clearTimeout(startTimer);
      window.clearInterval(intervalId);
    };
  }, [enabled, toCandidate]);

  const dismiss = useCallback(() => {
    setState((prev) => onBannerDismissed(prev));
  }, []);

  const checkNow = useCallback(async (): Promise<UpdateCheckStatus> => {
    if (!enabled) return { key: "common.update.desktopOnly" };
    try {
      const update = await checkAppUpdate();
      if (!update) {
        setState((prev) => onCheckResult(prev, null));
        return { key: "common.update.upToDate" };
      }
      setState((prev) => onCheckResult(prev, toCandidate(update)));
      await update.downloadAndInstall();
      setState((prev) => onInstallSucceeded(prev));
      await relaunch();
      return { key: "common.update.installingVersion", version: update.version };
    } catch {
      return { key: "common.update.checkFailed" };
    }
  }, [enabled, toCandidate]);

  return {
    update: state.announced
      ? { version: state.announced.version, install: state.announced.payload }
      : null,
    dismiss,
    checkNow,
  };
}
