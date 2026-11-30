/** Pure unread-count state transitions shared by the tracker hook and node tests. */

export interface UnreadCount {
  total: number;
  mentions: number;
}

export type UnreadByChannel = Record<string, UnreadCount>;
export type UnreadByRoom = Record<string, UnreadByChannel>;

/** Adds one message to a room/channel bucket and returns the same object if unchanged. */
export function addUnread(
  prev: UnreadByRoom,
  roomId: string,
  channelId: string,
  isMention: boolean
): UnreadByRoom {
  return addUnreadDelta(prev, roomId, channelId, 1, isMention ? 1 : 0);
}

/**
 * Adds explicit deltas, so a muted channel can raise only the mention badge
 * (or nothing at all) without inventing a second counter shape.
 */
export function addUnreadDelta(
  prev: UnreadByRoom,
  roomId: string,
  channelId: string,
  totalDelta: number,
  mentionDelta: number
): UnreadByRoom {
  if (totalDelta <= 0 && mentionDelta <= 0) return prev;
  const room = prev[roomId] || {};
  const cur = room[channelId] || { total: 0, mentions: 0 };
  return {
    ...prev,
    [roomId]: {
      ...room,
      [channelId]: {
        total: cur.total + Math.max(0, totalDelta),
        mentions: cur.mentions + Math.max(0, mentionDelta),
      },
    },
  };
}

/** Clears one displayed channel without touching sibling channels or other servers. */
export function clearUnreadChannel(
  prev: UnreadByRoom,
  roomId: string,
  channelId: string
): UnreadByRoom {
  const room = prev[roomId];
  if (!room || !room[channelId]) return prev;
  const nextRoom = { ...room };
  delete nextRoom[channelId];
  const next = { ...prev };
  if (Object.keys(nextRoom).length === 0) delete next[roomId];
  else next[roomId] = nextRoom;
  return next;
}

/** Clears one server's counters (leaving or being removed from that server). */
export function clearUnreadRoom(prev: UnreadByRoom, roomId: string): UnreadByRoom {
  if (!prev[roomId]) return prev;
  const next = { ...prev };
  delete next[roomId];
  return next;
}

/** Mention total per server, used by the shared numeric badge on server icons. */
export function mentionCountsByRoom(prev: UnreadByRoom): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [roomId, channels] of Object.entries(prev)) {
    let mentions = 0;
    for (const entry of Object.values(channels)) mentions += entry.mentions;
    if (mentions > 0) counts[roomId] = mentions;
  }
  return counts;
}

/** Bounded replay guard: a message id is counted at most once per session. */
export function markSeenMessage(
  seen: Set<string>,
  order: string[],
  key: string,
  limit = 600
): boolean {
  if (seen.has(key)) return false;
  seen.add(key);
  order.push(key);
  if (order.length > limit) {
    const stale = order.shift();
    if (stale) seen.delete(stale);
  }
  return true;
}
