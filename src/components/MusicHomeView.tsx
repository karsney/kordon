import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import {
  ArrowUpToLine, ChevronRight, GripVertical, Heart, ListMusic, ListPlus, Loader2, Music,
  Play, Plus, Shuffle, Trash2, X,
} from "lucide-react";
import { useI18n } from "../i18n";
import type { VoiceMusicController } from "../hooks/useVoiceMusic";
import type { PersonalPlaylistError, PersonalTrack } from "../lib/personalMusicLibrary";
import type { SavedMusicPlaylist } from "../types/protocol";
import { getYouTubeThumbnailUrl, type PlaylistTrackMeta } from "../lib/youtubeEmbed";
import { MusicAddToPlaylistPopover } from "./MusicAddToPlaylistPopover";
import { MusicHomePlayerBar } from "./MusicHomePlayerBar";
import { MusicTrackThumbnail } from "./MusicNowPlayingCard";

interface MusicHomeViewProps {
  controller: VoiceMusicController;
  deafened?: boolean;
}

type SelectedView =
  | { kind: "queue" }
  | { kind: "liked" }
  | { kind: "personal"; id: string }
  | { kind: "server"; id: string };

/** Full main-screen Music workspace accessible alongside voice or solo playback. */
export function MusicHomeView({ controller, deafened = false }: MusicHomeViewProps) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<SelectedView>({ kind: "queue" });
  const [urlInput, setUrlInput] = useState("");
  const [newListName, setNewListName] = useState("");
  const [listError, setListError] = useState<PersonalPlaylistError>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [serverTracks, setServerTracks] = useState<Record<string, PlaylistTrackMeta[]>>({});
  const [loadingServerId, setLoadingServerId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: "before" | "after" } | null>(null);
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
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
      const container = contentScrollRef.current;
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

  const handleContainerDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!dragId) return;
    const container = contentScrollRef.current;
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

  const { activeMusic, personal, savedPlaylists, hasRoom, inVoiceChannel, playbackTarget, inputError, embedError, adding } = controller;
  const current = activeMusic?.current ?? null;
  const queue = activeMusic?.queue ?? [];
  const history = activeMusic?.history ?? [];
  const totalQueueCount = (current ? 1 : 0) + queue.length;

  const activePersonalPlaylist = selected.kind === "personal"
    ? personal.playlists.find((p) => p.id === selected.id) ?? null
    : null;
  const activeServerPlaylist = selected.kind === "server"
    ? savedPlaylists.find((p) => p.id === selected.id) ?? null
    : null;

  const handleAddUrl = async (e: FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim() || adding) return;
    const ok = await controller.enqueueUrl(urlInput);
    if (ok) {
      setUrlInput("");
      setSelected({ kind: "queue" });
    }
  };

  const handleCreateList = (e: FormEvent) => {
    e.preventDefault();
    const err = personal.createPlaylist(newListName);
    if (err) {
      setListError(err);
      return;
    }
    setListError(null);
    setNewListName("");
  };

  const handleSelectServerPlaylist = async (pl: SavedMusicPlaylist) => {
    setSelected({ kind: "server", id: pl.id });
    if (!pl.listId || serverTracks[pl.listId]) return;
    setLoadingServerId(pl.id);
    try {
      const items = await controller.fetchPlaylistTracks(pl.listId);
      setServerTracks((prev) => ({ ...prev, [pl.listId!]: items }));
    } finally {
      setLoadingServerId((prev) => (prev === pl.id ? null : prev));
    }
  };

  const listErrorLabel = (err: PersonalPlaylistError) => {
    if (err === "invalidName") return t("voice.music.personalPlaylistNameRequired");
    if (err === "duplicate") return t("voice.music.personalPlaylistDuplicate");
    if (err === "limitReached") return t("voice.music.personalPlaylistLimitReached", { max: personal.maxPlaylists });
    return "";
  };

  const renderTrackList = (tracks: PersonalTrack[], removeMode: "unlike" | "playlist", onRemove: (tr: PersonalTrack) => void, emptyText: string) => {
    if (tracks.length === 0) return <p className="py-12 text-center text-xs text-[#7f8494]">{emptyText}</p>;
    return (
      <div className="space-y-1">
        {tracks.map((track) => (
          <div key={track.key} className="group flex items-center gap-3 rounded-lg px-2.5 py-2 transition-colors hover:bg-[#1e2029]">
            <MusicTrackThumbnail item={track} sizeClass="h-10 w-14" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-[#f2f3f5]" title={track.title}>{track.title}</div>
              {track.author && <div className="truncate text-xs text-[#8f95a6]" title={track.author}>{track.author}</div>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={() => controller.enqueuePersonalTrack(track, "append")} aria-label={t("voice.music.addToQueueAria")} title={t("voice.music.addToQueueAria")} className="flex h-7 w-7 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2a2c38] hover:text-white"><Plus className="h-3.5 w-3.5" /></button>
              <button type="button" onClick={() => controller.enqueuePersonalTrack(track, "next")} aria-label={t("voice.music.playNextAria")} title={t("voice.music.playNextAria")} className="flex h-7 w-7 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2a2c38] hover:text-white"><ArrowUpToLine className="h-3.5 w-3.5" /></button>
              <button type="button" onClick={() => { controller.enqueuePersonalTrack(track, "now"); setSelected({ kind: "queue" }); }} aria-label={t("voice.music.playNowAria")} title={t("voice.music.playNowAria")} className="flex h-7 w-7 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2a2c38] hover:text-white"><Play className="h-3.5 w-3.5" /></button>
              <button type="button" onClick={() => onRemove(track)} aria-label={removeMode === "unlike" ? t("voice.music.unlikeAria") : t("voice.music.removeTrackAria")} title={removeMode === "unlike" ? t("voice.music.unlikeAria") : t("voice.music.removeTrackAria")} className={`flex h-7 w-7 items-center justify-center rounded hover:bg-[#2a2c38] ${removeMode === "unlike" ? "text-kordon-red" : "text-[#8f95a6] hover:text-white"}`}>
                {removeMode === "unlike" ? <Heart className="h-3.5 w-3.5 fill-kordon-red" /> : <X className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const navItemClass = (active: boolean) => (
    `flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors ${
      active ? "bg-[#232530] font-medium text-white" : "text-[#b5b8c5] hover:bg-[#1b1d24] hover:text-white"
    }`
  );

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-[#16171c] text-[#f2f3f5]">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-60 shrink-0 flex-col border-r border-[#23242e] bg-[#121317] p-3">
          <div className="space-y-0.5">
            <button type="button" onClick={() => setSelected({ kind: "queue" })} className={navItemClass(selected.kind === "queue")}>
              <span className="flex min-w-0 items-center gap-2.5">
                <Music className="h-4 w-4 shrink-0 text-[#9aa0ae]" />
                <span className="truncate">{t("voice.music.tabQueue")}</span>
              </span>
              {totalQueueCount > 0 && <span className="shrink-0 tabular-nums text-[11px] text-[#7f8494]">{totalQueueCount}</span>}
            </button>
            <button type="button" onClick={() => setSelected({ kind: "liked" })} className={navItemClass(selected.kind === "liked")}>
              <span className="flex min-w-0 items-center gap-2.5">
                <Heart className="h-4 w-4 shrink-0 text-[#9aa0ae]" />
                <span className="truncate">{t("voice.music.likedSongsTitle")}</span>
              </span>
              <span className="shrink-0 tabular-nums text-[11px] text-[#7f8494]">{personal.liked.length}</span>
            </button>
          </div>

          <form onSubmit={handleCreateList} className="mt-4 space-y-1.5">
            <div className="flex items-stretch gap-1.5">
              <input
                type="text"
                value={newListName}
                maxLength={80}
                onChange={(e) => { setNewListName(e.target.value); if (listError) setListError(null); }}
                placeholder={t("voice.music.newPlaylistPlaceholder")}
                aria-label={t("voice.music.newPlaylistPlaceholder")}
                className="box-border h-8 min-w-0 flex-1 rounded-md border border-[#262833] bg-[#17181f] px-2.5 text-xs text-white placeholder-[#7f8494] focus:border-kordon-red focus:outline-none"
              />
              <button type="submit" disabled={!newListName.trim()} aria-label={t("voice.music.createPlaylistButton")} title={t("voice.music.createPlaylistButton")} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#262833] text-[#e6e7ec] transition-colors hover:bg-kordon-red hover:text-white disabled:opacity-40">
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            {listError && <p className="px-0.5 text-[11px] text-[#f87171]">{listErrorLabel(listError)}</p>}
          </form>

          <div className="mt-3 flex min-h-0 flex-1 flex-col space-y-0.5 overflow-y-auto">
            {personal.playlists.map((pl) => (
              <button key={pl.id} type="button" onClick={() => setSelected({ kind: "personal", id: pl.id })} className={navItemClass(selected.kind === "personal" && selected.id === pl.id)}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <ListMusic className="h-4 w-4 shrink-0 text-[#9aa0ae]" />
                  <span className="truncate">{pl.name}</span>
                </span>
                <span className="shrink-0 tabular-nums text-[11px] text-[#7f8494]">{pl.tracks.length}</span>
              </button>
            ))}

            {hasRoom && savedPlaylists.length > 0 && (
              <>
                <div className="my-2 h-px shrink-0 bg-[#23242e]" />
                {savedPlaylists.map((pl) => (
                  <button key={pl.id} type="button" onClick={() => void handleSelectServerPlaylist(pl)} className={navItemClass(selected.kind === "server" && selected.id === pl.id)}>
                    <span className="truncate">{pl.name}</span>
                  </button>
                ))}
              </>
            )}
          </div>
        </aside>

        <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#23242e] px-5">
            <form onSubmit={(e) => void handleAddUrl(e)} className="flex max-w-xl flex-1 items-stretch gap-2">
              <input
                type="text"
                value={urlInput}
                onChange={(e) => { setUrlInput(e.target.value); if (inputError) controller.clearInputError(); }}
                placeholder={t("voice.music.urlPlaceholder")}
                aria-label={t("voice.music.urlPlaceholder")}
                className="box-border h-9 min-w-0 flex-1 rounded-md border border-[#2c2e39] bg-[#121317] px-3 text-xs text-white placeholder-[#7f8494] focus:border-kordon-red focus:outline-none"
              />
              <button type="submit" disabled={adding || !urlInput.trim()} className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white transition-colors hover:bg-[#c92a2a] disabled:opacity-45">
                <Plus className="h-3.5 w-3.5" />
                <span>{t("voice.music.addButton")}</span>
              </button>
            </form>

            {inVoiceChannel && (
              <div className="flex shrink-0 items-center rounded-md border border-[#262833] bg-[#121317] p-0.5 text-xs">
                <button type="button" onClick={() => controller.setPlaybackTarget("solo")} className={`rounded px-3 py-1 font-medium transition-colors ${playbackTarget === "solo" ? "bg-[#262833] text-white" : "text-[#8f95a6] hover:text-white"}`}>{t("voice.music.scopePersonal")}</button>
                <button type="button" onClick={() => controller.setPlaybackTarget("room")} className={`rounded px-3 py-1 font-medium transition-colors ${playbackTarget === "room" ? "bg-[#262833] text-white" : "text-[#8f95a6] hover:text-white"}`}>{t("voice.music.scopeRoom")}</button>
              </div>
            )}
          </header>

          {inputError && (
            <div className="border-b border-[#23242e] bg-[#1d1416] px-5 py-2 text-xs text-[#f87171]">
              {inputError === "queueFull" ? t("voice.music.queueFull") : t("voice.music.invalidUrl")}
            </div>
          )}

          <div
            ref={contentScrollRef}
            onDragOver={handleContainerDragOver}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                dragScrollSpeedRef.current = 0;
              }
            }}
            className="min-h-0 flex-1 overflow-y-auto px-6 py-5"
          >
            {selected.kind === "queue" && (
              <div className="mx-auto max-w-4xl space-y-5">
                {history.length > 0 && (
                  <div className="rounded-lg border border-[#23242e] bg-[#121317]">
                    <div className="flex items-center justify-between px-3 py-2">
                      <button type="button" onClick={() => setHistoryOpen((v) => !v)} className="flex items-center gap-1.5 text-xs font-medium text-[#9aa0ae] hover:text-white">
                        <ChevronRight className={`h-3.5 w-3.5 transition-transform duration-150 ${historyOpen ? "rotate-90" : ""}`} />
                        <span>{t("voice.music.played")}</span>
                        <span className="tabular-nums text-[#6d7282]">{history.length}</span>
                      </button>
                      <button type="button" onClick={controller.clearHistory} className="text-xs text-[#7f8494] hover:text-[#f87171]">{t("voice.music.clearHistory")}</button>
                    </div>
                    {historyOpen && (
                      <div className="max-h-48 space-y-1 overflow-y-auto border-t border-[#23242e] p-2">
                        {history.map((item) => (
                          <button key={item.id} type="button" onClick={() => controller.jumpToItem(item.id)} className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left opacity-60 transition-opacity hover:bg-[#1e2029] hover:opacity-100">
                            <MusicTrackThumbnail item={item} sizeClass="h-8 w-11" />
                            <span className="min-w-0 flex-1 truncate text-xs text-[#d6d9e2]">{item.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {embedError && current && (
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-[#2c2e39] bg-[#1c1d24] px-3.5 py-2.5 text-xs text-[#c5c7d0]">
                    <span className="truncate">{t("voice.music.embedBlocked")}</span>
                    <button type="button" onClick={controller.skip} className="shrink-0 font-medium text-white hover:underline">{t("voice.music.skipAria")}</button>
                  </div>
                )}

                {!current && queue.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-center">
                    <Music className="h-9 w-9 text-[#5c6070]" />
                    <p className="mt-3 text-sm font-medium text-[#d6d9e2]">{t("voice.music.emptyTitle")}</p>
                    <p className="mt-1 text-xs text-[#7f8494]">{t("voice.music.emptyHint")}</p>
                  </div>
                ) : (
                  <>
                    {current && (
                      <div className="flex items-center gap-4 rounded-xl border border-[#23242e] bg-[#1a1b22] p-4">
                        <MusicTrackThumbnail item={current} sizeClass="h-16 w-24" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-medium text-[#8f95a6]">{t("voice.music.nowPlaying")}</div>
                          <div className="mt-0.5 truncate text-base font-semibold text-white">{current.title}</div>
                          {current.author && <div className="truncate text-xs text-[#a5a9b8]">{current.author}</div>}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button type="button" onClick={() => personal.toggleLike(current)} aria-label={personal.isLiked(current) ? t("voice.music.unlikeAria") : t("voice.music.likeAria")} className={`flex h-8 w-8 items-center justify-center rounded-md hover:bg-[#262833] ${personal.isLiked(current) ? "text-kordon-red" : "text-[#9aa0ae] hover:text-white"}`}>
                            <Heart className={`h-4 w-4 ${personal.isLiked(current) ? "fill-kordon-red" : ""}`} />
                          </button>
                          <MusicAddToPlaylistPopover personal={personal} track={current} />
                        </div>
                      </div>
                    )}

                    {queue.length > 0 && (
                      <div>
                        <div className="mb-2 flex items-center justify-between text-xs font-medium text-[#8f95a6]">
                          <span>{t("voice.music.upNext")}</span>
                          <div className="flex items-center gap-2">
                            {queue.length >= 2 && (
                              <button type="button" onClick={controller.shuffleQueue} aria-label={t("voice.music.shuffleAria")} title={t("voice.music.shuffleAria")} className="flex h-6 w-6 items-center justify-center rounded text-[#8f95a6] hover:bg-[#262833] hover:text-white"><Shuffle className="h-3.5 w-3.5" /></button>
                            )}
                            <span className="tabular-nums">{queue.length}</span>
                          </div>
                        </div>
                        <div className="space-y-1">
                          {queue.map((item, idx) => {
                            const liked = personal.isLiked(item);
                            const isDragging = dragId === item.id;
                            const dropBefore = dropTarget?.id === item.id && dropTarget.position === "before";
                            const dropAfter = dropTarget?.id === item.id && dropTarget.position === "after";
                            return (
                              <div key={item.id} className="relative">
                                {dropBefore && (
                                  <div className="pointer-events-none absolute -top-0.5 left-1 right-1 z-10 h-0.5 rounded-full bg-kordon-green" />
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
                                  className={`flex items-center gap-2 rounded-lg border px-2 py-2 transition-colors ${
                                    isDragging
                                      ? "border-[#3c3f4f] bg-[#1a1b22] opacity-45"
                                      : dropBefore || dropAfter
                                        ? "border-[#343746] bg-[#222532]"
                                        : "border-transparent hover:bg-[#1e2029]"
                                  }`}
                                >
                                  <span
                                    aria-label={t("voice.music.dragAria")}
                                    className="flex h-8 w-4 shrink-0 cursor-grab items-center justify-center text-[#6d7282] hover:text-[#b5b8c5] active:cursor-grabbing"
                                  >
                                    <GripVertical className="h-4 w-4" />
                                  </span>
                                  <button type="button" onClick={() => controller.jumpToItem(item.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                                    <MusicTrackThumbnail item={item} sizeClass="h-10 w-14" />
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate text-sm font-medium text-[#f2f3f5]" title={item.title}>{item.title}</div>
                                      <div className="truncate text-xs text-[#8f95a6]">{controller.isSoloMode ? item.author : t("voice.music.addedBy", { name: item.addedByName })}</div>
                                    </div>
                                  </button>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <button type="button" onClick={() => personal.toggleLike(item)} aria-label={liked ? t("voice.music.unlikeAria") : t("voice.music.likeAria")} className={`flex h-7 w-7 items-center justify-center rounded hover:bg-[#2a2c38] ${liked ? "text-kordon-red" : "text-[#8f95a6] hover:text-white"}`}><Heart className={`h-3.5 w-3.5 ${liked ? "fill-kordon-red" : ""}`} /></button>
                                    <MusicAddToPlaylistPopover personal={personal} track={item} compact />
                                    {idx > 0 && <button type="button" onClick={() => controller.playNextItem(item.id)} aria-label={t("voice.music.playNextAria")} title={t("voice.music.playNextAria")} className="flex h-7 w-7 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2a2c38] hover:text-white"><ArrowUpToLine className="h-3.5 w-3.5" /></button>}
                                    <button type="button" onClick={() => controller.removeItem(item.id)} aria-label={t("voice.music.removeAria")} className="flex h-7 w-7 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2a2c38] hover:text-white"><X className="h-3.5 w-3.5" /></button>
                                  </div>
                                </div>
                                {dropAfter && (
                                  <div className="pointer-events-none absolute -bottom-0.5 left-1 right-1 z-10 h-0.5 rounded-full bg-kordon-green" />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {selected.kind === "liked" && (
              <div className="mx-auto max-w-4xl space-y-4">
                <div className="flex items-center justify-between gap-4 border-b border-[#23242e] pb-4">
                  <div className="flex items-baseline gap-2.5">
                    <h1 className="text-xl font-semibold text-white">{t("voice.music.likedSongsTitle")}</h1>
                    <span className="tabular-nums text-xs text-[#7f8494]">{personal.liked.length}</span>
                  </div>
                  {personal.liked.length > 0 && (
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => { if (controller.playTracksBatch(personal.liked, "replace")) setSelected({ kind: "queue" }); }} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white px-3.5 text-xs font-semibold text-[#111214] hover:bg-[#e5e7eb]"><Play className="h-3.5 w-3.5" /><span>{t("voice.music.playAll")}</span></button>
                      <button type="button" disabled={personal.liked.length < 2} onClick={() => { if (controller.playTracksBatch(personal.liked, "shuffle")) setSelected({ kind: "queue" }); }} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#232530] px-3 text-xs font-medium text-[#e6e7ec] hover:bg-[#2e3140] disabled:opacity-40"><Shuffle className="h-3.5 w-3.5" /><span>{t("voice.music.shufflePlay")}</span></button>
                      <button type="button" onClick={() => { if (controller.playTracksBatch(personal.liked, "append")) setSelected({ kind: "queue" }); }} className="flex h-8 w-8 items-center justify-center rounded-md bg-[#232530] text-[#c5c7d0] hover:bg-[#2e3140] hover:text-white" title={t("voice.music.appendAll")}><ListPlus className="h-4 w-4" /></button>
                    </div>
                  )}
                </div>
                {renderTrackList(personal.liked, "unlike", (tr) => personal.toggleLike(tr), t("voice.music.likedSongsEmpty"))}
              </div>
            )}

            {activePersonalPlaylist && (
              <div className="mx-auto max-w-4xl space-y-4">
                <div className="flex items-center justify-between gap-4 border-b border-[#23242e] pb-4">
                  <div className="flex min-w-0 items-baseline gap-2.5">
                    <h1 className="truncate text-xl font-semibold text-white">{activePersonalPlaylist.name}</h1>
                    <span className="shrink-0 tabular-nums text-xs text-[#7f8494]">{activePersonalPlaylist.tracks.length}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button type="button" disabled={activePersonalPlaylist.tracks.length === 0} onClick={() => { if (controller.playTracksBatch(activePersonalPlaylist.tracks, "replace")) setSelected({ kind: "queue" }); }} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white px-3.5 text-xs font-semibold text-[#111214] hover:bg-[#e5e7eb] disabled:opacity-40"><Play className="h-3.5 w-3.5" /><span>{t("voice.music.playAll")}</span></button>
                    <button type="button" disabled={activePersonalPlaylist.tracks.length < 2} onClick={() => { if (controller.playTracksBatch(activePersonalPlaylist.tracks, "shuffle")) setSelected({ kind: "queue" }); }} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#232530] px-3 text-xs font-medium text-[#e6e7ec] hover:bg-[#2e3140] disabled:opacity-40"><Shuffle className="h-3.5 w-3.5" /><span>{t("voice.music.shufflePlay")}</span></button>
                    <button type="button" disabled={activePersonalPlaylist.tracks.length === 0} onClick={() => { if (controller.playTracksBatch(activePersonalPlaylist.tracks, "append")) setSelected({ kind: "queue" }); }} className="flex h-8 w-8 items-center justify-center rounded-md bg-[#232530] text-[#c5c7d0] hover:bg-[#2e3140] hover:text-white disabled:opacity-40" title={t("voice.music.appendAll")}><ListPlus className="h-4 w-4" /></button>
                    <button type="button" onClick={() => { personal.deletePlaylist(activePersonalPlaylist.id); setSelected({ kind: "queue" }); }} aria-label={t("voice.music.deletePlaylistAria")} title={t("voice.music.deletePlaylistAria")} className="flex h-8 w-8 items-center justify-center rounded-md bg-[#232530] text-[#a5a9b8] hover:bg-kordon-red hover:text-white"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
                {renderTrackList(activePersonalPlaylist.tracks, "playlist", (tr) => personal.removeTrackFromPlaylist(activePersonalPlaylist.id, tr.key), t("voice.music.personalPlaylistEmpty"))}
              </div>
            )}

            {activeServerPlaylist && (
              <div className="mx-auto max-w-4xl space-y-4">
                <div className="flex items-center justify-between gap-4 border-b border-[#23242e] pb-4">
                  <div className="min-w-0">
                    <h1 className="truncate text-xl font-semibold text-white">{activeServerPlaylist.name}</h1>
                    <p className="text-xs text-[#7f8494]">{t("voice.music.addedBy", { name: activeServerPlaylist.addedBy })}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button type="button" disabled={adding} onClick={() => void controller.playPlaylistUrl(activeServerPlaylist.url, "replace").then((ok) => { if (ok) setSelected({ kind: "queue" }); })} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white px-3.5 text-xs font-semibold text-[#111214] hover:bg-[#e5e7eb] disabled:opacity-40"><Play className="h-3.5 w-3.5" /><span>{t("voice.music.playAll")}</span></button>
                    {activeServerPlaylist.listId && <button type="button" disabled={adding} onClick={() => void controller.playPlaylistUrl(activeServerPlaylist.url, "shuffle").then((ok) => { if (ok) setSelected({ kind: "queue" }); })} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#232530] px-3 text-xs font-medium text-[#e6e7ec] hover:bg-[#2e3140] disabled:opacity-40"><Shuffle className="h-3.5 w-3.5" /><span>{t("voice.music.shufflePlay")}</span></button>}
                    <button type="button" disabled={adding} onClick={() => void controller.playPlaylistUrl(activeServerPlaylist.url, "append").then((ok) => { if (ok) setSelected({ kind: "queue" }); })} className="flex h-8 w-8 items-center justify-center rounded-md bg-[#232530] text-[#c5c7d0] hover:bg-[#2e3140] hover:text-white disabled:opacity-40" title={t("voice.music.appendAll")}><ListPlus className="h-4 w-4" /></button>
                  </div>
                </div>
                {loadingServerId === activeServerPlaylist.id ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#8f95a6]"><Loader2 className="h-4 w-4 animate-spin" /><span>{t("voice.music.loadingTracks")}</span></div>
                ) : activeServerPlaylist.listId && (serverTracks[activeServerPlaylist.listId]?.length ?? 0) > 0 ? (
                  <div className="space-y-1">
                    {(serverTracks[activeServerPlaylist.listId] ?? []).map((track) => {
                      const liked = personal.isLiked(track);
                      return (
                        <div key={track.videoId} className="flex items-center gap-3 rounded-lg px-2.5 py-2 hover:bg-[#1e2029]">
                          <img src={getYouTubeThumbnailUrl(track.videoId)} alt={track.title} loading="lazy" decoding="async" className="h-10 w-14 shrink-0 rounded-md object-cover" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium text-[#f2f3f5]">{track.title}</div>
                            {track.author && <div className="truncate text-xs text-[#8f95a6]">{track.author}</div>}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button type="button" onClick={() => personal.toggleLike(track)} aria-label={liked ? t("voice.music.unlikeAria") : t("voice.music.likeAria")} className={`flex h-7 w-7 items-center justify-center rounded hover:bg-[#2a2c38] ${liked ? "text-kordon-red" : "text-[#8f95a6] hover:text-white"}`}><Heart className={`h-3.5 w-3.5 ${liked ? "fill-kordon-red" : ""}`} /></button>
                            <MusicAddToPlaylistPopover personal={personal} track={track} compact />
                            <button type="button" onClick={() => controller.enqueueTrackAppend(track)} aria-label={t("voice.music.addToQueueAria")} className="flex h-7 w-7 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2a2c38] hover:text-white"><Plus className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => controller.enqueueTrackNext(track)} aria-label={t("voice.music.playNextAria")} className="flex h-7 w-7 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2a2c38] hover:text-white"><ArrowUpToLine className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => { controller.enqueueTrackNow(track); setSelected({ kind: "queue" }); }} aria-label={t("voice.music.playNowAria")} className="flex h-7 w-7 items-center justify-center rounded text-[#8f95a6] hover:bg-[#2a2c38] hover:text-white"><Play className="h-3.5 w-3.5" /></button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="py-12 text-center text-xs text-[#7f8494]">{t("voice.music.playlistEmptyTracks")}</p>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      <MusicHomePlayerBar controller={controller} deafened={deafened} />
    </div>
  );
}
