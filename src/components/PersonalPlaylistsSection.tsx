import { useState, type FormEvent } from "react";
import { ArrowUpToLine, ChevronRight, Heart, ListPlus, Play, Plus, Shuffle, Trash2, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { VoiceMusicController } from "../hooks/useVoiceMusic";
import type { PersonalPlaylistError, PersonalTrack } from "../lib/personalMusicLibrary";
import { MusicTrackThumbnail } from "./MusicNowPlayingCard";

interface PersonalPlaylistsSectionProps {
  controller: VoiceMusicController;
  onSwitchToQueue: () => void;
}

function PersonalTrackList({
  tracks,
  controller,
  onSwitchToQueue,
  onRemove,
  emptyLabel,
  removeMode,
}: {
  tracks: PersonalTrack[];
  controller: VoiceMusicController;
  onSwitchToQueue: () => void;
  onRemove: (track: PersonalTrack) => void;
  emptyLabel: string;
  removeMode: "unlike" | "playlist";
}) {
  const { t } = useI18n();
  if (tracks.length === 0) {
    return <p className="py-2 text-center text-[11px] text-[#8f95a6]">{emptyLabel}</p>;
  }
  return (
    <div className="max-h-56 space-y-1 overflow-y-auto">
      {tracks.map((track) => (
        <div key={track.key} className="flex items-center gap-2 rounded-md p-1 hover:bg-[#232530]">
          <MusicTrackThumbnail item={track} sizeClass="h-8 w-11" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[11px] font-medium text-[#e6e7ec]" title={track.title}>
              {track.title}
            </div>
            {track.author && (
              <div className="truncate text-[10px] text-[#8f95a6]" title={track.author}>
                {track.author}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button type="button" onClick={() => controller.enqueuePersonalTrack(track, "append")} aria-label={t("voice.music.addToQueueAria")} title={t("voice.music.addToQueueAria")} className="flex h-6 w-6 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2f3240] hover:text-white"><Plus className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => controller.enqueuePersonalTrack(track, "next")} aria-label={t("voice.music.playNextAria")} title={t("voice.music.playNextAria")} className="flex h-6 w-6 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2f3240] hover:text-white"><ArrowUpToLine className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => { controller.enqueuePersonalTrack(track, "now"); onSwitchToQueue(); }} aria-label={t("voice.music.playNowAria")} title={t("voice.music.playNowAria")} className="flex h-6 w-6 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2f3240] hover:text-white"><Play className="h-3 w-3" /></button>
            <button type="button" onClick={() => onRemove(track)} aria-label={removeMode === "unlike" ? t("voice.music.unlikeAria") : t("voice.music.removeTrackAria")} title={removeMode === "unlike" ? t("voice.music.unlikeAria") : t("voice.music.removeTrackAria")} className={`flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[#2f3240] ${removeMode === "unlike" ? "text-kordon-red" : "text-[#8f95a6] hover:text-white"}`}>
              {removeMode === "unlike" ? <Heart className="h-3.5 w-3.5 fill-kordon-red" /> : <X className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Device-local Liked Songs and custom playlists section inside the Music drawer. */
export function PersonalPlaylistsSection({
  controller,
  onSwitchToQueue,
}: PersonalPlaylistsSectionProps) {
  const { t } = useI18n();
  const { personal } = controller;
  const [nameInput, setNameInput] = useState("");
  const [formError, setFormError] = useState<PersonalPlaylistError>(null);
  const [likedOpen, setLikedOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const err = personal.createPlaylist(nameInput);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    setNameInput("");
  };

  const errorLabel = (err: PersonalPlaylistError) => {
    if (err === "invalidName") return t("voice.music.personalPlaylistNameRequired");
    if (err === "duplicate") return t("voice.music.personalPlaylistDuplicate");
    if (err === "limitReached") return t("voice.music.personalPlaylistLimitReached", { max: personal.maxPlaylists });
    return "";
  };

  const handleBatch = (tracks: PersonalTrack[], mode: "replace" | "append" | "shuffle") => {
    if (controller.playTracksBatch(tracks, mode)) onSwitchToQueue();
  };

  return (
    <div className="space-y-2.5">
      <div className="rounded-lg border border-[#242632] bg-[#191a21]">
        <button
          type="button"
          onClick={() => setLikedOpen((prev) => !prev)}
          aria-expanded={likedOpen}
          className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[#1f212a]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Heart className="h-4 w-4 shrink-0 text-[#c5c7d0]" />
            <span className="truncate text-xs font-semibold text-[#f2f3f5]">
              {t("voice.music.likedSongsTitle")}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="tabular-nums text-[11px] text-[#7f8494]">{personal.liked.length}</span>
            <ChevronRight className={`h-4 w-4 text-[#8f95a6] transition-transform duration-150 ${likedOpen ? "rotate-90" : ""}`} />
          </div>
        </button>

        {personal.liked.length > 0 && (
          <div className="flex items-center gap-1 border-t border-[#242632] px-2 py-1.5">
            <button type="button" onClick={() => handleBatch(personal.liked, "replace")} className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded bg-[#262833] px-2 text-[11px] font-medium text-[#f2f3f5] transition-colors hover:bg-[#343746]"><Play className="h-3 w-3" /><span>{t("voice.music.playAll")}</span></button>
            <button type="button" disabled={personal.liked.length < 2} onClick={() => handleBatch(personal.liked, "shuffle")} aria-label={t("voice.music.shufflePlay")} title={t("voice.music.shufflePlay")} className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#262833] text-[#c5c7d0] hover:bg-[#343746] hover:text-white disabled:opacity-45"><Shuffle className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => handleBatch(personal.liked, "append")} aria-label={t("voice.music.appendAll")} title={t("voice.music.appendAll")} className="inline-flex h-7 items-center justify-center rounded bg-[#262833] px-2 text-[#c5c7d0] hover:bg-[#343746] hover:text-white"><ListPlus className="h-3.5 w-3.5" /></button>
          </div>
        )}

        {likedOpen && (
          <div className="border-t border-[#242632] p-2">
            <PersonalTrackList tracks={personal.liked} controller={controller} onSwitchToQueue={onSwitchToQueue} onRemove={(track) => personal.toggleLike(track)} emptyLabel={t("voice.music.likedSongsEmpty")} removeMode="unlike" />
          </div>
        )}
      </div>

      <form onSubmit={handleCreate} className="space-y-1.5 rounded-lg border border-[#262833] bg-[#1a1b22] p-2">
        <div className="flex items-stretch gap-1.5">
          <input type="text" value={nameInput} maxLength={80} onChange={(e) => { setNameInput(e.target.value); if (formError) setFormError(null); }} placeholder={t("voice.music.newPlaylistPlaceholder")} aria-label={t("voice.music.newPlaylistPlaceholder")} className="box-border h-8 min-w-0 flex-1 rounded-md border border-[#2c2e39] bg-[#141519] px-2.5 text-xs text-white placeholder-[#7f8494] focus:border-kordon-red focus:outline-none" />
          <button type="submit" disabled={!nameInput.trim()} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-kordon-red px-2.5 text-xs font-semibold leading-none text-white transition-colors hover:bg-[#c92a2a] disabled:opacity-50"><Plus className="h-3.5 w-3.5" /><span>{t("voice.music.createPlaylistButton")}</span></button>
        </div>
        {formError && <p className="text-[11px] text-[#f87171]">{errorLabel(formError)}</p>}
      </form>

      {personal.playlists.map((pl) => {
        const isExpanded = expandedId === pl.id;
        return (
          <div key={pl.id} className="rounded-lg border border-[#242632] bg-[#191a21]">
            <button type="button" onClick={() => setExpandedId((prev) => (prev === pl.id ? null : pl.id))} aria-expanded={isExpanded} className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[#1f212a]">
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[#f2f3f5]" title={pl.name}>{pl.name}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="tabular-nums text-[11px] text-[#7f8494]">{pl.tracks.length}</span>
                <ChevronRight className={`h-4 w-4 text-[#8f95a6] transition-transform duration-150 ${isExpanded ? "rotate-90" : ""}`} />
              </div>
            </button>

            <div className="flex items-center gap-1 border-t border-[#242632] px-2 py-1.5">
              <button type="button" disabled={pl.tracks.length === 0} onClick={() => handleBatch(pl.tracks, "replace")} className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded bg-[#262833] px-2 text-[11px] font-medium text-[#f2f3f5] hover:bg-[#343746] disabled:opacity-45"><Play className="h-3 w-3" /><span>{t("voice.music.playAll")}</span></button>
              <button type="button" disabled={pl.tracks.length < 2} onClick={() => handleBatch(pl.tracks, "shuffle")} aria-label={t("voice.music.shufflePlay")} title={t("voice.music.shufflePlay")} className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#262833] text-[#c5c7d0] hover:bg-[#343746] hover:text-white disabled:opacity-45"><Shuffle className="h-3.5 w-3.5" /></button>
              <button type="button" disabled={pl.tracks.length === 0} onClick={() => handleBatch(pl.tracks, "append")} aria-label={t("voice.music.appendAll")} title={t("voice.music.appendAll")} className="inline-flex h-7 items-center justify-center rounded bg-[#262833] px-2 text-[#c5c7d0] hover:bg-[#343746] hover:text-white disabled:opacity-45"><ListPlus className="h-3.5 w-3.5" /></button>
              <button type="button" onClick={() => personal.deletePlaylist(pl.id)} aria-label={t("voice.music.deletePlaylistAria")} title={t("voice.music.deletePlaylistAria")} className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#262833] text-[#a5a9b8] hover:bg-kordon-red hover:text-white"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>

            {isExpanded && (
              <div className="border-t border-[#242632] p-2">
                <PersonalTrackList tracks={pl.tracks} controller={controller} onSwitchToQueue={onSwitchToQueue} onRemove={(track) => personal.removeTrackFromPlaylist(pl.id, track.key)} emptyLabel={t("voice.music.personalPlaylistEmpty")} removeMode="playlist" />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
