import { Music } from "lucide-react";
import { useI18n } from "../i18n";
import type { VoiceMusicState } from "../types/protocol";

interface VoiceMusicSidebarItemProps {
  music: VoiceMusicState;
  onClick: () => void;
}

/** Virtual music companion row shown under a voice channel while music is active. */
export function VoiceMusicSidebarItem({ music, onClick }: VoiceMusicSidebarItemProps) {
  const { t } = useI18n();
  const current = music.current;
  if (!current) return null;

  return (
    <button
      type="button"
      onClick={onClick}
      title={current.title}
      className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[13px] text-[#b2b5be] transition-colors hover:bg-[#23242e] hover:text-[#f4f4f6]"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#1f222c] text-[#f2f3f5] ${
            music.playing ? "ring-2 ring-kordon-green" : "ring-1 ring-[#343746]"
          }`}
        >
          <Music className="h-3.5 w-3.5 text-kordon-green" />
        </span>
        <span className="truncate">{t("voice.music.botLabel")}</span>
      </div>
      {music.playing && (
        <span className="shrink-0 rounded bg-kordon-green/15 px-1.5 py-0.5 text-[10px] font-medium text-kordon-green">
          {t("voice.music.liveBadge")}
        </span>
      )}
    </button>
  );
}
