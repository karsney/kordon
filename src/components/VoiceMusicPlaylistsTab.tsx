import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  ArrowUpToLine,
  Check,
  ChevronRight,
  Copy,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Play,
  Plus,
  Shuffle,
  Trash2,
} from "lucide-react";
import { useI18n } from "../i18n";
import type { SavedMusicPlaylist } from "../types/protocol";
import type { PlaylistFormError, VoiceMusicController } from "../hooks/useVoiceMusic";
import { getYouTubeThumbnailUrl, type PlaylistTrackMeta } from "../lib/youtubeEmbed";
import { MusicAddToPlaylistPopover } from "./MusicAddToPlaylistPopover";
import { PersonalPlaylistsSection } from "./PersonalPlaylistsSection";

interface VoiceMusicPlaylistsTabProps {
  controller: VoiceMusicController;
  onSwitchToQueue: () => void;
}

/** Universal server-saved playlists and audio links tab inside the Shared Music drawer. */
export function VoiceMusicPlaylistsTab({
  controller,
  onSwitchToQueue,
}: VoiceMusicPlaylistsTabProps) {
  const { t } = useI18n();
  const [nameInput, setNameInput] = useState("");
  const [urlInput, setUrlInput] = useState("");
  const [formError, setFormError] = useState<PlaylistFormError>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [tracksByList, setTracksByList] = useState<Record<string, PlaylistTrackMeta[]>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const playlists = controller.savedPlaylists;

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    const err = controller.savePlaylist(nameInput, urlInput);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    setNameInput("");
    setUrlInput("");
  };

  const errorLabel = (err: PlaylistFormError): string => {
    switch (err) {
      case "invalidName":
        return t("voice.music.playlistNameRequired");
      case "duplicate":
        return t("voice.music.playlistDuplicate");
      case "limitReached":
        return t("voice.music.playlistLimitReached", { max: controller.maxSavedPlaylists });
      default:
        return t("voice.music.playlistInvalidUrl");
    }
  };

  const handleToggleExpand = async (pl: SavedMusicPlaylist) => {
    const listId = pl.listId;
    if (!listId) return;
    if (expandedId === pl.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(pl.id);
    if (tracksByList[listId]) return;
    setLoadingId(pl.id);
    try {
      const items = await controller.fetchPlaylistTracks(listId);
      setTracksByList((prev) => ({ ...prev, [listId]: items }));
    } finally {
      setLoadingId((prev) => (prev === pl.id ? null : prev));
    }
  };

  const handleCopy = async (pl: SavedMusicPlaylist) => {
    try {
      await navigator.clipboard.writeText(pl.url);
      setCopiedId(pl.id);
      toast.success(t("voice.music.toastLinkCopied"));
      window.setTimeout(() => setCopiedId((prev) => (prev === pl.id ? null : prev)), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handlePlayAll = async (pl: SavedMusicPlaylist) => {
    const ok = await controller.playPlaylistUrl(pl.url, "replace");
    if (ok) onSwitchToQueue();
  };

  const handleAppend = async (pl: SavedMusicPlaylist) => {
    const ok = await controller.playPlaylistUrl(pl.url, "append");
    if (ok) onSwitchToQueue();
  };

  const handleShuffle = async (pl: SavedMusicPlaylist) => {
    const ok = await controller.playPlaylistUrl(pl.url, "shuffle");
    if (ok) onSwitchToQueue();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3.5 py-3">
      <PersonalPlaylistsSection controller={controller} onSwitchToQueue={onSwitchToQueue} />

      {controller.hasRoom && (
        <div className="mt-4 space-y-2.5 border-t border-[#262833] pt-3.5">
          <div className="px-0.5 text-[11px] font-semibold text-[#c5c7d0]">
            {t("voice.music.serverPlaylistsTitle")}
          </div>
          <form onSubmit={handleSave} className="space-y-2 rounded-lg border border-[#262833] bg-[#1a1b22] p-2.5">
        <div className="flex items-center justify-between text-[11px] font-medium text-[#a5a9b8]">
          <span>{t("voice.music.savePlaylistTitle")}</span>
          <span className="tabular-nums text-[#7f8494]">
            {playlists.length}/{controller.maxSavedPlaylists}
          </span>
        </div>
        <input
          type="text"
          value={nameInput}
          maxLength={80}
          onChange={(e) => {
            setNameInput(e.target.value);
            if (formError) setFormError(null);
          }}
          placeholder={t("voice.music.playlistNamePlaceholder")}
          aria-label={t("voice.music.playlistNamePlaceholder")}
          className="box-border h-8 w-full rounded-md border border-[#2c2e39] bg-[#141519] px-2.5 text-xs text-white placeholder-[#7f8494] focus:border-kordon-red focus:outline-none"
        />
        <div className="flex items-stretch gap-2">
          <input
            type="text"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder={t("voice.music.playlistUrlPlaceholder")}
            aria-label={t("voice.music.playlistUrlPlaceholder")}
            className="box-border h-8 min-w-0 flex-1 rounded-md border border-[#2c2e39] bg-[#141519] px-2.5 text-xs text-white placeholder-[#7f8494] focus:border-kordon-red focus:outline-none"
          />
          <button
            type="submit"
            disabled={!nameInput.trim() || !urlInput.trim()}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-kordon-red px-2.5 text-xs font-semibold leading-none text-white transition-colors hover:bg-[#c92a2a] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("voice.music.saveButton")}</span>
          </button>
        </div>
        {formError && <p className="text-[11px] text-[#f87171]">{errorLabel(formError)}</p>}
      </form>

      {playlists.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-3 py-8 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1e2029] text-[#8f95a6]">
            <ListMusic className="h-5 w-5" />
          </div>
          <p className="mt-2.5 text-xs font-semibold text-[#e6e7ec]">{t("voice.music.playlistsEmptyTitle")}</p>
          <p className="mt-1 text-[11px] leading-relaxed text-[#8f95a6]">{t("voice.music.playlistsEmptyHint")}</p>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {playlists.map((pl) => {
            const expandable = Boolean(pl.listId);
            const isExpanded = expandable && expandedId === pl.id;
            const isLoading = loadingId === pl.id;
            const tracks = pl.listId ? tracksByList[pl.listId] ?? [] : [];
            const canDelete = controller.canDeletePlaylist(pl);

            return (
              <div key={pl.id} className="rounded-lg border border-[#242632] bg-[#191a21]">
                {expandable ? (
                  <button
                    type="button"
                    onClick={() => void handleToggleExpand(pl)}
                    aria-label={t("voice.music.expandPlaylistAria")}
                    aria-expanded={isExpanded}
                    className="flex w-full items-center justify-between gap-2 p-2.5 text-left transition-colors hover:bg-[#1f212a]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[#f2f3f5]" title={pl.name}>
                        {pl.name}
                      </div>
                      <div className="truncate text-[11px] text-[#7f8494]">
                        {t("voice.music.addedBy", { name: pl.addedBy })}
                      </div>
                    </div>
                    <ChevronRight
                      className={`h-4 w-4 shrink-0 text-[#8f95a6] transition-transform duration-150 ${
                        isExpanded ? "rotate-90" : ""
                      }`}
                    />
                  </button>
                ) : (
                  <div className="p-2.5">
                    <div className="truncate text-xs font-semibold text-[#f2f3f5]" title={pl.name}>
                      {pl.name}
                    </div>
                    <div className="truncate text-[11px] text-[#7f8494]">
                      {t("voice.music.addedBy", { name: pl.addedBy })}
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-1 border-t border-[#242632] px-2 py-1.5">
                  <button
                    type="button"
                    disabled={controller.adding}
                    onClick={() => void handlePlayAll(pl)}
                    className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded bg-[#262833] px-2 text-[11px] font-medium text-[#f2f3f5] transition-colors hover:bg-kordon-green hover:text-[#111214] disabled:opacity-50"
                  >
                    <Play className="h-3 w-3" />
                    <span>{t("voice.music.playAll")}</span>
                  </button>
                  {expandable && (
                    <button
                      type="button"
                      disabled={controller.adding}
                      onClick={() => void handleShuffle(pl)}
                      aria-label={t("voice.music.shufflePlay")}
                      title={t("voice.music.shufflePlay")}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#262833] text-[#c5c7d0] transition-colors hover:bg-[#343746] hover:text-white disabled:opacity-50"
                    >
                      <Shuffle className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={controller.adding}
                    onClick={() => void handleAppend(pl)}
                    title={t("voice.music.appendAll")}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded bg-[#262833] px-2 text-[11px] font-medium text-[#c5c7d0] transition-colors hover:bg-[#343746] hover:text-white disabled:opacity-50"
                  >
                    <ListPlus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopy(pl)}
                    aria-label={t("voice.music.copyLinkAria")}
                    title={t("voice.music.copyLinkAria")}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#262833] text-[#a5a9b8] transition-colors hover:bg-[#343746] hover:text-white"
                  >
                    {copiedId === pl.id ? <Check className="h-3.5 w-3.5 text-kordon-green" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => controller.deletePlaylist(pl.id)}
                      aria-label={t("voice.music.deletePlaylistAria")}
                      title={t("voice.music.deletePlaylistAria")}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#262833] text-[#a5a9b8] transition-colors hover:bg-kordon-red hover:text-white"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {isExpanded && (
                  <div className="max-h-60 space-y-1 overflow-y-auto border-t border-[#242632] p-2">
                    {isLoading ? (
                      <div className="flex items-center justify-center gap-2 py-3 text-[11px] text-[#8f95a6]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>{t("voice.music.loadingTracks")}</span>
                      </div>
                    ) : tracks.length === 0 ? (
                      <p className="py-2 text-center text-[11px] text-[#8f95a6]">
                        {t("voice.music.playlistEmptyTracks")}
                      </p>
                    ) : (
                      tracks.map((track) => (
                        <div
                          key={track.videoId}
                          className="flex items-center gap-2 rounded-md p-1 hover:bg-[#232530]"
                        >
                          <img
                            src={getYouTubeThumbnailUrl(track.videoId)}
                            alt={track.title}
                            loading="lazy"
                            decoding="async"
                            className="h-8 w-11 shrink-0 rounded object-cover"
                          />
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
                            <button
                              type="button"
                              onClick={() => controller.personal.toggleLike(track)}
                              aria-label={controller.personal.isLiked(track) ? t("voice.music.unlikeAria") : t("voice.music.likeAria")}
                              title={controller.personal.isLiked(track) ? t("voice.music.unlikeAria") : t("voice.music.likeAria")}
                              className={`flex h-6 w-6 items-center justify-center rounded hover:bg-[#2f3240] ${
                                controller.personal.isLiked(track) ? "text-kordon-red" : "text-[#8f95a6] hover:text-white"
                              }`}
                            >
                              <Heart className={`h-3 w-3 ${controller.personal.isLiked(track) ? "fill-kordon-red" : ""}`} />
                            </button>
                            <MusicAddToPlaylistPopover personal={controller.personal} track={track} compact />
                            <button
                              type="button"
                              onClick={() => controller.enqueueTrackAppend(track)}
                              aria-label={t("voice.music.addToQueueAria")}
                              title={t("voice.music.addToQueueAria")}
                              className="flex h-6 w-6 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2f3240] hover:text-white"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => controller.enqueueTrackNext(track)}
                              aria-label={t("voice.music.playNextAria")}
                              title={t("voice.music.playNextAria")}
                              className="flex h-6 w-6 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2f3240] hover:text-white"
                            >
                              <ArrowUpToLine className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                controller.enqueueTrackNow(track);
                                onSwitchToQueue();
                              }}
                              aria-label={t("voice.music.playNowAria")}
                              title={t("voice.music.playNowAria")}
                              className="flex h-6 w-6 items-center justify-center rounded text-[#8f95a6] hover:bg-kordon-green hover:text-[#111214]"
                            >
                              <Play className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
        </div>
      )}
    </div>
  );
}
