import { isSupportedLocale } from "../i18n/registry";
import { resolveLocale, setActiveLocale } from "../i18n/runtime";
import type {
  AppSettings,
  HotkeyBinding,
  PresenceStatus,
  SavedRoomRef,
  ServerNotificationPreference,
  UserProfile,
} from "../types/protocol";
import {
  AVATAR_COLORS,
  DEFAULT_SETTINGS,
  createClientSecret,
  loadProfile,
  loadSavedRooms,
  loadSettings,
  saveActiveRoomId,
  saveProfile,
  saveSavedRooms,
  saveSettings,
} from "./storage";

export const PROFILE_BACKUP_FORMAT = "kordon-profile" as const;
export const PROFILE_BACKUP_VERSION = 1 as const;
export const PROFILE_BACKUP_FILENAME = "kordon-profile.kordon";

export interface ProfileBackup {
  format: typeof PROFILE_BACKUP_FORMAT;
  version: typeof PROFILE_BACKUP_VERSION;
  exportedAt: string;
  profile: UserProfile;
  savedRooms: SavedRoomRef[];
  settings: AppSettings;
}

export type ProfileBackupErrorCode =
  | "INVALID_JSON"
  | "INVALID_FORMAT"
  | "UNSUPPORTED_VERSION"
  | "INVALID_PROFILE"
  | "INVALID_SAVED_ROOMS"
  | "INVALID_SETTINGS";

export type ParseProfileBackupResult =
  | { ok: true; backup: ProfileBackup }
  | { ok: false; error: ProfileBackupErrorCode };

export interface AppliedProfileBackup {
  profile: UserProfile;
  savedRooms: SavedRoomRef[];
  settings: AppSettings;
  activeRoomId: string | null;
}

const VALID_PRESENCE = new Set<PresenceStatus>(["online", "idle", "dnd", "invisible"]);
const VALID_NOTIF_MODES = new Set(["all", "mentions", "off"]);

const BOOLEAN_SETTING_KEYS = [
  "autoVadSensitivity",
  "noiseSuppression",
  "echoCancellation",
  "autoGainControl",
  "soundEffects",
  "muteNormalMessageSounds",
  "desktopAttention",
  "showUnreadBadges",
  "mentionSound",
  "peerPresenceSound",
  "streamSound",
  "viewerSound",
  "suppressBroadcastMention",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function isHotkeyOrNull(value: unknown): value is HotkeyBinding | null | undefined {
  if (value === undefined || value === null) return true;
  return (
    isRecord(value) &&
    typeof value.vk === "number" &&
    Number.isFinite(value.vk) &&
    typeof value.name === "string"
  );
}

function validateServerNotifications(
  value: unknown
): Record<string, ServerNotificationPreference> | null {
  if (!isRecord(value)) return null;
  const out: Record<string, ServerNotificationPreference> = {};
  for (const [roomId, pref] of Object.entries(value)) {
    if (!isRecord(pref)) return null;
    if (pref.muted !== undefined && typeof pref.muted !== "boolean") return null;
    if (pref.mode !== undefined && (typeof pref.mode !== "string" || !VALID_NOTIF_MODES.has(pref.mode))) {
      return null;
    }
    out[roomId] = {
      ...(pref.muted !== undefined ? { muted: pref.muted } : {}),
      ...(pref.mode !== undefined ? { mode: pref.mode as ServerNotificationPreference["mode"] } : {}),
    };
  }
  return out;
}

function normalizeSettings(raw: Partial<AppSettings>): AppSettings {
  const merged: AppSettings = { ...DEFAULT_SETTINGS, ...raw };
  if (merged.language !== "auto" && !isSupportedLocale(merged.language)) {
    merged.language = "auto";
  }
  merged.vadThreshold = Math.max(0, Math.min(100, Math.round(merged.vadThreshold)));
  merged.soundVolume = Math.max(0, Math.min(1, merged.soundVolume));
  return merged;
}

/** Builds a portable profile backup object from persisted local storage state. */
export function buildProfileBackup(): ProfileBackup | null {
  const profile = loadProfile();
  if (!profile) return null;
  return {
    format: PROFILE_BACKUP_FORMAT,
    version: PROFILE_BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    profile,
    savedRooms: loadSavedRooms(),
    settings: loadSettings(),
  };
}

/** Downloads the current profile, saved servers, and settings as a `.kordon` file. */
export function exportProfileBackup(): boolean {
  const backup = buildProfileBackup();
  if (!backup || typeof document === "undefined" || typeof Blob === "undefined") {
    return false;
  }
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = PROFILE_BACKUP_FILENAME;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}

function validateServerSecrets(
  value: unknown
): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const out: Record<string, string> = {};
  for (const [host, secret] of Object.entries(value)) {
    if (!host.trim() || !isNonEmptyString(secret)) return null;
    out[host.trim()] = secret.trim();
  }
  return out;
}

function parseProfile(raw: unknown): UserProfile | null {
  if (!isRecord(raw)) return null;
  if (!isNonEmptyString(raw.clientId) || !isNonEmptyString(raw.nickname)) return null;
  if (
    !isOptionalString(raw.clientSecret) ||
    !isOptionalString(raw.avatarColor) ||
    !isOptionalString(raw.avatarUrl)
  ) {
    return null;
  }
  if (
    raw.presenceStatus !== undefined &&
    (typeof raw.presenceStatus !== "string" || !VALID_PRESENCE.has(raw.presenceStatus as PresenceStatus))
  ) {
    return null;
  }
  let serverSecrets: Record<string, string> | undefined;
  if (raw.serverSecrets !== undefined) {
    const validated = validateServerSecrets(raw.serverSecrets);
    if (!validated) return null;
    serverSecrets = validated;
  }
  const clientSecret = raw.clientSecret?.trim() ? raw.clientSecret.trim() : undefined;
  const avatarColor = raw.avatarColor?.trim() || AVATAR_COLORS[0];
  const avatarUrl = raw.avatarUrl?.trim() ? raw.avatarUrl : undefined;
  return {
    clientId: raw.clientId.trim(),
    ...(clientSecret ? { clientSecret } : {}),
    ...(serverSecrets ? { serverSecrets } : {}),
    nickname: raw.nickname.trim(),
    avatarColor,
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(raw.presenceStatus ? { presenceStatus: raw.presenceStatus as PresenceStatus } : {}),
  };
}

function parseSavedRooms(raw: unknown): SavedRoomRef[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const rooms: SavedRoomRef[] = [];
  for (const item of raw) {
    if (!isRecord(item)) return null;
    if (!isNonEmptyString(item.roomId) || !isNonEmptyString(item.name) || !isNonEmptyString(item.inviteCode)) {
      return null;
    }
    if (!isOptionalString(item.serverUrl) || !isOptionalString(item.iconUrl)) return null;
    if (
      item.lastJoinedAt !== undefined &&
      (typeof item.lastJoinedAt !== "number" || !Number.isFinite(item.lastJoinedAt))
    ) {
      return null;
    }
    const roomId = item.roomId.trim();
    if (seen.has(roomId)) continue;
    seen.add(roomId);
    rooms.push({
      roomId,
      name: item.name.trim(),
      inviteCode: item.inviteCode.trim(),
      ...(item.serverUrl?.trim() ? { serverUrl: item.serverUrl.trim() } : {}),
      ...(item.iconUrl?.trim() ? { iconUrl: item.iconUrl.trim() } : {}),
      lastJoinedAt: item.lastJoinedAt ?? Date.now(),
    });
  }
  return rooms;
}

function parseSettings(raw: unknown): AppSettings | null {
  if (!isRecord(raw)) return null;
  if (!isOptionalString(raw.serverUrl) || !isOptionalString(raw.micDeviceId) || !isOptionalString(raw.outputDeviceId)) {
    return null;
  }
  if (raw.micMode !== undefined && raw.micMode !== "vad" && raw.micMode !== "ptt") return null;
  if (raw.vadThreshold !== undefined && (typeof raw.vadThreshold !== "number" || !Number.isFinite(raw.vadThreshold))) {
    return null;
  }
  if (raw.soundVolume !== undefined && (typeof raw.soundVolume !== "number" || !Number.isFinite(raw.soundVolume))) {
    return null;
  }
  if (raw.language !== undefined && typeof raw.language !== "string") return null;
  if (!isHotkeyOrNull(raw.pttHotkey) || !isHotkeyOrNull(raw.muteHotkey) || !isHotkeyOrNull(raw.deafenHotkey)) {
    return null;
  }
  for (const key of BOOLEAN_SETTING_KEYS) {
    if (raw[key] !== undefined && typeof raw[key] !== "boolean") return null;
  }
  let serverNotifications: Record<string, ServerNotificationPreference> | undefined;
  if (raw.serverNotifications !== undefined) {
    const validated = validateServerNotifications(raw.serverNotifications);
    if (!validated) return null;
    serverNotifications = validated;
  }
  return normalizeSettings({
    ...(raw as Partial<AppSettings>),
    ...(serverNotifications ? { serverNotifications } : {}),
  });
}

/** Validates and normalizes a raw `.kordon` profile backup string without throwing. */
export function parseProfileBackup(rawText: string): ParseProfileBackupResult {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return { ok: false, error: "INVALID_JSON" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "INVALID_JSON" };
  }
  if (!isRecord(parsed) || parsed.format !== PROFILE_BACKUP_FORMAT) {
    return { ok: false, error: "INVALID_FORMAT" };
  }
  if (typeof parsed.version !== "number" || parsed.version !== PROFILE_BACKUP_VERSION) {
    return { ok: false, error: "UNSUPPORTED_VERSION" };
  }
  const profile = parseProfile(parsed.profile);
  if (!profile) return { ok: false, error: "INVALID_PROFILE" };

  const savedRooms = parseSavedRooms(parsed.savedRooms);
  if (!savedRooms) return { ok: false, error: "INVALID_SAVED_ROOMS" };

  const settings = parseSettings(parsed.settings);
  if (!settings) return { ok: false, error: "INVALID_SETTINGS" };

  const exportedAt = isNonEmptyString(parsed.exportedAt)
    ? parsed.exportedAt
    : new Date().toISOString();

  return {
    ok: true,
    backup: {
      format: PROFILE_BACKUP_FORMAT,
      version: PROFILE_BACKUP_VERSION,
      exportedAt,
      profile,
      savedRooms,
      settings,
    },
  };
}

/** Persists a validated backup to storage and updates active locale state. */
export function applyProfileBackup(
  backup: ProfileBackup,
  onSync?: (applied: AppliedProfileBackup) => void
): AppliedProfileBackup {
  const settings = normalizeSettings(backup.settings);
  const activeRoomId = backup.savedRooms[0]?.roomId ?? null;
  const profile: UserProfile = backup.profile.clientSecret?.trim()
    ? backup.profile
    : { ...backup.profile, clientSecret: createClientSecret() };
  saveProfile(profile);
  saveSavedRooms(backup.savedRooms);
  saveSettings(settings);
  saveActiveRoomId(activeRoomId);

  const locale = resolveLocale(settings.language ?? "auto");
  setActiveLocale(locale);
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }

  const applied: AppliedProfileBackup = {
    profile,
    savedRooms: backup.savedRooms,
    settings,
    activeRoomId,
  };
  onSync?.(applied);
  return applied;
}
