import { APP_CONFIG } from "../config/appConfig";
import type {
  ClientToServerMessage,
  IceServerConfig,
  ServerToClientMessage,
} from "../types/protocol";
import type { MediaTransport } from "../types/mediaTransport";
import { clearRoomMediaAuth, serverHttpBase, setRoomMediaAuth } from "./fileAttachment";
import { decideLiveness } from "./signalingLiveness";

export type SignalingStatus = "disconnected" | "connecting" | "connected";

export interface IceServerAuth {
  roomId: string;
  clientId: string;
  mediaToken: string;
}

interface ConnectOptions {
  serverUrl: string;
  hello: Extract<ClientToServerMessage, { type: "hello" }>;
  onMessage: (msg: ServerToClientMessage) => void;
  onStatus: (status: SignalingStatus) => void;
  onConnectAttemptFailed?: () => void;
  onIceServers?: (servers: IceServerConfig[] | Promise<IceServerConfig[]>) => void;
}

export function buildSignalingWsUrl(
  serverUrl: string,
  hello: Pick<Extract<ClientToServerMessage, { type: "hello" }>, "action" | "roomId" | "inviteCode">
): string {
  try {
    const url = new URL(serverUrl);
    if (hello.action === "create") {
      url.searchParams.set("create", "1");
    } else if (hello.roomId) {
      url.searchParams.set("roomId", hello.roomId);
    } else if (hello.inviteCode) {
      url.searchParams.set("inviteCode", hello.inviteCode);
    }
    return url.toString();
  } catch {
    return serverUrl;
  }
}

export class SignalingClient {
  private ws: WebSocket | null = null;
  private options: ConnectOptions | null = null;
  private manualClose = false;
  private roomReady = false;
  private hasJoined = false;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private livenessTimer: number | null = null;
  private lastInboundAt = 0;
  private lastPingAt = 0;
  private lastProbeAt = 0;
  private lastTickAt = 0;
  private iceServers: IceServerConfig[] = [];
  private activeRoomId: string | null = null;

  get isRoomReady(): boolean { return this.roomReady; }
  get currentIceServers(): IceServerConfig[] { return this.iceServers; }

  connect(options: ConnectOptions): void {
    this.disconnect();
    this.manualClose = false;
    this.hasJoined = false;
    this.options = options;
    this.openSocket();
  }

  updateHello(hello: Extract<ClientToServerMessage, { type: "hello" }>): void {
    if (this.options && this.hasJoined) {
      this.options.hello = hello;
    }
  }

  private openSocket(): void {
    if (!this.options || this.manualClose) return;
    this.roomReady = false;
    const { serverUrl, hello, onStatus, onMessage } = this.options;
    onStatus("connecting");

    let ws: WebSocket;
    try {
      ws = new WebSocket(buildSignalingWsUrl(serverUrl, hello));
    } catch {
      onStatus("disconnected");
      if (!this.manualClose) {
        this.options?.onConnectAttemptFailed?.();
        this.scheduleReconnect();
      }
      return;
    }

    this.ws = ws;
    this.lastInboundAt = Date.now();

    // Eski soketin gecikmiş olayları yeni oturumu ezmemeli: her işleyici
    // yalnızca hâlâ geçerli soket için çalışır.
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectAttempt = 0;
      this.lastInboundAt = Date.now();
      this.lastTickAt = this.lastInboundAt;
      this.lastPingAt = 0;
      this.lastProbeAt = 0;
      if (this.options) {
        this.send(this.options.hello);
      }
      this.startLiveness();
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      this.lastInboundAt = Date.now();
      try {
        const parsed = JSON.parse(String(event.data)) as ServerToClientMessage;
        if (parsed.type === "room-snapshot") {
          const roomId = parsed.snapshot?.roomId;
          const clientId = parsed.you?.clientId;
          if (roomId) {
            this.activeRoomId = roomId;
          }
          if (
            roomId &&
            clientId &&
            typeof parsed.mediaToken === "string" &&
            parsed.mediaToken &&
            this.options
          ) {
            setRoomMediaAuth({
              serverUrl: this.options.serverUrl,
              roomId,
              clientId,
              mediaToken: parsed.mediaToken,
            });
            const refreshedIce = fetchIceServers(this.options.serverUrl, {
              roomId,
              clientId,
              mediaToken: parsed.mediaToken,
            }).then((servers) => {
              if (this.ws === ws) {
                this.iceServers = servers;
              }
              return servers;
            });
            this.options.onIceServers?.(refreshedIce);
          }
          if (!this.roomReady) {
            this.roomReady = true;
            this.hasJoined = true;
            onStatus("connected");
          }
        }
        onMessage(parsed);
      } catch {
        // Ignore malformed server payload
      }
    };

    ws.onerror = () => {
      // Handled by onclose
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      const wasRoomReady = this.roomReady;
      this.stopLiveness();
      this.ws = null;
      this.roomReady = false;
      onStatus("disconnected");
      if (!this.manualClose) {
        if (!wasRoomReady) {
          this.options?.onConnectAttemptFailed?.();
        }
        this.scheduleReconnect();
      }
    };
  }

  /**
   * Yarım kalmış (half-open) WebSocket tespiti.
   *
   * Ağ değişimi/uyku sonrası soket "açık" görünürken sunucudan hiçbir çerçeve
   * gelmeyebilir; bu durumda ICE sinyalleri sessizce kaybolur ve ses/yayın
   * kalıcı olarak ölü kalır. Sınırlı bir ping/pong penceresiyle soket kapatılır
   * ve mevcut artan beklemeli (exponential backoff) yeniden bağlanma devreye girer.
   */
  private startLiveness(): void {
    this.stopLiveness();
    this.livenessTimer = window.setInterval(() => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      const action = decideLiveness(
        now,
        this.lastInboundAt,
        this.lastPingAt,
        APP_CONFIG.server.keepaliveIntervalMs,
        APP_CONFIG.server.pongTimeoutMs,
        this.lastTickAt,
        this.lastProbeAt
      );
      this.lastTickAt = now;
      if (action === "ping" || action === "probe") {
        this.lastPingAt = now;
        if (action === "probe") this.lastProbeAt = now;
        try {
          ws.send(JSON.stringify({ type: "ping", ts: now }));
        } catch {
          // send hatası: sonraki kontrolde zaman aşımı devreye girer.
        }
        return;
      }
      if (action === "reconnect") this.forceReconnect();
    }, APP_CONFIG.server.keepaliveIntervalMs);
  }

  private stopLiveness(): void {
    if (this.livenessTimer !== null) {
      window.clearInterval(this.livenessTimer);
      this.livenessTimer = null;
    }
  }

  private forceReconnect(): void {
    this.stopLiveness();
    const ws = this.ws;
    this.ws = null;
    this.roomReady = false;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {
        // zaten kapalı
      }
    }
    this.options?.onStatus("disconnected");
    if (!this.manualClose) this.scheduleReconnect();
  }  private scheduleReconnect(): void {
    if (this.manualClose || this.reconnectTimer !== null) return;
    const delay = Math.min(
      APP_CONFIG.server.reconnectMaxMs,
      APP_CONFIG.server.reconnectBaseMs * Math.pow(1.4, this.reconnectAttempt)
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  send(msg: ClientToServerMessage): void {
    if (!this.roomReady && msg.type !== "hello" && msg.type !== "ping") return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private detachForDisconnect(): WebSocket | null {
    this.manualClose = true;
    this.roomReady = false;
    this.stopLiveness();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const closingWs = this.ws;
    if (closingWs) {
      closingWs.onopen = null;
      closingWs.onmessage = null;
      closingWs.onclose = null;
      closingWs.onerror = null;
      this.ws = null;
    }
    if (this.options) {
      if (this.activeRoomId) {
        clearRoomMediaAuth(this.options.serverUrl, this.activeRoomId);
      }
      this.options.onStatus("disconnected");
    }
    this.activeRoomId = null;
    this.iceServers = [];
    return closingWs;
  }

  disconnect(): void {
    const closingWs = this.detachForDisconnect();
    if (closingWs) {
      try {
        closingWs.close();
      } catch {
        // Already closed
      }
    }
  }

  disconnectSoon(delayMs = 80): void {
    const closingWs = this.detachForDisconnect();
    if (!closingWs) return;
    if (closingWs.readyState !== WebSocket.OPEN) {
      try {
        closingWs.close();
      } catch {
        // Already closed
      }
      return;
    }
    window.setTimeout(() => {
      try {
        closingWs.close();
      } catch {
        // Already closed
      }
    }, delayMs);
  }
}

export function connectRoomSignaling(
  client: SignalingClient | null,
  options: ConnectOptions,
  media: Pick<MediaTransport, "setIdentity"> | null,
  previousVoice?: Promise<void>,
): void {
  const applyIce = (servers: IceServerConfig[] | Promise<IceServerConfig[]>) => {
    const resolved = Promise.resolve(servers);
    media?.setIdentity(
      options.hello.clientId,
      previousVoice ? Promise.all([resolved, previousVoice]).then(([list]) => list) : resolved
    );
  };
  applyIce(fetchIceServers(options.serverUrl));
  client?.connect({
    ...options,
    onIceServers: (servers) => {
      options.onIceServers?.(servers);
      applyIce(servers);
    },
  });
}

export async function fetchIceServers(
  serverUrl: string,
  auth?: IceServerAuth
): Promise<IceServerConfig[]> {
  const fallback: IceServerConfig[] = [...APP_CONFIG.ice.fallbackStunServers];
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), APP_CONFIG.server.iceFetchTimeoutMs);

  try {
    const httpUrl = new URL(`${serverHttpBase(serverUrl)}/api/ice-servers`);
    if (auth?.roomId && auth?.clientId && auth?.mediaToken) {
      httpUrl.searchParams.set("roomId", auth.roomId);
      httpUrl.searchParams.set("cid", auth.clientId);
      httpUrl.searchParams.set("token", auth.mediaToken);
    }

    const res = await fetch(httpUrl.toString(), { signal: controller.signal });

    if (!res.ok) return fallback;
    const data = (await res.json()) as { iceServers?: IceServerConfig[] };
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      return data.iceServers;
    }
  } catch {
    // Fallback to STUN
  } finally {
    window.clearTimeout(timer);
  }

  return fallback;
}
