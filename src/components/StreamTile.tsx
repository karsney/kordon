import { useCallback, useEffect, useRef, useState, type FocusEvent } from "react";
import { EyeOff, Maximize2, Minimize2, SlidersHorizontal, Volume2, ZoomIn, ZoomOut } from "lucide-react";
import { useI18n } from "../i18n";
import { loadStreamVolume, saveStreamVolume } from "../lib/storage";
import { useStreamFullscreen } from "../hooks/useStreamFullscreen";
import { useStreamZoom } from "../hooks/useStreamZoom";
import type { LiveStreamStats } from "../lib/rtcStats";
import { Slider } from "./ui/slider";

export interface StageTileItem {
  id: string;
  peerName: string;
  label?: string;
  stream: MediaStream;
  isLocal: boolean;
  mirrored?: boolean;
  viewerCount?: number;
  liveStats?: LiveStreamStats;
  onHide: () => void;
}

interface StreamTileProps extends StageTileItem {
  focused: boolean;
  isPrimaryForHotkey?: boolean;
  onToggleFocus: () => void;
  onChangeSource?: () => void;
}

const OVERLAY_IDLE_MS = 2200;

export function StreamTile({
  peerName,
  label,
  stream,
  isLocal,
  mirrored = false,
  viewerCount,
  liveStats,
  focused,
  isPrimaryForHotkey = false,
  onToggleFocus,
  onChangeSource,
  onHide,
}: StreamTileProps) {
  const { plural, t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const cursorRef = useRef<SVGSVGElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const fullscreenTimerRef = useRef<number | null>(null);
  const pointerInsideFullscreenControlsRef = useRef(false);
  const [volume, setVolume] = useState(() => loadStreamVolume());
  const [dims, setDims] = useState<string | null>(null);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [fullscreenControlsVisible, setFullscreenControlsVisible] = useState(false);
  const { isFullscreen, isDesktopFullscreen, toggleFullscreen } = useStreamFullscreen(wrapRef, isPrimaryForHotkey);
  const { zoom, pan, isDragging, minZoom, maxZoom, zoomStep, zoomBy, resetZoom, handleWheel, handlePointerDown, handlePointerMove, handlePointerUp, handlePointerCancel, consumeDragClick } = useStreamZoom(wrapRef, stream);
  const drawFullscreenCursor = isDesktopFullscreen && !isLocal;

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, OVERLAY_IDLE_MS);
  }, []);

  const hideControls = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setControlsVisible(false);
  }, []);

  const clearFullscreenTimer = useCallback(() => {
    if (fullscreenTimerRef.current !== null) {
      window.clearTimeout(fullscreenTimerRef.current);
      fullscreenTimerRef.current = null;
    }
  }, []);

  const hideFullscreenControls = useCallback(() => {
    clearFullscreenTimer();
    pointerInsideFullscreenControlsRef.current = false;
    setFullscreenControlsVisible(false);
  }, [clearFullscreenTimer]);

  /**
   * Alt barın otomatik gizlenmesini planlar. Süre dolunca klavye odağı hâlâ
   * bar içindeyse gizlemek yerine yeniden planlar; böylece odak ayrıldığında
   * gizleme kaybolmaz.
   */
  const scheduleFullscreenHide = useCallback(function schedule() {
    clearFullscreenTimer();
    fullscreenTimerRef.current = window.setTimeout(() => {
      fullscreenTimerRef.current = null;
      if (pointerInsideFullscreenControlsRef.current) return;
      const active = document.activeElement;
      if (active && active !== wrapRef.current && wrapRef.current?.contains(active)) {
        schedule();
        return;
      }
      setFullscreenControlsVisible(false);
    }, OVERLAY_IDLE_MS);
  }, [clearFullscreenTimer]);

  const revealFullscreenControls = useCallback(() => {
    setFullscreenControlsVisible(true);
    scheduleFullscreenHide();
  }, [scheduleFullscreenHide]);

  /** Odak bar içinden çıktıysa gizlemeyi yeniden planla (veya hemen gizle). */
  const handleFullscreenControlsBlur = useCallback((e: FocusEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    window.setTimeout(() => {
      const active = document.activeElement;
      if (active && wrapRef.current?.contains(active)) {
        scheduleFullscreenHide();
        return;
      }
      hideFullscreenControls();
    }, 0);
  }, [hideFullscreenControls, scheduleFullscreenHide]);

  useEffect(() => () => {
    hideControls();
    clearFullscreenTimer();
  }, [hideControls, clearFullscreenTimer]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const syncDims = () => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        setDims(`${el.videoWidth}x${el.videoHeight}`);
      }
    };
    const attachAndPlay = () => {
      el.srcObject = stream;
      el.muted = isLocal;
      el.volume = isLocal ? 0 : volume / 100;
      void el.play().catch(() => {});
    };
    const onAddTrack = (e: MediaStreamTrackEvent) => {
      if (e.track.kind === "video") attachAndPlay();
    };
    attachAndPlay();
    stream.addEventListener("addtrack", onAddTrack);
    el.addEventListener("loadedmetadata", syncDims);
    el.addEventListener("resize", syncDims);
    return () => {
      stream.removeEventListener("addtrack", onAddTrack);
      el.removeEventListener("loadedmetadata", syncDims);
      el.removeEventListener("resize", syncDims);
      el.srcObject = null;
      setDims(null);
    };
  }, [stream, isLocal]);

  useEffect(() => {
    if (videoRef.current && !isLocal) {
      videoRef.current.volume = volume / 100;
    }
  }, [volume, isLocal]);

  useEffect(() => {
    if (isFullscreen) {
      if (isDesktopFullscreen) wrapRef.current?.focus({ preventScroll: true });
      revealFullscreenControls();
    } else {
      hideFullscreenControls();
    }
  }, [isFullscreen, isDesktopFullscreen, revealFullscreenControls, hideFullscreenControls]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const cursor = cursorRef.current;
      if (cursor) {
        cursor.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
        cursor.style.visibility = "visible";
      }
      revealControls();
      revealFullscreenControls();
    };
    const hideCursor = () => {
      if (cursorRef.current) cursorRef.current.style.visibility = "hidden";
    };
    window.addEventListener("pointermove", onPointerMove, true);
    document.documentElement.addEventListener("pointerleave", hideCursor);
    window.addEventListener("blur", hideCursor);
    return () => {
      window.removeEventListener("pointermove", onPointerMove, true);
      document.documentElement.removeEventListener("pointerleave", hideCursor);
      window.removeEventListener("blur", hideCursor);
    };
  }, [isFullscreen, revealControls, revealFullscreenControls]);

  const cursorClass = drawFullscreenCursor ? "[&_*]:!cursor-none cursor-none" : isFullscreen
    ? fullscreenControlsVisible ? (zoom > minZoom ? (isDragging ? "cursor-grabbing" : "cursor-grab") : "cursor-default") : "cursor-none"
    : zoom > minZoom ? (isDragging ? "cursor-grabbing" : "cursor-grab") : "cursor-pointer";

  const liveHeight = liveStats?.height ?? null;
  const liveFps = liveStats?.fps ?? null;
  const resolutionText = liveHeight ? t("voice.tile.liveResolution", { height: liveHeight }) : null;
  const liveQualityText =
    resolutionText && liveFps !== null
      ? t("voice.tile.liveQuality", { resolution: resolutionText, fps: liveFps })
      : resolutionText ?? (liveFps !== null ? t("voice.tile.liveFps", { fps: liveFps }) : null);
  const tooltipParts: string[] = [];
  if (liveStats?.kbps !== null && liveStats?.kbps !== undefined) {
    tooltipParts.push(t("voice.tile.liveBitrate", { kbps: liveStats.kbps }));
  }
  if (liveStats?.encoder) {
    tooltipParts.push(t(liveStats.encoder === "GPU" ? "voice.tile.encoderGpu" : "voice.tile.encoderCpu"));
  }
  if (liveStats?.limitation) {
    const limitKey =
      liveStats.limitation === "cpu"
        ? "voice.tile.limitCpu"
        : liveStats.limitation === "bandwidth"
          ? "voice.tile.limitBandwidth"
          : "voice.tile.limitOther";
    tooltipParts.push(t(limitKey));
  }
  const liveBitrateTitle = tooltipParts.length > 0 ? tooltipParts.join(" · ") : undefined;

  return (
    <div
      ref={wrapRef}
      role="region"
      aria-label={t("voice.tile.regionAria", { name: peerName })}
      tabIndex={isDesktopFullscreen ? -1 : undefined}
      onClick={isFullscreen ? undefined : () => { if (!consumeDragClick()) onToggleFocus(); }}
      onDoubleClick={() => { if (zoom > minZoom) resetZoom(); }}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onMouseEnter={() => {
        revealControls();
        if (isFullscreen) revealFullscreenControls();
      }}
      onMouseMove={() => {
        if (!isFullscreen) revealControls();
      }}
      onMouseLeave={() => {
        hideControls();
        if (!wrapRef.current?.contains(document.activeElement)) hideFullscreenControls();
      }}
      onFocus={() => {
        if (isFullscreen) revealFullscreenControls();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hideFullscreenControls();
      }}
      className={`flex h-full min-h-0 w-full flex-col overflow-hidden bg-black transition-colors ${
        isDesktopFullscreen
          ? "fixed inset-0 z-40 outline-none"
          : `relative rounded-xl border ${focused ? "border-kordon-red" : "border-[#2c2e33] hover:border-[#4e5058]"}`
      } ${cursorClass}`}
    >
      <div className="min-h-0 flex-1 w-full h-full overflow-hidden">
        <div
          className="h-full w-full will-change-transform"
          style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted={isLocal}
            className={`pointer-events-none h-full w-full object-contain ${mirrored ? "scale-x-[-1]" : ""}`}
          />
        </div>
      </div>
      {drawFullscreenCursor && (
        <svg
          ref={cursorRef}
          aria-hidden="true"
          viewBox="0 0 18 24"
          style={{ visibility: "hidden" }}
          className={`pointer-events-none absolute left-0 top-0 z-10 h-6 w-[18px] ${fullscreenControlsVisible ? "" : "opacity-0"}`}
        >
          <path d="M1 1v18l4.5-4.5L9 22l3-1.4-3.5-7.1H16Z" fill="white" stroke="#161616" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      )}

      <div
        onClick={(e) => e.stopPropagation()}
        onMouseMove={revealControls}
        className={`absolute inset-x-0 top-0 flex cursor-default items-center justify-between gap-3 bg-gradient-to-b from-black/85 to-transparent px-4 py-3 transition-opacity duration-200 ${
          controlsVisible ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded bg-kordon-red px-1.5 py-0.5 text-[10px] font-bold text-white">
            {isLocal ? t("voice.stage.previewBadge") : t("voice.stage.liveBadge")}
          </span>
          <span className="max-w-[120px] shrink-0 truncate text-sm font-semibold text-white">{peerName}</span>
          {liveQualityText ? (
            <span className="shrink-0 text-xs tabular-nums text-[#b5bac1]" title={liveBitrateTitle}>
              {liveQualityText}
            </span>
          ) : (
            <>
              {label && <span className="shrink-0 text-xs text-[#b5bac1]">{label}</span>}
              {dims && <span className="shrink-0 text-xs tabular-nums text-[#80848e]">{dims}</span>}
            </>
          )}
          {isLocal && typeof viewerCount === "number" && (
            <span className="truncate text-xs text-[#b5bac1]">
              • {viewerCount > 0 ? plural(viewerCount, "voice.stage.viewerCountOne", "voice.stage.viewerCountOther") : t("voice.stage.waitingViewers")}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {!isLocal && (
            <div className="flex w-24 items-center gap-2">
              <Volume2 className="h-4 w-4 shrink-0 text-white" />
              <Slider
                min={0}
                max={100}
                step={5}
                value={[volume]}
                onValueChange={([v]) => {
                  setVolume(v);
                  saveStreamVolume(v);
                }}
              />
            </div>
          )}

          {isLocal && onChangeSource && (
            <button
              type="button"
              onClick={onChangeSource}
              className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#2b2d31] px-2.5 py-1 text-xs font-semibold text-white hover:bg-kordon-red"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              {t("voice.tile.changeSourceQuality")}
            </button>
          )}

          <div className="flex items-center rounded-md bg-black/50 p-0.5 text-white">
            <button type="button" onClick={() => zoomBy(-zoomStep)} disabled={zoom <= minZoom} className="flex h-7 w-7 items-center justify-center rounded hover:bg-black/60 disabled:opacity-40" aria-label={t("voice.tile.zoomOut")} title={t("voice.tile.zoomOut")}>
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={resetZoom} className="min-w-[44px] px-1.5 text-center text-[11px] font-semibold tabular-nums hover:text-kordon-red" title={t("voice.tile.resetZoom")}>
              {t("voice.tile.zoomLevel", { pct: Math.round(zoom * 100) })}
            </button>
            <button type="button" onClick={() => zoomBy(zoomStep)} disabled={zoom >= maxZoom} className="flex h-7 w-7 items-center justify-center rounded hover:bg-black/60 disabled:opacity-40" aria-label={t("voice.tile.zoomIn")} title={t("voice.tile.zoomIn")}>
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-black/50 text-white hover:bg-black/80"
            aria-label={isFullscreen ? t("voice.tile.exitFullscreen") : t("voice.tile.fullscreen")}
            title={isFullscreen ? t("voice.tile.exitFullscreenHotkey") : t("voice.tile.fullscreenHotkey")}
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onHide}
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#2b2d31] px-2.5 py-1 text-xs font-semibold text-white hover:bg-kordon-red"
          >
            <EyeOff className="h-3.5 w-3.5 shrink-0" />
            {isLocal ? t("voice.tile.hidePreview") : t("voice.tile.stopWatching")}
          </button>
        </div>
      </div>

      {isFullscreen && (
        <div
          role="group"
          aria-label={t("voice.tile.fullscreenControlsAria")}
          onClick={(e) => e.stopPropagation()}
          onMouseEnter={() => {
            pointerInsideFullscreenControlsRef.current = true;
            revealFullscreenControls();
          }}
          onMouseLeave={() => {
            pointerInsideFullscreenControlsRef.current = false;
            if (!wrapRef.current?.contains(document.activeElement)) hideFullscreenControls();
          }}
          onMouseMove={revealFullscreenControls}
          onFocus={revealFullscreenControls}
          onBlur={handleFullscreenControlsBlur}
          className={`absolute bottom-4 left-1/2 flex -translate-x-1/2 cursor-default items-center gap-1 rounded-full border border-[#2c2e33] bg-[#111214]/90 p-1 shadow-2xl backdrop-blur transition-opacity duration-200 ${
            fullscreenControlsVisible ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <button type="button" onClick={() => zoomBy(-zoomStep)} disabled={zoom <= minZoom} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#f2f3f5] hover:bg-[#2b2d31] disabled:opacity-40" aria-label={t("voice.tile.zoomOut")} title={t("voice.tile.zoomOut")}>
            <ZoomOut className="h-4 w-4" />
          </button>
          <button type="button" onClick={resetZoom} className="min-w-[46px] rounded-full px-2 text-center text-xs font-semibold tabular-nums text-[#f2f3f5] hover:bg-[#2b2d31]" title={t("voice.tile.resetZoom")}>
            {t("voice.tile.zoomLevel", { pct: Math.round(zoom * 100) })}
          </button>
          <button type="button" onClick={() => zoomBy(zoomStep)} disabled={zoom >= maxZoom} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#f2f3f5] hover:bg-[#2b2d31] disabled:opacity-40" aria-label={t("voice.tile.zoomIn")} title={t("voice.tile.zoomIn")}>
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3 text-xs font-semibold text-[#f2f3f5] hover:bg-[#2b2d31]"
            aria-label={t("voice.tile.exitFullscreen")}
          >
            <Minimize2 className="h-4 w-4 shrink-0" />
            {t("voice.tile.exitFullscreen")}
          </button>
          <button
            type="button"
            onClick={onHide}
            className="flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3 text-xs font-semibold text-[#f2f3f5] hover:bg-kordon-red"
            aria-label={isLocal ? t("voice.tile.closePreview") : t("voice.tile.stopWatching")}
          >
            <EyeOff className="h-4 w-4 shrink-0" />
            {isLocal ? t("voice.tile.closePreview") : t("voice.tile.stopWatching")}
          </button>
        </div>
      )}
    </div>
  );
}
