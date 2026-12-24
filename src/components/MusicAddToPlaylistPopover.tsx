import { useEffect, useState, type FormEvent } from "react";
import { Check, ListPlus, Plus } from "lucide-react";
import { useI18n } from "../i18n";
import type { LikableTrackInput, PersonalMusicController } from "../hooks/usePersonalMusic";
import { getTrackKey, type PersonalPlaylistError } from "../lib/personalMusicLibrary";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

interface MusicAddToPlaylistPopoverProps {
  personal: PersonalMusicController;
  track: LikableTrackInput;
  compact?: boolean;
  side?: "bottom" | "top" | "left";
  align?: "start" | "end";
}

/** Popover menu to add/remove a track in personal playlists or create a new one inline. */
export function MusicAddToPlaylistPopover({
  personal,
  track,
  compact = false,
  side = "bottom",
  align = "end",
}: MusicAddToPlaylistPopoverProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [formError, setFormError] = useState<PersonalPlaylistError>(null);

  const trackKey = getTrackKey(track);

  useEffect(() => {
    setOpen(false);
    setNewName("");
    setFormError(null);
  }, [trackKey]);

  if (!trackKey) return null;

  const handleTogglePlaylist = (playlistId: string) => {
    if (personal.isTrackInPlaylist(playlistId, track)) {
      personal.removeTrackFromPlaylist(playlistId, trackKey);
    } else {
      personal.addTrackToPlaylist(playlistId, track);
    }
  };

  const handleCreateAndAdd = (e: FormEvent) => {
    e.preventDefault();
    const err = personal.createPlaylist(newName, track);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    setNewName("");
  };

  const errorText = (err: PersonalPlaylistError) => {
    if (err === "invalidName") return t("voice.music.personalPlaylistNameRequired");
    if (err === "duplicate") return t("voice.music.personalPlaylistDuplicate");
    if (err === "limitReached") return t("voice.music.personalPlaylistLimitReached", { max: personal.maxPlaylists });
    return "";
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setNewName("");
          setFormError(null);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          aria-label={t("voice.music.addToPlaylistAria")}
          title={t("voice.music.addToPlaylistAria")}
          className={
            compact
              ? "flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#8f95a6] transition-colors hover:bg-[#262833] hover:text-white"
              : "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#9aa0ae] transition-colors hover:bg-[#262833] hover:text-white"
          }
        >
          <ListPlus className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align={align}
        sideOffset={6}
        onClick={(e) => e.stopPropagation()}
        className="w-60 border-[#2c2e39] bg-[#16171d] p-2 text-[#f2f3f5]"
      >
        <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-medium text-[#b5b8c5]">
          <span>{t("voice.music.addToPlaylistTitle")}</span>
          <span className="tabular-nums text-[#7f8494]">
            {personal.playlists.length}/{personal.maxPlaylists}
          </span>
        </div>

        {personal.playlists.length > 0 && (
          <div className="mb-2 max-h-40 space-y-0.5 overflow-y-auto">
            {personal.playlists.map((pl) => {
              const inside = personal.isTrackInPlaylist(pl.id, track);
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => handleTogglePlaylist(pl.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-[#262833]"
                >
                  <span className="min-w-0 flex-1 truncate text-[#e6e7ec]" title={pl.name}>
                    {pl.name}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="tabular-nums text-[10px] text-[#7f8494]">{pl.tracks.length}</span>
                    {inside && <Check className="h-3.5 w-3.5 text-[#f2f3f5]" />}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <form onSubmit={handleCreateAndAdd} className="space-y-1.5 border-t border-[#262833] pt-2">
          <div className="flex items-stretch gap-1.5">
            <input
              type="text"
              value={newName}
              maxLength={80}
              onChange={(e) => {
                setNewName(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder={t("voice.music.newPlaylistPlaceholder")}
              aria-label={t("voice.music.newPlaylistPlaceholder")}
              className="box-border h-7 min-w-0 flex-1 rounded border border-[#2c2e39] bg-[#111216] px-2 text-[11px] text-white placeholder-[#7f8494] focus:border-kordon-red focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newName.trim()}
              aria-label={t("voice.music.createAndAddButton")}
              title={t("voice.music.createAndAddButton")}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-kordon-red text-white transition-colors hover:bg-[#c92a2a] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          {formError && <p className="px-0.5 text-[10px] text-[#f87171]">{errorText(formError)}</p>}
        </form>
      </PopoverContent>
    </Popover>
  );
}
