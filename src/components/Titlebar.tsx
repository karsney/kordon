import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X } from "lucide-react";
import { useI18n } from "../i18n";
import { KordonLogo } from "./KordonLogo";

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

interface TitlebarProps {
  contextLabel?: string | null;
}

export function Titlebar({ contextLabel }: TitlebarProps) {
  const { t } = useI18n();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauriEnv) return;
    const win = getCurrentWindow();
    void win.isMaximized().then(setMaximized).catch(() => {});
  }, []);

  if (!isTauriEnv) return null;

  const win = getCurrentWindow();

  return (
    <div
      data-tauri-drag-region
      className="relative flex h-9 w-full shrink-0 items-center justify-between border-b border-[#23242e] bg-[#09090c] pl-3 select-none"
    >
      <div
        data-tauri-drag-region
        className="flex items-center gap-2 text-[13px] font-semibold tracking-wide text-[#f4f4f6]"
      >
        <KordonLogo className="h-[18px] w-[18px] shrink-0" />
        <span>Kordon</span>
      </div>

      {contextLabel && (
        <div
          data-tauri-drag-region
          className="pointer-events-none absolute left-1/2 max-w-[48vw] -translate-x-1/2 truncate rounded-md border border-[#262733] bg-[#16171f] px-3 py-0.5 text-xs font-medium text-[#c5c7d0]"
        >
          {contextLabel}
        </div>
      )}

      <div className="flex h-full items-center">
        <button
          type="button"
          onClick={() => void win.minimize()}
          className="flex h-full w-11 items-center justify-center text-[#9ca0ad] transition-colors hover:bg-[#1e1f28] hover:text-white"
          aria-label={t("common.titlebar.minimize")}
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={async () => {
            await win.toggleMaximize();
            setMaximized(await win.isMaximized());
          }}
          className="flex h-full w-11 items-center justify-center text-[#9ca0ad] transition-colors hover:bg-[#1e1f28] hover:text-white"
          aria-label={t("common.titlebar.maximize")}
        >
          {maximized ? (
            <Copy className="h-3 w-3" />
          ) : (
            <Square className="h-3 w-3" />
          )}
        </button>
        <button
          type="button"
          onClick={() => void win.close()}
          className="flex h-full w-11 items-center justify-center text-[#9ca0ad] transition-colors hover:bg-kordon-red hover:text-white"
          aria-label={t("common.titlebar.close")}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
