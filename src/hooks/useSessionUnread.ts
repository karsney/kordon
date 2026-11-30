import { useCallback, useEffect, useMemo } from "react";
import { useUnreadTracker, type UnreadCount } from "./useUnreadTracker";

interface SessionUnreadParams {
  roomId: string | null;
  activeView: { kind: "text" | "voice"; channelId: string };
  windowHidden: boolean;
}

const EMPTY_UNREAD: Record<string, UnreadCount> = {};

/**
 * Session-level wiring for unread counts: per-server state, the currently read text
 * channel, and the badge totals shown on server icons.
 */
export function useSessionUnread({ roomId, activeView, windowHidden }: SessionUnreadParams) {
  const {
    unreadByRoom,
    mentionCountsByRoom,
    clearChannel,
    clearRoom,
    recordIncomingMessage,
  } = useUnreadTracker();

  useEffect(() => {
    if (!roomId) return;
    if (activeView.kind === "text" && !windowHidden) {
      clearChannel(roomId, activeView.channelId);
    }
  }, [roomId, activeView.kind, activeView.channelId, windowHidden, clearChannel]);

  const unreadByChannel = useMemo(
    () => (roomId ? unreadByRoom[roomId] ?? EMPTY_UNREAD : EMPTY_UNREAD),
    [roomId, unreadByRoom]
  );

  const markChannelRead = useCallback(
    (channelId: string) => {
      if (roomId) clearChannel(roomId, channelId);
    },
    [roomId, clearChannel]
  );

  return {
    unreadByChannel,
    serverMentionCounts: mentionCountsByRoom,
    markChannelRead,
    clearRoom,
    recordIncomingMessage,
  };
}
