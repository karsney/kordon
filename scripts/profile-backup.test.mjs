import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
}

globalThis.localStorage = createMemoryStorage();

const { outputFiles } = await build({
  stdin: {
    contents: [
      'export * from "./src/lib/profileBackup.ts";',
      'export * from "./src/lib/storage.ts";',
      'export { getCurrentLocale } from "./src/i18n/runtime.ts";',
    ].join("\n"),
    resolveDir: rootDir,
  },
  bundle: true,
  format: "esm",
  write: false,
  logLevel: "silent",
  define: {
    "import.meta.env": "{}",
  },
});

const {
  PROFILE_BACKUP_FORMAT,
  PROFILE_BACKUP_VERSION,
  applyProfileBackup,
  buildProfileBackup,
  getCurrentLocale,
  loadActiveRoomId,
  loadPeerVolumes,
  loadProfile,
  loadSavedRooms,
  loadSettings,
  parseProfileBackup,
  resetLocalProfile,
  resolveClientSecretForServer,
  saveActiveRoomId,
  savePeerVolume,
  saveProfile,
  saveSavedRooms,
  saveSettings,
  DEFAULT_SETTINGS,
} = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

function resetStorage() {
  globalThis.localStorage.clear();
}

test("roundtrips profile, saved rooms, settings, and active locale cleanly", () => {
  resetStorage();
  const profile = {
    clientId: "client-123",
    clientSecret: "a".repeat(64),
    nickname: "Ada",
    avatarColor: "#b91c1c",
    avatarUrl: "data:image/webp;base64,AAAA",
    presenceStatus: "dnd",
  };
  const rooms = [
    {
      roomId: "room-1",
      name: "Kordon Ekip",
      inviteCode: "KRD-1234",
      serverUrl: "wss://example.invalid/ws",
      lastJoinedAt: 1700000000000,
    },
    {
      roomId: "room-2",
      name: "Oyun",
      inviteCode: "KRD-5678",
      lastJoinedAt: 1700000001000,
    },
  ];
  const settings = {
    ...DEFAULT_SETTINGS,
    serverUrl: "wss://example.invalid/ws",
    micMode: "ptt",
    vadThreshold: 42,
    soundVolume: 0.75,
    language: "tr",
    serverNotifications: { "room-1": { mode: "mentions" } },
  };

  saveProfile(profile);
  saveSavedRooms(rooms);
  saveSettings(settings);
  saveActiveRoomId("room-1");

  const built = buildProfileBackup();
  assert.ok(built, "Expected buildProfileBackup() to return a backup");
  assert.equal(built.format, PROFILE_BACKUP_FORMAT);
  assert.equal(built.version, PROFILE_BACKUP_VERSION);

  const serialized = JSON.stringify(built);
  resetStorage();
  saveProfile({ clientId: "old-id", nickname: "OldUser", avatarColor: "#23a55a" });
  saveSavedRooms([{ roomId: "old-room", name: "Old", inviteCode: "KRD-0000", lastJoinedAt: 1 }]);
  saveSettings({ ...DEFAULT_SETTINGS, language: "en" });
  saveActiveRoomId("old-room");

  const parsed = parseProfileBackup(serialized);
  assert.equal(parsed.ok, true);

  let synced = null;
  const applied = applyProfileBackup(parsed.backup, (state) => {
    synced = state;
  });

  assert.deepEqual(loadProfile(), profile);
  assert.deepEqual(loadSavedRooms(), rooms);
  assert.deepEqual(loadSettings(), settings);
  assert.equal(loadActiveRoomId(), "room-1");
  assert.equal(getCurrentLocale(), "tr");
  assert.deepEqual(synced, applied);
});

test("rejects malformed JSON and empty input without throwing", () => {
  assert.deepEqual(parseProfileBackup(""), { ok: false, error: "INVALID_JSON" });
  assert.deepEqual(parseProfileBackup("{broken"), { ok: false, error: "INVALID_JSON" });
});

test("rejects wrong format or non-object payload", () => {
  assert.deepEqual(parseProfileBackup("null"), { ok: false, error: "INVALID_FORMAT" });
  assert.deepEqual(parseProfileBackup("[]"), { ok: false, error: "INVALID_FORMAT" });
  assert.deepEqual(
    parseProfileBackup(JSON.stringify({ format: "other-app", version: 1 })),
    { ok: false, error: "INVALID_FORMAT" }
  );
});

test("rejects unsupported backup versions", () => {
  const base = {
    format: "kordon-profile",
    profile: { clientId: "c1", nickname: "Ada" },
    savedRooms: [],
    settings: {},
  };
  assert.deepEqual(
    parseProfileBackup(JSON.stringify({ ...base, version: 2 })),
    { ok: false, error: "UNSUPPORTED_VERSION" }
  );
  assert.deepEqual(
    parseProfileBackup(JSON.stringify({ ...base, version: "1" })),
    { ok: false, error: "UNSUPPORTED_VERSION" }
  );
});

test("rejects missing clientId, missing nickname, or invalid presenceStatus", () => {
  const wrap = (profile) =>
    JSON.stringify({
      format: "kordon-profile",
      version: 1,
      profile,
      savedRooms: [],
      settings: {},
    });

  assert.deepEqual(parseProfileBackup(wrap(null)), { ok: false, error: "INVALID_PROFILE" });
  assert.deepEqual(
    parseProfileBackup(wrap({ clientId: "   ", nickname: "Ada" })),
    { ok: false, error: "INVALID_PROFILE" }
  );
  assert.deepEqual(
    parseProfileBackup(wrap({ clientId: "c1", nickname: "" })),
    { ok: false, error: "INVALID_PROFILE" }
  );
  assert.deepEqual(
    parseProfileBackup(wrap({ clientId: "c1", nickname: "Ada", presenceStatus: "away" })),
    { ok: false, error: "INVALID_PROFILE" }
  );
});

test("rejects invalid savedRooms and invalid settings", () => {
  const validProfile = { clientId: "c1", nickname: "Ada" };
  assert.deepEqual(
    parseProfileBackup(
      JSON.stringify({
        format: "kordon-profile",
        version: 1,
        profile: validProfile,
        savedRooms: "not-an-array",
        settings: {},
      })
    ),
    { ok: false, error: "INVALID_SAVED_ROOMS" }
  );
  assert.deepEqual(
    parseProfileBackup(
      JSON.stringify({
        format: "kordon-profile",
        version: 1,
        profile: validProfile,
        savedRooms: [{ roomId: "r1", name: "Room" }],
        settings: {},
      })
    ),
    { ok: false, error: "INVALID_SAVED_ROOMS" }
  );
  assert.deepEqual(
    parseProfileBackup(
      JSON.stringify({
        format: "kordon-profile",
        version: 1,
        profile: validProfile,
        savedRooms: [],
        settings: null,
      })
    ),
    { ok: false, error: "INVALID_SETTINGS" }
  );
  assert.deepEqual(
    parseProfileBackup(
      JSON.stringify({
        format: "kordon-profile",
        version: 1,
        profile: validProfile,
        savedRooms: [],
        settings: { micMode: "invalid" },
      })
    ),
    { ok: false, error: "INVALID_SETTINGS" }
  );
});

test("normalizes unsupported language and clears activeRoomId when backup has no rooms", () => {
  resetStorage();
  saveActiveRoomId("stale-room");
  const parsed = parseProfileBackup(
    JSON.stringify({
      format: "kordon-profile",
      version: 1,
      profile: { clientId: "c2", nickname: "Deniz" },
      savedRooms: [],
      settings: { language: "zz-unknown", vadThreshold: 140 },
    })
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.backup.settings.language, "auto");
  assert.equal(parsed.backup.settings.vadThreshold, 100);

  const applied = applyProfileBackup(parsed.backup);
  assert.equal(applied.activeRoomId, null);
  assert.equal(loadActiveRoomId(), null);
});

test("v1.0.0 backups without clientSecret import cleanly and auto-generate a 64-hex clientSecret", () => {
  resetStorage();
  const v100Backup = JSON.stringify({
    format: "kordon-profile",
    version: 1,
    exportedAt: "2026-01-01T00:00:00.000Z",
    profile: {
      clientId: "legacy-client-1",
      nickname: "EskiKullanici",
      avatarColor: "#b91c1c",
    },
    savedRooms: [],
    settings: { language: "tr" },
  });

  const parsed = parseProfileBackup(v100Backup);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.backup.profile.clientSecret, undefined);

  const applied = applyProfileBackup(parsed.backup);
  assert.match(applied.profile.clientSecret, /^[0-9a-f]{64}$/);
  assert.equal(loadProfile()?.clientSecret, applied.profile.clientSecret);
});

test("v1.0.1 backups preserve clientSecret and reject non-string clientSecret", () => {
  resetStorage();
  const sampleValue = "fixture-backup-check-v101";
  const v101Backup = JSON.stringify({
    format: "kordon-profile",
    version: 1,
    exportedAt: "2026-12-01T00:00:00.000Z",
    profile: {
      clientId: "client-v101",
      clientSecret: sampleValue,
      nickname: "YeniKullanici",
      avatarColor: "#23a55a",
    },
    savedRooms: [],
    settings: { language: "en" },
  });

  const parsed = parseProfileBackup(v101Backup);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.backup.profile.clientSecret, sampleValue);

  const applied = applyProfileBackup(parsed.backup);
  assert.equal(applied.profile.clientSecret, sampleValue);
  assert.equal(loadProfile()?.clientSecret, sampleValue);

  const invalidSecretBackup = JSON.stringify({
    format: "kordon-profile",
    version: 1,
    profile: {
      clientId: "client-bad",
      clientSecret: 12345,
      nickname: "Ada",
    },
    savedRooms: [],
    settings: {},
  });
  assert.deepEqual(parseProfileBackup(invalidSecretBackup), {
    ok: false,
    error: "INVALID_PROFILE",
  });
});

test("loadProfile auto-generates and persists clientSecret for v1.0.0 stored profiles", () => {
  resetStorage();
  globalThis.localStorage.setItem(
    "kordon.profile.v2",
    JSON.stringify({
      clientId: "stored-v100",
      nickname: "KordonUser",
      avatarColor: "#b91c1c",
    })
  );

  const loaded = loadProfile();
  assert.ok(loaded);
  assert.match(loaded.clientSecret, /^[0-9a-f]{64}$/);
  const reloaded = loadProfile();
  assert.equal(reloaded?.clientSecret, loaded.clientSecret);
});

test("resetLocalProfile clears profile and saved rooms while keeping settings", () => {
  resetStorage();
  saveProfile({
    clientId: "reset-id",
    clientSecret: "b".repeat(64),
    nickname: "Ada",
    avatarColor: "#b91c1c",
  });
  saveSavedRooms([
    {
      roomId: "room-reset",
      name: "Room",
      inviteCode: "KRD-1111",
      serverUrl: "wss://server-a.invalid/ws",
      lastJoinedAt: 1,
    },
  ]);
  saveActiveRoomId("room-reset");
  savePeerVolume("peer-1", 125);
  saveSettings({ ...DEFAULT_SETTINGS, language: "tr" });

  resetLocalProfile();

  assert.equal(loadProfile(), null);
  assert.deepEqual(loadSavedRooms(), []);
  assert.equal(loadActiveRoomId(), null);
  assert.deepEqual(loadPeerVolumes(), {});
  assert.equal(loadSettings().language, "tr");
});

test("resolveClientSecretForServer preserves saved-host secret and isolates distinct hosts", () => {
  resetStorage();
  const baseSecret = "c".repeat(64);
  const initialProfile = {
    clientId: "cid-1",
    clientSecret: baseSecret,
    nickname: "Ada",
    avatarColor: "#b91c1c",
  };
  const savedRooms = [
    {
      roomId: "room-1",
      name: "Karam",
      inviteCode: "KRD-1001",
      serverUrl: "wss://karam.example.invalid/ws",
      lastJoinedAt: 1,
    },
  ];
  saveProfile(initialProfile);
  saveSavedRooms(savedRooms);

  const sameHost = resolveClientSecretForServer(
    initialProfile,
    "https://karam.example.invalid",
    savedRooms
  );
  assert.equal(sameHost.changed, true);
  assert.equal(sameHost.clientSecret, baseSecret);
  assert.equal(sameHost.profile.serverSecrets?.["karam.example.invalid"], baseSecret);

  const secondCall = resolveClientSecretForServer(
    sameHost.profile,
    "wss://karam.example.invalid/ws",
    savedRooms
  );
  assert.equal(secondCall.changed, false);
  assert.equal(secondCall.clientSecret, baseSecret);

  const newHost = resolveClientSecretForServer(
    sameHost.profile,
    "wss://friend.example.invalid/ws",
    savedRooms
  );
  assert.equal(newHost.changed, true);
  assert.match(newHost.clientSecret, /^[0-9a-f]{64}$/);
  assert.notEqual(newHost.clientSecret, baseSecret);
  assert.equal(newHost.profile.serverSecrets?.["karam.example.invalid"], baseSecret);
  assert.equal(newHost.profile.serverSecrets?.["friend.example.invalid"], newHost.clientSecret);
  assert.deepEqual(loadProfile()?.serverSecrets, newHost.profile.serverSecrets);
});

test("serverSecrets roundtrips cleanly in .kordon backups and rejects invalid entries", () => {
  resetStorage();
  const profile = {
    clientId: "cid-secrets",
    clientSecret: "d".repeat(64),
    serverSecrets: {
      "alpha.example.invalid": "e".repeat(64),
      "beta.example.invalid": "f".repeat(64),
    },
    nickname: "Ada",
    avatarColor: "#23a55a",
  };
  saveProfile(profile);
  saveSavedRooms([]);
  saveSettings({ ...DEFAULT_SETTINGS, language: "en" });

  const built = buildProfileBackup();
  assert.ok(built);
  const serialized = JSON.stringify(built);
  resetStorage();

  const parsed = parseProfileBackup(serialized);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.backup.profile.serverSecrets, profile.serverSecrets);

  const applied = applyProfileBackup(parsed.backup);
  assert.deepEqual(applied.profile.serverSecrets, profile.serverSecrets);
  assert.deepEqual(loadProfile()?.serverSecrets, profile.serverSecrets);

  const invalid = JSON.stringify({
    format: "kordon-profile",
    version: 1,
    profile: {
      clientId: "cid-bad",
      nickname: "Ada",
      serverSecrets: { "alpha.example.invalid": 123 },
    },
    savedRooms: [],
    settings: {},
  });
  assert.deepEqual(parseProfileBackup(invalid), {
    ok: false,
    error: "INVALID_PROFILE",
  });
});
