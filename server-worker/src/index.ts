import { DurableObject } from "cloudflare:workers";
import {
  computeMediaToken,
  consumeUploadQuota,
  normalizeClientSecret,
  sha256Hex,
  verifyClientSecret,
  verifyRoomMediaAuth,
  type UploadLimitEntry,
} from "../shared/auth.js";
import { bindChatMentions } from "../shared/chatIdentities.js";
import { pinMatches, resolveNewPin } from "../shared/pin.js";
import {
  PIN_ERROR_CODES,
  createPinLimitState,
  evaluateDualPinAttempt,
  pinAttemptErrorPayload,
  pinRateLimitedMessage,
  type PinLimitState,
} from "../shared/pinRateLimit.js";
import {
  canAccessChannel,
  canModeratePeer,
  canPeerSignal,
  canRestoreVoiceChannel,
  canSeeChannel,
  roleOf,
  roleRank,
} from "../shared/roomPolicy.js";
import { memberReconnectGraceMs } from "../shared/membershipGrace.js";
import {
  isDmChannelId,
  isDmParticipant,
  otherDmParticipant,
  pruneRoomMessages,
} from "../shared/dmChannel.js";
import {
  KICKED_RECONNECT_CODE,
  KICKED_RECONNECT_MESSAGE,
  isKickedReconnectBlocked,
  shouldMarkStreamPending,
} from "../shared/sessionResume.js";
import {
  MAX_MUSIC_QUEUE,
  applySavedPlaylistAction,
  applyVoiceMusicAction,
  parseYouTubePlaylistHtml,
  parseYouTubePlaylistXml,
  parseYouTubeRadioHtml,
  parseYouTubeRadioJson,
  type SavedMusicPlaylistData,
  type SavedPlaylistActionInput,
  type VoiceMusicActionInput,
  type VoiceMusicStateData,
} from "../shared/voiceMusic.js";

interface Env {
  ROOM_HUB: DurableObjectNamespace<RoomHub>;
  INVITE_REGISTRY: DurableObjectNamespace<InviteRegistry>;
  ASSETS?: Fetcher;
  CF_TURN_TOKEN_ID?: string;
  CF_TURN_API_TOKEN?: string;
}

type RoleId = "owner" | "admin" | "member";
type ChannelAccessLevel = "everyone" | "admin" | "owner";

interface ChannelInfo {
  id: string;
  name: string;
  kind: "text" | "voice";
  order: number;
  minRole?: ChannelAccessLevel;
  pin?: string;
  unlockedBy?: string[];
  voiceStartedAt?: number | null;
}

type PresenceStatus = "online" | "idle" | "dnd" | "invisible";

interface GameActivity {
  name: string;
  startedAt: number;
  detail?: string;
}

interface PeerState {
  clientId: string;
  nickname: string;
  avatarColor?: string;
  avatarUrl?: string;
  presenceStatus?: PresenceStatus;
  activity?: GameActivity | null;
  channelId: string | null;
  muted: boolean;
  deafened: boolean;
  streaming: boolean;
  /**
   * Yayıncının soketi kısa süre koptu; yayının sürüp sürmediği henüz
   * bilinmiyor. `streaming === false` bu durumda bilinçli durdurma değildir.
   */
  streamingPending?: boolean;
  /** Yetkili ses bağlantısını kesti; otomatik reconnect eski kanalı geri yüklemez. */
  voiceRestoreBlocked?: boolean;
  streamInfo?: {
    label: string;
    fps: number;
    bitrateMbps: number;
    viewerCount: number;
  };
  isOwner: boolean;
  role?: RoleId;
}

function sanitizeAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  if (raw.startsWith("data:image/webp;base64,") && raw.length <= 48_000) {
    return raw;
  }
  return undefined;
}

function sanitizePresence(raw: unknown): PresenceStatus {
  if (raw === "online" || raw === "idle" || raw === "dnd" || raw === "invisible") {
    return raw;
  }
  return "online";
}

function sanitizeActivity(raw: unknown): GameActivity | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== "string" || !obj.name.trim()) return null;
  const startedAt =
    typeof obj.startedAt === "number" && Number.isFinite(obj.startedAt)
      ? obj.startedAt
      : Date.now();
  const detail =
    typeof obj.detail === "string" && obj.detail.trim()
      ? obj.detail.trim().slice(0, 64)
      : undefined;
  return { name: obj.name.trim().slice(0, 48), startedAt, detail };
}

interface ChatAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  url: string;
}

interface ChatReplyRef {
  clientId?: string;
  id: string;
  nickname: string;
  text: string;
}

interface ChatMessage {
  mentionIds?: Record<string, string>;
  id: string;
  channelId: string;
  clientId: string;
  nickname: string;
  avatarColor?: string;
  text: string;
  imageDataUrl?: string;
  attachment?: ChatAttachment;
  replyTo?: ChatReplyRef;
  reactions?: Record<string, string[]>;
  createdAt: number;
  editedAt?: number;
}

interface RoomMember {
  clientId: string;
  nickname: string;
  avatarColor?: string;
  avatarUrl?: string;
  isOwner: boolean;
  role?: RoleId;
  lastSeenAt: number;
}

interface RejoinRequest {
  clientId: string;
  nickname: string;
  avatarColor?: string;
  avatarUrl?: string;
  requestedAt: number;
}

interface PersistedRoom {
  roomId: string;
  name: string;
  inviteCode: string;
  iconUrl?: string;
  pin?: string;
  ownerId: string;
  adminIds?: string[];
  channels: ChannelInfo[];
  members?: RoomMember[];
  messages: ChatMessage[];
  musicPlaylists?: SavedMusicPlaylistData[];
}

/**
 * Platformun verdiği istemci adresinden (CF-Connecting-IP) odaya özel, ham
 * adresi içermeyen opak bir sınırlayıcı anahtarı üretir.
 */
async function hashedLimitKey(rawIp: string | null, roomId: string): Promise<string> {
  if (!rawIp) return "";
  const data = new TextEncoder().encode(`${roomId}|${rawIp}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}

function projectChannelsFor(room: PersistedRoom, clientId: string): Array<Record<string, unknown>> {
  const role = roleOf(room, clientId);
  return room.channels
    .filter((ch) => canSeeChannel(role, ch.minRole))
    .map(({ pin, unlockedBy, ...rest }) => ({
      ...rest,
      hasPin: Boolean(pin),
      unlocked: !pin || room.ownerId === clientId || Boolean(unlockedBy?.includes(clientId)),
    }));
}

function syncVoiceTimers(room: PersistedRoom, peers: Iterable<PeerState>): boolean {
  const active = Array.from(peers);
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

function defaultChannels(locale?: unknown): ChannelInfo[] {
  const isTurkish =
    typeof locale !== "string" || !locale.trim() || locale.toLowerCase().startsWith("tr");
  return [
    { id: "txt-genel", name: isTurkish ? "genel" : "general", kind: "text", order: 0 },
    { id: "vc-genel", name: isTurkish ? "Genel" : "General", kind: "voice", order: 1 },
  ];
}

function normalizeRoom(room: PersistedRoom): PersistedRoom {
  let changed = false;
  const channels: ChannelInfo[] = room.channels.map((ch, idx) => {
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
  const members = Array.isArray(room.members) ? room.members : [];
  if (!Array.isArray(room.members)) changed = true;
  return changed ? { ...room, channels, members, messages } : room;
}

function upsertRoomMember(room: PersistedRoom, peer: PeerState): void {
  const entry: RoomMember = {
    clientId: peer.clientId,
    nickname: peer.nickname,
    avatarColor: peer.avatarColor,
    avatarUrl: peer.avatarUrl,
    isOwner: peer.isOwner,
    role: roleOf(room, peer.clientId),
    lastSeenAt: Date.now(),
  };
  const rest = (room.members || []).filter((m) => m.clientId !== peer.clientId);
  room.members = [entry, ...rest].slice(0, 50);
}

const INVITE_CODE_PATTERN = /^[A-Z0-9]{3}-[A-Z0-9]{4}$/;
const INVITE_ALLOCATION_ATTEMPTS = 10;

function generateInviteCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "KRD-";
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 4; i += 1) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

function inviteKey(inviteCode: string): string {
  return `inv:${inviteCode.toUpperCase()}`;
}

function roomInviteKey(roomId: string): string {
  return `room-invite:${roomId}`;
}

const STUN_ONLY_SERVERS: Array<Record<string, unknown>> = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
];

function corsHeaders(): Record<string, string> {
  return {
    // safe-anything:ignore code.cors-wildcard
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Kordon-Client-Id, X-Kordon-Media-Token",
  };
}

function extractMediaAuth(request: Request, url: URL): { roomId: string; cid: string; token: string } {
  const roomId = (url.searchParams.get("roomId") || request.headers.get("X-Kordon-Room-Id") || "").trim();
  const cid = (url.searchParams.get("cid") || request.headers.get("X-Kordon-Client-Id") || "").trim();
  const token = (url.searchParams.get("token") || request.headers.get("X-Kordon-Media-Token") || "").trim();
  return { roomId, cid, token };
}

export class InviteRegistry extends DurableObject<Env> {
  /** Registers a code for a room without ever stealing an existing owner's code. */
  async registerInvite(inviteCode: string, roomId: string): Promise<boolean> {
    const normalized = String(inviteCode || "").trim().toUpperCase();
    if (!INVITE_CODE_PATTERN.test(normalized) || !roomId) return false;
    return this.ctx.storage.transaction(async (txn) => {
      const owner = await txn.get<string>(inviteKey(normalized));
      if (owner && owner !== roomId) return false;
      await txn.put(inviteKey(normalized), roomId);
      await txn.put(roomInviteKey(roomId), normalized);
      return true;
    });
  }

  async deleteInvite(inviteCode: string): Promise<void> {
    await this.ctx.storage.delete(inviteKey(inviteCode));
  }

  async releaseInvite(inviteCode: string): Promise<void> {
    const normalized = String(inviteCode || "").trim().toUpperCase();
    if (!normalized) return;
    await this.ctx.storage.transaction(async (txn) => {
      const key = inviteKey(normalized);
      const ownerRoomId = await txn.get<string>(key);
      await txn.delete(key);
      if (ownerRoomId) {
        const currentCode = await txn.get<string>(roomInviteKey(ownerRoomId));
        if (currentCode === normalized) {
          await txn.delete(roomInviteKey(ownerRoomId));
        }
      }
    });
  }

  async resolveInvite(inviteCode: string): Promise<string | null> {
    const val = await this.ctx.storage.get<string>(inviteKey(inviteCode));
    return val ?? null;
  }

  /**
   * Atomically reserves an invite code owned by `roomId`. Repeated calls for the
   * same room return the code it already owns (idempotent); codes owned by other
   * rooms are never overwritten. Returns null when no code could be reserved.
   */
  async reserveInvite(roomId: string): Promise<string | null> {
    if (!roomId) return null;
    return this.ctx.storage.transaction(async (txn) => {
      const existing = await txn.get<string>(roomInviteKey(roomId));
      if (existing && (await txn.get<string>(inviteKey(existing))) === roomId) {
        return existing;
      }
      for (let attempt = 0; attempt < INVITE_ALLOCATION_ATTEMPTS; attempt += 1) {
        const code = generateInviteCode();
        if (await txn.get<string>(inviteKey(code))) continue;
        await txn.put(inviteKey(code), roomId);
        await txn.put(roomInviteKey(roomId), code);
        return code;
      }
      return null;
    });
  }

  /**
   * Atomically allocates a replacement code for `roomId`, then retires the
   * previous one only if this room still owns it. Returns null on exhaustion,
   * leaving the previous mapping untouched.
   */
  async rotateInvite(roomId: string, previousCode?: string): Promise<string | null> {
    if (!roomId) return null;
    return this.ctx.storage.transaction(async (txn) => {
      const previous =
        String(previousCode || "").trim().toUpperCase() ||
        (await txn.get<string>(roomInviteKey(roomId))) ||
        "";
      for (let attempt = 0; attempt < INVITE_ALLOCATION_ATTEMPTS; attempt += 1) {
        const code = generateInviteCode();
        if (code === previous) continue;
        if (await txn.get<string>(inviteKey(code))) continue;
        await txn.put(inviteKey(code), roomId);
        await txn.put(roomInviteKey(roomId), code);
        if (previous) {
          const owner = await txn.get<string>(inviteKey(previous));
          if (owner === roomId) await txn.delete(inviteKey(previous));
        }
        return code;
      }
      return null;
    });
  }
}

interface PendingHelloDetails {
  clientId: string;
  nickname: string;
  avatarColor: string;
  avatarUrl?: string;
  presenceStatus: PresenceStatus;
  activity: GameActivity | null;
  muted?: boolean;
  deafened?: boolean;
  clientSecretHash?: string;
}

interface SocketAttachment {
  peer: PeerState | null;
  limitKey: string;
  roomIdHint: string;
  pendingRejoin?: boolean;
  pendingHello?: PendingHelloDetails | null;
}

interface PendingLeaveEntry {
  peer: PeerState;
  expiresAt: number;
}

export class RoomHub extends DurableObject<Env> {
  private disconnectedSockets = new WeakSet<WebSocket>();
  private cachedPendingLeaves: Record<string, PendingLeaveEntry> | null = null;
  private cachedVoiceRestoreBlocked: string[] | null = null;
  private kickedClients: Record<string, number> | null = null;
  private cachedRejoinRequests: Record<string, RejoinRequest> | null = null;
  private cachedRoom: PersistedRoom | null = null;
  private cachedPinLimits: PinLimitState | null = null;
  private cachedMemberSecrets: Record<string, string> | null = null;
  private cachedRoomTokenKey: string | null = null;
  private cachedUploadLimits: Record<string, UploadLimitEntry> | null = null;
  private cachedMusicByChannel: Map<string, VoiceMusicStateData> | null = null;
  private pinAttemptChain: Promise<unknown> = Promise.resolve();

  private getAttachment(ws: WebSocket): SocketAttachment {
    const att = ws.deserializeAttachment() as Partial<SocketAttachment> | null;
    return {
      peer: att?.peer ?? null,
      limitKey: att?.limitKey || "shared",
      roomIdHint: att?.roomIdHint || "",
      pendingRejoin: Boolean(att?.pendingRejoin),
      pendingHello: att?.pendingHello ?? null,
    };
  }

  private getPeer(ws: WebSocket): PeerState | null {
    const att = this.getAttachment(ws);
    if (att.pendingRejoin) return null;
    return att.peer;
  }

  private setPeer(ws: WebSocket, peer: PeerState | null): void {
    const prev = this.getAttachment(ws);
    ws.serializeAttachment({
      peer,
      limitKey: prev.limitKey,
      roomIdHint: prev.roomIdHint,
      pendingRejoin: false,
      pendingHello: null,
    } satisfies SocketAttachment);
  }

  private setPendingRejoinAttachment(ws: WebSocket, pendingHello: PendingHelloDetails): void {
    const prev = this.getAttachment(ws);
    ws.serializeAttachment({
      peer: null,
      limitKey: prev.limitKey,
      roomIdHint: prev.roomIdHint,
      pendingRejoin: true,
      pendingHello,
    } satisfies SocketAttachment);
  }

  private clearPendingRejoinAttachment(ws: WebSocket): void {
    const prev = this.getAttachment(ws);
    ws.serializeAttachment({
      peer: null,
      limitKey: prev.limitKey,
      roomIdHint: prev.roomIdHint,
      pendingRejoin: false,
      pendingHello: null,
    } satisfies SocketAttachment);
  }

  private getActiveSockets(): Array<[WebSocket, PeerState]> {
    const active: Array<[WebSocket, PeerState]> = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (att.peer && !att.pendingRejoin) active.push([ws, att.peer]);
    }
    return active;
  }

  private getPendingRejoinSockets(clientId?: string): Array<[WebSocket, PendingHelloDetails]> {
    const waiting: Array<[WebSocket, PendingHelloDetails]> = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (!att.pendingRejoin || !att.pendingHello) continue;
      if (clientId && att.pendingHello.clientId !== clientId) continue;
      waiting.push([ws, att.pendingHello]);
    }
    return waiting;
  }

  private async loadPinLimits(): Promise<PinLimitState> {
    if (this.cachedPinLimits) return this.cachedPinLimits;
    const raw = await this.ctx.storage.get<PinLimitState>("pin-limits");
    this.cachedPinLimits =
      raw && typeof raw === "object" && raw.entries ? raw : createPinLimitState();
    return this.cachedPinLimits;
  }

  private async savePinLimits(next: PinLimitState): Promise<void> {
    this.cachedPinLimits = next;
    await this.ctx.storage.put("pin-limits", next);
  }

  private limitKey(ws: WebSocket): string {
    return this.getAttachment(ws).limitKey || "shared";
  }

  private async loadMemberSecrets(): Promise<Record<string, string>> {
    if (this.cachedMemberSecrets) return this.cachedMemberSecrets;
    const raw = await this.ctx.storage.get<Record<string, string>>("member-secrets");
    this.cachedMemberSecrets =
      raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    return this.cachedMemberSecrets;
  }

  private async saveMemberSecrets(next: Record<string, string>): Promise<void> {
    this.cachedMemberSecrets = next;
    await this.ctx.storage.put("member-secrets", next);
  }

  private async getRoomTokenKey(): Promise<string | null> {
    if (this.cachedRoomTokenKey) return this.cachedRoomTokenKey;
    const raw = await this.ctx.storage.get<string>("room-token-key");
    if (raw) this.cachedRoomTokenKey = raw;
    return raw ?? null;
  }

  private async getOrCreateRoomTokenKey(): Promise<string> {
    const existing = await this.getRoomTokenKey();
    if (existing) return existing;
    const created = crypto.randomUUID() + crypto.randomUUID();
    this.cachedRoomTokenKey = created;
    await this.ctx.storage.put("room-token-key", created);
    return created;
  }

  private async loadUploadLimits(): Promise<Record<string, UploadLimitEntry>> {
    if (this.cachedUploadLimits) return this.cachedUploadLimits;
    const raw = await this.ctx.storage.get<Record<string, UploadLimitEntry>>("upload-limits");
    this.cachedUploadLimits =
      raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    return this.cachedUploadLimits;
  }

  private async saveUploadLimits(next: Record<string, UploadLimitEntry>): Promise<void> {
    this.cachedUploadLimits = next;
    await this.ctx.storage.put("upload-limits", next);
  }

  private async loadVoiceRestoreBlocked(): Promise<string[]> {
    if (this.cachedVoiceRestoreBlocked) return this.cachedVoiceRestoreBlocked;
    const raw = await this.ctx.storage.get<string[]>("voice-restore-blocked");
    this.cachedVoiceRestoreBlocked = Array.isArray(raw) ? raw : [];
    return this.cachedVoiceRestoreBlocked;
  }

  private async isVoiceRestoreBlocked(clientId: string): Promise<boolean> {
    const list = await this.loadVoiceRestoreBlocked();
    return list.includes(clientId);
  }

  private async blockVoiceRestore(clientId: string): Promise<void> {
    const list = await this.loadVoiceRestoreBlocked();
    if (list.includes(clientId)) return;
    const next = [...list.slice(-199), clientId];
    this.cachedVoiceRestoreBlocked = next;
    await this.ctx.storage.put("voice-restore-blocked", next);
  }

  private async unblockVoiceRestore(clientId: string): Promise<void> {
    const list = await this.loadVoiceRestoreBlocked();
    if (!list.includes(clientId)) return;
    const next = list.filter((id) => id !== clientId);
    this.cachedVoiceRestoreBlocked = next;
    await this.ctx.storage.put("voice-restore-blocked", next);
  }

  private async loadPendingLeaves(): Promise<Record<string, PendingLeaveEntry>> {
    if (this.cachedPendingLeaves) return this.cachedPendingLeaves;
    const raw = await this.ctx.storage.get<Record<string, PendingLeaveEntry>>("pending-leaves");
    this.cachedPendingLeaves =
      raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    return this.cachedPendingLeaves;
  }

  private async syncPendingAlarm(entries: Record<string, PendingLeaveEntry>): Promise<void> {
    const deadlines = Object.values(entries).map((e) => e.expiresAt);
    if (deadlines.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(Math.min(...deadlines));
  }

  private async savePendingLeaves(next: Record<string, PendingLeaveEntry>): Promise<void> {
    this.cachedPendingLeaves = next;
    await this.ctx.storage.put("pending-leaves", next);
    await this.syncPendingAlarm(next);
  }

  private async loadKickedClients(): Promise<Record<string, number>> {
    if (this.kickedClients) return this.kickedClients;
    const raw = await this.ctx.storage.get<Record<string, number>>("kicked-clients");
    this.kickedClients =
      raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    return this.kickedClients;
  }

  private async markKickedClient(clientId: string): Promise<void> {
    const current = await this.loadKickedClients();
    const entries = Object.entries(current)
      .filter(([id]) => id !== clientId)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 99);
    const next: Record<string, number> = { [clientId]: Date.now() };
    for (const [id, at] of entries) next[id] = at;
    this.kickedClients = next;
    await this.ctx.storage.put("kicked-clients", next);
  }

  private async clearKickedClient(clientId: string): Promise<void> {
    const current = await this.loadKickedClients();
    if (!(clientId in current)) return;
    const next = { ...current };
    delete next[clientId];
    this.kickedClients = next;
    await this.ctx.storage.put("kicked-clients", next);
  }

  private async isKickedClient(clientId: string): Promise<number | undefined> {
    const current = await this.loadKickedClients();
    const at = current[clientId];
    return Number.isFinite(at) ? at : undefined;
  }

  private async loadRejoinRequests(): Promise<Record<string, RejoinRequest>> {
    if (this.cachedRejoinRequests) return this.cachedRejoinRequests;
    const raw = await this.ctx.storage.get<Record<string, RejoinRequest>>("rejoin-requests");
    this.cachedRejoinRequests =
      raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    return this.cachedRejoinRequests;
  }

  private async saveRejoinRequests(next: Record<string, RejoinRequest>): Promise<void> {
    this.cachedRejoinRequests = next;
    await this.ctx.storage.put("rejoin-requests", next);
  }

  private rejoinRequestsList(map: Record<string, RejoinRequest>): RejoinRequest[] {
    return Object.values(map).sort((a, b) => b.requestedAt - a.requestedAt);
  }

  private async upsertRejoinRequest(req: RejoinRequest): Promise<RejoinRequest[]> {
    const current = await this.loadRejoinRequests();
    const rest = Object.values(current)
      .filter((r) => r.clientId !== req.clientId)
      .sort((a, b) => b.requestedAt - a.requestedAt)
      .slice(0, 24);
    const next: Record<string, RejoinRequest> = { [req.clientId]: req };
    for (const entry of rest) next[entry.clientId] = entry;
    await this.saveRejoinRequests(next);
    return this.rejoinRequestsList(next);
  }

  private async removeRejoinRequest(
    clientId: string
  ): Promise<{ removed: boolean; requests: RejoinRequest[] }> {
    const current = await this.loadRejoinRequests();
    if (!(clientId in current)) {
      return { removed: false, requests: this.rejoinRequestsList(current) };
    }
    const next = { ...current };
    delete next[clientId];
    await this.saveRejoinRequests(next);
    return { removed: true, requests: this.rejoinRequestsList(next) };
  }

  /**
   * PIN denemelerini DO icinde siraya sokar. Hem IP hem de oda-geneli kilit
   * kurallarini birlikte degerlendirir.
   */
  private async registerPinAttempt(
    ipKey: string,
    globalKey: string,
    verify: () => boolean
  ): Promise<{ state: "ok" | "invalid" | "locked"; remaining: number; retryAfterMs: number; lockMs: number }> {
    const run = this.pinAttemptChain.then(async () => {
      const limits = await this.loadPinLimits();
      const result = evaluateDualPinAttempt(limits, ipKey, globalKey, verify);
      if (result.nextState) {
        await this.savePinLimits(result.nextState);
      }
      return {
        state: result.state,
        remaining: result.remaining,
        retryAfterMs: result.retryAfterMs,
        lockMs: result.lockMs,
      };
    });
    this.pinAttemptChain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async loadRoom(): Promise<PersistedRoom | null> {
    if (this.cachedRoom) return this.cachedRoom;
    const raw = (await this.ctx.storage.get<PersistedRoom>("room")) ?? null;
    if (!raw) return null;
    const normalized = normalizeRoom(raw);
    this.cachedRoom = normalized;
    if (normalized !== raw) {
      await this.saveRoom(normalized);
    }
    return normalized;
  }

  private async saveRoom(room: PersistedRoom): Promise<void> {
    this.cachedRoom = room;
    await this.ctx.storage.put("room", room);
  }

  private async deleteStoredAttachment(attId: string | undefined): Promise<void> {
    if (!attId) return;
    await this.ctx.storage.delete(`att:${attId}`);
    const idx = await this.ctx.storage.get<string[]>("att_index");
    if (idx && idx.includes(attId)) {
      await this.ctx.storage.put("att_index", idx.filter((x) => x !== attId));
    }
  }

  private broadcast(payload: unknown, exclude?: WebSocket): void {
    const raw = JSON.stringify(payload);
    for (const [ws] of this.getActiveSockets()) {
      if (ws === exclude) continue;
      try {
        ws.send(raw);
      } catch {
        // ignore closed sockets
      }
    }
  }

  private broadcastToModerators(room: PersistedRoom, payload: unknown): void {
    const raw = JSON.stringify(payload);
    for (const [ws, p] of this.getActiveSockets()) {
      const role = roleOf(room, p.clientId);
      if (role !== "owner" && role !== "admin") continue;
      try {
        ws.send(raw);
      } catch {
        // ignore closed sockets
      }
    }
  }

  private canAccessMessageChannel(
    room: PersistedRoom,
    clientId: string,
    channelId: string,
    requirePeer = false
  ): boolean {
    if (isDmChannelId(channelId)) {
      if (!isDmParticipant(channelId, clientId)) return false;
      if (!requirePeer) return true;
      const other = otherDmParticipant(channelId, clientId);
      return Boolean(
        other &&
        (room.members?.some((m) => m.clientId === other) || this.findSocketByClientId(other))
      );
    }
    const ch = room.channels.find((c) => c.id === channelId);
    return Boolean(ch && canAccessChannel(room, clientId, ch));
  }

  private broadcastChannel(
    room: PersistedRoom,
    channelId: string,
    payload: unknown,
    exclude?: WebSocket
  ): void {
    const raw = JSON.stringify(payload);
    if (isDmChannelId(channelId)) {
      for (const [ws, p] of this.getActiveSockets()) {
        if (ws === exclude) continue;
        if (isDmParticipant(channelId, p.clientId)) {
          try {
            ws.send(raw);
          } catch {
            // ignore closed sockets
          }
        }
      }
      return;
    }
    const ch = room.channels.find((c) => c.id === channelId);
    if (!ch) return;
    for (const [ws, p] of this.getActiveSockets()) {
      if (ws === exclude) continue;
      if (canAccessChannel(room, p.clientId, ch)) {
        try {
          ws.send(raw);
        } catch {
          // ignore closed sockets
        }
      }
    }
  }

  private findSocketByClientId(clientId: string): [WebSocket, PeerState] | null {
    for (const entry of this.getActiveSockets()) {
      if (entry[1].clientId === clientId) return entry;
    }
    return null;
  }

  /** Ses kanali sure sayaclari, bekleme penceresindeki uyeleri de kapsar. */
  private async peersForTimers(): Promise<PeerState[]> {
    const peers = this.getActiveSockets().map(([, p]) => p);
    const pendingEntries = await this.loadPendingLeaves();
    const now = Date.now();
    for (const [clientId, pending] of Object.entries(pendingEntries)) {
      if (pending.expiresAt > now && !peers.some((p) => p.clientId === clientId)) {
        peers.push(pending.peer);
      }
    }
    return peers;
  }

  private async clearPendingLeave(clientId: string): Promise<PeerState | null> {
    const entries = await this.loadPendingLeaves();
    const pending = entries[clientId];
    if (!pending) return null;
    const next = { ...entries };
    delete next[clientId];
    await this.savePendingLeaves(next);
    return pending.expiresAt > Date.now() ? pending.peer : null;
  }

  /**
   * Soket koptu. Ses kanalindaysa `peer-left` hemen yayilmaz; kisa pencere
   * DO storage + alarm ile korunur.
   */
  private async schedulePeerLeave(peer: PeerState): Promise<void> {
    if (!peer.channelId) {
      this.broadcast({ type: "peer-left", clientId: peer.clientId });
      await this.syncVoiceTimersAfterLeave();
      return;
    }
    const entries = await this.loadPendingLeaves();
    const expiresAt =
      Date.now() + memberReconnectGraceMs(Boolean(peer.streaming || peer.streamingPending));
    const next = { ...entries, [peer.clientId]: { peer, expiresAt } };
    await this.savePendingLeaves(next);
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const entries = await this.loadPendingLeaves();
    const expired: PendingLeaveEntry[] = [];
    const remaining: Record<string, PendingLeaveEntry> = {};
    for (const [clientId, entry] of Object.entries(entries)) {
      if (entry.expiresAt <= now) {
        expired.push(entry);
      } else {
        remaining[clientId] = entry;
      }
    }
    if (expired.length === 0) {
      await this.syncPendingAlarm(remaining);
      return;
    }
    await this.savePendingLeaves(remaining);
    for (const entry of expired) {
      if (this.findSocketByClientId(entry.peer.clientId)) continue;
      this.broadcast({ type: "peer-left", clientId: entry.peer.clientId });
    }
    await this.syncVoiceTimersAfterLeave();
  }

  private async loadMusicMap(): Promise<Map<string, VoiceMusicStateData>> {
    if (this.cachedMusicByChannel) return this.cachedMusicByChannel;
    const raw = await this.ctx.storage.get<Record<string, VoiceMusicStateData>>("voice-music");
    const map = new Map<string, VoiceMusicStateData>();
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw)) {
        if (v && typeof v === "object") map.set(k, v);
      }
    }
    this.cachedMusicByChannel = map;
    return map;
  }

  private async saveMusicMap(map: Map<string, VoiceMusicStateData>): Promise<void> {
    this.cachedMusicByChannel = map;
    if (map.size === 0) {
      await this.ctx.storage.delete("voice-music");
      return;
    }
    await this.ctx.storage.put("voice-music", Object.fromEntries(map.entries()));
  }

  private async syncVoiceTimersAfterLeave(): Promise<void> {
    const room = await this.loadRoom();
    if (!room) return;
    const peers = await this.peersForTimers();
    if (syncVoiceTimers(room, peers)) {
      await this.saveRoom(room);
      this.broadcastChannels(room);
    }
    await this.pruneAllEmptyChannelMusic(room, peers);
  }

  private async projectMusicFor(
    room: PersistedRoom,
    clientId: string
  ): Promise<Record<string, VoiceMusicStateData> | undefined> {
    const map = await this.loadMusicMap();
    const role = roleOf(room, clientId);
    const out: Record<string, VoiceMusicStateData> = {};
    for (const [channelId, state] of map.entries()) {
      const ch = room.channels.find((c) => c.id === channelId && c.kind === "voice");
      if (!ch || !canSeeChannel(role, ch.minRole)) continue;
      out[channelId] = state;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  private broadcastMusic(
    room: PersistedRoom,
    channelId: string,
    state: VoiceMusicStateData | null
  ): void {
    const ch = room.channels.find((c) => c.id === channelId && c.kind === "voice");
    if (!ch) return;
    const msg = JSON.stringify({ type: "music-updated", channelId, state, serverNow: Date.now() });
    for (const [sock, p] of this.getActiveSockets()) {
      if (!canSeeChannel(roleOf(room, p.clientId), ch.minRole)) continue;
      try {
        sock.send(msg);
      } catch {
        // ignore closed sockets
      }
    }
  }

  private async pruneAllEmptyChannelMusic(room: PersistedRoom, activePeers: PeerState[]): Promise<void> {
    const map = await this.loadMusicMap();
    let changed = false;
    for (const channelId of Array.from(map.keys())) {
      if (activePeers.some((p) => p.channelId === channelId)) continue;
      map.delete(channelId);
      changed = true;
      this.broadcastMusic(room, channelId, null);
    }
    if (changed) await this.saveMusicMap(map);
  }

  private broadcastChannels(room: PersistedRoom): void {
    for (const [sock, p] of this.getActiveSockets()) {
      try {
        sock.send(JSON.stringify({ type: "channels-updated", channels: projectChannelsFor(room, p.clientId) }));
      } catch {
        // ignore closed sockets
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/verify-media") {
      const { cid, token } = extractMediaAuth(request, url);
      const room = await this.loadRoom();
      const roomTokenKey = await this.getRoomTokenKey();
      const valid = await verifyRoomMediaAuth(room, roomTokenKey, cid, token);
      return new Response(JSON.stringify({ ok: valid }), {
        status: valid ? 200 : 401,
        headers: { "Content-Type": "application/json", ...corsHeaders() },
      });
    }

    if (request.method === "POST" && url.pathname === "/upload") {
      const roomId = url.searchParams.get("roomId") || "";
      const { cid, token } = extractMediaAuth(request, url);
      const room = await this.loadRoom();
      const roomTokenKey = await this.getRoomTokenKey();
      if (!(await verifyRoomMediaAuth(room, roomTokenKey, cid, token))) {
        return new Response(
          JSON.stringify({ code: "UNAUTHORIZED", error: "Oturum doğrulaması gerekli." }),
          { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders() } }
        );
      }
      const channelId = (url.searchParams.get("channelId") || "").trim();
      if (channelId && !this.canAccessMessageChannel(room!, cid, channelId, true)) {
        return new Response(
          JSON.stringify({ code: "FORBIDDEN", error: "Bu kanala dosya yükleme yetkin yok." }),
          { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders() } }
        );
      }
      const uploadLimits = { ...(await this.loadUploadLimits()) };
      const quota = consumeUploadQuota(uploadLimits, cid);
      await this.saveUploadLimits(uploadLimits);
      if (!quota.allowed) {
        return new Response(
          JSON.stringify({
            code: "UPLOAD_RATE_LIMITED",
            error: "Çok fazla dosya yükleme isteği. Lütfen daha sonra tekrar deneyin.",
          }),
          { status: 429, headers: { "Content-Type": "application/json", ...corsHeaders() } }
        );
      }
      const rawName = (url.searchParams.get("name") || "dosya").slice(0, 80);
      const mime = (request.headers.get("Content-Type") || "application/octet-stream").slice(0, 96);
      const buf = await request.arrayBuffer();
      if (buf.byteLength === 0 || buf.byteLength > 1_500_000) {
        const isEmpty = buf.byteLength === 0;
        return new Response(
          JSON.stringify({
            code: isEmpty ? "FILE_EMPTY" : "FILE_TOO_LARGE",
            error: isEmpty ? "Boş dosya yüklenemez." : "Dosya boyutu 1.5 MB sınırını aşıyor.",
          }),
          {
            status: isEmpty ? 400 : 413,
            headers: { "Content-Type": "application/json", ...corsHeaders() },
          }
        );
      }
      const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const bytes = new Uint8Array(buf);
      await this.ctx.storage.put(`att:${id}`, {
        name: rawName,
        mime,
        size: buf.byteLength,
        bytes,
        ...(channelId ? { channelId } : {}),
      });
      const idx = ((await this.ctx.storage.get<string[]>("att_index")) || []).filter((x) => x !== id);
      idx.push(id);
      while (idx.length > 20) {
        const oldest = idx.shift();
        if (oldest) await this.ctx.storage.delete(`att:${oldest}`);
      }
      await this.ctx.storage.put("att_index", idx);
      const attachment: ChatAttachment = {
        id,
        name: rawName,
        mime,
        size: buf.byteLength,
        url: `/api/rooms/${encodeURIComponent(roomId)}/attachments/${id}`,
      };
      return new Response(JSON.stringify({ attachment }), {
        headers: { "Content-Type": "application/json", ...corsHeaders() },
      });
    }

    if (request.method === "GET" && url.pathname.startsWith("/attachment/")) {
      const { cid, token } = extractMediaAuth(request, url);
      const room = await this.loadRoom();
      const roomTokenKey = await this.getRoomTokenKey();
      if (!(await verifyRoomMediaAuth(room, roomTokenKey, cid, token))) {
        return new Response(
          JSON.stringify({ code: "UNAUTHORIZED", error: "Oturum doğrulaması gerekli." }),
          { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders() } }
        );
      }
      const id = url.pathname.slice("/attachment/".length);
      const stored = await this.ctx.storage.get<{
        name: string; mime: string; size: number; bytes: Uint8Array; channelId?: string;
      }>(`att:${id}`);
      if (!stored) {
        return new Response(
          JSON.stringify({ code: "ATTACHMENT_NOT_FOUND", error: "Bulunamadı" }),
          { status: 404, headers: { "Content-Type": "application/json", ...corsHeaders() } }
        );
      }
      if (stored.channelId && !this.canAccessMessageChannel(room!, cid, stored.channelId)) {
        return new Response(
          JSON.stringify({ code: "FORBIDDEN", error: "Bu dosyaya erişim yetkin yok." }),
          { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders() } }
        );
      }
      const safeName = stored.name.replace(/["\r\n]/g, "_");
      return new Response(stored.bytes, {
        headers: {
          "Content-Type": stored.mime || "application/octet-stream",
          "Content-Disposition": `inline; filename="${safeName}"`,
          "Cache-Control": "private, no-store",
          ...corsHeaders(),
        },
      });
    }

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response(
        JSON.stringify({ code: "WEBSOCKET_REQUIRED", error: "Expected WebSocket" }),
        { status: 426, headers: { "Content-Type": "application/json", ...corsHeaders() } }
      );
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    const roomIdFromPath = url.searchParams.get("roomId") || crypto.randomUUID();
    const limitKey =
      request.headers.get("X-Kordon-Ip-Hash") ||
      url.searchParams.get("clientKey") ||
      "shared";
    server.serializeAttachment({
      peer: null,
      limitKey,
      roomIdHint: roomIdFromPath,
    } satisfies SocketAttachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const raw =
      typeof message === "string"
        ? message
        : new TextDecoder().decode(message);
    const { roomIdHint } = this.getAttachment(ws);
    await this.handleMessage(ws, roomIdHint || crypto.randomUUID(), raw);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.handleSocketDisconnect(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleSocketDisconnect(ws);
  }

  private async handleSocketDisconnect(ws: WebSocket): Promise<void> {
    if (this.disconnectedSockets.has(ws)) return;
    this.disconnectedSockets.add(ws);
    const att = this.getAttachment(ws);
    if (att.pendingRejoin) {
      try {
        this.clearPendingRejoinAttachment(ws);
      } catch {
        // socket may already be torn down
      }
      return;
    }
    const peer = att.peer;
    if (!peer) return;
    try {
      this.setPeer(ws, null);
    } catch {
      // socket may already be torn down
    }
    await this.schedulePeerLeave(peer);
  }

  private async admitPeer(
    ws: WebSocket,
    room: PersistedRoom,
    opts: {
      clientId: string;
      nickname: string;
      avatarColor: string;
      avatarUrl?: string;
      presenceStatus: PresenceStatus;
      activity: GameActivity | null;
      action: string;
      voiceChannelId?: unknown;
      muted?: unknown;
      deafened?: unknown;
      broadcastMembersUpdated?: boolean;
    }
  ): Promise<void> {
    const { clientId, nickname, avatarColor, avatarUrl, presenceStatus, activity, action } = opts;

    const existing = this.findSocketByClientId(clientId);
    const pendingBeforeMap = await this.loadPendingLeaves();
    const pendingBeforeEntry = pendingBeforeMap[clientId];
    const pendingBeforePeer =
      pendingBeforeEntry && pendingBeforeEntry.expiresAt > Date.now()
        ? pendingBeforeEntry.peer
        : null;
    const previousPeer = existing?.[1] ?? pendingBeforePeer ?? null;
    if (existing) {
      this.setPeer(existing[0], null);
      try {
        existing[0].close(1000, "Replaced by new session");
      } catch {
        // ignore
      }
    }

    // Ayni uye kisa sure once koptuysa bekleme penceresini kapat.
    const pendingResume = action === "reconnect" ? await this.clearPendingLeave(clientId) : null;
    // Yetkili ses baglantisini kestiyse otomatik reconnect eski kanali
    // geri yuklemez; uye acikca bir kanala katilmalidir.
    const voiceRestoreBlocked =
      action === "reconnect" &&
      (Boolean(previousPeer?.voiceRestoreBlocked) || (await this.isVoiceRestoreBlocked(clientId)));
    const restoredChannelId =
      action === "reconnect" &&
      !voiceRestoreBlocked &&
      opts.voiceChannelId &&
      canRestoreVoiceChannel(room, clientId, String(opts.voiceChannelId))
        ? String(opts.voiceChannelId)
        : null;
    const streamPending = shouldMarkStreamPending({
      action,
      previousChannelId: previousPeer?.channelId ?? null,
      previousStreaming: Boolean(previousPeer?.streaming || previousPeer?.streamingPending),
      restoredChannelId,
    });

    const role = roleOf(room, clientId);
    const peer: PeerState = {
      clientId,
      nickname,
      avatarColor,
      avatarUrl,
      presenceStatus,
      activity,
      channelId: restoredChannelId,
      muted: typeof opts.muted === "boolean" ? Boolean(opts.muted) : Boolean(pendingResume?.muted),
      deafened:
        typeof opts.deafened === "boolean" ? Boolean(opts.deafened) : Boolean(pendingResume?.deafened),
      streaming: false,
      streamingPending: streamPending || undefined,
      voiceRestoreBlocked: voiceRestoreBlocked || undefined,
      isOwner: room.ownerId === clientId,
      role,
    };
    this.setPeer(ws, peer);
    upsertRoomMember(room, peer);
    const timerPeers = await this.peersForTimers();
    const timersChanged = syncVoiceTimers(room, timerPeers);
    await this.saveRoom(room);

    const roomTokenKey = await this.getOrCreateRoomTokenKey();
    const mediaToken = await computeMediaToken(roomTokenKey, clientId);
    const accessibleIds = new Set(
      room.channels.filter((c) => canAccessChannel(room, clientId, c)).map((c) => c.id)
    );
    const { pin, adminIds: _admins, ...safeRoom } = room;
    const isModerator = role === "owner" || role === "admin";
    const rejoinRequests = isModerator
      ? this.rejoinRequestsList(await this.loadRejoinRequests())
      : undefined;
    const voiceMusic = await this.projectMusicFor(room, clientId);
    const snapshot = {
      ...safeRoom,
      channels: projectChannelsFor(room, clientId),
      messages: room.messages.filter((m) => accessibleIds.has(m.channelId) || isDmParticipant(m.channelId, clientId)),
      hasPin: Boolean(pin),
      peers: timerPeers,
      ...(voiceMusic ? { voiceMusic } : {}),
      ...(isModerator ? { rejoinRequests } : {}),
    };
    ws.send(JSON.stringify({ type: "room-snapshot", snapshot, you: peer, mediaToken, serverNow: Date.now() }));
    if (pendingResume) {
      // Uyelik hic dusmedi: cikis/giris sesi ve roster sicramasi yok.
      this.broadcast({ type: "peer-updated", peer }, ws);
      if (restoredChannelId && pendingResume.channelId === restoredChannelId) {
        this.broadcast({ type: "peer-resumed", peer }, ws);
      }
    } else {
      this.broadcast({ type: "peer-joined", peer }, ws);
    }
    if (opts.broadcastMembersUpdated) {
      this.broadcast({ type: "members-updated", members: room.members });
    }
    if (timersChanged) this.broadcastChannels(room);
  }

  private async handleMessage(
    ws: WebSocket,
    roomIdHint: string,
    raw: string
  ): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === "ping") {
      ws.send(JSON.stringify({ type: "pong", ts: msg.ts }));
      return;
    }

    if (msg.type === "hello") {
      const clientId = String(msg.clientId || "");
      const nickname = String(msg.nickname || "Oyuncu").slice(0, 24);
      const avatarColor =
        typeof msg.avatarColor === "string" ? msg.avatarColor.slice(0, 16) : "#b91c1c";
      const action = String(msg.action || "join");
      if (!clientId) {
        ws.send(
          JSON.stringify({
            type: "error",
            code: "INVALID_CLIENT",
            message: "Geçersiz istemci kimliği.",
          })
        );
        return;
      }

      let room = await this.loadRoom();
      let justCreated = false;
      if (!room && action === "create") {
        const reg = this.env.INVITE_REGISTRY.get(
          this.env.INVITE_REGISTRY.idFromName("global-registry")
        );
        const inviteCode = await reg.reserveInvite(roomIdHint);
        if (!inviteCode) {
          ws.send(
            JSON.stringify({
              type: "error",
              code: "INVITE_EXHAUSTED",
              message: "Davet kodu üretilemedi. Lütfen tekrar deneyin.",
            })
          );
          return;
        }
        room = {
          roomId: roomIdHint,
          name: String(msg.roomName || "Sunucu").slice(0, 32),
          inviteCode,
          ownerId: clientId,
          channels: defaultChannels(msg.locale),
          messages: [],
        };
        await this.saveRoom(room);
        justCreated = true;
        const secret = normalizeClientSecret(msg.clientSecret);
        if (secret) {
          const secrets = { ...(await this.loadMemberSecrets()) };
          secrets[clientId] = await sha256Hex(secret);
          await this.saveMemberSecrets(secrets);
        }
      }

      if (!room) {
        ws.send(
          JSON.stringify({
            type: "error",
            code: "ROOM_NOT_FOUND",
            message: "Sunucu bulunamadı veya davet kodu geçersiz.",
          })
        );
        return;
      }

      let pendingSecretHash: string | undefined;
      if (!justCreated) {
        const secrets = await this.loadMemberSecrets();
        const existingSecret = secrets[clientId];
        if (existingSecret) {
          const ok = await verifyClientSecret(msg.clientSecret, existingSecret);
          if (!ok) {
            ws.send(
              JSON.stringify({
                type: "error",
                code: "INVALID_SESSION",
                message: "Invalid session credentials",
              })
            );
            try {
              ws.close(1000, "Invalid session credentials");
            } catch {
              // ignore
            }
            return;
          }
        }

        if (action !== "join" && action !== "create") {
          const kickedAt = await this.isKickedClient(clientId);
          if (isKickedReconnectBlocked(action, kickedAt)) {
            ws.send(
              JSON.stringify({
                type: "error",
                code: KICKED_RECONNECT_CODE,
                message: KICKED_RECONNECT_MESSAGE,
              })
            );
            try {
              ws.close(1000, "Kicked");
            } catch {
              // zaten kapali
            }
            return;
          }
        }

        const isKnownMember =
          room.ownerId === clientId ||
          Boolean(room.members?.some((m) => m.clientId === clientId));
        const needsPinCheck = Boolean(room.pin) && (!isKnownMember || !existingSecret);
        if (needsPinCheck) {
          const pinInput = String(msg.pin ?? "");
          if (!pinInput.trim()) {
            ws.send(
              JSON.stringify({
                type: "error",
                code: "PIN_REQUIRED",
                message: "Bu sunucu PIN korumalı. Geçerli PIN kodunu girin.",
              })
            );
            return;
          }
          const attempt = await this.registerPinAttempt(
            `room:${this.limitKey(ws)}`,
            "room-global",
            () => pinMatches(pinInput, room.pin)
          );
          if (attempt.state === "locked") {
            ws.send(
              JSON.stringify({
                type: "error",
                code: PIN_ERROR_CODES.rateLimited,
                retryAfterMs: attempt.lockMs,
                message: pinRateLimitedMessage(attempt.lockMs),
              })
            );
            return;
          }
          if (attempt.state === "invalid") {
            ws.send(
              JSON.stringify(
                pinAttemptErrorPayload(PIN_ERROR_CODES.required, attempt.remaining)
              )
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
      const activity = sanitizeActivity(msg.activity);

      if (action === "join" && !justCreated) {
        const kickedAt = await this.isKickedClient(clientId);
        if (kickedAt !== undefined) {
          for (const [oldWs] of this.getPendingRejoinSockets(clientId)) {
            if (oldWs !== ws) {
              this.disconnectedSockets.add(oldWs);
              this.clearPendingRejoinAttachment(oldWs);
              try {
                oldWs.close(1000, "Replaced by new session");
              } catch {
                // ignore
              }
            }
          }

          const rejoinRequest: RejoinRequest = {
            clientId,
            nickname,
            avatarColor,
            avatarUrl,
            requestedAt: Date.now(),
          };
          const requests = await this.upsertRejoinRequest(rejoinRequest);

          this.setPendingRejoinAttachment(ws, {
            clientId,
            nickname,
            avatarColor,
            avatarUrl,
            presenceStatus,
            activity,
            muted: typeof msg.muted === "boolean" ? Boolean(msg.muted) : undefined,
            deafened: typeof msg.deafened === "boolean" ? Boolean(msg.deafened) : undefined,
            clientSecretHash: pendingSecretHash,
          });

          ws.send(
            JSON.stringify({
              type: "rejoin-pending",
              roomId: room.roomId,
              roomName: room.name,
            })
          );
          this.broadcastToModerators(room, {
            type: "rejoin-requests-updated",
            requests,
          });
          return;
        }
      }

      if (pendingSecretHash) {
        const secrets = await this.loadMemberSecrets();
        if (!secrets[clientId]) {
          await this.saveMemberSecrets({ ...secrets, [clientId]: pendingSecretHash });
        }
      }

      if (action === "join" || action === "create") {
        // Bilincli yeni katilim, onceki yetkili ses kesme kaydini temizler.
        await this.unblockVoiceRestore(clientId);
      }

      await this.admitPeer(ws, room, {
        clientId,
        nickname,
        avatarColor,
        avatarUrl,
        presenceStatus,
        activity,
        action,
        voiceChannelId: msg.voiceChannelId,
        muted: msg.muted,
        deafened: msg.deafened,
      });
      return;
    }

    const peer = this.getPeer(ws);
    if (!peer) return;
    const room = await this.loadRoom();
    if (!room) return;

    switch (msg.type) {
      case "update-profile": {
        peer.nickname = String(msg.nickname || peer.nickname).slice(0, 24);
        if (typeof msg.avatarColor === "string") {
          peer.avatarColor = msg.avatarColor.slice(0, 16);
        }
        if ("avatarUrl" in msg) {
          peer.avatarUrl =
            msg.avatarUrl === "" || msg.avatarUrl === null
              ? undefined
              : sanitizeAvatarUrl(msg.avatarUrl);
        }
        this.setPeer(ws, peer);
        upsertRoomMember(room, peer);
        await this.saveRoom(room);
        this.broadcast({ type: "peer-updated", peer });
        break;
      }

      case "presence-update": {
        if ("presenceStatus" in msg) {
          peer.presenceStatus = sanitizePresence(msg.presenceStatus);
        }
        if ("activity" in msg) {
          peer.activity = sanitizeActivity(msg.activity);
        }
        this.setPeer(ws, peer);
        this.broadcast({ type: "peer-updated", peer });
        break;
      }

      case "join-channel": {
        const channelId = msg.channelId ? String(msg.channelId) : null;
        if (channelId) {
          const ch = room.channels.find((c) => c.id === channelId && c.kind === "voice");
          if (!ch || !canAccessChannel(room, peer.clientId, ch)) {
            if (ch?.pin) {
              ws.send(JSON.stringify({ type: "error", code: "CHANNEL_PIN_REQUIRED", message: "Bu ses kanalı için PIN gerekli." }));
            }
            return;
          }
        }
        const prevChannelId = peer.channelId;
        peer.channelId = channelId;
        if (channelId) {
          // Acik katilim: onceki yetkili kesme kaydi artik gecerli degil.
          await this.unblockVoiceRestore(peer.clientId);
          peer.voiceRestoreBlocked = undefined;
        } else {
          peer.streaming = false;
          peer.streamingPending = false;
          peer.streamInfo = undefined;
        }
        this.setPeer(ws, peer);
        const timerPeers = await this.peersForTimers();
        const timersChanged = syncVoiceTimers(room, timerPeers);
        if (timersChanged) await this.saveRoom(room);
        this.broadcast({ type: "peer-updated", peer });
        if (timersChanged) this.broadcastChannels(room);
        if (prevChannelId && prevChannelId !== channelId) {
          await this.pruneAllEmptyChannelMusic(room, timerPeers);
        }
        break;
      }

      case "music-action": {
        const channelId = String(msg.channelId || "");
        if (!channelId || peer.channelId !== channelId) return;
        const ch = room.channels.find((c) => c.id === channelId && c.kind === "voice");
        if (!ch || !canAccessChannel(room, peer.clientId, ch)) return;
        const map = await this.loadMusicMap();
        const result = applyVoiceMusicAction(
          map.get(channelId),
          channelId,
          msg as unknown as VoiceMusicActionInput,
          { clientId: peer.clientId, nickname: peer.nickname },
          Date.now()
        );
        if (result.error) {
          ws.send(JSON.stringify({ type: "error", code: result.error, message: result.error, channelId }));
          return;
        }
        if (!result.changed) return;
        if (result.state) map.set(channelId, result.state);
        else map.delete(channelId);
        await this.saveMusicMap(map);
        this.broadcastMusic(room, channelId, result.state);
        break;
      }

      case "music-playlist": {
        const result = applySavedPlaylistAction(
          room.musicPlaylists,
          msg as unknown as SavedPlaylistActionInput,
          { clientId: peer.clientId, nickname: peer.nickname },
          roleOf(room, peer.clientId),
          Date.now()
        );
        if (result.error) {
          ws.send(JSON.stringify({ type: "error", code: result.error, message: result.error }));
          return;
        }
        if (!result.changed) return;
        room.musicPlaylists = result.playlists;
        await this.saveRoom(room);
        this.broadcast({ type: "music-playlists-updated", playlists: result.playlists });
        break;
      }

      case "voice-state": {
        peer.muted = Boolean(msg.muted);
        peer.deafened = Boolean(msg.deafened);
        this.setPeer(ws, peer);
        this.broadcast({ type: "peer-updated", peer });
        break;
      }

      case "stream-state": {
        peer.streaming = Boolean(msg.streaming);
        // Yayinci kendi gercek durumunu ilan etti: gecici beklenti bitti.
        peer.streamingPending = false;
        peer.streamInfo = peer.streaming
          ? (msg.streamInfo as PeerState["streamInfo"])
          : undefined;
        this.setPeer(ws, peer);
        this.broadcast({ type: "peer-updated", peer });
        break;
      }

      case "stream-watch": {
        const target = this.findSocketByClientId(String(msg.targetPeerId || ""));
        if (target) {
          target[0].send(
            JSON.stringify({
              type: "stream-watch-request",
              viewerId: peer.clientId,
            })
          );
        }
        break;
      }

      case "stream-unwatch": {
        const target = this.findSocketByClientId(String(msg.targetPeerId || ""));
        if (target) {
          target[0].send(
            JSON.stringify({
              type: "stream-unwatch-request",
              viewerId: peer.clientId,
            })
          );
        }
        break;
      }

      case "rtc-signal": {
        const target = this.findSocketByClientId(String(msg.targetPeerId || ""));
        if (target && canPeerSignal(room, peer, target[1])) {
          target[0].send(
            JSON.stringify({
              type: "rtc-signal",
              fromPeerId: peer.clientId,
              payload: msg.payload,
            })
          );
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
          if (!this.canAccessMessageChannel(room, peer.clientId, requestedChannelId, true)) return;
          targetChannel = requestedChannelId;
        } else {
          const targetChannelObj = room.channels.find(
            (c) => c.id === requestedChannelId && c.kind === "text"
          );
          targetChannel = targetChannelObj ? targetChannelObj.id : defaultTextChannel;
          if (!this.canAccessMessageChannel(room, peer.clientId, targetChannel)) return;
        }
        const text = String(msg.text || "").slice(0, 1000);
        const imageDataUrl =
          typeof msg.imageDataUrl === "string" &&
          msg.imageDataUrl.startsWith("data:image/webp;base64,") &&
          msg.imageDataUrl.length <= 240_000
            ? msg.imageDataUrl
            : undefined;
        const rawAtt = msg.attachment as Partial<ChatAttachment> | undefined;
        const attachment: ChatAttachment | undefined =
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
        const rawReply = msg.replyTo as Partial<ChatReplyRef> | undefined;
        const replyTo: ChatReplyRef | undefined =
          rawReply &&
          typeof rawReply.id === "string" &&
          typeof rawReply.nickname === "string"
            ? {
                id: rawReply.id.slice(0, 64),
                clientId: room.messages.find((m) => m.id === rawReply.id && m.channelId === targetChannel)?.clientId,
                nickname: rawReply.nickname.slice(0, 24),
                text: String(rawReply.text || "").slice(0, 120),
              }
            : undefined;
        if (!text && !imageDataUrl && !attachment) return;
        const activePeers = this.getActiveSockets().map(([, p]) => p);
        const message: ChatMessage = {
          id: crypto.randomUUID(),
          channelId: targetChannel,
          clientId: peer.clientId,
          nickname: peer.nickname,
          avatarColor: peer.avatarColor,
          text,
          imageDataUrl,
          attachment,
          replyTo,
          mentionIds: bindChatMentions(text, room.members ?? [], activePeers),
          createdAt: Date.now(),
        };
        const { kept, evicted } = pruneRoomMessages([...room.messages, message]);
        for (const oldMsg of evicted) {
          if (oldMsg.attachment?.id) {
            await this.deleteStoredAttachment(oldMsg.attachment.id);
          }
        }
        room.messages = kept;
        await this.saveRoom(room);
        this.broadcastChannel(room, targetChannel, { type: "chat-message", message });
        break;
      }

      case "chat-edit": {
        const messageId = String(msg.messageId || "");
        const text = String(msg.text || "").trim().slice(0, 1000);
        if (!messageId || !text) return;
        const target = room.messages.find((m) => m.id === messageId);
        if (!target || target.clientId !== peer.clientId) return;
        if (!this.canAccessMessageChannel(room, peer.clientId, target.channelId)) return;
        const activePeers = this.getActiveSockets().map(([, p]) => p);
        target.text = text;
        target.mentionIds = bindChatMentions(text, room.members ?? [], activePeers, target.mentionIds);
        target.editedAt = Date.now();
        await this.saveRoom(room);
        this.broadcastChannel(room, target.channelId, { type: "chat-updated", message: target });
        break;
      }

      case "chat-delete": {
        const messageId = String(msg.messageId || "");
        const target = room.messages.find((m) => m.id === messageId);
        if (!target) return;
        const isDm = isDmChannelId(target.channelId);
        if (target.clientId !== peer.clientId && (isDm || room.ownerId !== peer.clientId)) {
          return;
        }
        if (!this.canAccessMessageChannel(room, peer.clientId, target.channelId)) return;
        if (target.attachment?.id) {
          await this.deleteStoredAttachment(target.attachment.id);
        }
        room.messages = room.messages.filter((m) => m.id !== messageId);
        await this.saveRoom(room);
        this.broadcastChannel(room, target.channelId, { type: "chat-deleted", messageId });
        break;
      }

      case "chat-react": {
        const messageId = String(msg.messageId || "");
        const emoji = String(msg.emoji || "").trim();
        if (!messageId || !emoji || emoji.length > 16) return;
        const target = room.messages.find((m) => m.id === messageId);
        if (!target) return;
        if (!this.canAccessMessageChannel(room, peer.clientId, target.channelId)) return;
        const reactions = { ...(target.reactions || {}) };
        const cur = reactions[emoji] || [];
        const next = cur.includes(peer.clientId)
          ? cur.filter((id) => id !== peer.clientId)
          : [...cur, peer.clientId];
        if (next.length === 0) delete reactions[emoji];
        else reactions[emoji] = next;
        target.reactions = Object.keys(reactions).length > 0 ? reactions : undefined;
        await this.saveRoom(room);
        this.broadcastChannel(room, target.channelId, { type: "chat-updated", message: target });
        break;
      }

      case "typing": {
        const channelId = String(msg.channelId || "");
        if (!channelId) return;
        if (!this.canAccessMessageChannel(room, peer.clientId, channelId)) return;
        this.broadcastChannel(
          room,
          channelId,
          {
            type: "peer-typing",
            channelId,
            clientId: peer.clientId,
            nickname: peer.nickname,
          },
          ws
        );
        break;
      }

      case "channel-create": {
        const callerRole = roleOf(room, peer.clientId);
        if (callerRole === "member") return;
        const name = String(msg.name || "").trim().slice(0, 24);
        const kind = msg.kind === "text" ? "text" : "voice";
        if (!name || room.channels.length >= 20) return;
        const reqMin = msg.minRole === "owner" && callerRole === "owner"
          ? "owner"
          : msg.minRole === "admin"
            ? "admin"
            : "everyone";
        const nextPin = resolveNewPin(msg.pin);
        if (nextPin.status === "invalid") {
          ws.send(JSON.stringify({ type: "error", code: "PIN_INVALID", message: "PIN tam 4 haneli olmalı." }));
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
        await this.saveRoom(room);
        this.broadcastChannels(room);
        break;
      }

      case "channel-rename": {
        const callerRole = roleOf(room, peer.clientId);
        if (callerRole === "member") return;
        const cid = String(msg.channelId || "");
        const rawName = String(msg.name || "").trim().slice(0, 28);
        const target = room.channels.find((c) => c.id === cid);
        if (!target || !rawName || (target.minRole === "owner" && callerRole !== "owner")) return;
        target.name =
          target.kind === "text"
            ? rawName.replace(/\s+/g, "-")
            : rawName;
        await this.saveRoom(room);
        this.broadcastChannels(room);
        break;
      }

      case "channel-update": {
        const callerRole = roleOf(room, peer.clientId);
        if (callerRole === "member") return;
        const cid = String(msg.channelId || "");
        const target = room.channels.find((c) => c.id === cid);
        if (!target || (target.minRole === "owner" && callerRole !== "owner")) return;
        const nextPin = "pin" in msg ? resolveNewPin(msg.pin) : null;
        if (nextPin?.status === "invalid") {
          ws.send(JSON.stringify({ type: "error", code: "PIN_INVALID", message: "PIN tam 4 haneli olmalı." }));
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
        await this.saveRoom(room);
        this.broadcastChannels(room);
        break;
      }

      case "channel-unlock": {
        const cid = String(msg.channelId || "");
        const target = room.channels.find((c) => c.id === cid);
        if (!target || !canSeeChannel(roleOf(room, peer.clientId), target.minRole)) return;
        if (target.pin && room.ownerId !== peer.clientId) {
          const pinInput = String(msg.pin ?? "");
          if (!pinInput.trim()) {
            ws.send(
              JSON.stringify({
                type: "error",
                code: "CHANNEL_PIN_INVALID",
                message: "Kanal PIN kodu hatalı.",
              })
            );
            return;
          }
          const limitKey = `channel:${target.id}:${this.limitKey(ws)}`;
          const attempt = await this.registerPinAttempt(
            limitKey,
            `channel-global:${target.id}`,
            () => pinMatches(pinInput, target.pin)
          );
          if (attempt.state === "locked") {
            ws.send(
              JSON.stringify({
                type: "error",
                code: PIN_ERROR_CODES.rateLimited,
                retryAfterMs: attempt.lockMs,
                message: pinRateLimitedMessage(attempt.lockMs),
              })
            );
            return;
          }
          if (attempt.state === "invalid") {
            ws.send(
              JSON.stringify(
                pinAttemptErrorPayload(PIN_ERROR_CODES.channelPinInvalid, attempt.remaining)
              )
            );
            return;
          }
        }
        target.unlockedBy = Array.from(new Set([...(target.unlockedBy || []), peer.clientId]));
        await this.saveRoom(room);
        ws.send(JSON.stringify({ type: "channels-updated", channels: projectChannelsFor(room, peer.clientId) }));
        ws.send(JSON.stringify({
          type: "channel-unlocked",
          channelId: target.id,
          messages: room.messages.filter((m) => m.channelId === target.id),
        }));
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
        const sendError = (code: string, message: string) =>
          ws.send(
            JSON.stringify({
              type: "error",
              code,
              message,
              channelId: cid,
              ...(requestId ? { requestId } : {}),
            })
          );
        if (callerRole === "member") {
          sendError("CHANNEL_DELETE_DENIED", "Bu kanalı silme yetkin yok.");
          return;
        }
        if (!target) {
          sendError("CHANNEL_DELETE_NOT_FOUND", "Kanal bulunamadı.");
          return;
        }
        if (target.minRole === "owner" && callerRole !== "owner") {
          sendError("CHANNEL_DELETE_DENIED", "Bu kanalı silme yetkin yok.");
          return;
        }
        const sameKindCount = room.channels.filter(
          (c) => c.kind === target.kind
        ).length;
        if (sameKindCount <= 1) {
          sendError("CHANNEL_DELETE_LAST_CHANNEL", "Her türden en az bir kanal kalmalı.");
          return;
        }
        if (target.pin && callerRole !== "owner") {
          const pinInput = String(msg.pin ?? "");
          if (!pinInput.trim()) {
            sendError("CHANNEL_DELETE_PIN_REQUIRED", "Kanal PIN'i gerekli.");
            return;
          }
          const limitKey = `channel-delete:${target.id}:${this.limitKey(ws)}`;
          const attempt = await this.registerPinAttempt(
            limitKey,
            `channel-delete-global:${target.id}`,
            () => pinMatches(pinInput, target.pin)
          );
          if (attempt.state === "locked") {
            ws.send(
              JSON.stringify({
                type: "error",
                code: "CHANNEL_DELETE_RATE_LIMITED",
                retryAfterMs: attempt.lockMs,
                message: pinRateLimitedMessage(attempt.lockMs),
                channelId: cid,
                ...(requestId ? { requestId } : {}),
              })
            );
            return;
          }
          if (attempt.state === "invalid") {
            ws.send(
              JSON.stringify(
                pinAttemptErrorPayload("CHANNEL_DELETE_PIN_INVALID", attempt.remaining, {
                  channelId: cid,
                  ...(requestId ? { requestId } : {}),
                })
              )
            );
            return;
          }
        }

        room.channels = room.channels.filter((c) => c.id !== cid);
        for (const [sock, p] of this.getActiveSockets()) {
          if (p.channelId === cid) {
            p.channelId = null;
            p.streaming = false;
            p.streamingPending = false;
            this.setPeer(sock, p);
            this.broadcast({ type: "peer-updated", peer: p });
          }
        }
        const pendingEntries = await this.loadPendingLeaves();
        let pendingChanged = false;
        for (const pending of Object.values(pendingEntries)) {
          if (pending.peer.channelId === cid) {
            pending.peer.channelId = null;
            pending.peer.streaming = false;
            pending.peer.streamingPending = false;
            pendingChanged = true;
            this.broadcast({ type: "peer-updated", peer: pending.peer });
          }
        }
        if (pendingChanged) {
          await this.savePendingLeaves(pendingEntries);
        }
        await this.saveRoom(room);
        this.broadcastChannels(room);
        break;
      }

      case "room-update": {
        if (room.ownerId !== peer.clientId) return;
        const nextPin = "pin" in msg ? resolveNewPin(msg.pin) : null;
        if (nextPin?.status === "invalid") {
          ws.send(JSON.stringify({ type: "error", code: "PIN_INVALID", message: "PIN tam 4 haneli olmalı." }));
          return;
        }
        if (typeof msg.name === "string" && msg.name.trim()) {
          room.name = msg.name.trim().slice(0, 32);
        }
        if ("iconUrl" in msg) {
          room.iconUrl =
            msg.iconUrl === null || msg.iconUrl === ""
              ? undefined
              : sanitizeAvatarUrl(msg.iconUrl);
        }
        if (nextPin) {
          room.pin = nextPin.status === "set" ? nextPin.pin : undefined;
        }
        await this.saveRoom(room);
        this.broadcast({
          type: "room-updated",
          name: room.name,
          iconUrl: room.iconUrl,
          hasPin: Boolean(room.pin),
        });
        break;
      }

      case "rotate-invite": {
        if (room.ownerId !== peer.clientId) return;
        const reg = this.env.INVITE_REGISTRY.get(
          this.env.INVITE_REGISTRY.idFromName("global-registry")
        );
        const nextInviteCode = await reg.rotateInvite(room.roomId, room.inviteCode);
        if (!nextInviteCode) {
          ws.send(
            JSON.stringify({
              type: "error",
              code: "INVITE_EXHAUSTED",
              message: "Davet kodu üretilemedi. Lütfen tekrar deneyin.",
            })
          );
          return;
        }
        room.inviteCode = nextInviteCode;
        await this.saveRoom(room);
        this.broadcast({ type: "invite-rotated", inviteCode: room.inviteCode });
        break;
      }

      case "member-set-role": {
        if (room.ownerId !== peer.clientId) return;
        const targetId = String(msg.targetClientId || "");
        const nextRole: "admin" | "member" = msg.role === "admin" ? "admin" : "member";
        if (!targetId || targetId === room.ownerId) return;
        const admins = new Set(room.adminIds || []);
        if (nextRole === "admin") admins.add(targetId);
        else admins.delete(targetId);
        room.adminIds = Array.from(admins);
        room.members = (room.members || []).map((m) =>
          m.clientId === targetId ? { ...m, role: nextRole } : m
        );
        const onlineTarget = this.findSocketByClientId(targetId);
        if (onlineTarget) {
          onlineTarget[1].role = nextRole;
          this.setPeer(onlineTarget[0], onlineTarget[1]);
          this.broadcast({ type: "peer-updated", peer: onlineTarget[1] });
        }
        await this.saveRoom(room);
        this.broadcast({ type: "members-updated", members: room.members });
        this.broadcastChannels(room);
        if (onlineTarget) {
          const requests = this.rejoinRequestsList(await this.loadRejoinRequests());
          if (requests.length > 0) {
            try {
              onlineTarget[0].send(
                JSON.stringify({
                  type: "rejoin-requests-updated",
                  requests: nextRole === "admin" ? requests : [],
                })
              );
            } catch {
              // ignore
            }
          }
        }
        break;
      }

      case "transfer-ownership": {
        if (room.ownerId !== peer.clientId) {
          ws.send(
            JSON.stringify({
              type: "error",
              code: "FORBIDDEN",
              message: "Bu işlem için sunucu sahibi olman gerekir.",
            })
          );
          return;
        }
        const targetId = String(msg.targetClientId || "");
        if (!targetId || targetId === peer.clientId) {
          ws.send(
            JSON.stringify({
              type: "error",
              code: "INVALID_TARGET",
              message: "Geçersiz hedef üye.",
            })
          );
          return;
        }
        const hasMember = Boolean(room.members?.some((m) => m.clientId === targetId));
        if (!hasMember) {
          ws.send(
            JSON.stringify({
              type: "error",
              code: "MEMBER_NOT_FOUND",
              message: "Üye bu sunucuda bulunamadı.",
            })
          );
          return;
        }
        const previousOwnerId = room.ownerId;
        room.ownerId = targetId;
        const admins = new Set((room.adminIds || []).filter((id) => id !== targetId));
        admins.add(previousOwnerId);
        room.adminIds = Array.from(admins);
        room.members = (room.members || []).map((m) => {
          if (m.clientId === targetId) return { ...m, isOwner: true, role: "owner" as const };
          if (m.clientId === previousOwnerId) return { ...m, isOwner: false, role: "admin" as const };
          return m;
        });
        const onlinePrev = this.findSocketByClientId(previousOwnerId);
        if (onlinePrev) {
          onlinePrev[1].isOwner = false;
          onlinePrev[1].role = "admin";
          this.setPeer(onlinePrev[0], onlinePrev[1]);
          this.broadcast({ type: "peer-updated", peer: onlinePrev[1] });
        }
        const onlineTarget = this.findSocketByClientId(targetId);
        if (onlineTarget) {
          onlineTarget[1].isOwner = true;
          onlineTarget[1].role = "owner";
          this.setPeer(onlineTarget[0], onlineTarget[1]);
          this.broadcast({ type: "peer-updated", peer: onlineTarget[1] });
        }
        const pendingEntries = await this.loadPendingLeaves();
        if (pendingEntries[targetId]) {
          pendingEntries[targetId].peer.isOwner = true;
          pendingEntries[targetId].peer.role = "owner";
          await this.savePendingLeaves(pendingEntries);
        }
        await this.saveRoom(room);
        this.broadcast({
          type: "ownership-transferred",
          ownerId: room.ownerId,
          previousOwnerId,
        });
        this.broadcast({ type: "members-updated", members: room.members });
        this.broadcastChannels(room);
        if (onlineTarget) {
          const requests = this.rejoinRequestsList(await this.loadRejoinRequests());
          if (requests.length > 0) {
            try {
              onlineTarget[0].send(
                JSON.stringify({ type: "rejoin-requests-updated", requests })
              );
            } catch {
              // ignore
            }
          }
        }
        break;
      }

      case "voice-disconnect": {
        const targetId = String(msg.targetPeerId || "");
        if (!canModeratePeer(room, peer.clientId, targetId)) return;
        const target = this.findSocketByClientId(targetId);
        if (!target || !target[1].channelId) return;
        // Yalnız ses bağlantısı kesilir; sunucu/sohbet oturumu açık kalır.
        target[1].channelId = null;
        target[1].streaming = false;
        target[1].streamingPending = false;
        target[1].streamInfo = undefined;
        // Otomatik reconnect eski kanalı geri yüklemesin; açık katılım temizler.
        target[1].voiceRestoreBlocked = true;
        this.setPeer(target[0], target[1]);
        await this.blockVoiceRestore(targetId);
        this.broadcast({ type: "peer-updated", peer: target[1] });
        const timerPeers = await this.peersForTimers();
        const timersChanged = syncVoiceTimers(room, timerPeers);
        if (timersChanged) {
          await this.saveRoom(room);
          this.broadcastChannels(room);
        }
        await this.pruneAllEmptyChannelMusic(room, timerPeers);
        break;
      }

      case "move-peer": {
        const callerRole = roleOf(room, peer.clientId);
        if (callerRole === "member") return;
        const targetId = String(msg.targetPeerId || "");
        const targetChannelId = String(msg.targetChannelId || "");
        const targetCh = room.channels.find((c) => c.id === targetChannelId && c.kind === "voice");
        const target = this.findSocketByClientId(targetId);
        if (!targetCh || !target || !target[1].channelId) return;
        if (targetId !== peer.clientId && roleRank(callerRole) <= roleRank(roleOf(room, targetId))) return;
        if (!canAccessChannel(room, target[1].clientId, targetCh)) return;
        const prevChannelId = target[1].channelId;
        target[1].channelId = targetCh.id;
        this.setPeer(target[0], target[1]);
        const timerPeers = await this.peersForTimers();
        const timersChanged = syncVoiceTimers(room, timerPeers);
        if (timersChanged) await this.saveRoom(room);
        this.broadcast({ type: "peer-updated", peer: target[1] });
        if (timersChanged) this.broadcastChannels(room);
        if (prevChannelId && prevChannelId !== targetCh.id) {
          await this.pruneAllEmptyChannelMusic(room, timerPeers);
        }
        break;
      }

      case "rejoin-decision": {
        const callerRole = roleOf(room, peer.clientId);
        if (callerRole !== "owner" && callerRole !== "admin") return;
        const targetClientId = String(msg.targetClientId || "").trim();
        if (!targetClientId || typeof msg.approve !== "boolean") return;

        const { removed, requests } = await this.removeRejoinRequest(targetClientId);
        if (removed) {
          this.broadcastToModerators(room, {
            type: "rejoin-requests-updated",
            requests,
          });
        }

        const waitingSockets = this.getPendingRejoinSockets(targetClientId);
        if (msg.approve) {
          await this.clearKickedClient(targetClientId);
          await this.unblockVoiceRestore(targetClientId);
          if (waitingSockets.length > 0) {
            const [targetWs, pendingHello] = waitingSockets[waitingSockets.length - 1];
            for (const [dupWs] of waitingSockets.slice(0, -1)) {
              this.disconnectedSockets.add(dupWs);
              this.clearPendingRejoinAttachment(dupWs);
              try {
                dupWs.close(1000, "Replaced by new session");
              } catch {
                // ignore
              }
            }
            if (pendingHello.clientSecretHash) {
              const secrets = await this.loadMemberSecrets();
              if (!secrets[targetClientId]) {
                await this.saveMemberSecrets({
                  ...secrets,
                  [targetClientId]: pendingHello.clientSecretHash,
                });
              }
            }
            await this.admitPeer(targetWs, room, {
              clientId: pendingHello.clientId,
              nickname: pendingHello.nickname,
              avatarColor: pendingHello.avatarColor,
              avatarUrl: pendingHello.avatarUrl,
              presenceStatus: pendingHello.presenceStatus,
              activity: pendingHello.activity,
              action: "join",
              muted: pendingHello.muted,
              deafened: pendingHello.deafened,
              broadcastMembersUpdated: true,
            });
          }
        } else {
          for (const [targetWs] of waitingSockets) {
            this.disconnectedSockets.add(targetWs);
            this.clearPendingRejoinAttachment(targetWs);
            try {
              targetWs.send(
                JSON.stringify({
                  type: "rejoin-rejected",
                  roomId: room.roomId,
                  roomName: room.name,
                })
              );
              targetWs.close(1000, "Rejoin rejected");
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
        const targets = this.getActiveSockets().filter(([, p]) => p.clientId === targetId);
        const pendingTarget = await this.clearPendingLeave(targetId);
        const hadMember = Boolean(room.members?.some((m) => m.clientId === targetId));
        const hadAdmin = Boolean(room.adminIds?.includes(targetId));
        if (targets.length === 0 && !pendingTarget && !hadMember && !hadAdmin) return;

        // Kick anında oturum devamı geçersizleşir; bilinçli `join` etkilenmez.
        await this.markKickedClient(targetId);

        const secrets = await this.loadMemberSecrets();
        if (targetId in secrets) {
          const nextSecrets = { ...secrets };
          delete nextSecrets[targetId];
          await this.saveMemberSecrets(nextSecrets);
        }

        if (targets.length > 0) {
          for (const [targetWs] of targets) {
            this.setPeer(targetWs, null);
            try {
              targetWs.send(
                JSON.stringify({
                  type: "kicked",
                  roomId: room.roomId,
                  code: "KICKED_BY_MODERATOR",
                  reason: "Yetkili tarafından çıkarıldın.",
                })
              );
              targetWs.close(1000, "Kicked");
            } catch {
              // ignore
            }
          }
          this.broadcast({ type: "peer-left", clientId: targetId });
        } else if (pendingTarget) {
          // Bekleme penceresindeki üye kick ile gerçekten ayrılmış sayılır.
          this.broadcast({ type: "peer-left", clientId: targetId });
        }

        if (hadMember) {
          room.members = (room.members || []).filter((m) => m.clientId !== targetId);
        }
        if (hadAdmin) {
          room.adminIds = (room.adminIds || []).filter((id) => id !== targetId);
        }
        const timersChanged = syncVoiceTimers(room, await this.peersForTimers());
        if (hadMember || hadAdmin || timersChanged) {
          await this.saveRoom(room);
        }
        if (hadMember) {
          this.broadcast({ type: "members-updated", members: room.members });
        }
        if (timersChanged) this.broadcastChannels(room);
        break;
      }

      case "leave-room": {
        const leavingId = peer.clientId;
        const leavingSockets = this.getActiveSockets().filter(([, p]) => p.clientId === leavingId);
        for (const [targetWs] of leavingSockets) {
          this.disconnectedSockets.add(targetWs);
          this.setPeer(targetWs, null);
          try {
            targetWs.close(1000, "Left room");
          } catch {
            // ignore
          }
        }
        this.disconnectedSockets.add(ws);
        try {
          this.setPeer(ws, null);
        } catch {
          // ignore
        }

        const remainingMembers = (room.members || []).filter((m) => m.clientId !== leavingId);
        if (remainingMembers.length === 0) {
          for (const [waitingWs] of this.getPendingRejoinSockets()) {
            this.disconnectedSockets.add(waitingWs);
            this.clearPendingRejoinAttachment(waitingWs);
            try {
              waitingWs.close(1000, "Room closed");
            } catch {
              // ignore
            }
          }
          const reg = this.env.INVITE_REGISTRY.get(
            this.env.INVITE_REGISTRY.idFromName("global-registry")
          );
          await reg.releaseInvite(room.inviteCode);
          await this.ctx.storage.deleteAlarm();
          await this.ctx.storage.deleteAll();
          this.cachedRoom = null;
          this.cachedMemberSecrets = null;
          this.cachedRoomTokenKey = null;
          this.cachedPendingLeaves = null;
          this.cachedMusicByChannel = new Map();
          await this.ctx.storage.delete("voice-music");
          this.cachedVoiceRestoreBlocked = null;
          this.cachedPinLimits = null;
          this.cachedUploadLimits = null;
          this.kickedClients = null;
          this.cachedRejoinRequests = null;
          break;
        }

        await this.clearPendingLeave(leavingId);
        await this.unblockVoiceRestore(leavingId);
        const secrets = await this.loadMemberSecrets();
        if (leavingId in secrets) {
          const nextSecrets = { ...secrets };
          delete nextSecrets[leavingId];
          await this.saveMemberSecrets(nextSecrets);
        }

        room.members = remainingMembers;
        room.adminIds = (room.adminIds || []).filter((id) => id !== leavingId);

        this.broadcast({ type: "peer-left", clientId: leavingId });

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
            m.clientId === nextOwnerId ? { ...m, isOwner: true, role: "owner" as const } : m
          );
          ownerChanged = true;

          for (const [sock, p] of this.getActiveSockets()) {
            if (p.clientId === nextOwnerId) {
              p.isOwner = true;
              p.role = "owner";
              this.setPeer(sock, p);
              this.broadcast({ type: "peer-updated", peer: p });
            }
          }
          const pendingEntries = await this.loadPendingLeaves();
          if (pendingEntries[nextOwnerId]) {
            pendingEntries[nextOwnerId].peer.isOwner = true;
            pendingEntries[nextOwnerId].peer.role = "owner";
            await this.savePendingLeaves(pendingEntries);
          }
        }

        const timersChanged = syncVoiceTimers(room, await this.peersForTimers());
        await this.saveRoom(room);
        if (ownerChanged) {
          this.broadcast({
            type: "ownership-transferred",
            ownerId: room.ownerId,
            previousOwnerId,
          });
          this.broadcastChannels(room);
        } else if (timersChanged) {
          this.broadcastChannels(room);
        }
        this.broadcast({ type: "members-updated", members: room.members });
        break;
      }
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders() });
    }

    if (url.pathname.startsWith("/updates/") && env.ASSETS) {
      const assetResp = await env.ASSETS.fetch(request);
      if (url.pathname.endsWith("latest.json")) {
        const headers = new Headers(assetResp.headers);
        headers.set("Cache-Control", "no-cache, no-store, must-revalidate");
        return new Response(assetResp.body, {
          status: assetResp.status,
          headers,
        });
      }
      return assetResp;
    }

    const uploadMatch = /^\/api\/rooms\/([^/]+)\/upload$/.exec(url.pathname);
    if (request.method === "POST" && uploadMatch) {
      const roomId = decodeURIComponent(uploadMatch[1]);
      const hub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(roomId), { locationHint: "eeur" });
      const rawName = url.searchParams.get("name") || "dosya";
      const channelId = (url.searchParams.get("channelId") || "").trim();
      const { cid, token } = extractMediaAuth(request, url);
      const internalUrl = new URL("https://kordon.internal/upload");
      internalUrl.searchParams.set("roomId", roomId);
      internalUrl.searchParams.set("name", rawName);
      if (channelId) internalUrl.searchParams.set("channelId", channelId);
      const headers = new Headers({
        "Content-Type": request.headers.get("Content-Type") || "application/octet-stream",
      });
      if (cid) headers.set("X-Kordon-Client-Id", cid);
      if (token) headers.set("X-Kordon-Media-Token", token);
      return hub.fetch(internalUrl.toString(), {
        method: "POST",
        headers,
        body: request.body,
      });
    }

    const attMatch = /^\/api\/rooms\/([^/]+)\/attachments\/([^/]+)$/.exec(url.pathname);
    if (request.method === "GET" && attMatch) {
      const roomId = decodeURIComponent(attMatch[1]);
      const attId = decodeURIComponent(attMatch[2]);
      const hub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(roomId), { locationHint: "eeur" });
      const { cid, token } = extractMediaAuth(request, url);
      const headers = new Headers();
      if (cid) headers.set("X-Kordon-Client-Id", cid);
      if (token) headers.set("X-Kordon-Media-Token", token);
      return hub.fetch(`https://kordon.internal/attachment/${encodeURIComponent(attId)}`, {
        headers,
      });
    }

    if (request.method === "GET" && url.pathname === "/api/music/radio") {
      const videoId = String(url.searchParams.get("v") || "").trim();
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        return new Response(JSON.stringify({ error: "INVALID_VIDEO_ID", items: [] }), {
          status: 400,
          headers: { "Content-Type": "application/json", ...corsHeaders() },
        });
      }
      try {
        let items: Array<{ provider: "youtube"; videoId: string; title: string; author: string }> = [];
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
        return new Response(JSON.stringify({ items }), {
          status: 200,
          headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300", ...corsHeaders() },
        });
      } catch {
        return new Response(JSON.stringify({ error: "RADIO_FETCH_FAILED", items: [] }), {
          status: 502,
          headers: { "Content-Type": "application/json", ...corsHeaders() },
        });
      }
    }

    if (request.method === "GET" && url.pathname === "/api/music/playlist") {
      const listId = String(url.searchParams.get("list") || "").trim();
      if (!/^[A-Za-z0-9_-]{10,64}$/.test(listId)) {
        return new Response(JSON.stringify({ error: "INVALID_PLAYLIST_ID", items: [] }), {
          status: 400,
          headers: { "Content-Type": "application/json", ...corsHeaders() },
        });
      }
      try {
        let items: Array<{ provider: "youtube"; videoId: string; title: string; author: string }> = [];
        let source: "html" | "rss" = "html";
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
            return new Response(JSON.stringify({ error: "PLAYLIST_FETCH_FAILED", items: [] }), {
              status: 502,
              headers: { "Content-Type": "application/json", ...corsHeaders() },
            });
          }
          const xml = await feedResp.text();
          items = parseYouTubePlaylistXml(xml, MAX_MUSIC_QUEUE);
        }
        return new Response(JSON.stringify({ items, source }), {
          status: 200,
          headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=120", ...corsHeaders() },
        });
      } catch {
        return new Response(JSON.stringify({ error: "PLAYLIST_FETCH_FAILED", items: [] }), {
          status: 502,
          headers: { "Content-Type": "application/json", ...corsHeaders() },
        });
      }
    }

    if (url.pathname === "/api/ice-servers") {
      const iceServers: Array<Record<string, unknown>> = [...STUN_ONLY_SERVERS];
      let authenticated = false;
      const { roomId, cid, token } = extractMediaAuth(request, url);

      if (roomId && cid && token && env.CF_TURN_TOKEN_ID && env.CF_TURN_API_TOKEN) {
        try {
          const hub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(roomId), { locationHint: "eeur" });
          const verifyResp = await hub.fetch(
            `https://kordon.internal/verify-media?cid=${encodeURIComponent(cid)}&token=${encodeURIComponent(token)}`
          );
          if (verifyResp.ok) {
            const resp = await fetch(
              `https://rtc.live.cloudflare.com/v1/turn/keys/${env.CF_TURN_TOKEN_ID}/credentials/generate`,
              {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${env.CF_TURN_API_TOKEN}`,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ ttl: 3600 }),
              }
            );
            if (resp.ok) {
              const turnData = (await resp.json()) as {
                iceServers?: Record<string, unknown> | Array<Record<string, unknown>>;
              };
              if (Array.isArray(turnData.iceServers)) {
                iceServers.push(...turnData.iceServers);
                authenticated = true;
              } else if (turnData.iceServers) {
                iceServers.push(turnData.iceServers);
                authenticated = true;
              }
            }
          }
        } catch {
          // Fallback to STUN only
        }
      }

      return new Response(JSON.stringify({ iceServers, authenticated }), {
        headers: {
          "Content-Type": "application/json",
          ...corsHeaders(),
        },
      });
    }

    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response(
          JSON.stringify({ code: "WEBSOCKET_REQUIRED", error: "Expected WebSocket" }),
          { status: 426, headers: { "Content-Type": "application/json", ...corsHeaders() } }
        );
      }

      const roomIdParam = (url.searchParams.get("roomId") || "").trim();
      const inviteCodeParam = (url.searchParams.get("inviteCode") || "").trim();
      const createParam = url.searchParams.get("create") === "1";

      if (roomIdParam || inviteCodeParam || createParam) {
        let targetRoomId = roomIdParam;
        if (!targetRoomId && createParam) {
          targetRoomId = crypto.randomUUID();
        } else if (!targetRoomId && inviteCodeParam) {
          const reg = env.INVITE_REGISTRY.get(
            env.INVITE_REGISTRY.idFromName("global-registry")
          );
          targetRoomId = (await reg.resolveInvite(inviteCodeParam)) || "";
        }

        if (!targetRoomId) {
          const pair = new WebSocketPair();
          const [client, server] = Object.values(pair);
          server.accept();
          server.send(
            JSON.stringify({
              type: "error",
              code: "ROOM_NOT_FOUND",
              message: "Sunucu bulunamadı veya davet kodu geçersiz.",
            })
          );
          server.close(1000, "Room not found");
          return new Response(null, { status: 101, webSocket: client });
        }

        const hubId = env.ROOM_HUB.idFromName(targetRoomId);
        const hubStub = env.ROOM_HUB.get(hubId, { locationHint: "eeur" });
        const ipHash = await hashedLimitKey(
          request.headers.get("CF-Connecting-IP"),
          targetRoomId
        );
        const headers = new Headers(request.headers);
        if (ipHash) headers.set("X-Kordon-Ip-Hash", ipHash);
        const doReq = new Request(
          `https://kordon.internal/ws?roomId=${encodeURIComponent(targetRoomId)}`,
          { headers }
        );
        return hubStub.fetch(doReq);
      }

      // Legacy v1.0.0 proxy path for clients connecting to bare /ws without query params.
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();

      let routedSocket: WebSocket | null = null;
      let pendingQueue: string[] = [];

      const routeToRoom = async (helloRaw: string) => {
        let hello: Record<string, unknown>;
        try {
          hello = JSON.parse(helloRaw) as Record<string, unknown>;
        } catch {
          server.close(1008, "Invalid JSON");
          return;
        }

        if (hello.type !== "hello") {
          server.close(1008, "First frame must be hello");
          return;
        }

        let roomId = hello.roomId ? String(hello.roomId) : "";
        if (!roomId && hello.action === "create") {
          roomId = crypto.randomUUID();
        } else if (!roomId && hello.inviteCode) {
          const reg = env.INVITE_REGISTRY.get(
            env.INVITE_REGISTRY.idFromName("global-registry")
          );
          roomId = (await reg.resolveInvite(String(hello.inviteCode))) || "";
        }

        if (!roomId) {
          server.send(
            JSON.stringify({
              type: "error",
              code: "ROOM_NOT_FOUND",
              message: "Sunucu bulunamadı veya davet kodu geçersiz.",
            })
          );
          server.close(1000, "Room not found");
          return;
        }

        const hubId = env.ROOM_HUB.idFromName(roomId);
        const hubStub = env.ROOM_HUB.get(hubId, { locationHint: "eeur" });
        const clientKey = await hashedLimitKey(
          request.headers.get("CF-Connecting-IP"),
          roomId
        );
        const doResp = await hubStub.fetch(
          `https://kordon.internal/ws?roomId=${encodeURIComponent(roomId)}${
            clientKey ? `&clientKey=${clientKey}` : ""
          }`,
          { headers: { Upgrade: "websocket" } }
        );
        const upstream = doResp.webSocket;
        if (!upstream) {
          server.close(1011, "DO WebSocket failed");
          return;
        }
        upstream.accept();
        routedSocket = upstream;

        upstream.addEventListener("message", (ev) => {
          try {
            server.send(ev.data);
          } catch {
            // ignore
          }
        });
        upstream.addEventListener("close", () => {
          try {
            server.close();
          } catch {
            // ignore
          }
        });

        upstream.send(helloRaw);
        for (const q of pendingQueue) {
          upstream.send(q);
        }
        pendingQueue = [];
      };

      let routingStarted = false;
      server.addEventListener("message", (ev) => {
        const raw = String(ev.data);
        if (routedSocket) {
          routedSocket.send(raw);
          return;
        }
        if (!routingStarted) {
          routingStarted = true;
          void routeToRoom(raw);
        } else {
          pendingQueue.push(raw);
        }
      });

      server.addEventListener("close", () => {
        if (routedSocket) {
          try {
            routedSocket.close();
          } catch {
            // ignore
          }
        }
      });

      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response("Kordon Signaling Worker OK", {
      headers: corsHeaders(),
    });
  },
};
