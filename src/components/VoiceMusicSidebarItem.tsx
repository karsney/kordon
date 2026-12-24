import { useState } from "react";
import { Music, Pause, Play, Radio, SkipForward, Trash2, Volume2, VolumeX } from "lucide-react";
import { useI18n } from "../i18n";
import type { VoiceMusicState } from "../types/protocol";
import type { VoiceMusicController } from "../hooks/useVoiceMusic";
import { getYouTubeThumbnailUrl } from "../lib/youtubeEmbed";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Slider } from "./ui/slider";

interface VoiceMusicSidebarItemProps {
  music: VoiceMusicState;
  isInChannel?: boolean;
  deafened?: boolean;
  controller?: VoiceMusicController;
  onOpenPanel: () => void;
}

/** Virtual music companion row with a profile-style control popover under active voice channels. */
export function VoiceMusicSidebarItem({
  music,
  isInChannel = false,
  deafened = false,
  controller,
  onOpenPanel,
}: VoiceMusicSidebarItemProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const current = music.current;
  if (!current) return null;

  const thumbUrl = current.thumbnailUrl || (current.videoId ? getYouTubeThumbnailUrl(current.videoId) : "");
  const effectiveVolume = controller ? (deafened || controller.localMuted ? 0 : controller.volume) : 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={current.title}
          className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[13px] text-[#b2b5be] transition-colors hover:bg-[#23242e] hover:text-[#f4f4f6]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#1f222c] text-[#f2f3f5] ${
                music.playing ? "ring-2 ring-kordon-green" : "ring-1 ring-[#343746]"
              }`}
            >
              <Music className="h-3.5 w-3.5 -translate-x-[0.5px] text-kordon-green" />
            </span>
            <span className="truncate">{t("voice.music.botLabel")}</span>
          </div>
          {music.playing && (
            <span className="shrink-0 rounded bg-kordon-green/15 px-1.5 py-0.5 text-[10px] font-medium text-kordon-green">
              {t("voice.music.liveBadge")}
            </span>
          )}
        </button>
      </PopoverTrigger>

      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        className="w-72 overflow-hidden border-[#2c2e33] bg-[#18191c] p-0 shadow-2xl"
      >
        <div className="flex h-10 items-center justify-between border-b border-[#262833] bg-kordon-green/15 px-3">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#141519] ring-1 ring-kordon-green/50">
              <Music className="h-3.5 w-3.5 -translate-x-[0.5px] text-kordon-green" />
            </span>
            <span className="text-sm font-semibold text-[#f2f3f5]">{t("voice.music.botLabel")}</span>
          </div>
          {music.playing && (
            <span className="rounded bg-kordon-green/20 px-1.5 py-0.5 text-[10px] font-medium text-kordon-green">
              {t("voice.music.liveBadge")}
            </span>
          )}
        </div>

        <div className="p-3">
          <div className="flex items-center gap-2.5">
            {thumbUrl ? (
              <img
                src={thumbUrl}
                alt={current.title}
                loading="lazy"
                decoding="async"
                className="h-12 w-16 shrink-0 rounded-md object-cover"
              />
            ) : (
              <div className="flex h-12 w-16 shrink-0 items-center justify-center rounded-md border border-[#2c2e39] bg-[#22242f] text-[#9aa0ae]">
                <Music className="h-4 w-4 -translate-x-[0.5px]" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-white" title={current.title}>
                {current.title}
              </div>
              {current.author && (
                <div className="truncate text-[11px] text-[#a5a9b8]">{current.author}</div>
              )}
              <div className="truncate text-[10px] text-[#7f8494]">
                {t("voice.music.addedBy", { name: current.addedByName })}
              </div>
            </div>
          </div>

          {controller && isInChannel && (
            <div className="mt-3 flex items-center justify-center gap-2 border-t border-[#262833] pt-3">
              <button
                type="button"
                onClick={() => {
                  controller.setPlaybackTarget("room");
                  if (music.playing) controller.pause();
                  else controller.play();
                }}
                aria-label={music.playing ? t("voice.music.pauseAria") : t("voice.music.playAria")}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#111214] transition-colors hover:bg-[#e5e7eb]"
              >
                {music.playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 pl-0.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  controller.setPlaybackTarget("room");
                  controller.skip();
                }}
                aria-label={t("voice.music.skipAria")}
                title={t("voice.music.skipAria")}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#262833] text-[#f2f3f5] transition-colors hover:bg-[#343746]"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
              {current.videoId && (
                <button
                  type="button"
                  disabled={controller.radioLoading}
                  onClick={() => {
                    controller.setPlaybackTarget("room");
                    void controller.startRadio();
                  }}
                  aria-label={t("voice.music.startRadioAria")}
                  title={t("voice.music.startRadioAria")}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#262833] text-[#f2f3f5] transition-colors hover:bg-kordon-green hover:text-[#111214] disabled:opacity-50"
                >
                  <Radio className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  controller.setPlaybackTarget("room");
                  controller.clear();
                }}
                aria-label={t("voice.music.clearAria")}
                title={t("voice.music.clearAria")}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#262833] text-[#a5a9b8] transition-colors hover:bg-kordon-red hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {controller && (
            <div className="mt-3 border-t border-[#262833] pt-2.5">
              <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#b5b8c5]">
                <span>{t("voice.music.volumeLabel")}</span>
                <span className="tabular-nums">{effectiveVolume}%</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={controller.toggleMuted}
                  aria-label={t("voice.music.volumeLabel")}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#c5c7d0] hover:bg-[#23242e] hover:text-white"
                >
                  {effectiveVolume === 0 ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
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
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenPanel();
            }}
            className="mt-3 flex h-8 w-full items-center justify-center rounded-md bg-[#2b2d31] text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-kordon-red"
          >
            {t("voice.music.openPanelButton")}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
