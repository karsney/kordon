import { APP_CONFIG } from "../config/appConfig";
import { isSupportedLocale } from "../i18n/registry";
import type {
  AppSettings,
  SavedRoomRef,
  StreamConfig,
  UserProfile,
} from "../types/protocol";
import { normalizeServerUrl } from "./inviteCode";

const KEYS = APP_CONFIG.storageKeys;

export const AVATAR_COLORS = APP_CONFIG.avatars.colors;

export const DEFAULT_SETTINGS: AppSettings = {
  serverUrl: APP_CONFIG.server.defaultUrl,
  ...APP_CONFIG.defaultSettings,
};

export const DEFAULT_STREAM_CONFIG: StreamConfig = APP_CONFIG.stream.defaultConfig;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadProfile(): UserProfile | null {
  const v2 = readJson<UserProfile | null>(KEYS.PROFILE, null);
  if (v2) {
    if (v2.clientId && !v2.clientSecret?.trim()) {
      const upgraded: UserProfile = { ...v2, clientSecret: createClientSecret() };
      writeJson(KEYS.PROFILE, upgraded);
      return upgraded;
    }
    return v2;
  }
  const v1 = readJson<{ clientId: string; nickname: string } | null>(
    KEYS.LEGACY_PROFILE,
    null
  );
  if (v1) {
    const upgraded: UserProfile = {
      ...v1,
      avatarColor: AVATAR_COLORS[0],
      clientSecret: createClientSecret(),
    };
    writeJson(KEYS.PROFILE, upgraded);
    return upgraded;
  }
  return null;
}

export function saveProfile(profile: UserProfile): void {
  const normalized: UserProfile =
    profile.clientId && !profile.clientSecret?.trim()
      ? { ...profile, clientSecret: createClientSecret() }
      : profile;
  writeJson(KEYS.PROFILE, normalized);
}

/** Clears local identity and server state while keeping app/audio preferences. */
export function resetLocalProfile(): void {
  for (const key of [
    KEYS.PROFILE,
    KEYS.LEGACY_PROFILE,
    KEYS.ROOMS,
    KEYS.ACTIVE_ROOM,
    KEYS.MUTED_CHANNELS,
    KEYS.PEER_VOLUMES,
  ]) {
    localStorage.removeItem(key);
  }
}

export function serverOriginKey(serverUrl: string): string {
  const normalized = normalizeServerUrl(serverUrl);
  if (!normalized) return "";
  try {
    return new URL(normalized).host.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Returns an isolated `clientSecret` scoped to `serverUrl`'s host.
 * Existing saved rooms on the same host inherit `profile.clientSecret` once so
 * upgrades do not invalidate prior sessions.
 */
export function resolveClientSecretForServer(
  profile: UserProfile,
  serverUrl: string,
  savedRooms: SavedRoomRef[] = loadSavedRooms()
): { profile: UserProfile; clientSecret: string; changed: boolean } {
  const serverKey = serverOriginKey(serverUrl);
  const existingBaseSecret = profile.clientSecret?.trim() || "";
  if (!serverKey) {
    return {
      profile,
      clientSecret: existingBaseSecret || createClientSecret(),
      changed: false,
    };
  }
  const existingScoped = profile.serverSecrets?.[serverKey]?.trim();
  if (existingScoped) {
    return { profile, clientSecret: existingScoped, changed: false };
  }
  const hasSavedRoomOnHost = savedRooms.some(
    (r) => Boolean(r.serverUrl) && serverOriginKey(r.serverUrl || "") === serverKey
  );
  const secret =
    hasSavedRoomOnHost && existingBaseSecret
      ? existingBaseSecret
      : createClientSecret();
  const nextProfile: UserProfile = {
    ...profile,
    clientSecret: existingBaseSecret || createClientSecret(),
    serverSecrets: {
      ...profile.serverSecrets,
      [serverKey]: secret,
    },
  };
  saveProfile(nextProfile);
  return { profile: nextProfile, clientSecret: secret, changed: true };
}

export function createClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `krd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createClientSecret(): string {
  const bytes = new Uint8Array(32);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function loadSavedRooms(): SavedRoomRef[] {
  return readJson<SavedRoomRef[]>(KEYS.ROOMS, []);
}

export function saveSavedRooms(rooms: SavedRoomRef[]): void {
  writeJson(KEYS.ROOMS, rooms);
}

export function upsertSavedRoom(room: SavedRoomRef): SavedRoomRef[] {
  const rooms = loadSavedRooms();
  const index = rooms.findIndex((saved) => saved.roomId === room.roomId);
  if (index === -1) rooms.push(room);
  else rooms[index] = room;
  writeJson(KEYS.ROOMS, rooms);
  return rooms;
}

export function moveSavedRoom(
  roomId: string,
  targetId: string,
  side: "before" | "after",
): SavedRoomRef[] {
  const rooms = loadSavedRooms();
  const from = rooms.findIndex((room) => room.roomId === roomId);
  const target = rooms.findIndex((room) => room.roomId === targetId);
  if (from === -1 || target === -1 || from === target) return rooms;
  const to = target + (side === "after" ? 1 : 0) - (from < target ? 1 : 0);
  if (from === to) return rooms;
  rooms.splice(to, 0, ...rooms.splice(from, 1));
  writeJson(KEYS.ROOMS, rooms);
  return rooms;
}

export function removeSavedRoom(roomId: string): SavedRoomRef[] {
  const next = loadSavedRooms().filter((r) => r.roomId !== roomId);
  writeJson(KEYS.ROOMS, next);
  return next;
}

export function loadActiveRoomId(): string | null {
  return localStorage.getItem(KEYS.ACTIVE_ROOM);
}

export function saveActiveRoomId(roomId: string | null): void {
  if (!roomId) {
    localStorage.removeItem(KEYS.ACTIVE_ROOM);
  } else {
    localStorage.setItem(KEYS.ACTIVE_ROOM, roomId);
  }
}

export function loadSettings(): AppSettings {
  const saved = readJson<Partial<AppSettings>>(KEYS.SETTINGS, {});
  const merged = { ...DEFAULT_SETTINGS, ...saved };
  if (merged.language !== "auto" && !isSupportedLocale(merged.language)) {
    merged.language = "auto";
  }
  if (!merged.serverUrl && APP_CONFIG.server.defaultUrl) {
    merged.serverUrl = APP_CONFIG.server.defaultUrl;
  } else if (
    merged.serverUrl &&
    APP_CONFIG.server.legacyLocalHosts.some((host) =>
      merged.serverUrl.includes(host)
    )
  ) {
    merged.serverUrl = APP_CONFIG.server.defaultUrl;
  }
  return merged;
}

export function saveSettings(settings: AppSettings): void {
  writeJson(KEYS.SETTINGS, settings);
}

export function loadPeerVolumes(): Record<string, number> {
  return readJson<Record<string, number>>(KEYS.PEER_VOLUMES, {});
}

export function savePeerVolume(peerId: string, volumePct: number): Record<string, number> {
  const map = loadPeerVolumes();
  map[peerId] = Math.max(
    APP_CONFIG.audio.minPeerVolumePct,
    Math.min(APP_CONFIG.audio.maxPeerVolumePct, Math.round(volumePct))
  );
  writeJson(KEYS.PEER_VOLUMES, map);
  return map;
}

export function loadStreamConfig(): StreamConfig {
  const saved = readJson<Partial<StreamConfig>>(KEYS.STREAM_CONFIG, {});
  return { ...DEFAULT_STREAM_CONFIG, ...saved };
}

export function saveStreamConfig(config: StreamConfig): void {
  writeJson(KEYS.STREAM_CONFIG, config);
}

export function loadStreamVolume(): number {
  const v = readJson<number>(KEYS.STREAM_VOLUME, 80);
  return Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 80;
}

export function saveStreamVolume(volumePct: number): void {
  writeJson(KEYS.STREAM_VOLUME, Math.max(0, Math.min(100, Math.round(volumePct))));
}

export interface LayoutWidths {
  channelWidth: number;
  memberWidth: number;
  voiceChatWidth: number;
}

const DEFAULT_LAYOUT: LayoutWidths = {
  channelWidth: 256,
  memberWidth: 236,
  voiceChatWidth: 350,
};

export function loadLayoutWidths(): LayoutWidths {
  const saved = readJson<Partial<LayoutWidths>>(KEYS.LAYOUT, {});
  return {
    channelWidth: Math.max(200, Math.min(340, saved.channelWidth ?? DEFAULT_LAYOUT.channelWidth)),
    memberWidth: Math.max(190, Math.min(320, saved.memberWidth ?? DEFAULT_LAYOUT.memberWidth)),
    voiceChatWidth: Math.max(260, Math.min(420, saved.voiceChatWidth ?? DEFAULT_LAYOUT.voiceChatWidth)),
  };
}

export function saveLayoutWidths(widths: LayoutWidths): void {
  writeJson(KEYS.LAYOUT, widths);
}
