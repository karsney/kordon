import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import {
  AlertTriangle, ArrowUpToLine, ChevronRight, GripVertical, Music, Pause, Play,
  Plus, Radio, Shuffle, SkipForward, Trash2, Volume2, VolumeX, X,
} from "lucide-react";
import { useI18n } from "../i18n";
import type { MusicQueueItem } from "../types/protocol";
import type { MusicProgressSnapshot, VoiceMusicController } from "../hooks/useVoiceMusic";
import { formatMusicTime, getYouTubeThumbnailUrl } from "../lib/youtubeEmbed";
import { VoiceMusicPlaylistsTab } from "./VoiceMusicPlaylistsTab";
import { Slider } from "./ui/slider";

interface VoiceMusicDrawerProps {
  controller: VoiceMusicController;
  deafened?: boolean;
  onClose: () => void;
}

function TrackThumbnail({ item, sizeClass }: { item: MusicQueueItem; sizeClass: string }) {
  const thumbUrl = item.thumbnailUrl || (item.videoId ? getYouTubeThumbnailUrl(item.videoId) : "");
  if (thumbUrl) {
    return (
      <img
        src={thumbUrl}
        alt={item.title}
        loading="lazy"
        decoding="async"
        className={`${sizeClass} shrink-0 rounded-md object-cover`}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-md border border-[#2c2e39] bg-[#22242f] text-[#9aa0ae]`}
    >
      <Music className="h-4 w-4" />
    </div>
  );
}

/** Isolated progress subscriber so ticking time only re-renders this tiny bar. */
function MusicProgressSection({ controller }: { controller: VoiceMusicController }) {
  const { t } = useI18n();
  const [progress, setProgress] = useState<MusicProgressSnapshot>(() => controller.getProgress());

  useEffect(() => controller.subscribeProgress(setProgress), [controller]);

  const isLive = progress.durationSec > 86400;
  if (isLive) {
    return (
      <div className="mt-2.5 flex justify-end">
        <span className="rounded border border-kordon-green/40 bg-kordon-green/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-kordon-green">
          {t("voice.music.liveBadge")}
        </span>
      </div>
    );
  }

  const seekMax = Math.max(progress.durationSec, Math.ceil(progress.positionSec), 1);
  return (
    <div className="mt-3 space-y-1">
      <Slider
        value={[Math.min(progress.positionSec, seekMax)]}
        min={0}
        max={seekMax}
        step={1}
        aria-label={t("voice.music.seekAria")}
        onValueChange={(vals) => {
          const next = vals[0];
          if (typeof next === "number") controller.seek(next);
        }}
      />
      <div className="flex items-center justify-between text-[11px] tabular-nums text-[#8f95a6]">
        <span>{formatMusicTime(progress.positionSec)}</span>
        <span>{progress.durationSec > 0 ? formatMusicTime(progress.durationSec) : "--:--"}</span>
      </div>
    </div>
  );
}

/** Right-side synchronized voice-room music player, queue, history, and playlists drawer. */
export function VoiceMusicDrawer({
  controller,
  deafened = false,
  onClose,
}: VoiceMusicDrawerProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"queue" | "playlists">("queue");
  const [urlInput, setUrlInput] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: "before" | "after" } | null>(null);
  const queueScrollRef = useRef<HTMLDivElement | null>(null);
  const dragScrollRafRef = useRef<number | null>(null);
  const dragScrollSpeedRef = useRef<number>(0);

  const stopDragScroll = () => {
    dragScrollSpeedRef.current = 0;
    if (dragScrollRafRef.current !== null) {
      window.cancelAnimationFrame(dragScrollRafRef.current);
      dragScrollRafRef.current = null;
    }
  };

  const ensureDragScrollLoop = () => {
    if (dragScrollRafRef.current !== null) return;
    const step = () => {
      const container = queueScrollRef.current;
      const speed = dragScrollSpeedRef.current;
      if (!container || speed === 0) {
        dragScrollRafRef.current = null;
        return;
      }
      container.scrollTop += speed;
      dragScrollRafRef.current = window.requestAnimationFrame(step);
    };
    dragScrollRafRef.current = window.requestAnimationFrame(step);
  };

  useEffect(() => {
    if (!dragId) stopDragScroll();
    return () => stopDragScroll();
  }, [dragId]);

  const { activeMusic, savedPlaylists, volume, localMuted, adding, inputError, embedError } = controller;

  const current = activeMusic?.current ?? null;
  const queue = activeMusic?.queue ?? [];
  const history = activeMusic?.history ?? [];
  const totalCount = (current ? 1 : 0) + queue.length;
  const effectiveVolume = deafened || localMuted ? 0 : volume;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim() || adding) return;
    const ok = await controller.enqueueUrl(urlInput);
    if (ok) setUrlInput("");
  };

  const handleContainerDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!dragId) return;
    const container = queueScrollRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const edge = 56;
    const topDist = e.clientY - rect.top;
    const bottomDist = rect.bottom - e.clientY;
    if (topDist < edge) {
      const ratio = Math.max(0, Math.min(1, (edge - topDist) / edge));
      dragScrollSpeedRef.current = -(0.8 + ratio * 2.8);
      ensureDragScrollLoop();
    } else if (bottomDist < edge) {
      const ratio = Math.max(0, Math.min(1, (edge - bottomDist) / edge));
      dragScrollSpeedRef.current = 0.8 + ratio * 2.8;
      ensureDragScrollLoop();
    } else {
      dragScrollSpeedRef.current = 0;
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>, targetId: string) => {
    if (!dragId || dragId === targetId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    handleContainerDragOver(e);
    const rect = e.currentTarget.getBoundingClientRect();
    const position = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
    setDropTarget((prev) =>
      prev && prev.id === targetId && prev.position === position ? prev : { id: targetId, position }
    );
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>, targetId: string) => {
    e.preventDefault();
    if (dragId && dragId !== targetId) {
      const rect = e.currentTarget.getBoundingClientRect();
      const position = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
      controller.reorderQueue(dragId, targetId, position);
    }
    stopDragScroll();
    setDragId(null);
    setDropTarget(null);
  };

  return (
    <aside
      aria-label={t("voice.music.title")}
      className="flex h-full w-80 shrink-0 flex-col border-l border-[#262833] bg-[#141519] text-[#f2f3f5]"
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#262833] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <Music className="h-4 w-4 shrink-0 text-kordon-green" />
          <span className="truncate text-sm font-semibold">{t("voice.music.title")}</span>
          {totalCount > 0 && (
            <span className="rounded bg-[#23242e] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#b5b8c5]">
              {totalCount}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("voice.music.closeAria")}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[#9aa0ae] transition-colors hover:bg-[#23242e] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid shrink-0 grid-cols-2 gap-1 border-b border-[#262833] bg-[#121318] p-1.5">
        <button
          type="button"
          onClick={() => setTab("queue")}
          className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
            tab === "queue" ? "bg-[#262833] text-white" : "text-[#8f95a6] hover:text-[#d6d9e2]"
          }`}
        >
          {t("voice.music.tabQueue")}
        </button>
        <button
          type="button"
          onClick={() => setTab("playlists")}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
            tab === "playlists" ? "bg-[#262833] text-white" : "text-[#8f95a6] hover:text-[#d6d9e2]"
          }`}
        >
          <span>{t("voice.music.tabPlaylists")}</span>
          {savedPlaylists.length > 0 && (
            <span className="tabular-nums text-[10px] text-[#9aa0ae]">{savedPlaylists.length}</span>
          )}
        </button>
      </div>

      {tab === "playlists" ? (
        <VoiceMusicPlaylistsTab controller={controller} onSwitchToQueue={() => setTab("queue")} />
      ) : (
        <>
          <form onSubmit={(e) => void handleSubmit(e)} className="shrink-0 border-b border-[#262833] px-3.5 py-3">
            <div className="flex items-stretch gap-2">
              <input
                type="text"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (inputError) controller.clearInputError();
                }}
                placeholder={t("voice.music.urlPlaceholder")}
                aria-label={t("voice.music.urlPlaceholder")}
                className="box-border h-9 min-w-0 flex-1 rounded-md border border-[#2c2e39] bg-[#1c1e26] px-2.5 text-xs text-white placeholder-[#7f8494] focus:border-kordon-red focus:outline-none"
              />
              <button
                type="submit"
                disabled={adding || !urlInput.trim()}
                className="box-border inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-md bg-kordon-red px-3.5 text-xs font-semibold leading-none text-white transition-colors hover:bg-[#c92a2a] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>{t("voice.music.addButton")}</span>
              </button>
            </div>
            {inputError && (
              <p className="mt-1.5 text-[11px] text-[#f87171]">
                {inputError === "queueFull" ? t("voice.music.queueFull") : t("voice.music.invalidUrl")}
              </p>
            )}
          </form>

          <div
            ref={queueScrollRef}
            onDragOver={handleContainerDragOver}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                dragScrollSpeedRef.current = 0;
              }
            }}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3.5 py-3"
          >
            {history.length > 0 && (
              <div className="mb-3 rounded-lg border border-[#22242f] bg-[#17181f]">
                <div className="flex items-center justify-between px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => setHistoryOpen((prev) => !prev)}
                    className="flex items-center gap-1.5 text-[11px] font-medium text-[#8f95a6] hover:text-[#d6d9e2]"
                  >
                    <ChevronRight
                      className={`h-3.5 w-3.5 transition-transform duration-150 ${historyOpen ? "rotate-90" : ""}`}
                    />
                    <span>{t("voice.music.played")}</span>
                    <span className="tabular-nums text-[#6d7282]">{history.length}</span>
                  </button>
                  <button
                    type="button"
                    onClick={controller.clearHistory}
                    className="text-[11px] text-[#7f8494] transition-colors hover:text-[#f87171]"
                  >
                    {t("voice.music.clearHistory")}
                  </button>
                </div>
                {historyOpen && (
                  <div className="max-h-40 space-y-1 overflow-y-auto border-t border-[#22242f] p-1.5">
                    {history.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => controller.jumpToItem(item.id)}
                        className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left opacity-55 transition-opacity hover:bg-[#232530] hover:opacity-100"
                      >
                        <TrackThumbnail item={item} sizeClass="h-7 w-10" />
                        <span className="min-w-0 flex-1 truncate text-[11px] text-[#c5c7d0]" title={item.title}>
                          {item.title}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {current ? (
              <div className="rounded-xl border border-[#2a2c38] bg-[#1a1b22] p-3">
                <div className="text-[11px] font-medium text-[#8f95a6]">
                  {t("voice.music.nowPlaying")}
                </div>

                <div className="mt-2.5 flex items-center gap-3">
                  <TrackThumbnail item={current} sizeClass="h-14 w-20" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-white" title={current.title}>
                      {current.title}
                    </div>
                    {current.author && (
                      <div className="truncate text-xs text-[#a5a9b8]">{current.author}</div>
                    )}
                    <div className="mt-0.5 truncate text-[11px] text-[#7f8494]">
                      {t("voice.music.addedBy", { name: current.addedByName })}
                    </div>
                  </div>
                </div>

                {embedError && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-[#5c3d2e] bg-[#2a1d17] px-2.5 py-2 text-[11px] text-[#f5b995]">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{t("voice.music.embedBlocked")}</span>
                    </span>
                    <button
                      type="button"
                      onClick={controller.skip}
                      className="shrink-0 font-semibold text-white hover:underline"
                    >
                      {t("voice.music.skipAria")}
                    </button>
                  </div>
                )}

                <MusicProgressSection controller={controller} />

                <div className="mt-3 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={activeMusic?.playing ? controller.pause : controller.play}
                    aria-label={activeMusic?.playing ? t("voice.music.pauseAria") : t("voice.music.playAria")}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#111214] transition-colors hover:bg-[#e5e7eb]"
                  >
                    {activeMusic?.playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 pl-0.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={controller.skip}
                    aria-label={t("voice.music.skipAria")}
                    title={t("voice.music.skipAria")}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-[#262833] text-[#f2f3f5] transition-colors hover:bg-[#343746]"
                  >
                    <SkipForward className="h-4 w-4" />
                  </button>
                  {current.videoId && (
                    <button
                      type="button"
                      disabled={controller.radioLoading}
                      onClick={() => void controller.startRadio()}
                      aria-label={t("voice.music.startRadioAria")}
                      title={t("voice.music.startRadioAria")}
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-[#262833] text-[#f2f3f5] transition-colors hover:bg-kordon-green hover:text-[#111214] disabled:opacity-50"
                    >
                      <Radio className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={controller.clear}
                    aria-label={t("voice.music.clearAria")}
                    title={t("voice.music.clearAria")}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-[#262833] text-[#a5a9b8] transition-colors hover:bg-kordon-red hover:text-white"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center px-4 py-10 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#1e2029] text-[#8f95a6]">
                  <Music className="h-5 w-5" />
                </div>
                <p className="mt-3 text-sm font-semibold text-[#e6e7ec]">{t("voice.music.emptyTitle")}</p>
                <p className="mt-1 text-xs leading-relaxed text-[#8f95a6]">{t("voice.music.emptyHint")}</p>
              </div>
            )}

            {queue.length > 0 && (
              <div className="mt-4">
                <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[#8f95a6]">
                  <span>{t("voice.music.upNext")}</span>
                  <div className="flex items-center gap-1.5">
                    {queue.length >= 2 && (
                      <button type="button" onClick={controller.shuffleQueue} aria-label={t("voice.music.shuffleAria")} title={t("voice.music.shuffleAria")} className="flex h-5 w-5 items-center justify-center rounded text-[#8f95a6] hover:bg-[#262833] hover:text-white"><Shuffle className="h-3 w-3" /></button>
                    )}
                    <span className="tabular-nums">{queue.length}</span>
                  </div>
                </div>
                <div className="space-y-1.5">
                  {queue.map((item, idx) => {
                    const isDragging = dragId === item.id;
                    const dropBefore = dropTarget?.id === item.id && dropTarget.position === "before";
                    const dropAfter = dropTarget?.id === item.id && dropTarget.position === "after";
                    return (
                      <div key={item.id} className="relative">
                        {dropBefore && (
                          <div className="pointer-events-none absolute -top-1 left-1 right-1 z-10 h-0.5 rounded-full bg-kordon-green" />
                        )}
                        <div
                          draggable
                          onDragStart={(e) => {
                            setDragId(item.id);
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", item.id);
                          }}
                          onDragOver={(e) => handleDragOver(e, item.id)}
                          onDragLeave={() => {
                            setDropTarget((prev) => (prev?.id === item.id ? null : prev));
                          }}
                          onDrop={(e) => handleDrop(e, item.id)}
                          onDragEnd={() => {
                            stopDragScroll();
                            setDragId(null);
                            setDropTarget(null);
                          }}
                          className={`flex items-center gap-1.5 rounded-lg border p-1.5 transition-colors ${
                            isDragging
                              ? "border-[#3c3f4f] bg-[#191a21] opacity-45"
                              : dropBefore || dropAfter
                                ? "border-[#343746] bg-[#222532]"
                                : "border-[#242632] bg-[#191a21]"
                          }`}
                        >
                          <span
                            aria-label={t("voice.music.dragAria")}
                            className="flex h-7 w-4 shrink-0 cursor-grab items-center justify-center text-[#6d7282] active:cursor-grabbing"
                          >
                            <GripVertical className="h-3.5 w-3.5" />
                          </span>
                          <button
                            type="button"
                            onClick={() => controller.jumpToItem(item.id)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <TrackThumbnail item={item} sizeClass="h-9 w-12" />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium text-[#f2f3f5]" title={item.title}>
                                {item.title}
                              </div>
                              <div className="truncate text-[11px] text-[#8f95a6]">
                                {t("voice.music.addedBy", { name: item.addedByName })}
                              </div>
                            </div>
                          </button>
                          {idx > 0 && (
                            <button
                              type="button"
                              onClick={() => controller.playNextItem(item.id)}
                              aria-label={t("voice.music.playNextAria")}
                              title={t("voice.music.playNextAria")}
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#8f95a6] transition-colors hover:bg-[#262833] hover:text-white"
                            >
                              <ArrowUpToLine className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => controller.removeItem(item.id)}
                            aria-label={t("voice.music.removeAria")}
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#8f95a6] transition-colors hover:bg-[#262833] hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        {dropAfter && (
                          <div className="pointer-events-none absolute -bottom-1 left-1 right-1 z-10 h-0.5 rounded-full bg-kordon-green" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      <div className="shrink-0 border-t border-[#262833] bg-[#111216] px-3.5 py-2.5">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={controller.toggleMuted}
            aria-label={t("voice.music.volumeLabel")}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#c5c7d0] transition-colors hover:bg-[#23242e] hover:text-white"
          >
            {effectiveVolume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <Slider
            value={[effectiveVolume]}
            min={0}
            max={100}
            step={1}
            aria-label={t("voice.music.volumeLabel")}
            onValueChange={(vals) => {
              const next = vals[0];
              if (typeof next === "number") controller.setVolume(next);
            }}
          />
          <span className="w-9 shrink-0 text-right text-[11px] font-semibold tabular-nums text-[#c5c7d0]">
            {effectiveVolume}%
          </span>
        </div>
      </div>
    </aside>
  );
}
