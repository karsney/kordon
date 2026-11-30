import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw, Monitor, AppWindow, X } from "lucide-react";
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

  const handleStart = () => {
    if (isTauriEnv && !selected) return;
    const res = RESOLUTIONS[preset];
    const autoBitrate = APP_CONFIG.stream.autoBitrateMbps[preset][fps];
    const nextConfig: StreamConfig = {
      sourceId: selected?.id ?? 0,
      sourceKind: selected?.kind ?? "monitor",
      sourceTitle: selected?.title ?? t("modals.screenShare.defaultScreen"),
      sourcePid: selected?.pid ?? null,
      shareAudio,
      preset,
      width: res.width,
      height: res.height,
      fps,
      bitrateMbps: autoBitrate,
    };
    onStartStream(nextConfig);
    onClose();
  };

  const renderGrid = (items: CaptureSource[]) => {
    if (loading && items.length === 0) {
      return (
        <div className="flex h-48 items-center justify-center text-sm text-[#80848e]">
          {t("modals.screenShare.loading")}
        </div>
      );
    }
    if (items.length === 0) {
      return (
        <div className="flex h-48 items-center justify-center text-sm text-[#80848e]">
          {t("modals.screenShare.noSources")}
        </div>
      );
    }

    return (
      <div className="grid max-h-[300px] grid-cols-2 gap-3 overflow-y-auto pr-1">
        {items.map((src) => {
          const isSelected =
            selected?.id === src.id && selected?.kind === src.kind;
          return (
            <button
              key={`${src.kind}-${src.id}`}
              type="button"
              onClick={() => setSelected(src)}
              className={`flex flex-col overflow-hidden rounded-lg border text-left transition-all ${
                isSelected
                  ? "border-kordon-red bg-kordon-red/15 ring-1 ring-kordon-red"
                  : "border-[#2c2e33] bg-[#18191c] hover:border-[#4e5058]"
              }`}
            >
              <div className="flex h-[124px] w-full shrink-0 items-center justify-center overflow-hidden bg-[#111214]">
                {src.thumbnailDataUrl && (
                  <img
                    src={src.thumbnailDataUrl}
                    alt={src.title}
                    className="max-h-full max-w-full object-contain"
                  />
                )}
              </div>
              <div className="border-t border-[#2c2e33]/70 px-2.5 py-2">
                <div className="truncate text-xs font-semibold text-[#f2f3f5]">
                  {src.title}
                </div>
                <div className="truncate text-[11px] text-[#80848e]">
                  {src.width}x{src.height}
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
      <DialogContent className="max-w-2xl" hideClose>
        <DialogHeader>
          <div className="flex items-center justify-between gap-3">
            <DialogTitle className="min-w-0 truncate">
              {isStreaming ? t("modals.screenShare.titleStreaming") : t("modals.screenShare.title")}
            </DialogTitle>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void loadSources()}
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#b5bac1] transition-colors hover:bg-[#313338] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-kordon-red"
                aria-label={t("modals.screenShare.refreshAria")}
              >
                <RefreshCw
                  className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
                />
              </button>
              <DialogClose
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#b5bac1] transition-colors hover:bg-[#313338] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-kordon-red"
                aria-label={t("common.actions.close")}
              >
                <X className="h-4 w-4" />
              </DialogClose>
            </div>
          </div>
        </DialogHeader>

        <Tabs value={tab} onValueChange={handleTabChange} className="w-full">
          <TabsList className="mb-3 grid w-full grid-cols-2">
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

        <div className="mt-4 grid gap-3 rounded-lg border border-[#2c2e33] bg-[#18191c] p-3.5">
          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#b5bac1]">
              {t("modals.screenShare.resolution")}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {(Object.keys(RESOLUTIONS) as StreamPresetId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={preset === id}
                  onClick={() => setPreset(id)}
                  className={`h-8 rounded-md text-xs font-medium transition-colors ${
                    preset === id
                      ? "bg-kordon-red text-white"
                      : "bg-[#232428] text-[#b5bac1] hover:bg-[#313338] hover:text-white"
                  }`}
                >
                  {id === "source" ? t("modals.screenShare.presetSource") : RESOLUTIONS[id].label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#b5bac1]">
              {t("modals.screenShare.frameRate")}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {APP_CONFIG.stream.fpsOptions.map((val) => (
                <button
                  key={val}
                  type="button"
                  aria-pressed={fps === val}
                  onClick={() => setFps(val)}
                  className={`h-8 rounded-md text-xs font-medium transition-colors ${
                    fps === val
                      ? "bg-kordon-red text-white"
                      : "bg-[#232428] text-[#b5bac1] hover:bg-[#313338] hover:text-white"
                  }`}
                >
                  {t("modals.screenShare.fpsOption", { fps: val })}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between">
          <label className="flex items-center gap-2.5 text-xs font-medium text-[#dbdee1]">
            <Switch
              checked={shareAudio}
              onCheckedChange={setShareAudio}
            />
            {audioLabel}
          </label>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-4 py-2 text-sm text-[#b5bac1] hover:text-white"
            >
              {t("common.actions.cancel")}
            </button>
            <button
              type="button"
              onClick={handleStart}
              disabled={isTauriEnv && !selected}
              className="rounded-md bg-kordon-red px-5 py-2 text-sm font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
            >
              {isStreaming ? t("modals.screenShare.updateStream") : t("modals.screenShare.startStream")}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
