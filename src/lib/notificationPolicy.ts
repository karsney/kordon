import type { AppSettings, ServerNotificationPreference } from "../types/protocol";

/**
 * Notification preferences resolved from persisted settings. Every field is
 * explicit so callers never have to re-derive defaults, and the same resolution
 * is used by the UI, the unread tracker and the node tests.
 */
export interface NotificationPrefs {
  desktopAttention: boolean;
  showUnreadBadges: boolean;
  messageSound: boolean;
  mentionSound: boolean;
  peerPresenceSound: boolean;
  streamSound: boolean;
  viewerSound: boolean;
  suppressBroadcastMention: boolean;
}

export const NOTIFICATION_DEFAULTS: NotificationPrefs = {
  desktopAttention: true,
  showUnreadBadges: true,
  messageSound: true,
  mentionSound: true,
  peerPresenceSound: true,
  streamSound: true,
  viewerSound: false,
  suppressBroadcastMention: false,
};

/** Settings are optional/backward compatible, so missing keys fall back to defaults. */
export function resolveNotificationPrefs(
  settings: Partial<AppSettings> | null | undefined
): NotificationPrefs {
  const s = settings ?? {};
  return {
    desktopAttention: s.desktopAttention ?? NOTIFICATION_DEFAULTS.desktopAttention,
    showUnreadBadges: s.showUnreadBadges ?? NOTIFICATION_DEFAULTS.showUnreadBadges,
    messageSound: !s.muteNormalMessageSounds,
    mentionSound: s.mentionSound ?? NOTIFICATION_DEFAULTS.mentionSound,
    peerPresenceSound: s.peerPresenceSound ?? NOTIFICATION_DEFAULTS.peerPresenceSound,
    streamSound: s.streamSound ?? NOTIFICATION_DEFAULTS.streamSound,
    viewerSound: s.viewerSound ?? NOTIFICATION_DEFAULTS.viewerSound,
    suppressBroadcastMention:
      s.suppressBroadcastMention ?? NOTIFICATION_DEFAULTS.suppressBroadcastMention,
  };
}

export function serverNotificationMode(preference?: ServerNotificationPreference) {
  return preference?.muted ? "off" : preference?.mode ?? "all";
}

export function shouldNotifyForServer(
  settings: Partial<AppSettings>,
  roomId: string,
  isMention: boolean
): boolean {
  const mode = serverNotificationMode(settings.serverNotifications?.[roomId]);
  return mode === "all" || (mode === "mentions" && isMention);
}

/**
 * How a message affects the unread counters. A muted channel stays silent and
 * keeps its normal count at zero, but a personal/@all mention still raises the
 * mention badge so a direct call is never lost.
 */
export function unreadDelta(
  muted: boolean,
  isMention: boolean
): { total: number; mention: number } {
  if (!muted) return { total: 1, mention: isMention ? 1 : 0 };
  return { total: 0, mention: isMention ? 1 : 0 };
}

/** Message/mention cue decision, including "already reading that channel". */
export function shouldPlayMessageCue(
  prefs: NotificationPrefs,
  opts: { isMention: boolean; isViewing: boolean; muted: boolean; dnd: boolean }
): boolean {
  if (opts.dnd || opts.muted) return false;
  if (opts.isViewing && !opts.isMention) return false;
  return opts.isMention ? prefs.mentionSound : prefs.messageSound;
}

/** Taskbar attention is a delivery channel of its own and respects its own switch. */
export function shouldRequestAttention(
  prefs: NotificationPrefs,
  opts: { windowHidden: boolean; focused: boolean; muted: boolean; dnd: boolean }
): boolean {
  if (!prefs.desktopAttention || opts.dnd || opts.muted) return false;
  return opts.windowHidden || !opts.focused;
}

export type ChannelMuteMap = Record<string, string[]>;

/** Adds or removes one channel from a room's muted list, returning a new map. */
export function toggleMutedChannel(
  map: ChannelMuteMap,
  roomId: string,
  channelId: string
): ChannelMuteMap {
  const current = map[roomId] ?? [];
  const next = current.includes(channelId)
    ? current.filter((id) => id !== channelId)
    : [...current, channelId];
  const out: ChannelMuteMap = { ...map };
  if (next.length === 0) delete out[roomId];
  else out[roomId] = next;
  return out;
}

export function isMutedIn(
  map: ChannelMuteMap,
  roomId: string,
  channelId: string
): boolean {
  return Boolean(map[roomId]?.includes(channelId));
}
