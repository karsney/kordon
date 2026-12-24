import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useI18n } from "../i18n";
import type { MusicQueueItem } from "../types/protocol";
import type { PlaylistTrackMeta } from "../lib/youtubeEmbed";
import {
  MAX_LIKED_TRACKS,
  MAX_PERSONAL_PLAYLISTS,
  addTrackToPersonalPlaylist,
  createPersonalPlaylist,
  deletePersonalPlaylist,
  isTrackInPersonalPlaylist,
  isTrackLiked,
  loadPersonalMusicLibrary,
  removeTrackFromPersonalPlaylist,
  restorePersonalPlaylist,
  savePersonalMusicLibrary,
  toPersonalTrack,
  toggleLikedTrack,
  type PersonalMusicLibrary,
  type PersonalPlaylist,
  type PersonalPlaylistError,
  type PersonalTrack,
} from "../lib/personalMusicLibrary";

export type LikableTrackInput = Partial<MusicQueueItem> | PlaylistTrackMeta | PersonalTrack | null | undefined;

export interface PersonalMusicController {
  liked: PersonalTrack[];
  playlists: PersonalPlaylist[];
  maxPlaylists: number;
  isLiked: (input: LikableTrackInput) => boolean;
  toggleLike: (input: LikableTrackInput) => void;
  createPlaylist: (rawName: string, initialTrack?: LikableTrackInput) => PersonalPlaylistError;
  deletePlaylist: (playlistId: string) => void;
  isTrackInPlaylist: (playlistId: string, input: LikableTrackInput) => boolean;
  addTrackToPlaylist: (playlistId: string, input: LikableTrackInput) => boolean;
  removeTrackFromPlaylist: (playlistId: string, trackKey: string) => void;
}

/** Local-only Liked Songs and custom playlists hook backed by localStorage. */
export function usePersonalMusic(): PersonalMusicController {
  const { t } = useI18n();
  const [library, setLibrary] = useState<PersonalMusicLibrary>(() => loadPersonalMusicLibrary());

  const commit = useCallback((next: PersonalMusicLibrary): boolean => {
    const saved = savePersonalMusicLibrary(next);
    if (!saved) {
      toast.error(t("voice.music.toastStorageError"));
      return false;
    }
    setLibrary(next);
    return true;
  }, [t]);

  const isLiked = useCallback(
    (input: LikableTrackInput) => isTrackLiked(library, input),
    [library]
  );

  const toggleLike = useCallback(
    (input: LikableTrackInput) => {
      const track = toPersonalTrack(input);
      if (!track) return;
      const result = toggleLikedTrack(library, track);
      if (result.limitReached) {
        toast.error(t("voice.music.likedLimitReached", { max: MAX_LIKED_TRACKS }));
        return;
      }
      if (commit(result.library)) {
        toast.success(result.liked ? t("voice.music.toastLiked") : t("voice.music.toastUnliked"));
      }
    },
    [commit, library, t]
  );

  const createPlaylist = useCallback(
    (rawName: string, initialTrack?: LikableTrackInput): PersonalPlaylistError => {
      const track = initialTrack ? toPersonalTrack(initialTrack) : null;
      const result = createPersonalPlaylist(library, rawName, track);
      if (result.error || !result.playlist) return result.error;
      if (!commit(result.library)) return null;
      toast.success(
        track
          ? t("voice.music.toastAddedToPersonalPlaylist", { name: result.playlist.name })
          : t("voice.music.toastPersonalPlaylistCreated")
      );
      return null;
    },
    [commit, library, t]
  );

  const deletePlaylist = useCallback(
    (playlistId: string) => {
      const deleted = library.playlists.find((p) => p.id === playlistId);
      if (!deleted) return;
      if (!commit(deletePersonalPlaylist(library, playlistId))) return;
      toast.success(t("voice.music.toastPersonalPlaylistDeleted"), {
        action: {
          label: t("voice.music.undoAction"),
          onClick: () => {
            setLibrary((current) => {
              const restored = restorePersonalPlaylist(current, deleted);
              if (!savePersonalMusicLibrary(restored)) {
                toast.error(t("voice.music.toastStorageError"));
                return current;
              }
              return restored;
            });
          },
        },
      });
    },
    [commit, library, t]
  );

  const isTrackInPlaylist = useCallback(
    (playlistId: string, input: LikableTrackInput) =>
      isTrackInPersonalPlaylist(library, playlistId, input),
    [library]
  );

  const addTrackToPlaylist = useCallback(
    (playlistId: string, input: LikableTrackInput): boolean => {
      const track = toPersonalTrack(input);
      const pl = library.playlists.find((p) => p.id === playlistId);
      if (!track || !pl) return false;
      const result = addTrackToPersonalPlaylist(library, playlistId, track);
      if (result.error === "duplicate") {
        toast.info(t("voice.music.toastPersonalPlaylistExists", { name: pl.name }));
        return false;
      }
      if (result.error === "limitReached") {
        toast.error(t("voice.music.personalPlaylistLimitReached", { max: MAX_PERSONAL_PLAYLISTS }));
        return false;
      }
      if (!result.added || !commit(result.library)) return false;
      toast.success(t("voice.music.toastAddedToPersonalPlaylist", { name: pl.name }));
      return true;
    },
    [commit, library, t]
  );

  const removeTrackFromPlaylist = useCallback(
    (playlistId: string, trackKey: string) => {
      const pl = library.playlists.find((p) => p.id === playlistId);
      if (!commit(removeTrackFromPersonalPlaylist(library, playlistId, trackKey))) return;
      if (pl) {
        toast.success(t("voice.music.toastRemovedFromPersonalPlaylist", { name: pl.name }));
      }
    },
    [commit, library, t]
  );

  return {
    liked: library.liked,
    playlists: library.playlists,
    maxPlaylists: MAX_PERSONAL_PLAYLISTS,
    isLiked,
    toggleLike,
    createPlaylist,
    deletePlaylist,
    isTrackInPlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
  };
}
