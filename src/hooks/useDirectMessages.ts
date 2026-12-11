import { useCallback, useMemo, useState } from "react";
import type { ChannelInfo, RoomSnapshot } from "../types/protocol";
import type { UnreadCount } from "./useUnreadTracker";
import {
  buildDmChannelInfo,
  collectDmThreads,
  isDmChannelId,
  listDmCandidates,
  makeDmChannelId,
  otherDmParticipant,
  resolveDmPeerProfile,
} from "../lib/dmHelpers";

interface UseDirectMessagesParams {
  room: RoomSnapshot | null;
  myClientId: string | undefined;
  activeView: { kind: "text" | "voice"; channelId: string };
  unreadByChannel: Record<string, UnreadCount>;
  setActiveView: (view: { kind: "text" | "voice"; channelId: string }) => void;
}

export function useDirectMessages({
  room,
  myClientId,
  activeView,
  unreadByChannel,
  setActiveView,
}: UseDirectMessagesParams) {
  const [openByRoom, setOpenByRoom] = useState<Record<string, string[]>>({});
  const [dmMode, setDmMode] = useState(false);
  const roomId = room?.roomId;

  const openDmIds = useMemo(
    () => (roomId ? openByRoom[roomId] ?? [] : []),
    [roomId, openByRoom]
  );

  const dmUnreadCount = useMemo(() => {
    let total = 0;
    for (const [cid, count] of Object.entries(unreadByChannel)) {
      if (isDmChannelId(cid)) total += count.mentions || count.total;
    }
    return total;
  }, [unreadByChannel]);

  const openDmChannel = useCallback(
    (dmChannelId: string) => {
      if (!roomId || !dmChannelId) return;
      setDmMode(true);
      setActiveView({ kind: "text", channelId: dmChannelId });
    },
    [roomId, setActiveView]
  );

  const openDmWithPeer = useCallback(
    (targetClientId: string) => {
      if (!roomId || !myClientId) return;
      const dmChannelId = makeDmChannelId(myClientId, targetClientId);
      if (!dmChannelId) return;
      setOpenByRoom((prev) => {
        const list = prev[roomId] ?? [];
        if (list.includes(dmChannelId)) return prev;
        return { ...prev, [roomId]: [dmChannelId, ...list] };
      });
      setDmMode(true);
      setActiveView({ kind: "text", channelId: dmChannelId });
    },
    [roomId, myClientId, setActiveView]
  );

  const openDmHome = useCallback(() => {
    setDmMode(true);
    if (!room || !myClientId) return;
    if (activeView.kind === "text" && isDmChannelId(activeView.channelId)) return;
    const threads = collectDmThreads(room, myClientId, openDmIds);
    const unreadThread = threads.find((t) => (unreadByChannel[t.channelId]?.total ?? 0) > 0);
    const preferred = unreadThread ?? threads[0];
    if (preferred) {
      setActiveView({ kind: "text", channelId: preferred.channelId });
      return;
    }
    const firstCandidate = listDmCandidates(room, myClientId)[0];
    if (firstCandidate) {
      const dmId = makeDmChannelId(myClientId, firstCandidate.clientId);
      if (dmId) {
        setOpenByRoom((prev) => {
          const list = prev[room.roomId] ?? [];
          return list.includes(dmId) ? prev : { ...prev, [room.roomId]: [dmId, ...list] };
        });
        setActiveView({ kind: "text", channelId: dmId });
      }
    }
  }, [room, myClientId, activeView.kind, activeView.channelId, openDmIds, unreadByChannel, setActiveView]);

  const exitDmMode = useCallback(
    (fallbackTextChannelId?: string) => {
      setDmMode(false);
      if (
        fallbackTextChannelId &&
        activeView.kind === "text" &&
        isDmChannelId(activeView.channelId)
      ) {
        setActiveView({ kind: "text", channelId: fallbackTextChannelId });
      }
    },
    [activeView.kind, activeView.channelId, setActiveView]
  );

  const activeDmPeer = useMemo(() => {
    if (!room || !myClientId || activeView.kind !== "text") return null;
    if (!isDmChannelId(activeView.channelId)) return null;
    const peerId = otherDmParticipant(activeView.channelId, myClientId);
    return peerId ? resolveDmPeerProfile(room, peerId) : null;
  }, [room, myClientId, activeView.kind, activeView.channelId]);

  const activeDmChannel: ChannelInfo | null = useMemo(() => {
    if (!activeDmPeer) return null;
    return buildDmChannelInfo(activeView.channelId, activeDmPeer.nickname);
  }, [activeDmPeer, activeView.channelId]);

  return {
    dmMode,
    dmUnreadCount,
    openDmIds,
    openDmChannel,
    openDmWithPeer,
    openDmHome,
    exitDmMode,
    activeDmPeer,
    activeDmChannel,
  };
}
