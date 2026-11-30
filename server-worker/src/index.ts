import { DurableObject } from "cloudflare:workers";
import { bindChatMentions } from "../shared/chatIdentities.js";
import { pinMatches, resolveNewPin } from "../shared/pin.js";
import {
  PIN_ERROR_CODES,
  PIN_RATE_LIMIT,
  PIN_RATE_LIMITED_MESSAGE,
  createPinLimitState,
  hasPinLimitEntry,
  pinAttemptErrorPayload,
  pinLimitCheck,
  pinLimitFailure,
  pinLimitSuccess,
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
  KICKED_RECONNECT_CODE,
  KICKED_RECONNECT_MESSAGE,
  isKickedReconnectBlocked,
  shouldMarkStreamPending,
} from "../shared/sessionResume.js";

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

function defaultChannels(): ChannelInfo[] {
  return [
    { id: "txt-genel", name: "genel", kind: "text", order: 0 },
    { id: "vc-genel", name: "Genel", kind: "voice", order: 1 },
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

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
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

export class RoomHub extends DurableObject<Env> {
  private sockets = new Map<WebSocket, PeerState>();
  private socketLimitKeys = new Map<WebSocket, string>();
  /**
   * Soketi kopan ama ses kanalından gerçekten ayrılmamış üyeler. Kısa pencere
   * içinde aynı yetkili üye dönerse `peer-left`/`peer-joined` sıçraması yerine
   * tek `peer-updated` (+ medya için `peer-resumed`) yayılır.
   */
  private pendingLeaves = new Map<string, { peer: PeerState; timer: ReturnType<typeof setTimeout> }>();
  /**
   * Yetkili tarafından ses bağlantısı kesilen üyeler. Soket kopsa ve üye
   * nesnesi bekleme penceresinden düşse bile otomatik reconnect eski ses
   * kanalını geri yüklemez; açık `join-channel` veya bilinçli `join` temizler.
   */
  private voiceRestoreBlocked = new Set<string>();
  /**
   * Atılan üyelerin otomatik oturum devamı (`action:"reconnect"`) reddedilir.
   * Kalıcı ban değildir; kullanıcı davet koduyla bilinçli `join` yaparsa kayıt
   * silinir. DO yeniden başlasa da kimlik kaybolmasın diye kalıcı saklanır.
   */
  private kickedClients: Record<string, number> | null = null;
  private cachedRoom: PersistedRoom | null = null;
  private cachedPinLimits: PinLimitState | null = null;
  private pinAttemptChain: Promise<unknown> = Promise.resolve();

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
    return this.socketLimitKeys.get(ws) || "shared";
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

  /**
   * PIN denemelerini DO içinde sıraya sokar. Aynı anda açılan çok sayıda
   * bağlantı tek bir hata kaydı paylaşamaz; sayaç kaybolmaz.
   */
  private async registerPinAttempt(
    key: string,
    verify: () => boolean
  ): Promise<{ state: "ok" | "invalid" | "locked"; remaining: number }> {
    const run = this.pinAttemptChain.then(async () => {
      const limits = await this.loadPinLimits();
      if (!pinLimitCheck(limits, key).allowed) {
        return { state: "locked" as const, remaining: 0 };
      }
      if (!verify()) {
        const next = pinLimitFailure(limits, key);
        await this.savePinLimits(next);
        const after = pinLimitCheck(next, key);
        return {
          state: after.allowed ? ("invalid" as const) : ("locked" as const),
          remaining: after.remaining,
        };
      }
      if (hasPinLimitEntry(limits, key)) {
        await this.savePinLimits(pinLimitSuccess(limits, key));
      }
      return { state: "ok" as const, remaining: 0 };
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
    for (const ws of this.sockets.keys()) {
      if (ws === exclude) continue;
      try {
        ws.send(raw);
      } catch {
        // ignore closed sockets
      }
    }
  }

  private findSocketByClientId(clientId: string): [WebSocket, PeerState] | null {
    for (const entry of this.sockets.entries()) {
      if (entry[1].clientId === clientId) return entry;
    }
    return null;
  }

  /** Ses kanalı süre sayaçları, bekleme penceresindeki üyeleri de kapsar. */
  private peersForTimers(): PeerState[] {
    const peers = Array.from(this.sockets.values());
    for (const [clientId, pending] of this.pendingLeaves.entries()) {
      if (!peers.some((p) => p.clientId === clientId)) peers.push(pending.peer);
    }
    return peers;
  }

  private clearPendingLeave(clientId: string): PeerState | null {
    const pending = this.pendingLeaves.get(clientId);
    if (!pending) return null;
    clearTimeout(pending.timer);
    this.pendingLeaves.delete(clientId);
    return pending.peer;
  }

  /**
   * Soket koptu. Ses kanalındaysa `peer-left` hemen yayılmaz; kısa pencere
   * tanınır. Kanalda değilse (açık çıkış) ayrılış anında yayılır.
   */
  private schedulePeerLeave(peer: PeerState): void {
    if (!peer.channelId) {
      this.broadcast({ type: "peer-left", clientId: peer.clientId });
      void this.syncVoiceTimersAfterLeave();
      return;
    }
    const pending = this.pendingLeaves.get(peer.clientId);
    if (pending) clearTimeout(pending.timer);
    const timer = setTimeout(() => {
      void this.completePendingLeave(peer.clientId, peer);
    }, memberReconnectGraceMs(Boolean(peer.streaming || peer.streamingPending)));
    this.pendingLeaves.set(peer.clientId, { peer, timer });
  }

  private async completePendingLeave(clientId: string, peer: PeerState): Promise<void> {
    const pending = this.pendingLeaves.get(clientId);
    if (!pending || pending.peer !== peer) return;
    this.pendingLeaves.delete(clientId);
    if (this.findSocketByClientId(clientId)) return;
    this.broadcast({ type: "peer-left", clientId });
    await this.syncVoiceTimersAfterLeave();
  }

  private async syncVoiceTimersAfterLeave(): Promise<void> {
    const room = await this.loadRoom();
    if (room && syncVoiceTimers(room, this.peersForTimers())) {
      await this.saveRoom(room);
      this.broadcastChannels(room);
    }
  }

  private broadcastChannels(room: PersistedRoom): void {
    for (const [sock, p] of this.sockets.entries()) {
      try {
        sock.send(JSON.stringify({ type: "channels-updated", channels: projectChannelsFor(room, p.clientId) }));
      } catch {
        // ignore closed sockets
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/upload") {
      const roomId = url.searchParams.get("roomId") || "";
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
      await this.ctx.storage.put(`att:${id}`, { name: rawName, mime, size: buf.byteLength, bytes });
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
      const id = url.pathname.slice("/attachment/".length);
      const stored = await this.ctx.storage.get<{
        name: string; mime: string; size: number; bytes: Uint8Array;
      }>(`att:${id}`);
      if (!stored) {
        return new Response(
          JSON.stringify({ code: "ATTACHMENT_NOT_FOUND", error: "Bulunamadı" }),
          { status: 404, headers: { "Content-Type": "application/json", ...corsHeaders() } }
        );
      }
      const safeName = stored.name.replace(/["\r\n]/g, "_");
      return new Response(stored.bytes, {
        headers: {
          "Content-Type": stored.mime || "application/octet-stream",
          "Content-Disposition": `inline; filename="${safeName}"`,
          "Cache-Control": "public, max-age=86400",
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
    server.accept();

    const roomIdFromPath = url.searchParams.get("roomId") || crypto.randomUUID();
    this.socketLimitKeys.set(server, url.searchParams.get("clientKey") || "shared");

    server.addEventListener("message", (event) => {
      void this.handleMessage(server, roomIdFromPath, String(event.data));
    });

    const cleanup = () => {
      this.socketLimitKeys.delete(server);
      const peer = this.sockets.get(server);
      if (!peer) return;
      this.sockets.delete(server);
      this.schedulePeerLeave(peer);
    };

    server.addEventListener("close", cleanup);
    server.addEventListener("error", cleanup);

    return new Response(null, { status: 101, webSocket: client });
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
          channels: defaultChannels(),
          messages: [],
        };
        await this.saveRoom(room);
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
            // zaten kapalı
          }
          return;
        }
      }

      const isKnownMember =
        room.ownerId === clientId ||
        Boolean(room.members?.some((m) => m.clientId === clientId));
      if (room.pin && !isKnownMember) {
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
        const attempt = await this.registerPinAttempt(`room:${this.limitKey(ws)}`, () =>
          pinMatches(pinInput, room.pin)
        );
        if (attempt.state === "locked") {
          ws.send(
            JSON.stringify({
              type: "error",
              code: PIN_ERROR_CODES.rateLimited,
              retryAfterMs: PIN_RATE_LIMIT.lockMs,
              message: PIN_RATE_LIMITED_MESSAGE,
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

      if (action === "join" || action === "create") {
        // Yetkilendirilmiş bilinçli katılım: kick kaydı oturum devamını engellemez.
        await this.clearKickedClient(clientId);
        // Bilinçli yeni katılım, önceki yetkili ses kesme kaydını temizler.
        this.voiceRestoreBlocked.delete(clientId);
      }

      const existing = this.findSocketByClientId(clientId);
      const previousPeer = existing?.[1] ?? this.pendingLeaves.get(clientId)?.peer ?? null;
      if (existing) {
        this.sockets.delete(existing[0]);
        try {
          existing[0].close(1000, "Replaced by new session");
        } catch {
          // ignore
        }
      }

      // Aynı üye kısa süre önce koptuysa bekleme penceresini kapat.
      const pendingResume = action === "reconnect" ? this.clearPendingLeave(clientId) : null;
      // Yetkili ses bağlantısını kestiyse otomatik reconnect eski kanalı
      // geri yüklemez; üye açıkça bir kanala katılmalıdır.
      const voiceRestoreBlocked =
        action === "reconnect" &&
        (Boolean(previousPeer?.voiceRestoreBlocked) || this.voiceRestoreBlocked.has(clientId));
      const restoredChannelId =
        action === "reconnect" &&
        !voiceRestoreBlocked &&
        msg.voiceChannelId &&
        canRestoreVoiceChannel(room, clientId, String(msg.voiceChannelId))
          ? String(msg.voiceChannelId)
          : null;
      const streamPending = shouldMarkStreamPending({
        action,
        previousChannelId: previousPeer?.channelId ?? null,
        previousStreaming: Boolean(previousPeer?.streaming || previousPeer?.streamingPending),
        restoredChannelId,
      });

      const peer: PeerState = {
        clientId,
        nickname,
        avatarColor,
        avatarUrl: sanitizeAvatarUrl(msg.avatarUrl),
        presenceStatus: sanitizePresence(msg.presenceStatus),
        activity: sanitizeActivity(msg.activity),
        channelId: restoredChannelId,
        muted: typeof msg.muted === "boolean" ? Boolean(msg.muted) : Boolean(pendingResume?.muted),
        deafened:
          typeof msg.deafened === "boolean" ? Boolean(msg.deafened) : Boolean(pendingResume?.deafened),
        streaming: false,
        streamingPending: streamPending || undefined,
        voiceRestoreBlocked: voiceRestoreBlocked || undefined,
        isOwner: room.ownerId === clientId,
        role: roleOf(room, clientId),
      };
      this.sockets.set(ws, peer);
      upsertRoomMember(room, peer);
      const timersChanged = syncVoiceTimers(room, this.peersForTimers());
      await this.saveRoom(room);

      const accessibleIds = new Set(
        room.channels.filter((c) => canAccessChannel(room, clientId, c)).map((c) => c.id)
      );
      const { pin, adminIds: _admins, ...safeRoom } = room;
      const snapshot = {
        ...safeRoom,
        channels: projectChannelsFor(room, clientId),
        messages: room.messages.filter((m) => accessibleIds.has(m.channelId)),
        hasPin: Boolean(pin),
        peers: this.peersForTimers(),
      };
      ws.send(JSON.stringify({ type: "room-snapshot", snapshot, you: peer }));
      if (pendingResume) {
        // Üyelik hiç düşmedi: çıkış/giriş sesi ve roster sıçraması yok.
        this.broadcast({ type: "peer-updated", peer }, ws);
        if (restoredChannelId && pendingResume.channelId === restoredChannelId) {
          this.broadcast({ type: "peer-resumed", peer }, ws);
        }
      } else {
        this.broadcast({ type: "peer-joined", peer }, ws);
      }
      if (timersChanged) this.broadcastChannels(room);
      return;
    }

    const peer = this.sockets.get(ws);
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
        peer.channelId = channelId;
        if (channelId) {
          // Açık katılım: önceki yetkili kesme kaydı artık geçerli değil.
          this.voiceRestoreBlocked.delete(peer.clientId);
          peer.voiceRestoreBlocked = undefined;
        } else {
          peer.streaming = false;
          peer.streamingPending = false;
          peer.streamInfo = undefined;
        }
        const timersChanged = syncVoiceTimers(room, this.peersForTimers());
        if (timersChanged) await this.saveRoom(room);
        this.broadcast({ type: "peer-updated", peer });
        if (timersChanged) this.broadcastChannels(room);
        break;
      }

      case "voice-state": {
        peer.muted = Boolean(msg.muted);
        peer.deafened = Boolean(msg.deafened);
        this.broadcast({ type: "peer-updated", peer });
        break;
      }

      case "stream-state": {
        peer.streaming = Boolean(msg.streaming);
        // Yayıncı kendi gerçek durumunu ilan etti: geçici beklenti bitti.
        peer.streamingPending = false;
        peer.streamInfo = peer.streaming
          ? (msg.streamInfo as PeerState["streamInfo"])
          : undefined;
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
        const targetChannelObj = room.channels.find(
          (c) => c.id === requestedChannelId && c.kind === "text"
        );
        const targetChannel = targetChannelObj ? targetChannelObj.id : defaultTextChannel;
        const resolvedCh = room.channels.find((c) => c.id === targetChannel);
        if (!resolvedCh || !canAccessChannel(room, peer.clientId, resolvedCh)) return;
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
          mentionIds: bindChatMentions(text, room.members ?? [], this.sockets.values()),
          createdAt: Date.now(),
        };
        const evicted =
          room.messages.length >= 150
            ? room.messages.slice(0, room.messages.length - 149)
            : [];
        for (const oldMsg of evicted) {
          if (oldMsg.attachment?.id) {
            await this.deleteStoredAttachment(oldMsg.attachment.id);
          }
        }
        room.messages = [...room.messages.slice(-149), message];
        await this.saveRoom(room);
        for (const [sock, p] of this.sockets.entries()) {
          if (canAccessChannel(room, p.clientId, resolvedCh)) {
            try { sock.send(JSON.stringify({ type: "chat-message", message })); } catch { /* ignore */ }
          }
        }
        break;
      }

      case "chat-edit": {
        const messageId = String(msg.messageId || "");
        const text = String(msg.text || "").trim().slice(0, 1000);
        if (!messageId || !text) return;
        const target = room.messages.find((m) => m.id === messageId);
        if (!target || target.clientId !== peer.clientId) return;
        target.text = text;
        target.mentionIds = bindChatMentions(text, room.members ?? [], this.sockets.values(), target.mentionIds);
        target.editedAt = Date.now();
        await this.saveRoom(room);
        this.broadcast({ type: "chat-updated", message: target });
        break;
      }

      case "chat-delete": {
        const messageId = String(msg.messageId || "");
        const target = room.messages.find((m) => m.id === messageId);
        if (!target) return;
        if (target.clientId !== peer.clientId && room.ownerId !== peer.clientId) {
          return;
        }
        if (target.attachment?.id) {
          await this.deleteStoredAttachment(target.attachment.id);
        }
        room.messages = room.messages.filter((m) => m.id !== messageId);
        await this.saveRoom(room);
        this.broadcast({ type: "chat-deleted", messageId });
        break;
      }

      case "chat-react": {
        const messageId = String(msg.messageId || "");
        const emoji = String(msg.emoji || "").trim();
        if (!messageId || !emoji || emoji.length > 16) return;
        const target = room.messages.find((m) => m.id === messageId);
        if (!target) return;
        const reactions = { ...(target.reactions || {}) };
        const cur = reactions[emoji] || [];
        const next = cur.includes(peer.clientId)
          ? cur.filter((id) => id !== peer.clientId)
          : [...cur, peer.clientId];
        if (next.length === 0) delete reactions[emoji];
        else reactions[emoji] = next;
        target.reactions = Object.keys(reactions).length > 0 ? reactions : undefined;
        await this.saveRoom(room);
        this.broadcast({ type: "chat-updated", message: target });
        break;
      }

      case "typing": {
        const channelId = String(msg.channelId || "");
        if (!channelId) return;
        this.broadcast(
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
          const attempt = await this.registerPinAttempt(limitKey, () =>
            pinMatches(pinInput, target.pin)
          );
          if (attempt.state === "locked") {
            ws.send(
              JSON.stringify({
                type: "error",
                code: PIN_ERROR_CODES.rateLimited,
                retryAfterMs: PIN_RATE_LIMIT.lockMs,
                message: PIN_RATE_LIMITED_MESSAGE,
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
        if (target.pin) {
          const pinInput = String(msg.pin ?? "");
          if (!pinInput.trim()) {
            sendError("CHANNEL_DELETE_PIN_REQUIRED", "Kanal PIN'i gerekli.");
            return;
          }
          const limitKey = `channel-delete:${target.id}:${this.limitKey(ws)}`;
          const attempt = await this.registerPinAttempt(limitKey, () =>
            pinMatches(pinInput, target.pin)
          );
          if (attempt.state === "locked") {
            ws.send(
              JSON.stringify({
                type: "error",
                code: "CHANNEL_DELETE_RATE_LIMITED",
                retryAfterMs: PIN_RATE_LIMIT.lockMs,
                message: PIN_RATE_LIMITED_MESSAGE,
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
        for (const p of this.sockets.values()) {
          if (p.channelId === cid) {
            p.channelId = null;
            p.streaming = false;
            p.streamingPending = false;
            this.broadcast({ type: "peer-updated", peer: p });
          }
        }
        for (const pending of this.pendingLeaves.values()) {
          if (pending.peer.channelId === cid) {
            pending.peer.channelId = null;
            pending.peer.streaming = false;
            pending.peer.streamingPending = false;
            this.broadcast({ type: "peer-updated", peer: pending.peer });
          }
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
          this.broadcast({ type: "peer-updated", peer: onlineTarget[1] });
        }
        await this.saveRoom(room);
        this.broadcast({ type: "members-updated", members: room.members });
        this.broadcastChannels(room);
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
          this.broadcast({ type: "peer-updated", peer: onlinePrev[1] });
        }
        const onlineTarget = this.findSocketByClientId(targetId);
        if (onlineTarget) {
          onlineTarget[1].isOwner = true;
          onlineTarget[1].role = "owner";
          this.broadcast({ type: "peer-updated", peer: onlineTarget[1] });
        }
        const pendingTarget = this.pendingLeaves.get(targetId);
        if (pendingTarget) {
          pendingTarget.peer.isOwner = true;
          pendingTarget.peer.role = "owner";
        }
        await this.saveRoom(room);
        this.broadcast({
          type: "ownership-transferred",
          ownerId: room.ownerId,
          previousOwnerId,
        });
        this.broadcast({ type: "members-updated", members: room.members });
        this.broadcastChannels(room);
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
        this.voiceRestoreBlocked.add(targetId);
        this.broadcast({ type: "peer-updated", peer: target[1] });
        const timersChanged = syncVoiceTimers(room, this.peersForTimers());
        if (timersChanged) {
          await this.saveRoom(room);
          this.broadcastChannels(room);
        }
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
        target[1].channelId = targetCh.id;
        const timersChanged = syncVoiceTimers(room, this.peersForTimers());
        if (timersChanged) await this.saveRoom(room);
        this.broadcast({ type: "peer-updated", peer: target[1] });
        if (timersChanged) this.broadcastChannels(room);
        break;
      }

      case "kick-peer": {
        const callerRole = roleOf(room, peer.clientId);
        if (callerRole === "member") return;
        const targetId = String(msg.targetPeerId || "");
        if (!targetId || targetId === peer.clientId) return;
        if (roleRank(callerRole) <= roleRank(roleOf(room, targetId))) return;
        const target = this.findSocketByClientId(targetId);
        const pendingTarget = target ? null : this.clearPendingLeave(targetId);
        // Kick anında oturum devamı geçersizleşir; bilinçli `join` etkilenmez.
        await this.markKickedClient(targetId);
        if (target && target[1].clientId !== peer.clientId) {
          target[0].send(
            JSON.stringify({
              type: "kicked",
              code: "KICKED_BY_MODERATOR",
              reason: "Yetkili tarafından çıkarıldın.",
            })
          );
          target[0].close(1000, "Kicked");
          this.sockets.delete(target[0]);
          this.broadcast({ type: "peer-left", clientId: target[1].clientId });
        } else if (pendingTarget) {
          // Bekleme penceresindeki üye kick ile gerçekten ayrılmış sayılır.
          this.broadcast({ type: "peer-left", clientId: targetId });
        }
        const timersChanged = syncVoiceTimers(room, this.peersForTimers());
        if (room.members?.some((m) => m.clientId === targetId) || timersChanged) {
          room.members = (room.members || []).filter((m) => m.clientId !== targetId);
          room.adminIds = (room.adminIds || []).filter((id) => id !== targetId);
          await this.saveRoom(room);
        }
        if (timersChanged) this.broadcastChannels(room);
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
      return hub.fetch(
        `https://kordon.internal/upload?roomId=${encodeURIComponent(roomId)}&name=${encodeURIComponent(rawName)}`,
        {
          method: "POST",
          headers: { "Content-Type": request.headers.get("Content-Type") || "application/octet-stream" },
          body: request.body,
        }
      );
    }

    const attMatch = /^\/api\/rooms\/([^/]+)\/attachments\/([^/]+)$/.exec(url.pathname);
    if (request.method === "GET" && attMatch) {
      const roomId = decodeURIComponent(attMatch[1]);
      const attId = decodeURIComponent(attMatch[2]);
      const hub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(roomId), { locationHint: "eeur" });
      return hub.fetch(`https://kordon.internal/attachment/${encodeURIComponent(attId)}`);
    }

    if (url.pathname === "/api/ice-servers") {
      const iceServers: Array<Record<string, unknown>> = [
        { urls: "stun:stun.cloudflare.com:3478" },
        { urls: "stun:stun.l.google.com:19302" },
      ];

      if (env.CF_TURN_TOKEN_ID && env.CF_TURN_API_TOKEN) {
        try {
          const resp = await fetch(
            `https://rtc.live.cloudflare.com/v1/turn/keys/${env.CF_TURN_TOKEN_ID}/credentials/generate`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${env.CF_TURN_API_TOKEN}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ ttl: 86400 }),
            }
          );
          if (resp.ok) {
            const turnData = (await resp.json()) as {
              iceServers?: Record<string, unknown> | Array<Record<string, unknown>>;
            };
            if (Array.isArray(turnData.iceServers)) {
              iceServers.push(...turnData.iceServers);
            } else if (turnData.iceServers) {
              iceServers.push(turnData.iceServers);
            }
          }
        } catch {
          // Fallback to STUN only
        }
      }

      return new Response(JSON.stringify({ iceServers }), {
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
