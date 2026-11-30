import { APP_CONFIG } from "../config/appConfig";
import {
  isMutedIn,
  toggleMutedChannel,
  type ChannelMuteMap,
} from "./notificationPolicy";

const STORAGE_KEY = APP_CONFIG.storageKeys.MUTED_CHANNELS;

/**
 * Muted channels are a client-side preference per room. A small in-memory cache
 * keeps the message path cheap; the UI hook and the unread tracker share it so a
 * toggle takes effect immediately without re-reading storage per message.
 */
let cache: ChannelMuteMap | null = null;

function read(): ChannelMuteMap {
  if (cache) return cache;
  if (typeof localStorage === "undefined") {
    cache = {};
    return cache;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    cache =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as ChannelMuteMap)
        : {};
  } catch {
    cache = {};
  }
  return cache;
}

function write(map: ChannelMuteMap): void {
  cache = map;
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors; the in-memory cache still applies.
  }
}

export function loadMutedChannels(): ChannelMuteMap {
  return read();
}

export function isChannelMuted(roomId: string, channelId: string): boolean {
  return isMutedIn(read(), roomId, channelId);
}

/** Toggles one channel and returns the new map for React state. */
export function setChannelMuted(roomId: string, channelId: string): ChannelMuteMap {
  const next = toggleMutedChannel(read(), roomId, channelId);
  write(next);
  return next;
}
