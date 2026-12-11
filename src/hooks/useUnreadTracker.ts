import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow, UserAttentionType } from "@tauri-apps/api/window";
import type { AppSettings, ChatMessage, PresenceStatus } from "../types/protocol";
import { isBroadcastMention, messageMentionsMember } from "../lib/mentions";
import { isDmChannelId } from "../lib/dmHelpers";
import { isChannelMuted } from "../lib/channelMuteStore";
import {
  resolveNotificationPrefs,
  shouldPlayMessageCue,
  shouldRequestAttention,
  shouldNotifyForServer,
  unreadDelta,
} from "../lib/notificationPolicy";
import {
  addUnreadDelta,
  clearUnreadChannel as clearChannelState,
  clearUnreadRoom as clearRoomState,
  markSeenMessage,
  mentionCountsByRoom,
  type UnreadByRoom,
} from "../lib/unreadState";
import { soundEngine } from "../lib/soundEngine";

export type { UnreadByChannel, UnreadByRoom, UnreadCount } from "../lib/unreadState";

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const setAttention = (type: UserAttentionType | null) => {
  if (!isTauriEnv) return;
  void getCurrentWindow().requestUserAttention(type).catch(() => {});
};

/** Bounded memory so a long session cannot replay old message ids. */
const SEEN_MESSAGE_LIMIT = 600;

/**
 * Tracks unread & mention counts per server (room) and channel, dispatches distinct
 * notification sounds, and dedupes replayed events by message id. Delivery and
 * sound groups come from the persisted notification settings.
 */
export function useUnreadTracker() {
  const [unreadByRoom, setUnreadByRoom] = useState<UnreadByRoom>({});
  const seenRef = useRef<string[]>([]);
  const seenSetRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!isTauriEnv) return;
    const clear = () => setAttention(null);
    window.addEventListener("focus", clear);
    return () => window.removeEventListener("focus", clear);
  }, []);

  const clearChannel = useCallback((roomId: string, channelId: string) => {
    setAttention(null);
    setUnreadByRoom((prev) => clearChannelState(prev, roomId, channelId));
  }, []);

  const clearRoom = useCallback((roomId: string) => {
    setAttention(null);
    setUnreadByRoom((prev) => clearRoomState(prev, roomId));
  }, []);

  const recordIncomingMessage = useCallback(
    (
      roomId: string,
      msg: ChatMessage,
      myClientId: string,
      myNickname: string,
      activeView: { kind: "text" | "voice"; channelId: string },
      windowHidden: boolean,
      presenceStatus: PresenceStatus,
      settings: AppSettings
    ) => {
      if (!roomId || msg.clientId === myClientId) return;

      // Snapshot messages never reach this function; this also ignores replayed
      // events for the same message id within the current session.
      if (!markSeenMessage(seenSetRef.current, seenRef.current, `${roomId}:${msg.id}`, SEEN_MESSAGE_LIMIT)) {
        return;
      }

      const prefs = resolveNotificationPrefs(settings);
      const text = msg.text || "";
      const isBroadcast = isBroadcastMention(text);
      const isDm = isDmChannelId(msg.channelId);
      const isMention =
        isDm ||
        messageMentionsMember(text, myNickname, myClientId, msg.mentionIds) ||
        (isBroadcast && !prefs.suppressBroadcastMention);
      const muted = isChannelMuted(roomId, msg.channelId);
      const dnd = presenceStatus === "dnd";

      const isViewingChannel =
        activeView.kind === "text" &&
        activeView.channelId === msg.channelId &&
        !windowHidden;

      if (!isViewingChannel) {
        const delta = unreadDelta(muted, isMention);
        if (delta.total > 0 || delta.mention > 0) {
          setUnreadByRoom((prev) =>
            addUnreadDelta(prev, roomId, msg.channelId, delta.total, delta.mention)
          );
        }
      }

      if (!shouldNotifyForServer(settings, roomId, isMention)) return;

      if (shouldPlayMessageCue(prefs, { isMention, isViewing: isViewingChannel, muted, dnd })) {
        soundEngine.play(isMention ? "mention" : "message");
      }

      const focused =
        typeof document === "undefined" ? true : document.hasFocus();
      if (shouldRequestAttention(prefs, { windowHidden, focused, muted, dnd })) {
        setAttention(isMention ? UserAttentionType.Critical : UserAttentionType.Informational);
      }
    },
    []
  );

  const mentionCounts = useMemo(() => mentionCountsByRoom(unreadByRoom), [unreadByRoom]);

  return {
    unreadByRoom,
    mentionCountsByRoom: mentionCounts,
    clearChannel,
    clearRoom,
    recordIncomingMessage,
  };
}
