import { useEffect, useState } from "react";
import { Heart, Music, Pause, Play, Radio, SkipForward, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import type { MusicQueueItem } from "../types/protocol";
import type { MusicProgressSnapshot, VoiceMusicController } from "../hooks/useVoiceMusic";
import { formatMusicTime, getYouTubeThumbnailUrl } from "../lib/youtubeEmbed";
import { MusicAddToPlaylistPopover } from "./MusicAddToPlaylistPopover";
import { Slider } from "./ui/slider";

export function MusicTrackThumbnail({ item, sizeClass }: { item: Pick<MusicQueueItem, "thumbnailUrl" | "videoId" | "title">; sizeClass: string }) {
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
        <span className="rounded border border-[#2c2e39] bg-[#232530] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[#c5c7d0]">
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

interface MusicNowPlayingCardProps {
  controller: VoiceMusicController;
  current: MusicQueueItem;
}

/** Active track card with Like heart toggle, Add-to-Playlist popover, progress bar, and playback controls. */
export function MusicNowPlayingCard({ controller, current }: MusicNowPlayingCardProps) {
  const { t } = useI18n();
  const { activeMusic, embedError, isSoloMode, personal } = controller;
  const liked = personal.isLiked(current);

  return (
    <div className="rounded-xl border border-[#2a2c38] bg-[#1a1b22] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-medium text-[#8f95a6]">
          {t("voice.music.nowPlaying")}
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => personal.toggleLike(current)}
            aria-label={liked ? t("voice.music.unlikeAria") : t("voice.music.likeAria")}
            title={liked ? t("voice.music.unlikeAria") : t("voice.music.likeAria")}
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-[#262833] ${
              liked ? "text-kordon-red" : "text-[#9aa0ae] hover:text-white"
            }`}
          >
            <Heart className={`h-4 w-4 ${liked ? "fill-kordon-red" : ""}`} />
          </button>
          <MusicAddToPlaylistPopover personal={personal} track={current} side="bottom" align="end" />
        </div>
      </div>

      <div className="mt-2 flex items-center gap-3">
        <MusicTrackThumbnail item={current} sizeClass="h-14 w-20" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-white" title={current.title}>
            {current.title}
          </div>
          {current.author && (
            <div className="truncate text-xs text-[#a5a9b8]">{current.author}</div>
          )}
          {!isSoloMode && (
            <div className="mt-0.5 truncate text-[11px] text-[#7f8494]">
              {t("voice.music.addedBy", { name: current.addedByName })}
            </div>
          )}
        </div>
      </div>

      {embedError && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-[#2c2e39] bg-[#202128] px-2.5 py-2 text-[11px] text-[#b5b8c5]">
          <span className="truncate">{t("voice.music.embedBlocked")}</span>
          <button
            type="button"
            onClick={controller.skip}
            className="shrink-0 font-medium text-white hover:underline"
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
            disabled={controller.radioLoading || !controller.serverUrl}
            onClick={() => void controller.startRadio()}
            aria-label={t("voice.music.startRadioAria")}
            title={t("voice.music.startRadioAria")}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#262833] text-[#f2f3f5] transition-colors hover:bg-[#343746] disabled:opacity-50"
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
  );
}
