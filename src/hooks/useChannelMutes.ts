import { useCallback, useMemo, useState } from "react";
import { loadMutedChannels, setChannelMuted } from "../lib/channelMuteStore";

/** Muted channels for the active room, backed by the shared client-side store. */
export function useChannelMutes(roomId: string | null) {
  const [mutedByRoom, setMutedByRoom] = useState(loadMutedChannels);

  const mutedChannelIds = useMemo(
    () => new Set(roomId ? mutedByRoom[roomId] ?? [] : []),
    [mutedByRoom, roomId]
  );

  const toggleChannelMute = useCallback(
    (channelId: string) => {
      if (!roomId) return;
      setMutedByRoom(setChannelMuted(roomId, channelId));
    },
    [roomId]
  );

  return { mutedChannelIds, toggleChannelMute };
}
