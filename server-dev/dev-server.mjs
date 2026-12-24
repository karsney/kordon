import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeMediaToken,
  consumeUploadQuota,
  normalizeClientSecret,
  sha256Hex,
  verifyClientSecret,
  verifyRoomMediaAuth,
} from "../server-worker/shared/auth.js";
import { pinMatches, resolveNewPin } from "../server-worker/shared/pin.js";
import { bindChatMentions } from "../server-worker/shared/chatIdentities.js";
import {
  PIN_ERROR_CODES,
  createPinLimitState,
  evaluateDualPinAttempt,
  pinAttemptErrorPayload,
  pinRateLimitedMessage,
} from "../server-worker/shared/pinRateLimit.js";
import {
  canAccessChannel,
  canModeratePeer,
  canPeerSignal,
  canRestoreVoiceChannel,
  canSeeChannel,
  roleOf,
  roleRank,
} from "../server-worker/shared/roomPolicy.js";
import { memberReconnectGraceMs } from "../server-worker/shared/membershipGrace.js";
import {
  isDmChannelId,
  isDmParticipant,
  otherDmParticipant,
  pruneRoomMessages,
} from "../server-worker/shared/dmChannel.js";
import {
  KICKED_RECONNECT_CODE,
  KICKED_RECONNECT_MESSAGE,
  isKickedReconnectBlocked,
  shouldMarkStreamPending,
} from "../server-worker/shared/sessionResume.js";
import {
  MAX_MUSIC_QUEUE,
  applySavedPlaylistAction,
  applyVoiceMusicAction,
  parseYouTubePlaylistHtml,
  parseYouTubePlaylistXml,
  parseYouTubeRadioHtml,
  parseYouTubeRadioJson,
} from "../server-worker/shared/voiceMusic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_FILE = path.join(__dirname, ".data.json");

function projectChannelsFor(room, clientId) {
  const role = roleOf(room, clientId);
  return room.channels
    .filter((ch) => canSeeChannel(role, ch.minRole))
    .map(({ pin, unlockedBy, ...rest }) => ({
      ...rest,
      hasPin: Boolean(pin),
      unlocked: !pin || room.ownerId === clientId || Boolean(unlockedBy?.includes(clientId)),
    }));
}

function syncVoiceTimers(room, roomMap) {
  const active = roomMap ? Array.from(roomMap.values()) : [];
  let changed = false;
  const now = Date.now();
  for (const ch of room.channels) {
    if (ch.kind !== "voice") continue;
    const occupied = active.some((p) => p.channelId === ch.id);
    if (occupied && !ch.voiceStartedAt) {
      ch.voiceStartedAt = now;
      changed = true;
    } else if (!occupied && ch.voiceStartedAt) {
      ch.voiceStartedAt = null;
      changed = true;
    }
  }
  return changed;
}

function defaultChannels(locale) {
  const isTurkish =
    typeof locale !== "string" || !locale.trim() || locale.toLowerCase().startsWith("tr");
  return [
    { id: "txt-genel", name: isTurkish ? "genel" : "general", kind: "text", order: 0 },
    { id: "vc-genel", name: isTurkish ? "Genel" : "General", kind: "voice", order: 1 },
  ];
}

function normalizeRoom(room) {
  let changed = false;
  const channels = (room.channels || []).map((ch, idx) => {
    if (ch.kind !== "text" && ch.kind !== "voice") {
      changed = true;
      return { ...ch, kind: "voice", order: ch.order ?? idx };
    }
    return ch;
  });
  if (!channels.some((c) => c.kind === "text")) {
    changed = true;
    channels.unshift({ id: "txt-genel", name: "genel", kind: "text", order: 0 });
  }
  const firstTextId = channels.find((c) => c.kind === "text")?.id || "txt-genel";
  const messages = (room.messages || []).map((m) => {
    if (!m.channelId) {
      changed = true;
      return { ...m, channelId: firstTextId };
    }
    return m;
  });
  return changed ? { ...room, channels, messages } : room;
}

const INVITE_CODE_PATTERN = /^[A-Z0-9]{3}-[A-Z0-9]{4}$/;
const INVITE_ALLOCATION_ATTEMPTS = 10;

function sanitizePresence(raw) {
  if (raw === "online" || raw === "idle" || raw === "dnd" || raw === "invisible") {
    return raw;
  }
  return "online";
}

function sanitizeAvatarUrl(raw) {
  if (typeof raw !== "string") return undefined;
  if (raw.startsWith("data:image/webp;base64,") && raw.length <= 48_000) {
    return raw;
  }
  return undefined;
}

function generateInviteCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(4);
  let code = "KRD-";
  for (let i = 0; i < 4; i += 1) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

function encodeWsFrame(text) {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buffer) {
  const messages = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const opcode = firstByte & 0x0f;
    const masked = (secondByte & 0x80) !== 0;
    let payloadLen = secondByte & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(cursor));
      cursor += 8;
    }

    const maskSize = masked ? 4 : 0;
    if (cursor + maskSize + payloadLen > buffer.length) break;

    let maskKey = null;
    if (masked) {
      maskKey = buffer.subarray(cursor, cursor + 4);
      cursor += 4;
    }

    const payload = Buffer.from(buffer.subarray(cursor, cursor + payloadLen));
    if (maskKey) {
      for (let i = 0; i < payload.length; i += 1) {
        payload[i] ^= maskKey[i % 4];
      }
    }

    offset = cursor + payloadLen;

    if (opcode === 0x08) {
      messages.push({ kind: "close" });
    } else if (opcode === 0x09) {
      messages.push({ kind: "ping", payload });
    } else if (opcode === 0x01) {
      messages.push({ kind: "text", text: payload.toString("utf8") });
    }
  }

  return { messages, remaining: buffer.subarray(offset) };
}

const STUN_ONLY_SERVERS = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
];

function corsHeaders() {
  return {
    // safe-anything:ignore code.cors-wildcard
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Kordon-Client-Id, X-Kordon-Media-Token",
  };
}

function extractMediaAuth(req, url) {
  const roomId = (url.searchParams.get("roomId") || String(req.headers["x-kordon-room-id"] || "")).trim();
  const cid = (url.searchParams.get("cid") || String(req.headers["x-kordon-client-id"] || "")).trim();
  const token = (url.searchParams.get("token") || String(req.headers["x-kordon-media-token"] || "")).trim();
  return { roomId, cid, token };
}

export function createKordonDevServer(options = {}) {
  const dataFile = options.dataFile || DEFAULT_DATA_FILE;
  const inviteCodeGenerator =
    typeof options.inviteCodeGenerator === "function"
      ? options.inviteCodeGenerator
      : generateInviteCode;
  const resolveClientIp =
    typeof options.resolveClientIp === "function"
      ? options.resolveClientIp
      : (req) => req.socket.remoteAddress;
  let state = { rooms: {}, kicks: {}, rejoinRequests: {} };

  if (fs.existsSync(dataFile)) {
    try {
      state = JSON.parse(fs.readFileSync(dataFile, "utf8"));
      if (!state.rooms) state.rooms = {};
      if (!state.kicks || typeof state.kicks !== "object") state.kicks = {};
      if (!state.rejoinRequests || typeof state.rejoinRequests !== "object") {
        state.rejoinRequests = {};
      }
      for (const [id, r] of Object.entries(state.rooms)) {
        state.rooms[id] = normalizeRoom(r);
      }
    } catch {
      state = { rooms: {}, kicks: {}, rejoinRequests: {} };
    }
  }

  const persist = () => {
    fs.writeFileSync(dataFile, JSON.stringify(state, null, 2), "utf8");
  };

  const kickedAtFor = (roomId, clientId) =>
    state.kicks?.[roomId]?.[clientId] ?? undefined;

  const markKickedClient = (roomId, clientId) => {
    if (!state.kicks[roomId]) state.kicks[roomId] = {};
    state.kicks[roomId][clientId] = Date.now();
    persist();
  };

  const clearKickedClient = (roomId, clientId) => {
    const roomKicks = state.kicks?.[roomId];
    if (!roomKicks || !(clientId in roomKicks)) return;
    delete roomKicks[clientId];
    persist();
  };

  const rejoinRequestsListFor = (roomId) => {
    const map = state.rejoinRequests?.[roomId];
    if (!map || typeof map !== "object") return [];
    return Object.values(map).sort((a, b) => b.requestedAt - a.requestedAt);
  };

  const upsertRejoinRequest = (roomId, req) => {
    if (!state.rejoinRequests[roomId] || typeof state.rejoinRequests[roomId] !== "object") {
      state.rejoinRequests[roomId] = {};
    }
    const rest = Object.values(state.rejoinRequests[roomId])
      .filter((r) => r.clientId !== req.clientId)
      .sort((a, b) => b.requestedAt - a.requestedAt)
      .slice(0, 24);
    const next = { [req.clientId]: req };
    for (const entry of rest) next[entry.clientId] = entry;
    state.rejoinRequests[roomId] = next;
    persist();
    return rejoinRequestsListFor(roomId);
  };

  const removeRejoinRequest = (roomId, clientId) => {
    const roomReqs = state.rejoinRequests?.[roomId];
    if (!roomReqs || !(clientId in roomReqs)) {
      return { removed: false, requests: rejoinRequestsListFor(roomId) };
    }
    delete roomReqs[clientId];
    persist();
    return { removed: true, requests: rejoinRequestsListFor(roomId) };
  };

  const activeRooms = new Map();
  const pendingRejoinSockets = new Map();
  /**
   * Soketi kopan ama ses kanalından gerçekten ayrılmamış üyeler. Worker ile
   * aynı sözleşme: kısa pencere içinde dönen üye `peer-updated` (+ aynı
   * kanalda `peer-resumed`) alır, `peer-left`/`peer-joined` sıçraması olmaz.
   */
  const pendingLeaves = new Map();
  /**
   * Yetkili tarafından ses bağlantısı kesilen üyeler. Soket kopsa bile
   * otomatik reconnect eski ses kanalını geri yüklemez; açık katılım temizler.
   */
  const voiceRestoreBlockedSet = new Set();
  const roomMemberSecrets = new Map();
  const roomTokenKeys = new Map();
  const roomMusic = new Map();
  const roomAttachments = new Map();
  const roomUploadLimits = new Map();
  let pinLimits = createPinLimitState();

  const getSecretMap = (roomId) => {
    let map = roomMemberSecrets.get(roomId);
    if (!map) {
      map = new Map();
      roomMemberSecrets.set(roomId, map);
    }
    return map;
  };

  const getRoomTokenKey = (roomId) => roomTokenKeys.get(roomId) || null;

  const getOrCreateRoomTokenKey = (roomId) => {
    let key = roomTokenKeys.get(roomId);
    if (!key) {
      key = crypto.randomUUID() + crypto.randomUUID();
      roomTokenKeys.set(roomId, key);
    }
    return key;
  };

  const deleteRoomAttachment = (roomId, attId) => {
    if (!attId) return;
    const store = roomAttachments.get(roomId);
    if (!store) return;
    store.items.delete(attId);
    store.order = store.order.filter((id) => id !== attId);
  };

  const limitKeyFor = (scope, roomId, address) => {
    const digest = crypto
      .createHash("sha256")
      .update(`${roomId}|${address || "local"}`)
      .digest("hex")
      .slice(0, 32);
    return `${scope}:${digest}`;
  };

  const sendJson = (ws, obj) => {
    if (!ws.destroyed) {
      ws.write(encodeWsFrame(JSON.stringify(obj)));
    }
  };

  const broadcastRoom = (roomId, obj, excludeSocket = null) => {
    const map = activeRooms.get(roomId);
    if (!map) return;
    for (const sock of map.keys()) {
      if (sock !== excludeSocket) {
        sendJson(sock, obj);
      }
    }
  };

  const broadcastToModerators = (roomId, obj) => {
    const rm = state.rooms[roomId];
    const map = activeRooms.get(roomId);
    if (!rm || !map) return;
    for (const [sock, p] of map.entries()) {
      const role = roleOf(rm, p.clientId);
      if (role === "owner" || role === "admin") {
        sendJson(sock, obj);
      }
    }
  };

  const canAccessMessageChannel = (roomId, room, clientId, channelId, requirePeer = false) => {
    if (isDmChannelId(channelId)) {
      if (!isDmParticipant(channelId, clientId)) return false;
      if (!requirePeer) return true;
      const other = otherDmParticipant(channelId, clientId);
      return Boolean(
        other && (room.members?.some((m) => m.clientId === other) || findPeerSocket(roomId, other))
      );
    }
    const ch = room.channels.find((c) => c.id === channelId);
    return Boolean(ch && canAccessChannel(room, clientId, ch));
  };

  const broadcastChannel = (roomId, room, channelId, obj, excludeSocket = null) => {
    const map = activeRooms.get(roomId);
    if (!map) return;
    if (isDmChannelId(channelId)) {
      for (const [sock, p] of map.entries()) {
        if (sock !== excludeSocket && isDmParticipant(channelId, p.clientId)) {
          sendJson(sock, obj);
        }
      }
      return;
    }
    const ch = room.channels.find((c) => c.id === channelId);
    if (!ch) return;
    for (const [sock, p] of map.entries()) {
      if (sock !== excludeSocket && canAccessChannel(room, p.clientId, ch)) {
        sendJson(sock, obj);
      }
    }
  };

  const findRoomByInvite = (inviteCode) => {
    const upper = String(inviteCode || "").trim().toUpperCase();
    return Object.values(state.rooms).find((r) => r.inviteCode === upper) || null;
  };

  const allocateUniqueInvite = () => {
    for (let i = 0; i < INVITE_ALLOCATION_ATTEMPTS; i += 1) {
      const code = inviteCodeGenerator();
      if (!INVITE_CODE_PATTERN.test(code)) continue;
      if (!findRoomByInvite(code)) return code;
    }
    return null;
  };

  const findPeerSocket = (roomId, clientId) => {
    const map = activeRooms.get(roomId);
    if (!map) return null;
    for (const entry of map.entries()) {
      if (entry[1].clientId === clientId) return entry;
    }
    return null;
  };

  const pendingKey = (roomId, clientId) => `${roomId}|${clientId}`;

  /** Ses kanalı süre sayaçları bekleme penceresindeki üyeleri de kapsar. */
  const roomPeers = (roomId) => {
    const map = activeRooms.get(roomId);
    const peers = map ? Array.from(map.values()) : [];
    for (const [key, pending] of pendingLeaves.entries()) {
      if (!key.startsWith(`${roomId}|`)) continue;
      if (!peers.some((p) => p.clientId === pending.peer.clientId)) {
        peers.push(pending.peer);
      }
    }
    return peers;
  };

  const broadcastChannelsForRoom = (roomId) => {
    const rm = state.rooms[roomId];
    const map = activeRooms.get(roomId);
    if (!rm || !map) return;
    for (const [sock, p] of map.entries()) {
      sendJson(sock, {
        type: "channels-updated",
        channels: projectChannelsFor(rm, p.clientId),
      });
    }
  };

  const getRoomMusicMap = (roomId) => {
    let map = roomMusic.get(roomId);
    if (!map) {
      map = new Map();
      roomMusic.set(roomId, map);
    }
    return map;
  };

  const projectMusicFor = (room, clientId) => {
    const map = roomMusic.get(room.roomId);
    if (!map || map.size === 0) return undefined;
    const role = roleOf(room, clientId);
    const out = {};
    for (const [channelId, musicState] of map.entries()) {
      const ch = room.channels.find((c) => c.id === channelId && c.kind === "voice");
      if (!ch || !canSeeChannel(role, ch.minRole)) continue;
      out[channelId] = musicState;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const broadcastMusic = (roomId, channelId, musicState) => {
    const rm = state.rooms[roomId];
    const map = activeRooms.get(roomId);
    if (!rm || !map) return;
    const ch = rm.channels.find((c) => c.id === channelId && c.kind === "voice");
    if (!ch) return;
    for (const [sock, p] of map.entries()) {
      if (!canSeeChannel(roleOf(rm, p.clientId), ch.minRole)) continue;
      sendJson(sock, { type: "music-updated", channelId, state: musicState, serverNow: Date.now() });
    }
  };

  const pruneAllEmptyChannelMusic = (roomId) => {
    const map = roomMusic.get(roomId);
    if (!map || map.size === 0) return;
    const peers = roomPeers(roomId);
    for (const channelId of Array.from(map.keys())) {
      if (peers.some((p) => p.channelId === channelId)) continue;
      map.delete(channelId);
      broadcastMusic(roomId, channelId, null);
    }
  };

  const syncVoiceTimersForRoom = (roomId) => {
    const rm = state.rooms[roomId];
    if (rm && syncVoiceTimers(rm, roomPeers(roomId))) {
      persist();
      broadcastChannelsForRoom(roomId);
    }
    pruneAllEmptyChannelMusic(roomId);
  };

  const admitPeer = async (socket, room, opts, setJoinedRoomId) => {
    const {
      clientId,
      nickname,
      avatarColor,
      avatarUrl,
      presenceStatus,
      action,
      voiceChannelId,
      muted,
      deafened,
      broadcastMembersUpdated,
    } = opts;

    setJoinedRoomId(room.roomId);
    if (!activeRooms.has(room.roomId)) {
      activeRooms.set(room.roomId, new Map());
    }
    const roomMap = activeRooms.get(room.roomId);

    const existing = findPeerSocket(room.roomId, clientId);
    const pendingBefore = pendingLeaves.get(pendingKey(room.roomId, clientId))?.peer ?? null;
    const previousPeer = existing?.[1] ?? pendingBefore ?? null;
    if (existing) {
      roomMap.delete(existing[0]);
      existing[0].end();
    }

    // Aynı üye kısa süre önce koptuysa bekleme penceresini kapat.
    const pendingResume = action === "reconnect" ? clearPendingLeave(room.roomId, clientId) : null;

    // Yetkili ses bağlantısını kestiyse otomatik reconnect eski kanalı
    // geri yüklemez; üye açıkça bir kanala katılmalıdır.
    const voiceRestoreBlocked = action === "reconnect" &&
      (Boolean(previousPeer?.voiceRestoreBlocked) || voiceRestoreBlockedSet.has(clientId));
    const restoredChannelId =
      action === "reconnect" &&
      !voiceRestoreBlocked &&
      voiceChannelId &&
      canRestoreVoiceChannel(room, clientId, String(voiceChannelId))
        ? String(voiceChannelId)
        : null;
    const streamPending = shouldMarkStreamPending({
      action,
      previousChannelId: previousPeer?.channelId ?? null,
      previousStreaming: Boolean(previousPeer?.streaming || previousPeer?.streamingPending),
      restoredChannelId,
    });

    const role = roleOf(room, clientId);
    const peer = {
      clientId,
      nickname,
      avatarColor,
      avatarUrl,
      presenceStatus,
      channelId: restoredChannelId,
      muted: typeof muted === "boolean" ? Boolean(muted) : Boolean(pendingResume?.muted),
      deafened:
        typeof deafened === "boolean" ? Boolean(deafened) : Boolean(pendingResume?.deafened),
      streaming: false,
      streamingPending: streamPending || undefined,
      voiceRestoreBlocked: voiceRestoreBlocked || undefined,
      isOwner: room.ownerId === clientId,
      role,
    };
    roomMap.set(socket, peer);
    room.members = [
      {
        clientId: peer.clientId,
        nickname: peer.nickname,
        avatarColor: peer.avatarColor,
        avatarUrl: peer.avatarUrl,
        isOwner: peer.isOwner,
        role: peer.role,
        lastSeenAt: Date.now(),
      },
      ...(room.members || []).filter((m) => m.clientId !== peer.clientId),
    ].slice(0, 50);
    const timersChanged = syncVoiceTimers(room, roomPeers(room.roomId));
    persist();

    const mediaToken = await computeMediaToken(getOrCreateRoomTokenKey(room.roomId), clientId);
    const accessibleIds = new Set(room.channels.filter((c) => canAccessChannel(room, clientId, c)).map((c) => c.id));
    const { pin, adminIds: _admins, ...safeRoom } = room;
    const isModerator = role === "owner" || role === "admin";
    const voiceMusic = projectMusicFor(room, clientId);
    const snapshot = {
      ...safeRoom,
      channels: projectChannelsFor(room, clientId),
      messages: room.messages.filter((m) => accessibleIds.has(m.channelId) || isDmParticipant(m.channelId, clientId)),
      hasPin: Boolean(pin),
      peers: roomPeers(room.roomId),
      ...(voiceMusic ? { voiceMusic } : {}),
      ...(isModerator ? { rejoinRequests: rejoinRequestsListFor(room.roomId) } : {}),
    };
    sendJson(socket, { type: "room-snapshot", snapshot, you: peer, mediaToken, serverNow: Date.now() });
    if (pendingResume) {
      broadcastRoom(room.roomId, { type: "peer-updated", peer }, socket);
      if (restoredChannelId && pendingResume.channelId === restoredChannelId) {
        broadcastRoom(room.roomId, { type: "peer-resumed", peer }, socket);
      }
    } else {
      broadcastRoom(room.roomId, { type: "peer-joined", peer }, socket);
    }
    if (broadcastMembersUpdated) {
      broadcastRoom(room.roomId, { type: "members-updated", members: room.members });
    }
    if (timersChanged) broadcastChannelsForRoom(room.roomId);
  };

  const clearPendingLeave = (roomId, clientId) => {
    const key = pendingKey(roomId, clientId);
    const pending = pendingLeaves.get(key);
    if (!pending) return null;
    clearTimeout(pending.timer);
    pendingLeaves.delete(key);
    return pending.peer;
  };

  const completePeerLeave = (roomId, clientId, peer) => {
    const key = pendingKey(roomId, clientId);
    const pending = pendingLeaves.get(key);
    if (!pending || pending.peer !== peer) return;
    pendingLeaves.delete(key);
    if (findPeerSocket(roomId, clientId)) return;
    broadcastRoom(roomId, { type: "peer-left", clientId });
    syncVoiceTimersForRoom(roomId);
  };

  const schedulePeerLeave = (roomId, peer) => {
    if (!peer.channelId) {
      broadcastRoom(roomId, { type: "peer-left", clientId: peer.clientId });
      syncVoiceTimersForRoom(roomId);
      return;
    }
    const key = pendingKey(roomId, peer.clientId);
    const existing = pendingLeaves.get(key);
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(
      () => completePeerLeave(roomId, peer.clientId, peer),
      memberReconnectGraceMs(Boolean(peer.streaming || peer.streamingPending))
    );
    pendingLeaves.set(key, { peer, timer });
  };

  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders());
      res.end();
      return;
    }
    const url = new URL(req.url || "/", "http://localhost");
    const uploadMatch = /^\/api\/rooms\/([^/]+)\/upload$/.exec(url.pathname);
    if (req.method === "POST" && uploadMatch) {
      const roomId = decodeURIComponent(uploadMatch[1]);
      const room = state.rooms[roomId] || null;
      const { cid, token } = extractMediaAuth(req, url);
      if (!(await verifyRoomMediaAuth(room, getRoomTokenKey(roomId), cid, token))) {
        res.writeHead(401, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ code: "UNAUTHORIZED", error: "Oturum doğrulaması gerekli." }));
        return;
      }
      const channelId = (url.searchParams.get("channelId") || "").trim();
      if (channelId && !canAccessMessageChannel(roomId, room, cid, channelId, true)) {
        res.writeHead(403, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ code: "FORBIDDEN", error: "Bu kanala dosya yükleme yetkin yok." }));
        return;
      }
      let limits = roomUploadLimits.get(roomId);
      if (!limits) {
        limits = {};
        roomUploadLimits.set(roomId, limits);
      }
      const quota = consumeUploadQuota(limits, cid);
      if (!quota.allowed) {
        res.writeHead(429, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ code: "UPLOAD_RATE_LIMITED", error: "Çok fazla dosya yükleme isteği." }));
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (buf.byteLength === 0 || buf.byteLength > 1_500_000) {
        const isEmpty = buf.byteLength === 0;
        res.writeHead(isEmpty ? 400 : 413, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({
          code: isEmpty ? "FILE_EMPTY" : "FILE_TOO_LARGE",
          error: isEmpty ? "Boş dosya yüklenemez." : "Dosya boyutu 1.5 MB sınırını aşıyor.",
        }));
        return;
      }
      const rawName = (url.searchParams.get("name") || "dosya").slice(0, 80);
      const mime = String(req.headers["content-type"] || "application/octet-stream").slice(0, 96);
      const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      let store = roomAttachments.get(roomId);
      if (!store) {
        store = { items: new Map(), order: [] };
        roomAttachments.set(roomId, store);
      }
      store.items.set(id, {
        name: rawName,
        mime,
        size: buf.byteLength,
        bytes: new Uint8Array(buf),
        ...(channelId ? { channelId } : {}),
      });
      store.order.push(id);
      while (store.order.length > 20) {
        const oldest = store.order.shift();
        if (oldest) store.items.delete(oldest);
      }
      res.writeHead(200, { "Content-Type": "application/json", ...corsHeaders() });
      res.end(JSON.stringify({
        attachment: {
          id,
          name: rawName,
          mime,
          size: buf.byteLength,
          url: `/api/rooms/${encodeURIComponent(roomId)}/attachments/${id}`,
        },
      }));
      return;
    }

    const attMatch = /^\/api\/rooms\/([^/]+)\/attachments\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && attMatch) {
      const roomId = decodeURIComponent(attMatch[1]);
      const attId = decodeURIComponent(attMatch[2]);
      const room = state.rooms[roomId] || null;
      const { cid, token } = extractMediaAuth(req, url);
      if (!(await verifyRoomMediaAuth(room, getRoomTokenKey(roomId), cid, token))) {
        res.writeHead(401, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ code: "UNAUTHORIZED", error: "Oturum doğrulaması gerekli." }));
        return;
      }
      const stored = roomAttachments.get(roomId)?.items.get(attId);
      if (!stored) {
        res.writeHead(404, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ code: "ATTACHMENT_NOT_FOUND", error: "Bulunamadı" }));
        return;
      }
      if (stored.channelId && !canAccessMessageChannel(roomId, room, cid, stored.channelId)) {
        res.writeHead(403, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ code: "FORBIDDEN", error: "Bu dosyaya erişim yetkin yok." }));
        return;
      }
      const safeName = stored.name.replace(/["\r\n]/g, "_");
      res.writeHead(200, {
        "Content-Type": stored.mime || "application/octet-stream",
        "Content-Disposition": `inline; filename="${safeName}"`,
        "Cache-Control": "private, no-store",
        ...corsHeaders(),
      });
      res.end(Buffer.from(stored.bytes));
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/music/radio") {
      const videoId = String(url.searchParams.get("v") || "").trim();
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ error: "INVALID_VIDEO_ID", items: [] }));
        return;
      }
      try {
        let items = [];
        const radioAttempts = [
          { clientName: "WEB_REMIX", clientVersion: "1.20241201.01.00", playlistId: `RDAMVM${videoId}` },
          { clientName: "WEB", clientVersion: "2.20241201.00.00", playlistId: `RD${videoId}` },
        ];
        for (const attempt of radioAttempts) {
          if (items.length > 0) break;
          try {
            const nextResp = await fetch("https://www.youtube.com/youtubei/v1/next", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                context: { client: { clientName: attempt.clientName, clientVersion: attempt.clientVersion, hl: "en", gl: "US" } },
                videoId,
                playlistId: attempt.playlistId,
              }),
            });
            if (nextResp.ok) {
              const data = await nextResp.json();
              items = parseYouTubeRadioJson(data, videoId, 25);
            }
          } catch {
            items = [];
          }
        }
        if (items.length === 0) {
          const htmlResp = await fetch(
            `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&list=RD${encodeURIComponent(videoId)}`,
            {
              headers: {
                "Accept-Language": "en-US,en;q=0.9",
                "User-Agent":
                  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
              },
            }
          );
          if (htmlResp.ok) {
            const html = (await htmlResp.text()).slice(0, 2_000_000);
            items = parseYouTubeRadioHtml(html, videoId, 25);
          }
        }
        res.writeHead(200, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ items }));
      } catch {
        res.writeHead(502, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ error: "RADIO_FETCH_FAILED", items: [] }));
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/music/playlist") {
      const listId = String(url.searchParams.get("list") || "").trim();
      if (!/^[A-Za-z0-9_-]{10,64}$/.test(listId)) {
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ error: "INVALID_PLAYLIST_ID", items: [] }));
        return;
      }
      try {
        let items = [];
        let source = "html";
        try {
          const htmlResp = await fetch(
            `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
            {
              headers: {
                "Accept-Language": "en-US,en;q=0.9",
                "User-Agent":
                  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
              },
            }
          );
          if (htmlResp.ok) {
            const html = (await htmlResp.text()).slice(0, 2_000_000);
            items = parseYouTubePlaylistHtml(html, MAX_MUSIC_QUEUE);
          }
        } catch {
          items = [];
        }
        if (items.length === 0) {
          source = "rss";
          const feedResp = await fetch(
            `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(listId)}`,
            { headers: { Accept: "application/atom+xml, application/xml, text/xml" } }
          );
          if (!feedResp.ok) {
            res.writeHead(502, { "Content-Type": "application/json", ...corsHeaders() });
            res.end(JSON.stringify({ error: "PLAYLIST_FETCH_FAILED", items: [] }));
            return;
          }
          const xml = await feedResp.text();
          items = parseYouTubePlaylistXml(xml, MAX_MUSIC_QUEUE);
        }
        res.writeHead(200, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ items, source }));
      } catch {
        res.writeHead(502, { "Content-Type": "application/json", ...corsHeaders() });
        res.end(JSON.stringify({ error: "PLAYLIST_FETCH_FAILED", items: [] }));
      }
      return;
    }

    if (url.pathname === "/api/ice-servers") {
      const { roomId, cid, token } = extractMediaAuth(req, url);
      const room = roomId ? state.rooms[roomId] || null : null;
      const valid = Boolean(
        roomId &&
        cid &&
        token &&
        (await verifyRoomMediaAuth(room, getRoomTokenKey(roomId), cid, token))
      );
      const hasTurn = Array.isArray(options.turnIceServers) && options.turnIceServers.length > 0;
      const iceServers =
        valid && hasTurn
          ? [...STUN_ONLY_SERVERS, ...options.turnIceServers]
          : [...STUN_ONLY_SERVERS];
      res.writeHead(200, {
        "Content-Type": "application/json",
        ...corsHeaders(),
      });
      res.end(
        JSON.stringify({
          iceServers,
          authenticated: Boolean(valid && hasTurn),
        })
      );
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain", ...corsHeaders() });
    res.end("Kordon Local Dev Server OK");
  });

  server.on("upgrade", (req, socket) => {
    const key = req.headers["sec-websocket-key"];
    if (!key) {
      socket.destroy();
      return;
    }
    const remoteAddr = resolveClientIp(req);
    const accept = crypto
      // safe-anything:ignore code.weak-hash
      .createHash("sha1")
      .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");

    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        "",
      ].join("\r\n")
    );

    let buffer = Buffer.alloc(0);
    let joinedRoomId = null;
    const setJoinedRoomId = (rid) => {
      joinedRoomId = rid;
    };
    let msgChain = Promise.resolve();

    const broadcastChannels = (rid) => broadcastChannelsForRoom(rid);

    const cleanup = (grace = false) => {
      pendingRejoinSockets.delete(socket);
      if (!joinedRoomId) return;
      const rid = joinedRoomId;
      joinedRoomId = null;
      const map = activeRooms.get(rid);
      if (!map) return;
      const peer = map.get(socket);
      map.delete(socket);
      if (!peer) return;
      if (grace) {
        schedulePeerLeave(rid, peer);
        return;
      }
      broadcastRoom(rid, { type: "peer-left", clientId: peer.clientId });
      syncVoiceTimersForRoom(rid);
    };

    const handleText = async (rawText) => {
      let msg;
      try {
        msg = JSON.parse(rawText);
      } catch {
        return;
      }

      if (msg.type === "ping") {
        sendJson(socket, { type: "pong", ts: msg.ts });
        return;
      }

      if (msg.type === "hello") {
        const clientId = String(msg.clientId || "");
        const nickname = String(msg.nickname || "Oyuncu").slice(0, 24);
        const avatarColor =
          typeof msg.avatarColor === "string"
            ? msg.avatarColor.slice(0, 16)
            : "#5865f2";
        const action = String(msg.action || "join");
        if (!clientId) {
          sendJson(socket, {
            type: "error",
            code: "INVALID_CLIENT",
            message: "Geçersiz istemci kimliği.",
          });
          return;
        }

        let room = null;
        let justCreated = false;
        if (action === "create") {
          const roomId = crypto.randomUUID();
          const inviteCode = allocateUniqueInvite();
          if (!inviteCode) {
            sendJson(socket, {
              type: "error",
              code: "INVITE_EXHAUSTED",
              message: "Davet kodu üretilemedi. Lütfen tekrar deneyin.",
            });
            return;
          }
          room = {
            roomId,
            name: String(msg.roomName || "Sunucu").slice(0, 32),
            inviteCode,
            ownerId: clientId,
            channels: defaultChannels(msg.locale),
            messages: [],
          };
          state.rooms[roomId] = room;
          persist();
          justCreated = true;
          const secret = normalizeClientSecret(msg.clientSecret);
          if (secret) {
            getSecretMap(roomId).set(clientId, await sha256Hex(secret));
          }
        } else {
          if (msg.roomId && state.rooms[msg.roomId]) {
            room = state.rooms[msg.roomId];
          } else if (msg.inviteCode) {
            room = findRoomByInvite(msg.inviteCode);
          }
        }

        if (!room) {
          sendJson(socket, {
            type: "error",
            code: "ROOM_NOT_FOUND",
            message: "Sunucu bulunamadı veya davet kodu geçersiz.",
          });
          return;
        }

        let pendingSecretHash;
        if (!justCreated) {
          const secretsMap = getSecretMap(room.roomId);
          const existingSecret = secretsMap.get(clientId);
          if (existingSecret) {
            const ok = await verifyClientSecret(msg.clientSecret, existingSecret);
            if (!ok) {
              sendJson(socket, {
                type: "error",
                code: "INVALID_SESSION",
                message: "Invalid session credentials",
              });
              socket.end();
              return;
            }
          }

          if (action !== "join" && action !== "create" && isKickedReconnectBlocked(action, kickedAtFor(room.roomId, clientId))) {
            sendJson(socket, {
              type: "error",
              code: KICKED_RECONNECT_CODE,
              message: KICKED_RECONNECT_MESSAGE,
            });
            socket.end();
            return;
          }

          const isKnownMember =
            room.ownerId === clientId ||
            Boolean(room.members?.some((m) => m.clientId === clientId));
          const needsPinCheck = Boolean(room.pin) && (!isKnownMember || !existingSecret);
          if (needsPinCheck) {
            const pinInput = String(msg.pin ?? "");
            if (!pinInput.trim()) {
              sendJson(socket, {
                type: "error",
                code: "PIN_REQUIRED",
                message: "Bu sunucu PIN korumalı. Geçerli PIN kodunu girin.",
              });
              return;
            }
            const limitKey = limitKeyFor("room", room.roomId, remoteAddr);
            const attempt = evaluateDualPinAttempt(
              pinLimits,
              limitKey,
              `room-global:${room.roomId}`,
              () => pinMatches(pinInput, room.pin)
            );
            if (attempt.nextState) pinLimits = attempt.nextState;
            if (attempt.state === "locked") {
              sendJson(socket, {
                type: "error",
                code: PIN_ERROR_CODES.rateLimited,
                retryAfterMs: attempt.lockMs,
                message: pinRateLimitedMessage(attempt.lockMs),
              });
              return;
            }
            if (attempt.state === "invalid") {
              sendJson(
                socket,
                pinAttemptErrorPayload(PIN_ERROR_CODES.required, attempt.remaining)
              );
              return;
            }
          }

          if (!existingSecret) {
            const secret = normalizeClientSecret(msg.clientSecret);
            if (secret) {
              pendingSecretHash = await sha256Hex(secret);
            }
          }
        }

        const avatarUrl = sanitizeAvatarUrl(msg.avatarUrl);
        const presenceStatus = sanitizePresence(msg.presenceStatus);

        if (action === "join" && !justCreated && kickedAtFor(room.roomId, clientId) !== undefined) {
          for (const [oldSock, entry] of Array.from(pendingRejoinSockets.entries())) {
            if (oldSock !== socket && entry.roomId === room.roomId && entry.pendingHello.clientId === clientId) {
              pendingRejoinSockets.delete(oldSock);
              try {
                oldSock.end();
              } catch {
                // ignore
              }
            }
          }

          const req = {
            clientId,
            nickname,
            avatarColor,
            avatarUrl,
            requestedAt: Date.now(),
          };
          const requests = upsertRejoinRequest(room.roomId, req);
          pendingRejoinSockets.set(socket, {
            roomId: room.roomId,
            pendingHello: {
              clientId,
              nickname,
              avatarColor,
              avatarUrl,
              presenceStatus,
              muted: typeof msg.muted === "boolean" ? Boolean(msg.muted) : undefined,
              deafened: typeof msg.deafened === "boolean" ? Boolean(msg.deafened) : undefined,
              clientSecretHash: pendingSecretHash,
            },
            setJoinedRoomId,
          });
          sendJson(socket, {
            type: "rejoin-pending",
            roomId: room.roomId,
            roomName: room.name,
          });
          broadcastToModerators(room.roomId, {
            type: "rejoin-requests-updated",
            requests,
          });
          return;
        }

        if (pendingSecretHash) {
          const secretsMap = getSecretMap(room.roomId);
          if (!secretsMap.has(clientId)) {
            secretsMap.set(clientId, pendingSecretHash);
          }
        }

        if (action === "join" || action === "create") {
          // Bilinçli yeni katılım, önceki yetkili ses kesme kaydını temizler.
          voiceRestoreBlockedSet.delete(clientId);
        }

        cleanup();
        await admitPeer(
          socket,
          room,
          {
            clientId,
            nickname,
            avatarColor,
            avatarUrl,
            presenceStatus,
            action,
            voiceChannelId: msg.voiceChannelId,
            muted: msg.muted,
            deafened: msg.deafened,
          },
          setJoinedRoomId
        );
        return;
      }

      if (!joinedRoomId) return;
      const room = state.rooms[joinedRoomId];
      const roomMap = activeRooms.get(joinedRoomId);
      if (!room || !roomMap) return;
      const peer = roomMap.get(socket);
      if (!peer) return;

      switch (msg.type) {
        case "update-profile":
          peer.nickname = String(msg.nickname || peer.nickname).slice(0, 24);
          if (typeof msg.avatarColor === "string") {
            peer.avatarColor = msg.avatarColor.slice(0, 16);
          }
          broadcastRoom(joinedRoomId, { type: "peer-updated", peer });
          break;
        case "presence-update":
          if ("presenceStatus" in msg) {
            peer.presenceStatus = sanitizePresence(msg.presenceStatus);
          }
          if ("activity" in msg) {
            peer.activity = msg.activity && typeof msg.activity === "object" ? msg.activity : null;
          }
          broadcastRoom(joinedRoomId, { type: "peer-updated", peer });
          break;
        case "join-channel": {
          const cid = msg.channelId ? String(msg.channelId) : null;
          if (cid) {
            const ch = room.channels.find((c) => c.id === cid && c.kind === "voice");
            if (!ch || !canAccessChannel(room, peer.clientId, ch)) {
              if (ch?.pin) sendJson(socket, { type: "error", code: "CHANNEL_PIN_REQUIRED", message: "Bu ses kanalı için PIN gerekli." });
              return;
            }
          }
          const prevChannelId = peer.channelId;
          peer.channelId = cid;
          if (cid) {
            // Açık katılım: önceki yetkili kesme kaydı artık geçerli değil.
            voiceRestoreBlockedSet.delete(peer.clientId);
            peer.voiceRestoreBlocked = undefined;
          } else {
            peer.streaming = false;
            peer.streamingPending = false;
            peer.streamInfo = undefined;
          }
          const timersChanged = syncVoiceTimers(room, roomPeers(joinedRoomId));
          if (timersChanged) persist();
          broadcastRoom(joinedRoomId, { type: "peer-updated", peer });
          if (timersChanged) broadcastChannels(joinedRoomId);
          if (prevChannelId && prevChannelId !== cid) pruneAllEmptyChannelMusic(joinedRoomId);
          break;
        }
        case "music-action": {
          const channelId = String(msg.channelId || "");
          if (!channelId || peer.channelId !== channelId) return;
          const ch = room.channels.find((c) => c.id === channelId && c.kind === "voice");
          if (!ch || !canAccessChannel(room, peer.clientId, ch)) return;
          const map = getRoomMusicMap(joinedRoomId);
          const result = applyVoiceMusicAction(
            map.get(channelId),
            channelId,
            msg,
            { clientId: peer.clientId, nickname: peer.nickname },
            Date.now()
          );
          if (result.error) {
            sendJson(socket, { type: "error", code: result.error, message: result.error, channelId });
            return;
          }
          if (!result.changed) return;
          if (result.state) map.set(channelId, result.state);
          else map.delete(channelId);
          broadcastMusic(joinedRoomId, channelId, result.state);
          break;
        }
        case "music-playlist": {
          const result = applySavedPlaylistAction(
            room.musicPlaylists,
            msg,
            { clientId: peer.clientId, nickname: peer.nickname },
            roleOf(room, peer.clientId),
            Date.now()
          );
          if (result.error) {
            sendJson(socket, { type: "error", code: result.error, message: result.error });
            return;
          }
          if (!result.changed) return;
          room.musicPlaylists = result.playlists;
          persist();
          broadcastRoom(joinedRoomId, { type: "music-playlists-updated", playlists: result.playlists });
          break;
        }
        case "voice-state":
          peer.muted = Boolean(msg.muted);
          peer.deafened = Boolean(msg.deafened);
          broadcastRoom(joinedRoomId, { type: "peer-updated", peer });
          break;
        case "stream-state":
          peer.streaming = Boolean(msg.streaming);
          // Yayıncı kendi gerçek durumunu ilan etti: geçici beklenti bitti.
          peer.streamingPending = false;
          peer.streamInfo = peer.streaming ? msg.streamInfo : undefined;
          broadcastRoom(joinedRoomId, { type: "peer-updated", peer });
          break;
        case "stream-watch": {
          const target = findPeerSocket(joinedRoomId, msg.targetPeerId);
          if (target) {
            sendJson(target[0], {
              type: "stream-watch-request",
              viewerId: peer.clientId,
            });
          }
          break;
        }
        case "stream-unwatch": {
          const target = findPeerSocket(joinedRoomId, msg.targetPeerId);
          if (target) {
            sendJson(target[0], {
              type: "stream-unwatch-request",
              viewerId: peer.clientId,
            });
          }
          break;
        }
        case "rtc-signal": {
          const target = findPeerSocket(joinedRoomId, msg.targetPeerId);
          if (target && canPeerSignal(room, peer, target[1])) {
            sendJson(target[0], {
              type: "rtc-signal",
              fromPeerId: peer.clientId,
              payload: msg.payload,
            });
          }
          break;
        }
        case "chat-send": {
          const defaultTextChannel =
            room.channels.find((c) => c.kind === "text")?.id || "txt-genel";
          const requestedChannelId = msg.channelId
            ? String(msg.channelId)
            : defaultTextChannel;
          let targetChannel = defaultTextChannel;
          if (isDmChannelId(requestedChannelId)) {
            if (!canAccessMessageChannel(joinedRoomId, room, peer.clientId, requestedChannelId, true)) return;
            targetChannel = requestedChannelId;
          } else {
            const targetChannelObj = room.channels.find(
              (c) => c.id === requestedChannelId && c.kind === "text"
            );
            targetChannel = targetChannelObj ? targetChannelObj.id : defaultTextChannel;
            if (!canAccessMessageChannel(joinedRoomId, room, peer.clientId, targetChannel)) return;
          }
          const text = String(msg.text || "").slice(0, 1000);
          const imageDataUrl =
            typeof msg.imageDataUrl === "string" &&
            msg.imageDataUrl.startsWith("data:image/webp;base64,")
              ? msg.imageDataUrl
              : undefined;
          const rawAtt = msg.attachment;
          const attachment =
            rawAtt &&
            typeof rawAtt.id === "string" &&
            typeof rawAtt.name === "string" &&
            typeof rawAtt.mime === "string" &&
            typeof rawAtt.size === "number" &&
            rawAtt.size > 0 &&
            rawAtt.size <= 1_500_000 &&
            typeof rawAtt.url === "string"
              ? {
                  id: rawAtt.id.slice(0, 32),
                  name: rawAtt.name.slice(0, 80),
                  mime: rawAtt.mime.slice(0, 96),
                  size: rawAtt.size,
                  url: rawAtt.url.slice(0, 300),
                }
              : undefined;
          const rawReply = msg.replyTo;
          const parent = room.messages.find((m) => m.id === rawReply?.id && m.channelId === targetChannel);
          const replyTo =
            rawReply && typeof rawReply.id === "string" && typeof rawReply.nickname === "string"
              ? { id: rawReply.id.slice(0, 64), clientId: parent?.clientId, nickname: rawReply.nickname.slice(0, 24), text: String(rawReply.text || "").slice(0, 120) }
              : undefined;
          if (!text && !imageDataUrl && !attachment) return;
          const message = {
            id: crypto.randomUUID(),
            channelId: targetChannel,
            clientId: peer.clientId,
            nickname: peer.nickname,
            avatarColor: peer.avatarColor,
            text,
            imageDataUrl,
            attachment,
            replyTo,
            mentionIds: bindChatMentions(text, room.members ?? [], roomMap.values()),
            createdAt: Date.now(),
          };
          const { kept, evicted } = pruneRoomMessages([...room.messages, message]);
          for (const oldMsg of evicted) {
            if (oldMsg.attachment?.id) {
              deleteRoomAttachment(joinedRoomId, oldMsg.attachment.id);
            }
          }
          room.messages = kept;
          persist();
          broadcastChannel(joinedRoomId, room, targetChannel, { type: "chat-message", message });
          break;
        }
        case "chat-edit": {
          const messageId = String(msg.messageId || "");
          const text = String(msg.text || "").trim().slice(0, 1000);
          if (!messageId || !text) return;
          const target = room.messages.find((m) => m.id === messageId);
          if (!target || target.clientId !== peer.clientId) return;
          if (!canAccessMessageChannel(joinedRoomId, room, peer.clientId, target.channelId)) return;
          target.text = text;
          target.mentionIds = bindChatMentions(text, room.members ?? [], roomMap.values(), target.mentionIds);
          target.editedAt = Date.now();
          persist();
          broadcastChannel(joinedRoomId, room, target.channelId, { type: "chat-updated", message: target });
          break;
        }
        case "chat-delete": {
          const messageId = String(msg.messageId || "");
          const target = room.messages.find((m) => m.id === messageId);
          if (!target) return;
          const isDm = isDmChannelId(target.channelId);
          if (target.clientId !== peer.clientId && (isDm || room.ownerId !== peer.clientId)) return;
          if (!canAccessMessageChannel(joinedRoomId, room, peer.clientId, target.channelId)) return;
          if (target.attachment?.id) {
            deleteRoomAttachment(joinedRoomId, target.attachment.id);
          }
          room.messages = room.messages.filter((m) => m.id !== messageId);
          persist();
          broadcastChannel(joinedRoomId, room, target.channelId, { type: "chat-deleted", messageId });
          break;
        }
        case "chat-react": {
          const messageId = String(msg.messageId || "");
          const emoji = String(msg.emoji || "").trim();
          if (!messageId || !emoji || emoji.length > 16) return;
          const target = room.messages.find((m) => m.id === messageId);
          if (!target) return;
          if (!canAccessMessageChannel(joinedRoomId, room, peer.clientId, target.channelId)) return;
          const reactions = { ...(target.reactions || {}) };
          const cur = reactions[emoji] || [];
          const next = cur.includes(peer.clientId)
            ? cur.filter((id) => id !== peer.clientId)
            : [...cur, peer.clientId];
          if (next.length === 0) delete reactions[emoji];
          else reactions[emoji] = next;
          target.reactions = Object.keys(reactions).length > 0 ? reactions : undefined;
          persist();
          broadcastChannel(joinedRoomId, room, target.channelId, { type: "chat-updated", message: target });
          break;
        }
        case "typing": {
          const channelId = String(msg.channelId || "");
          if (!channelId) return;
          if (!canAccessMessageChannel(joinedRoomId, room, peer.clientId, channelId)) return;
          broadcastChannel(
            joinedRoomId,
            room,
            channelId,
            {
              type: "peer-typing",
              channelId,
              clientId: peer.clientId,
              nickname: peer.nickname,
            },
            socket
          );
          break;
        }
        case "channel-create": {
          const callerRole = roleOf(room, peer.clientId);
          if (callerRole === "member") return;
          const name = String(msg.name || "").trim().slice(0, 24);
          const kind = msg.kind === "text" ? "text" : "voice";
          if (!name) return;
          const reqMin = msg.minRole === "owner" && callerRole === "owner"
            ? "owner"
            : msg.minRole === "admin" ? "admin" : "everyone";
          const nextPin = resolveNewPin(msg.pin);
          if (nextPin.status === "invalid") {
            sendJson(socket, { type: "error", code: "PIN_INVALID", message: "PIN tam 4 haneli olmalı." });
            return;
          }
          const prefix = kind === "text" ? "txt" : "vc";
          room.channels.push({
            id: `${prefix}-${crypto.randomUUID().slice(0, 8)}`,
            name: kind === "text" ? name.replace(/\s+/g, "-") : name,
            kind,
            order: room.channels.length,
            ...(reqMin !== "everyone" ? { minRole: reqMin } : {}),
            ...(nextPin.status === "set" ? { pin: nextPin.pin, unlockedBy: [peer.clientId] } : {}),
          });
          persist();
          broadcastChannels(joinedRoomId);
          break;
        }
        case "channel-rename": {
          const callerRole = roleOf(room, peer.clientId);
          if (callerRole === "member") return;
          const target = room.channels.find((c) => c.id === msg.channelId);
          const rawName = String(msg.name || "").trim().slice(0, 28);
          if (!target || !rawName || (target.minRole === "owner" && callerRole !== "owner")) return;
          target.name = target.kind === "text" ? rawName.replace(/\s+/g, "-") : rawName;
          persist();
          broadcastChannels(joinedRoomId);
          break;
        }
        case "channel-update": {
          const callerRole = roleOf(room, peer.clientId);
          if (callerRole === "member") return;
          const target = room.channels.find((c) => c.id === msg.channelId);
          if (!target || (target.minRole === "owner" && callerRole !== "owner")) return;
          const nextPin = "pin" in msg ? resolveNewPin(msg.pin) : null;
          if (nextPin?.status === "invalid") {
            sendJson(socket, { type: "error", code: "PIN_INVALID", message: "PIN tam 4 haneli olmalı." });
            return;
          }
          if (typeof msg.name === "string" && msg.name.trim()) {
            const rawName = msg.name.trim().slice(0, 28);
            target.name = target.kind === "text" ? rawName.replace(/\s+/g, "-") : rawName;
          }
          if (msg.minRole === "everyone" || msg.minRole === "admin" || (msg.minRole === "owner" && callerRole === "owner")) {
            target.minRole = msg.minRole === "everyone" ? undefined : msg.minRole;
          }
          if (nextPin) {
            target.pin = nextPin.status === "set" ? nextPin.pin : undefined;
            target.unlockedBy = target.pin ? [peer.clientId] : undefined;
          }
          persist();
          broadcastChannels(joinedRoomId);
          break;
        }
        case "channel-unlock": {
          const target = room.channels.find((c) => c.id === msg.channelId);
          if (!target || !canSeeChannel(roleOf(room, peer.clientId), target.minRole)) return;
          if (target.pin && room.ownerId !== peer.clientId) {
            const pinInput = String(msg.pin ?? "");
            if (!pinInput.trim()) {
              sendJson(socket, { type: "error", code: "CHANNEL_PIN_INVALID", message: "Kanal PIN kodu hatalı." });
              return;
            }
            const limitKey = limitKeyFor(`channel:${target.id}`, room.roomId, remoteAddr);
            const attempt = evaluateDualPinAttempt(
              pinLimits,
              limitKey,
              `channel-global:${room.roomId}:${target.id}`,
              () => pinMatches(pinInput, target.pin)
            );
            if (attempt.nextState) pinLimits = attempt.nextState;
            if (attempt.state === "locked") {
              sendJson(socket, {
                type: "error",
                code: PIN_ERROR_CODES.rateLimited,
                retryAfterMs: attempt.lockMs,
                message: pinRateLimitedMessage(attempt.lockMs),
              });
              return;
            }
            if (attempt.state === "invalid") {
              sendJson(
                socket,
                pinAttemptErrorPayload(PIN_ERROR_CODES.channelPinInvalid, attempt.remaining)
              );
              return;
            }
          }
          target.unlockedBy = Array.from(new Set([...(target.unlockedBy || []), peer.clientId]));
          persist();
          sendJson(socket, { type: "channels-updated", channels: projectChannelsFor(room, peer.clientId) });
          sendJson(socket, { type: "channel-unlocked", channelId: target.id, messages: room.messages.filter((m) => m.channelId === target.id) });
          break;
        }
        case "room-update": {
          if (room.ownerId !== peer.clientId) return;
          const nextPin = "pin" in msg ? resolveNewPin(msg.pin) : null;
          if (nextPin?.status === "invalid") {
            sendJson(socket, { type: "error", code: "PIN_INVALID", message: "PIN tam 4 haneli olmalı." });
            return;
          }
          if (typeof msg.name === "string" && msg.name.trim()) room.name = msg.name.trim().slice(0, 32);
          if ("iconUrl" in msg) room.iconUrl = msg.iconUrl || undefined;
          if (nextPin) room.pin = nextPin.status === "set" ? nextPin.pin : undefined;
          persist();
          broadcastRoom(joinedRoomId, { type: "room-updated", name: room.name, iconUrl: room.iconUrl, hasPin: Boolean(room.pin) });
          break;
        }
        case "channel-delete": {
          const callerRole = roleOf(room, peer.clientId);
          const cid = String(msg.channelId || "");
          const requestId =
            typeof msg.requestId === "string" && msg.requestId.length > 0 && msg.requestId.length <= 64
              ? msg.requestId
              : undefined;
          const target = room.channels.find((c) => c.id === cid);
          const sendDeleteError = (code, message) =>
            sendJson(socket, { type: "error", code, message, channelId: cid, ...(requestId ? { requestId } : {}) });
          if (callerRole === "member") {
            sendDeleteError("CHANNEL_DELETE_DENIED", "Bu kanalı silme yetkin yok.");
            return;
          }
          if (!target) {
            sendDeleteError("CHANNEL_DELETE_NOT_FOUND", "Kanal bulunamadı.");
            return;
          }
          if (target.minRole === "owner" && callerRole !== "owner") {
            sendDeleteError("CHANNEL_DELETE_DENIED", "Bu kanalı silme yetkin yok.");
            return;
          }
          const sameKindCount = room.channels.filter(
            (c) => c.kind === target.kind
          ).length;
          if (sameKindCount <= 1) {
            sendDeleteError("CHANNEL_DELETE_LAST_CHANNEL", "Her türden en az bir kanal kalmalı.");
            return;
          }
          if (target.pin && callerRole !== "owner") {
            const pinInput = String(msg.pin ?? "");
            if (!pinInput.trim()) {
              sendDeleteError("CHANNEL_DELETE_PIN_REQUIRED", "Kanal PIN'i gerekli.");
              return;
            }
            const limitKey = limitKeyFor(`channel-delete:${target.id}`, room.roomId, remoteAddr);
            const attempt = evaluateDualPinAttempt(
              pinLimits,
              limitKey,
              `channel-delete-global:${room.roomId}:${target.id}`,
              () => pinMatches(pinInput, target.pin)
            );
            if (attempt.nextState) pinLimits = attempt.nextState;
            if (attempt.state === "locked") {
              sendJson(socket, {
                type: "error",
                code: "CHANNEL_DELETE_RATE_LIMITED",
                retryAfterMs: attempt.lockMs,
                message: pinRateLimitedMessage(attempt.lockMs),
                channelId: cid,
                ...(requestId ? { requestId } : {}),
              });
              return;
            }
            if (attempt.state === "invalid") {
              sendJson(
                socket,
                pinAttemptErrorPayload("CHANNEL_DELETE_PIN_INVALID", attempt.remaining, {
                  channelId: cid,
                  ...(requestId ? { requestId } : {}),
                })
              );
              return;
            }
          }
          room.channels = room.channels.filter((c) => c.id !== target.id);
          for (const [, p] of roomMap.entries()) {
            if (p.channelId === target.id) {
              p.channelId = null;
              p.streaming = false;
              p.streamingPending = false;
              broadcastRoom(joinedRoomId, { type: "peer-updated", peer: p });
            }
          }
          for (const [key, pending] of pendingLeaves.entries()) {
            if (!key.startsWith(`${joinedRoomId}|`)) continue;
            if (pending.peer.channelId === target.id) {
              pending.peer.channelId = null;
              pending.peer.streaming = false;
              pending.peer.streamingPending = false;
              broadcastRoom(joinedRoomId, { type: "peer-updated", peer: pending.peer });
            }
          }
          persist();
          broadcastChannels(joinedRoomId);
          break;
        }
        case "member-set-role": {
          if (room.ownerId !== peer.clientId) return;
          const targetId = String(msg.targetClientId || "");
          const nextRole = msg.role === "admin" ? "admin" : "member";
          if (!targetId || targetId === room.ownerId) return;
          const admins = new Set(room.adminIds || []);
          if (nextRole === "admin") admins.add(targetId);
          else admins.delete(targetId);
          room.adminIds = Array.from(admins);
          room.members = (room.members || []).map((m) => m.clientId === targetId ? { ...m, role: nextRole } : m);
          const onlineTarget = findPeerSocket(joinedRoomId, targetId);
          if (onlineTarget) {
            onlineTarget[1].role = nextRole;
            broadcastRoom(joinedRoomId, { type: "peer-updated", peer: onlineTarget[1] });
          }
          persist();
          broadcastRoom(joinedRoomId, { type: "members-updated", members: room.members });
          broadcastChannels(joinedRoomId);
          if (onlineTarget) {
            const requests = rejoinRequestsListFor(joinedRoomId);
            if (requests.length > 0) {
              sendJson(onlineTarget[0], {
                type: "rejoin-requests-updated",
                requests: nextRole === "admin" ? requests : [],
              });
            }
          }
          break;
        }
        case "transfer-ownership": {
          if (room.ownerId !== peer.clientId) {
            sendJson(socket, {
              type: "error",
              code: "FORBIDDEN",
              message: "Bu işlem için sunucu sahibi olman gerekir.",
            });
            return;
          }
          const targetId = String(msg.targetClientId || "");
          if (!targetId || targetId === peer.clientId) {
            sendJson(socket, {
              type: "error",
              code: "INVALID_TARGET",
              message: "Geçersiz hedef üye.",
            });
            return;
          }
          const hasMember = Boolean(room.members?.some((m) => m.clientId === targetId));
          if (!hasMember) {
            sendJson(socket, {
              type: "error",
              code: "MEMBER_NOT_FOUND",
              message: "Üye bu sunucuda bulunamadı.",
            });
            return;
          }
          const previousOwnerId = room.ownerId;
          room.ownerId = targetId;
          const admins = new Set((room.adminIds || []).filter((id) => id !== targetId));
          admins.add(previousOwnerId);
          room.adminIds = Array.from(admins);
          room.members = (room.members || []).map((m) => {
            if (m.clientId === targetId) return { ...m, isOwner: true, role: "owner" };
            if (m.clientId === previousOwnerId) return { ...m, isOwner: false, role: "admin" };
            return m;
          });
          const onlinePrev = findPeerSocket(joinedRoomId, previousOwnerId);
          if (onlinePrev) {
            onlinePrev[1].isOwner = false;
            onlinePrev[1].role = "admin";
            broadcastRoom(joinedRoomId, { type: "peer-updated", peer: onlinePrev[1] });
          }
          const onlineTarget = findPeerSocket(joinedRoomId, targetId);
          if (onlineTarget) {
            onlineTarget[1].isOwner = true;
            onlineTarget[1].role = "owner";
            broadcastRoom(joinedRoomId, { type: "peer-updated", peer: onlineTarget[1] });
          }
          const pendingTarget = pendingLeaves.get(pendingKey(joinedRoomId, targetId));
          if (pendingTarget) {
            pendingTarget.peer.isOwner = true;
            pendingTarget.peer.role = "owner";
          }
          persist();
          broadcastRoom(joinedRoomId, {
            type: "ownership-transferred",
            ownerId: room.ownerId,
            previousOwnerId,
          });
          broadcastRoom(joinedRoomId, { type: "members-updated", members: room.members });
          broadcastChannels(joinedRoomId);
          if (onlineTarget) {
            const requests = rejoinRequestsListFor(joinedRoomId);
            if (requests.length > 0) {
              sendJson(onlineTarget[0], { type: "rejoin-requests-updated", requests });
            }
          }
          break;
        }
        case "voice-disconnect": {
          const targetId = String(msg.targetPeerId || "");
          if (!canModeratePeer(room, peer.clientId, targetId)) return;
          const target = findPeerSocket(joinedRoomId, targetId);
          if (!target || !target[1].channelId) return;
          // Yalnız ses bağlantısı kesilir; sunucu/sohbet oturumu açık kalır.
          target[1].channelId = null;
          target[1].streaming = false;
          target[1].streamingPending = false;
          target[1].streamInfo = undefined;
          // Otomatik reconnect eski kanalı geri yüklemesin; açık katılım temizler.
          target[1].voiceRestoreBlocked = true;
          voiceRestoreBlockedSet.add(targetId);
          broadcastRoom(joinedRoomId, { type: "peer-updated", peer: target[1] });
          const timersChanged = syncVoiceTimers(room, roomPeers(joinedRoomId));
          if (timersChanged) {
            persist();
            broadcastChannels(joinedRoomId);
          }
          pruneAllEmptyChannelMusic(joinedRoomId);
          break;
        }
        case "move-peer": {
          const callerRole = roleOf(room, peer.clientId);
          if (callerRole === "member") return;
          const targetId = String(msg.targetPeerId || "");
          const targetCh = room.channels.find((c) => c.id === msg.targetChannelId && c.kind === "voice");
          const target = findPeerSocket(joinedRoomId, targetId);
          if (!targetCh || !target || !target[1].channelId) return;
          if (targetId !== peer.clientId && roleRank(callerRole) <= roleRank(roleOf(room, targetId))) return;
          if (!canAccessChannel(room, target[1].clientId, targetCh)) return;
          const prevChannelId = target[1].channelId;
          target[1].channelId = targetCh.id;
          const timersChanged = syncVoiceTimers(room, roomPeers(joinedRoomId));
          if (timersChanged) persist();
          broadcastRoom(joinedRoomId, { type: "peer-updated", peer: target[1] });
          if (timersChanged) broadcastChannels(joinedRoomId);
          if (prevChannelId && prevChannelId !== targetCh.id) pruneAllEmptyChannelMusic(joinedRoomId);
          break;
        }
        case "rotate-invite": {
          if (room.ownerId !== peer.clientId) return;
          const nextInviteCode = allocateUniqueInvite();
          if (!nextInviteCode) {
            sendJson(socket, {
              type: "error",
              code: "INVITE_EXHAUSTED",
              message: "Davet kodu üretilemedi. Lütfen tekrar deneyin.",
            });
            return;
          }
          room.inviteCode = nextInviteCode;
          persist();
          broadcastRoom(joinedRoomId, {
            type: "invite-rotated",
            inviteCode: room.inviteCode,
          });
          break;
        }
        case "rejoin-decision": {
          const callerRole = roleOf(room, peer.clientId);
          if (callerRole !== "owner" && callerRole !== "admin") return;
          const targetClientId = String(msg.targetClientId || "").trim();
          if (!targetClientId || typeof msg.approve !== "boolean") return;

          const { removed, requests } = removeRejoinRequest(joinedRoomId, targetClientId);
          if (removed) {
            broadcastToModerators(joinedRoomId, {
              type: "rejoin-requests-updated",
              requests,
            });
          }

          const waitingEntries = Array.from(pendingRejoinSockets.entries()).filter(
            ([, entry]) => entry.roomId === joinedRoomId && entry.pendingHello.clientId === targetClientId
          );

          if (msg.approve) {
            clearKickedClient(joinedRoomId, targetClientId);
            voiceRestoreBlockedSet.delete(targetClientId);
            if (waitingEntries.length > 0) {
              const [targetSocket, entry] = waitingEntries[waitingEntries.length - 1];
              for (const [dupSocket] of waitingEntries.slice(0, -1)) {
                pendingRejoinSockets.delete(dupSocket);
                try {
                  dupSocket.end();
                } catch {
                  // ignore
                }
              }
              pendingRejoinSockets.delete(targetSocket);
              if (entry.pendingHello.clientSecretHash) {
                const secretsMap = getSecretMap(joinedRoomId);
                if (!secretsMap.has(targetClientId)) {
                  secretsMap.set(targetClientId, entry.pendingHello.clientSecretHash);
                }
              }
              await admitPeer(
                targetSocket,
                room,
                {
                  ...entry.pendingHello,
                  action: "join",
                  broadcastMembersUpdated: true,
                },
                entry.setJoinedRoomId
              );
            }
          } else {
            for (const [targetSocket] of waitingEntries) {
              pendingRejoinSockets.delete(targetSocket);
              sendJson(targetSocket, {
                type: "rejoin-rejected",
                roomId: room.roomId,
                roomName: room.name,
              });
              try {
                targetSocket.end();
              } catch {
                // ignore
              }
            }
          }
          break;
        }
        case "kick-peer": {
          const targetId = String(msg.targetPeerId || "");
          if (!canModeratePeer(room, peer.clientId, targetId)) return;
          const targets = Array.from(roomMap.entries()).filter(([, p]) => p.clientId === targetId);
          const pendingTarget = clearPendingLeave(joinedRoomId, targetId);
          const hadMember = Boolean(room.members?.some((m) => m.clientId === targetId));
          const hadAdmin = Boolean(room.adminIds?.includes(targetId));
          if (targets.length === 0 && !pendingTarget && !hadMember && !hadAdmin) return;

          // Kick anında oturum devamı geçersizleşir; bilinçli `join` etkilenmez.
          markKickedClient(joinedRoomId, targetId);
          getSecretMap(joinedRoomId).delete(targetId);

          if (targets.length > 0) {
            for (const [targetSocket] of targets) {
              roomMap.delete(targetSocket);
              sendJson(targetSocket, {
                type: "kicked",
                roomId: room.roomId,
                code: "KICKED_BY_MODERATOR",
                reason: "Yetkili tarafından çıkarıldın.",
              });
              targetSocket.end();
            }
            broadcastRoom(joinedRoomId, {
              type: "peer-left",
              clientId: targetId,
            });
          } else if (pendingTarget) {
            // Bekleme penceresindeki üye kick ile gerçekten ayrılmış sayılır.
            broadcastRoom(joinedRoomId, {
              type: "peer-left",
              clientId: targetId,
            });
          }

          if (hadMember) room.members = (room.members || []).filter((m) => m.clientId !== targetId);
          if (hadAdmin) room.adminIds = (room.adminIds || []).filter((id) => id !== targetId);
          const timersChanged = syncVoiceTimers(room, roomPeers(joinedRoomId));
          if (hadMember || hadAdmin || timersChanged) {
            persist();
          }
          if (hadMember) {
            broadcastRoom(joinedRoomId, {
              type: "members-updated",
              members: room.members,
            });
          }
          if (timersChanged) {
            broadcastChannels(joinedRoomId);
          }
          break;
        }
        case "leave-room": {
          const rid = joinedRoomId;
          const leavingId = peer.clientId;
          joinedRoomId = null;

          const leavingSockets = Array.from(roomMap.entries()).filter(([, p]) => p.clientId === leavingId);
          for (const [targetSocket] of leavingSockets) {
            roomMap.delete(targetSocket);
            try {
              targetSocket.end();
            } catch {
              // ignore
            }
          }
          roomMap.delete(socket);

          clearPendingLeave(rid, leavingId);
          voiceRestoreBlockedSet.delete(leavingId);
          getSecretMap(rid).delete(leavingId);

          const remainingMembers = (room.members || []).filter((m) => m.clientId !== leavingId);
          if (remainingMembers.length === 0) {
            for (const [key, pending] of pendingLeaves.entries()) {
              if (key.startsWith(`${rid}|`)) {
                clearTimeout(pending.timer);
                pendingLeaves.delete(key);
              }
            }
            for (const [waitingSocket, entry] of Array.from(pendingRejoinSockets.entries())) {
              if (entry.roomId === rid) {
                pendingRejoinSockets.delete(waitingSocket);
                try {
                  waitingSocket.end();
                } catch {
                  // ignore
                }
              }
            }
            delete state.rooms[rid];
            if (state.kicks?.[rid]) delete state.kicks[rid];
            if (state.rejoinRequests?.[rid]) delete state.rejoinRequests[rid];
            activeRooms.delete(rid);
            roomMemberSecrets.delete(rid);
            roomTokenKeys.delete(rid);
            roomAttachments.delete(rid);
            roomUploadLimits.delete(rid);
            roomMusic.delete(rid);
            persist();
            break;
          }

          room.members = remainingMembers;
          room.adminIds = (room.adminIds || []).filter((id) => id !== leavingId);

          broadcastRoom(rid, { type: "peer-left", clientId: leavingId });

          let ownerChanged = false;
          let previousOwnerId = "";
          if (room.ownerId === leavingId) {
            const remainingIds = new Set(remainingMembers.map((m) => m.clientId));
            const nextOwnerId =
              (room.adminIds || []).find((id) => remainingIds.has(id)) ||
              remainingMembers[0].clientId;
            previousOwnerId = room.ownerId;
            room.ownerId = nextOwnerId;
            room.adminIds = (room.adminIds || []).filter((id) => id !== nextOwnerId);
            room.members = remainingMembers.map((m) =>
              m.clientId === nextOwnerId ? { ...m, isOwner: true, role: "owner" } : m
            );
            ownerChanged = true;

            for (const [, p] of roomMap.entries()) {
              if (p.clientId === nextOwnerId) {
                p.isOwner = true;
                p.role = "owner";
                broadcastRoom(rid, { type: "peer-updated", peer: p });
              }
            }
            const pendingTarget = pendingLeaves.get(pendingKey(rid, nextOwnerId));
            if (pendingTarget) {
              pendingTarget.peer.isOwner = true;
              pendingTarget.peer.role = "owner";
            }
          }

          const timersChanged = syncVoiceTimers(room, roomPeers(rid));
          persist();
          if (ownerChanged) {
            broadcastRoom(rid, {
              type: "ownership-transferred",
              ownerId: room.ownerId,
              previousOwnerId,
            });
            broadcastChannels(rid);
          } else if (timersChanged) {
            broadcastChannels(rid);
          }
          pruneAllEmptyChannelMusic(rid);
          broadcastRoom(rid, {
            type: "members-updated",
            members: room.members,
          });
          break;
        }
      }
    };

    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const { messages, remaining } = decodeWsFrames(buffer);
      buffer = remaining;
      for (const m of messages) {
        if (m.kind === "close") {
          socket.end();
          cleanup(true);
        } else if (m.kind === "ping") {
          const pong = Buffer.alloc(2 + m.payload.length);
          pong[0] = 0x8a;
          pong[1] = m.payload.length;
          m.payload.copy(pong, 2);
          socket.write(pong);
        } else if (m.kind === "text") {
          msgChain = msgChain.then(() => handleText(m.text)).catch(() => {});
        }
      }
    });

    socket.on("close", () => cleanup(true));
    socket.on("error", () => cleanup(true));
  });

  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const srv = createKordonDevServer();
  srv.listen(port, "127.0.0.1", () => {
    console.log(`Kordon local dev server listening on ws://127.0.0.1:${port}/ws`);
  });
}

