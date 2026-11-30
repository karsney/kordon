import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw, Monitor, AppWindow, X, Zap } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n } from "../i18n";
import type {
  CaptureSource,
  StreamConfig,
  StreamPresetId,
} from "../types/protocol";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Switch } from "./ui/switch";

interface ScreenShareModalProps {
  open: boolean;
  isStreaming?: boolean;
  initialConfig: StreamConfig;
  onClose: () => void;
  onStartStream: (config: StreamConfig) => void;
}

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const RESOLUTIONS = APP_CONFIG.stream.presets;

function formatSourceTitle(title: string): string {
  const cleaned = title.replace(/\s*\(\d+\s*[x\u00d7]\s*\d+\)\s*/gi, " ").trim();
  return cleaned || title;
}

export function ScreenShareModal({
  open,
  isStreaming = false,
  initialConfig,
  onClose,
  onStartStream,
}: ScreenShareModalProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"windows" | "monitors">("windows");
  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<CaptureSource | null>(null);
  const [preset, setPreset] = useState<StreamPresetId>(initialConfig.preset);
  const [fps, setFps] = useState<30 | 60>(initialConfig.fps);
  const [shareAudio, setShareAudio] = useState<boolean>(
    initialConfig.shareAudio
  );

  const loadSources = async (cancelledRef?: { current: boolean }) => {
    if (!isTauriEnv) return;
    setLoading(true);
    try {
      const list = await invoke<CaptureSource[]>("list_capture_sources");
      if (cancelledRef?.current) return;
      setSources(list);
      setSelected((prev) => {
        if (prev) {
          const updated = list.find(
            (s) => s.id === prev.id && s.kind === prev.kind
          );
          if (updated) return updated;
        }
        const preferredKind = tab === "windows" ? "window" : "monitor";
        return (
          list.find((s) => s.kind === preferredKind) ||
          list[0] ||
          null
        );
      });
    } catch {
      if (!cancelledRef?.current) setSources([]);
    } finally {
      if (!cancelledRef?.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setSources([]);
      return;
    }
    setPreset(initialConfig.preset);
    setFps(initialConfig.fps);
    setShareAudio(initialConfig.shareAudio);

    const cancelledRef = { current: false };
    void loadSources(cancelledRef);
    return () => {
      cancelledRef.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const windows = sources.filter((s) => s.kind === "window");
  const monitors = sources.filter((s) => s.kind === "monitor");

  const handleTabChange = (nextTab: string) => {
    const typed = nextTab as "windows" | "monitors";
    setTab(typed);
    const list = typed === "windows" ? windows : monitors;
    if (
      list.length > 0 &&
      selected?.kind !== (typed === "windows" ? "window" : "monitor")
    ) {
      setSelected(list[0]);
    }
  };

  const handleStart = (captureMode: "native" | "gpu" = "native") => {
    if (captureMode === "native" && isTauriEnv && !selected) return;
    const res = RESOLUTIONS[preset];
    const autoBitrate = APP_CONFIG.stream.autoBitrateMbps[preset][fps];
    const isGpu = captureMode === "gpu";
    const nextConfig: StreamConfig = {
      sourceId: isGpu ? 0 : (selected?.id ?? 0),
      sourceKind: isGpu ? "monitor" : (selected?.kind ?? "monitor"),
      sourceTitle: isGpu ? t("modals.screenShare.defaultScreen") : (selected?.title ?? t("modals.screenShare.defaultScreen")),
      sourcePid: isGpu ? null : (selected?.pid ?? null),
      shareAudio,
      preset,
      width: res.width,
      height: res.height,
      fps,
      bitrateMbps: autoBitrate,
      captureMode,
    };
    onStartStream(nextConfig);
    onClose();
  };

  const renderGrid = (items: CaptureSource[]) => {
    if (loading && items.length === 0) {
      return (
        <div className="flex h-36 items-center justify-center rounded-lg border border-white/[0.06] bg-[#18191c] text-sm text-[#80848e]">
          {t("modals.screenShare.loading")}
        </div>
      );
    }
    if (items.length === 0) {
      return (
        <div className="flex h-36 items-center justify-center rounded-lg border border-white/[0.06] bg-[#18191c] text-sm text-[#80848e]">
          {t("modals.screenShare.noSources")}
        </div>
      );
    }

    return (
      <div
        className={`grid max-h-[268px] grid-cols-2 gap-3 overflow-y-auto ${
          items.length > 4 ? "pr-1" : ""
        }`}
      >
        {items.map((src) => {
          const isSelected =
            selected?.id === src.id && selected?.kind === src.kind;
          const displayTitle = formatSourceTitle(src.title);
          return (
            <button
              key={`${src.kind}-${src.id}`}
              type="button"
              onClick={() => setSelected(src)}
              className={`group flex flex-col overflow-hidden rounded-lg border text-left transition-all ${
                isSelected
                  ? "border-kordon-red bg-kordon-red/12 ring-1 ring-kordon-red"
                  : "border-white/[0.06] bg-[#18191c] hover:border-white/[0.14] hover:bg-[#1e2024]"
              }`}
            >
              <div className="flex h-24 w-full shrink-0 items-center justify-center overflow-hidden bg-[#111214]">
                {src.thumbnailDataUrl && (
                  <img
                    src={src.thumbnailDataUrl}
                    alt={displayTitle}
                    className="max-h-full max-w-full object-contain"
                  />
                )}
              </div>
              <div className="border-t border-white/[0.06] px-3 py-2">
                <div className="truncate text-xs font-semibold text-[#f2f3f5]">
                  {displayTitle}
                </div>
                <div className="truncate text-[11px] tabular-nums text-[#80848e]">
                  {src.width}×{src.height}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  const audioLabel =
    (selected?.kind ?? (tab === "windows" ? "window" : "monitor")) === "window"
      ? t("modals.screenShare.appAudio")
      : t("modals.screenShare.screenAudio");

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-w-[580px] flex-col gap-4 border-white/[0.06] p-5" hideClose>
        <DialogHeader className="mb-0">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle className="min-w-0 truncate text-base">
              {isStreaming ? t("modals.screenShare.titleStreaming") : t("modals.screenShare.title")}
            </DialogTitle>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => handleStart("gpu")}
                title={t("modals.screenShare.directGpuHint")}
                className="flex h-7 items-center gap-1 rounded-md border border-white/[0.08] bg-[#1e2024] px-2 text-[11px] font-medium text-[#dbdee1] transition-colors hover:border-white/[0.16] hover:bg-[#313338] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-kordon-red"
              >
                <Zap className="h-3 w-3 text-kordon-red" />
                {t("modals.screenShare.directGpu")}
              </button>
              <button
                type="button"
                onClick={() => void loadSources()}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#b5bac1] transition-colors hover:bg-[#313338] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-kordon-red"
                aria-label={t("modals.screenShare.refreshAria")}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                />
              </button>
              <DialogClose
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#b5bac1] transition-colors hover:bg-[#313338] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-kordon-red"
                aria-label={t("common.actions.close")}
              >
                <X className="h-3.5 w-3.5" />
              </DialogClose>
            </div>
          </div>
        </DialogHeader>

        <Tabs value={tab} onValueChange={handleTabChange} className="w-full">
          <TabsList className="mb-3 grid w-full grid-cols-2 border-white/[0.06]">
            <TabsTrigger value="windows">
              <AppWindow className="mr-1.5 inline h-3.5 w-3.5" />
              {t("modals.screenShare.appsTab")}
            </TabsTrigger>
            <TabsTrigger value="monitors">
              <Monitor className="mr-1.5 inline h-3.5 w-3.5" />
              {t("modals.screenShare.screensTab")}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="windows">{renderGrid(windows)}</TabsContent>
          <TabsContent value="monitors">{renderGrid(monitors)}</TabsContent>
        </Tabs>

        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <div className="mb-1.5 text-xs font-medium text-zinc-400">
              {t("modals.screenShare.resolution")}
            </div>
            <div className="grid h-8 w-full grid-cols-4 gap-0.5 rounded-lg border border-white/[0.06] bg-[#141518] p-0.5">
              {(Object.keys(RESOLUTIONS) as StreamPresetId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={preset === id}
                  onClick={() => setPreset(id)}
                  className={`flex h-full w-full items-center justify-center whitespace-nowrap rounded-md px-1 text-xs font-medium transition-colors ${
                    preset === id
                      ? "bg-kordon-red text-white shadow-sm"
                      : "text-[#b5bac1] hover:bg-white/[0.04] hover:text-white"
                  }`}
                >
                  {id === "source" ? t("modals.screenShare.presetSource") : RESOLUTIONS[id].label}
                </button>
              ))}
            </div>
          </div>

          <div className="min-w-0">
            <div className="mb-1.5 text-xs font-medium text-zinc-400">
              {t("modals.screenShare.frameRate")}
            </div>
            <div className="grid h-8 w-full grid-cols-2 gap-0.5 rounded-lg border border-white/[0.06] bg-[#141518] p-0.5">
              {APP_CONFIG.stream.fpsOptions.map((val) => (
                <button
                  key={val}
                  type="button"
                  aria-pressed={fps === val}
                  onClick={() => setFps(val)}
                  className={`flex h-full w-full items-center justify-center whitespace-nowrap rounded-md px-2 text-xs font-medium transition-colors ${
                    fps === val
                      ? "bg-kordon-red text-white shadow-sm"
                      : "text-[#b5bac1] hover:bg-white/[0.04] hover:text-white"
                  }`}
                >
                  {t("modals.screenShare.fpsOption", { fps: val })}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3.5">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#dbdee1]">
            <Switch
              checked={shareAudio}
              onCheckedChange={setShareAudio}
            />
            {audioLabel}
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md px-3 text-xs font-medium text-[#b5bac1] transition-colors hover:bg-[#313338] hover:text-white"
            >
              {t("common.actions.cancel")}
            </button>
            <button
              type="button"
              onClick={() => handleStart("native")}
              disabled={isTauriEnv && !selected}
              className="h-8 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white transition-all hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
            >
              {isStreaming ? t("modals.screenShare.updateStream") : t("modals.screenShare.startStream")}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
