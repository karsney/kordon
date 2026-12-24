import { useEffect, useState } from "react";
import { Heart, Pause, Play, Radio, SkipForward, Trash2, Volume2, VolumeX } from "lucide-react";
import { useI18n } from "../i18n";
import type { MusicProgressSnapshot, VoiceMusicController } from "../hooks/useVoiceMusic";
import { formatMusicTime } from "../lib/youtubeEmbed";
import { MusicAddToPlaylistPopover } from "./MusicAddToPlaylistPopover";
import { MusicTrackThumbnail } from "./MusicNowPlayingCard";
import { Slider } from "./ui/slider";

interface MusicHomePlayerBarProps {
  controller: VoiceMusicController;
  deafened?: boolean;
}

function PlayerBarTimeline({ controller, disabled }: { controller: VoiceMusicController; disabled: boolean }) {
  const { t } = useI18n();
  const [progress, setProgress] = useState<MusicProgressSnapshot>(() => controller.getProgress());

  useEffect(() => controller.subscribeProgress(setProgress), [controller]);

  const isLive = progress.durationSec > 86400;
  if (isLive) {
    return (
      <div className="flex w-full items-center justify-center text-[11px] font-medium text-[#b5b8c5]">
        {t("voice.music.liveBadge")}
      </div>
    );
  }

  const seekMax = Math.max(progress.durationSec, Math.ceil(progress.positionSec), 1);
  return (
    <div className="flex w-full items-center gap-2.5">
      <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-[#8f95a6]">
        {disabled ? "--:--" : formatMusicTime(progress.positionSec)}
      </span>
      <Slider
        value={[disabled ? 0 : Math.min(progress.positionSec, seekMax)]}
        min={0}
        max={seekMax}
        step={1}
        disabled={disabled}
        aria-label={t("voice.music.seekAria")}
        onValueChange={(vals) => {
          const next = vals[0];
          if (typeof next === "number" && !disabled) controller.seek(next);
        }}
      />
      <span className="w-9 shrink-0 text-[11px] tabular-nums text-[#8f95a6]">
        {!disabled && progress.durationSec > 0 ? formatMusicTime(progress.durationSec) : "--:--"}
      </span>
    </div>
  );
}

/** Full-width bottom transport bar for the main-screen Music view. */
export function MusicHomePlayerBar({ controller, deafened = false }: MusicHomePlayerBarProps) {
  const { t } = useI18n();
  const { activeMusic, personal, volume, localMuted } = controller;
  const current = activeMusic?.current ?? null;
  const liked = current ? personal.isLiked(current) : false;
  const effectiveVolume = deafened || localMuted ? 0 : volume;

  return (
    <footer className="flex h-[78px] shrink-0 items-center justify-between gap-6 border-t border-[#23242e] bg-[#111216] px-5">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {current ? (
          <>
            <MusicTrackThumbnail item={current} sizeClass="h-11 w-16" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-white" title={current.title}>
                {current.title}
              </div>
              {current.author && (
                <div className="truncate text-xs text-[#8f95a6]" title={current.author}>
                  {current.author}
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => personal.toggleLike(current)}
                aria-label={liked ? t("voice.music.unlikeAria") : t("voice.music.likeAria")}
                title={liked ? t("voice.music.unlikeAria") : t("voice.music.likeAria")}
                className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[#23242e] ${
                  liked ? "text-kordon-red" : "text-[#9aa0ae] hover:text-white"
                }`}
              >
                <Heart className={`h-4 w-4 ${liked ? "fill-kordon-red" : ""}`} />
              </button>
              <MusicAddToPlaylistPopover personal={personal} track={current} side="top" align="start" />
            </div>
          </>
        ) : (
          <div className="text-xs text-[#6d7282]">{t("voice.music.emptyTitle")}</div>
        )}
      </div>

      <div className="flex w-[min(42vw,440px)] shrink-0 flex-col items-center gap-1.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!current}
            onClick={activeMusic?.playing ? controller.pause : controller.play}
            aria-label={activeMusic?.playing ? t("voice.music.pauseAria") : t("voice.music.playAria")}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#111214] transition-colors hover:bg-[#e5e7eb] disabled:opacity-40"
          >
            {activeMusic?.playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 pl-0.5" />}
          </button>
          <button
            type="button"
            disabled={!current}
            onClick={controller.skip}
            aria-label={t("voice.music.skipAria")}
            title={t("voice.music.skipAria")}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#c5c7d0] transition-colors hover:bg-[#23242e] hover:text-white disabled:opacity-40"
          >
            <SkipForward className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!current?.videoId || controller.radioLoading || !controller.serverUrl}
            onClick={() => void controller.startRadio()}
            aria-label={t("voice.music.startRadioAria")}
            title={t("voice.music.startRadioAria")}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#c5c7d0] transition-colors hover:bg-[#23242e] hover:text-white disabled:opacity-40"
          >
            <Radio className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!current}
            onClick={controller.clear}
            aria-label={t("voice.music.clearAria")}
            title={t("voice.music.clearAria")}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#8f95a6] transition-colors hover:bg-[#23242e] hover:text-kordon-red disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
        <PlayerBarTimeline controller={controller} disabled={!current} />
      </div>

      <div className="flex flex-1 items-center justify-end">
        <div className="flex w-44 items-center gap-2">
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
    </footer>
  );
}
