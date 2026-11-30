/**
 * Kordon RTC regresyon fixture'ı (yalnız yerel).
 *
 * Üretimdeki `RtcEngine`'i iki gerçek RTCPeerConnection ile çalıştırır. Sinyal
 * sunucusu yerine Worker/dev sunucusunun ses sinyali sözleşmesini (rtc-signal
 * yönlendirme, stream-watch, reconnect/peer-left sırası) taklit eden küçük bir
 * hub vardır. Mikrofon tarayıcının sahte cihazından, ekran ise canvas +
 * osilatörden gelir. Canlı servis, gerçek kullanıcı verisi veya ekran kaydı yok.
 */
import { RtcEngine } from "@app/lib/rtcEngine";
import { APP_CONFIG } from "@app/config/appConfig";
import { handleSessionSignal } from "@app/lib/rtcNegotiation";
import { BoundedRecovery, ResetBudget } from "@app/lib/rtcRecovery";
import { isScreenAudioTrack } from "@app/lib/rtcTracks";
import { decideLiveness } from "@app/lib/signalingLiveness";
import { SignalingClient } from "@app/lib/signalingClient";
import { handlePeerJoined, handlePeerLeft, handlePeerResumed, handlePeerUpdated } from "@app/lib/sessionPeerHandlers";
import { soundEngine } from "@app/lib/soundEngine";
import type {
  AppSettings, PeerState, RoomSnapshot, RtcSignalPayload, ServerToClientMessage, StreamConfig,
} from "@app/types/protocol";

type Id = "A" | "B";

const VOICE = "vc-genel";

const settings: AppSettings = {
  ...APP_CONFIG.defaultSettings,
  serverUrl: "ws://local.invalid/ws",
  micMode: "ptt",
  autoVadSensitivity: false,
  vadThreshold: 5,
  noiseSuppression: true,
  echoCancellation: false,
  autoGainControl: false,
};

const streamConfig: StreamConfig = {
  ...APP_CONFIG.stream.defaultConfig,
  shareAudio: true,
  preset: "720p",
  width: 640,
  height: 360,
  fps: 30,
  bitrateMbps: 2,
};

let screenStream: MediaStream | null = null;
let audioCtxFixture: AudioContext | null = null;
let pcSeq = 0;
const pcIds = new WeakMap<RTCPeerConnection, number>();

function pcId(pc: RTCPeerConnection): number {
  let id = pcIds.get(pc);
  if (id === undefined) {
    pcSeq += 1;
    id = pcSeq;
    pcIds.set(pc, id);
  }
  return id;
}

/** Headless tarayıcıda gerçek ekran izni yok: sentetik ekran/ses üret. */
function synthDisplayStream(): MediaStream {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext("2d")!;
  let tick = 0;
  const paint = () => {
    tick += 1;
    ctx.fillStyle = tick % 2 === 0 ? "#1a1b22" : "#23242e";
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = "#b91c1c";
    ctx.fillRect((tick * 7) % 520, 120, 120, 120);
    ctx.fillStyle = "#f2f3f5";
    ctx.font = "28px Segoe UI";
    ctx.fillText(`frame ${tick}`, 24, 48);
  };
  paint();
  const timer = window.setInterval(paint, 33);
  const video = canvas.captureStream(30);
  video.getVideoTracks()[0].addEventListener("ended", () => window.clearInterval(timer));

  audioCtxFixture = audioCtxFixture ?? new AudioContext({ sampleRate: 48000 });
  const osc = audioCtxFixture.createOscillator();
  const gain = audioCtxFixture.createGain();
  const dest = audioCtxFixture.createMediaStreamDestination();
  osc.frequency.value = 440;
  gain.gain.value = 0.25;
  osc.connect(gain).connect(dest);
  osc.start();
  const audioTrack = dest.stream.getAudioTracks()[0];

  screenStream = new MediaStream([...video.getVideoTracks(), audioTrack]);
  return screenStream;
}

navigator.mediaDevices.getDisplayMedia = async () => synthDisplayStream();

interface ClientState {
  id: Id;
  engine: RtcEngine;
  socketAlive: boolean;
  channelId: string | null;
  streaming: boolean;
  streamingPending: boolean;
  nickname: string;
  watched: string[];
  /** Geçici resume olayından hemen sonra, gerçek yayın ilanından önceki niyet. */
  pendingWatched: string[] | null;
  remoteStreams: { peerId: string; stream: MediaStream }[];
  speaking: Record<string, boolean>;
  failed: string[];
  errors: string[];
}

const clients = new Map<Id, ClientState>();
const other = (id: Id): Id => (id === "A" ? "B" : "A");

function peerModel(c: ClientState): PeerState {
  return {
    clientId: c.id,
    nickname: c.nickname,
    avatarColor: "#b91c1c",
    presenceStatus: "online",
    channelId: c.channelId,
    muted: false,
    deafened: false,
    streaming: c.streaming,
    streamingPending: c.streamingPending || undefined,
    streamInfo: c.streaming
      ? { label: "720p", fps: 30, bitrateMbps: 2, viewerCount: 0 }
      : undefined,
    isOwner: c.id === "A",
    role: c.id === "A" ? "owner" : "member",
  };
}

function send(id: Id, payload: RtcSignalPayload, target: Id): void {
  const from = clients.get(id);
  const to = clients.get(target);
  if (!from || !to || !from.socketAlive || !to.socketAlive) return;
  // Worker `canPeerSignal`: aynı ses kanalındaki eşler arasında serbest.
  if (!from.channelId || !to.channelId || from.channelId !== to.channelId) return;
  // Gerçek yol WebSocket/JSON'dur: SDP nesnesini JSON sınırından geçir.
  const wire = JSON.parse(JSON.stringify(payload)) as RtcSignalPayload;
  void to.engine.handleSignal(id, wire);
}

function allPeers(except?: Id): PeerState[] {
  return Array.from(clients.values())
    .filter((c) => c.socketAlive && c.id !== except)
    .map(peerModel);
}

function peersInVoice(except?: Id): PeerState[] {
  return allPeers(except).filter((p) => p.channelId === VOICE);
}

function sendServer(id: Id, msg: ServerToClientMessage): void {
  const c = clients.get(id);
  if (!c || !c.socketAlive) return;
  void handleServer(c, msg);
}

/** useKordonSession.handleServerMessage içindeki ses/medya dallarının aynısı. */
async function handleServer(c: ClientState, msg: ServerToClientMessage): Promise<void> {
  switch (msg.type) {
    case "room-snapshot": {
      const me = msg.you;
      c.channelId = me.channelId;
      const resumable = new Set(
        msg.snapshot.peers
          .filter(
            (p) =>
              p.clientId !== me.clientId &&
              p.channelId === me.channelId &&
              (p.streaming || p.streamingPending)
          )
          .map((p) => p.clientId)
      );
      c.watched = c.watched.filter((id) => resumable.has(id));
      if (me.channelId) {
        await c.engine.joinVoiceChannel(peersInVoice(c.id), true);
        await c.engine.reconcileAfterReconnect();
        for (const peerId of c.watched) {
          c.engine.markWatchingPeer(peerId, true);
          const target = clients.get(peerId as Id);
          if (target) await target.engine.handleViewerWatchRequest(c.id);
        }
      } else {
        await c.engine.leaveVoiceChannel();
      }
      return;
    }
    case "peer-joined": {
      const p = msg.peer;
      if (c.channelId && p.channelId === c.channelId && p.clientId !== c.id) {
        // Aynı üyenin kısa dönüşünde sağlıklı PeerConnection korunur.
        await c.engine.reconcilePeer(p.clientId);
        await c.engine.syncPeers(peersInVoice(c.id));
        if (p.streaming && c.watched.includes(p.clientId)) {
          c.engine.markWatchingPeer(p.clientId, true);
          const target = clients.get(p.clientId as Id);
          if (target) await target.engine.handleViewerWatchRequest(c.id);
        }
      }
      return;
    }
    case "peer-resumed": {
      const p = msg.peer;
      if (c.channelId && p.channelId === c.channelId && p.clientId !== c.id) {
        // Yalnız gerçekten kopmuş/kilitlenmiş oturum tazelenir.
        await c.engine.reconcilePeer(p.clientId);
        await c.engine.syncPeers(peersInVoice(c.id));
        if (p.streaming && c.watched.includes(p.clientId)) {
          c.engine.markWatchingPeer(p.clientId, true);
          const target = clients.get(p.clientId as Id);
          if (target) await target.engine.handleViewerWatchRequest(c.id);
        }
      }
      return;
    }
    case "peer-left": {
      await c.engine.syncPeers(peersInVoice(c.id));
      c.watched = c.watched.filter((w) => w !== msg.clientId);
      c.engine.markWatchingPeer(msg.clientId, false);
      return;
    }
    case "peer-updated": {
      const p = msg.peer;
      if (p.clientId === c.id) {
        if (p.channelId !== c.channelId) {
          c.channelId = p.channelId;
          if (p.channelId) await c.engine.joinVoiceChannel(peersInVoice(c.id));
          else await c.engine.leaveVoiceChannel();
        }
      } else if (c.channelId) {
        await c.engine.syncPeers(peersInVoice(c.id));
      }
      if (!p.streaming && !p.streamingPending) {
        c.watched = c.watched.filter((w) => w !== p.clientId);
        c.engine.markWatchingPeer(p.clientId, false);
      } else if (p.clientId !== c.id && c.watched.includes(p.clientId) && p.channelId === c.channelId) {
        // Geçici beklentide tek seferlik ipucu, gerçek yayında otomatik sürme.
        c.engine.markWatchingPeer(p.clientId, true);
        const target = clients.get(p.clientId as Id);
        if (target) await target.engine.handleViewerWatchRequest(c.id);
      }
      return;
    }
    case "stream-watch-request": {
      await c.engine.handleViewerWatchRequest(msg.viewerId);
      return;
    }
    case "stream-unwatch-request": {
      c.engine.handleViewerUnwatchRequest(msg.viewerId);
      return;
    }
    case "rtc-signal": {
      await c.engine.handleSignal(msg.fromPeerId, msg.payload);
      return;
    }
    default:
      return;
  }
}

function createClient(id: Id): ClientState {
  const c: ClientState = {
    id,
    engine: null as unknown as RtcEngine,
    socketAlive: true,
    channelId: null,
    streaming: false,
    streamingPending: false,
    nickname: id === "A" ? "Yayinci" : "Izleyici",
    watched: [],
    pendingWatched: null,
    remoteStreams: [],
    speaking: {},
    failed: [],
    errors: [],
  };
  c.engine = new RtcEngine(
    {
      sendSignal: (targetPeerId, payload) => send(id, payload, targetPeerId as Id),
      onSpeakingChange: (speaking) => { c.speaking = speaking; },
      onRemoteStreamsChange: (streams) => { c.remoteStreams = streams.map((s) => ({ ...s })); },
      onStreamViewerCountChange: () => {},
      onLocalStreamStopped: () => { c.streaming = false; },
      onError: (msg) => { c.errors.push(msg); },
      onVoicePingChange: () => {},
      onPeerConnectionIssue: (peerId, failed) => {
        c.failed = failed ? [...c.failed.filter((p) => p !== peerId), peerId] : c.failed.filter((p) => p !== peerId);
      },
    },
    settings
  );
  c.engine.setIdentity(id, [...APP_CONFIG.ice.fallbackStunServers]);
  clients.set(id, c);
  return c;
}

function broadcast(msg: ServerToClientMessage, except?: Id): void {
  for (const c of clients.values()) if (c.id !== except) sendServer(c.id, msg);
}

function joinVoice(c: ClientState): void {
  c.channelId = VOICE;
  broadcast({ type: "peer-updated", peer: peerModel(c) }, c.id);
}

async function startStream(c: ClientState): Promise<boolean> {
  const ok = await c.engine.startScreenShare(streamConfig);
  if (ok) {
    c.streaming = true;
    broadcast({ type: "peer-updated", peer: peerModel(c) }, c.id);
  }
  return ok;
}

function requestWatch(viewer: ClientState, targetId: Id): void {
  const target = clients.get(targetId);
  if (target) void target.engine.handleViewerWatchRequest(viewer.id);
}

function watch(viewer: ClientState, targetId: Id): void {
  if (!viewer.watched.includes(targetId)) viewer.watched.push(targetId);
  viewer.engine.markWatchingPeer(targetId, true);
  requestWatch(viewer, targetId);
  window.setTimeout(() => {
    if (viewer.watched.includes(targetId) && !viewer.remoteStreams.some((s) => s.peerId === targetId)) {
      viewer.engine.markWatchingPeer(targetId, true);
      requestWatch(viewer, targetId);
    }
  }, 3500);
}

function unwatch(viewer: ClientState, targetId: Id): void {
  viewer.watched = viewer.watched.filter((w) => w !== targetId);
  viewer.engine.markWatchingPeer(targetId, false);
  const target = clients.get(targetId);
  if (target) target.engine.handleViewerUnwatchRequest(viewer.id);
}

async function retryWatch(viewer: ClientState, targetId: Id): Promise<void> {
  if (!viewer.watched.includes(targetId)) viewer.watched.push(targetId);
  viewer.engine.markWatchingPeer(targetId, true);
  await viewer.engine.retryPeer(targetId);
  requestWatch(viewer, targetId);
  await new Promise((r) => setTimeout(r, 900));
  if (viewer.watched.includes(targetId)) {
    viewer.engine.markWatchingPeer(targetId, true);
    requestWatch(viewer, targetId);
  }
}

/**
 * Kritik sıra: eski soket sunucuda hâlâ kayıtlıyken yeni soket hello yollar.
 * Worker eski soketi "Replaced by new session" ile kapatır ve karşı tarafa
 * YALNIZ `peer-joined` gider (peer-left yok). Yayıncı yayındaysa sunucu yeni
 * sokette `streaming:false` + `streamingPending:true` ile başlar; yayıncı
 * istemcisi kısa süre sonra gerçek durumunu yeniden ilan eder.
 */
async function reconnectReplacing(id: Id): Promise<void> {
  await replaceSocket(id, "peer-joined");
}

/**
 * Yeni sunucu sözleşmesi: kısa kopmadan dönen eş için karşı tarafa
 * `peer-updated` + `peer-resumed` gider; `peer-left`/`peer-joined` yoktur.
 * Yayın durumu geçici olarak `streaming:false` + `streamingPending:true` olur.
 */
async function resumeReplacing(id: Id): Promise<void> {
  await replaceSocket(id, "resume");
}

/**
 * Eski istemci sözleşmesi: karşı taraf `peer-resumed` bilmez ve yalnız
 * `peer-updated` alır. Üyelik korunur; medya mevcut sınırlı toparlanmayla
 * yeniden kurulabilmelidir.
 */
async function resumeOldClient(id: Id): Promise<void> {
  await replaceSocket(id, "peer-updated");
}

async function replaceSocket(id: Id, mode: "peer-joined" | "resume" | "peer-updated"): Promise<void> {
  const c = clients.get(id)!;
  const wasStreaming = c.streaming;
  c.socketAlive = true;
  // Worker yeni soket kaydını her zaman yayınsız açar; önceki durum yalnız
  // geçici beklenti işareti olarak korunur (yanlış CANLI gösterilmez).
  c.streaming = false;
  c.streamingPending = wasStreaming;
  const snapshot = {
    roomId: "r1", name: "R", inviteCode: "KRD-XXXX", ownerId: "A",
    channels: [{ id: VOICE, name: "Genel", kind: "voice", order: 0 as const }],
    messages: [], members: [], peers: allPeers(),
    hasPin: false,
  };
  sendServer(id, { type: "room-snapshot", snapshot, you: peerModel(c) });
  if (mode === "peer-joined") {
    sendServer(other(id), { type: "peer-joined", peer: peerModel(c) });
  } else {
    sendServer(other(id), { type: "peer-updated", peer: peerModel(c) });
    if (mode === "resume") sendServer(other(id), { type: "peer-resumed", peer: peerModel(c) });
  }
  await new Promise((r) => setTimeout(r, 80));
  const otherClient = clients.get(other(id));
  if (otherClient) otherClient.pendingWatched = [...otherClient.watched];
  if (wasStreaming) {
    // Yayıncı istemcisi resync ile gerçek durumunu yeniden ilan eder.
    c.streaming = true;
    c.streamingPending = false;
    broadcast({ type: "peer-updated", peer: peerModel(c) }, c.id);
    await new Promise((r) => setTimeout(r, 80));
  }
}

async function boot(): Promise<void> {
  const a = createClient("A");
  const b = createClient("B");
  joinVoice(a);
  joinVoice(b);
  await a.engine.joinVoiceChannel(peersInVoice("A"));
  await b.engine.joinVoiceChannel(peersInVoice("B"));
  a.engine.setPttPressed(true);
  b.engine.setPttPressed(true);
}

async function stats(id: Id, peerId: Id): Promise<Record<string, number | string>> {
  const c = clients.get(id)!;
  const session = (c.engine as unknown as { peers: Map<string, { pc: RTCPeerConnection }> }).peers.get(peerId);
  if (!session) return { present: 0 };
  const out: Record<string, number | string> = {
    present: 1,
    pcId: pcId(session.pc),
    connectionState: session.pc.connectionState,
    iceConnectionState: session.pc.iceConnectionState,
    signalingState: session.pc.signalingState,
    videoFrames: 0,
    audioBytes: 0,
  };
  const report = await session.pc.getStats();
  report.forEach((r) => {
    const any = r as unknown as Record<string, unknown>;
    if (any.type === "inbound-rtp" && any.kind === "video") {
      out.videoFrames = Number(any.framesDecoded ?? 0);
    }
    if (any.type === "inbound-rtp" && any.kind === "audio") {
      out.audioBytes = Number(any.bytesReceived ?? 0);
    }
  });
  return out;
}

/** Teşhis: eş oturumunun medya sınıflandırmasını PII/SDP içermeden özetler. */
function diag(id: Id) {
  const c = clients.get(id)!;
  const sessions = (c.engine as unknown as {
    peers: Map<string, {
      pc: RTCPeerConnection;
      voiceSender: RTCRtpSender | null;
      screenVideoSender: RTCRtpSender | null;
      voiceStreamId: string | null;
      expectedScreenStreamId: string | null;
      audioNodes: unknown;
    }>;
  }).peers;
  return {
    sessions: Array.from(sessions.entries()).map(([pid, s]) => ({
      pid,
      pc: s.pc.connectionState,
      sig: s.pc.signalingState,
      voiceStreamId: s.voiceStreamId,
      expectedScreenStreamId: s.expectedScreenStreamId,
      hasAudioNodes: Boolean(s.audioNodes),
      hasVoiceSender: Boolean(s.voiceSender?.track),
      hasScreenSender: Boolean(s.screenVideoSender?.track),
    })),
    errors: [...c.errors],
  };
}

/** Test kancaları: motorun özel toparlanma durumunu PII/SDP içermeden okur. */
type RecoverKind = "ice" | "offer";

interface SessionInternals {
  pc: RTCPeerConnection;
  recovery: BoundedRecovery;
  iceRecoveryTimer?: number | null;
}

interface EngineInternals {
  peers: Map<string, SessionInternals>;
  resets: ResetBudget;
  recoverPeer(peerId: string, kind: RecoverKind): void;
  markConnectionIssue(peerId: string, failed: boolean): void;
}

function internals(id: Id): EngineInternals {
  return clients.get(id)!.engine as unknown as EngineInternals;
}

function recoveryState(id: Id, peerId: Id) {
  const eng = internals(id);
  const s = eng.peers.get(peerId);
  if (!s) return { present: false } as Record<string, unknown>;
  return {
    present: true,
    pc: pcId(s.pc),
    connectionState: s.pc.connectionState,
    iceAttempts: s.recovery.attempts("ice"),
    resetAttempts: s.recovery.attempts("reset"),
    sdpAttempts: s.recovery.attempts("sdp"),
    iceTimer: s.iceRecoveryTimer != null,
    resetBudgetOk: eng.resets.canReset(peerId),
  };
}

function clearRecovery(id: Id, peerId: Id): void {
  const eng = internals(id);
  eng.resets.clear(peerId);
  eng.peers.get(peerId)?.recovery.markHealthy();
}

function forceRecover(id: Id, peerId: Id, kind: RecoverKind): void {
  internals(id).recoverPeer(peerId, kind);
}

function forceHealthy(id: Id, peerId: Id): void {
  internals(id).markConnectionIssue(peerId, false);
}

function exhaustIce(id: Id, peerId: Id): boolean {
  const s = internals(id).peers.get(peerId);
  if (!s) return false;
  s.recovery.noteAttempt("ice");
  s.recovery.noteAttempt("ice");
  s.recovery.noteAttempt("sdp");
  s.recovery.noteAttempt("sdp");
  return true;
}

function exhaustRecoveryBudgets(id: Id, peerId: Id): boolean {
  const s = internals(id).peers.get(peerId);
  if (!s) return false;
  for (const kind of ["ice", "sdp", "reset"] as const) {
    s.recovery.noteAttempt(kind);
    s.recovery.noteAttempt(kind);
  }
  return true;
}

function exhaustResetBudget(id: Id, peerId: Id): boolean {
  const eng = internals(id);
  if (!eng.peers.get(peerId)) return false;
  const now = Date.now();
  eng.resets.noteReset(peerId, now);
  eng.resets.noteReset(peerId, now);
  eng.resets.noteReset(peerId, now);
  return true;
}

function clearResetBudget(id: Id, peerId: Id): void {
  internals(id).resets.clear(peerId);
}

/** Kullanıcı "Yeniden Dene" eyleminin yalnız motor tarafını çalıştırır. */
function retryPeerOnly(id: Id, peerId: Id): Promise<boolean> {
  return clients.get(id)!.engine.retryPeer(peerId);
}

/**
 * F2 regresyonu: SDP başarıyla uygulandıktan sonra kuyruktaki tek bir
 * kullanılamayan ICE adayı sağlıklı oturumu düşürmemeli, kalan adayları da
 * engellememeli. Aday hatası burada deterministik olarak taklit edilir.
 */
async function negotiationCandidateIsolation() {
  const local = new RTCPeerConnection();
  const remote = new RTCPeerConnection();
  try {
    remote.addTransceiver("audio", { direction: "sendrecv" });
    const offer = await remote.createOffer();
    await remote.setLocalDescription(offer);
    const bad = {
      candidate: "candidate:1 1 udp 1 192.0.2.1 5000 typ host",
      sdpMid: null,
      sdpMLineIndex: 9,
    };
    const good = {
      candidate: "candidate:2 1 udp 1 192.0.2.2 5001 typ host",
      sdpMid: "0",
      sdpMLineIndex: 0,
    };
    const session = {
      peerId: "remote",
      pc: local,
      makingOffer: false,
      ignoreOffer: false,
      pendingIce: [bad, good],
      expectedScreenStreamId: null,
      voiceStreamId: null,
    };
    const original = local.addIceCandidate.bind(local);
    let attempted = 0;
    local.addIceCandidate = async (candidate: RTCIceCandidateInit) => {
      attempted += 1;
      if (candidate.candidate === bad.candidate) throw new Error("unusable queued candidate");
      return original(candidate);
    };
    const result = await handleSessionSignal(
      "local",
      session,
      { kind: "offer", sdp: remote.localDescription!.toJSON(), screenStreamId: null },
      () => null,
      () => null,
      () => {},
      () => {}
    );
    return {
      result,
      sdpApplied: local.remoteDescription !== null,
      attempted,
      pendingDrained: session.pendingIce.length === 0,
    };
  } finally {
    local.close();
    remote.close();
  }
}

/** Gerçek SDP hatası hâlâ `sdp-failed` olarak bildirilmeli. */
async function negotiationSdpFailure(): Promise<string> {
  const pc = new RTCPeerConnection();
  try {
    const session = {
      peerId: "remote",
      pc,
      makingOffer: false,
      ignoreOffer: false,
      pendingIce: [] as RTCIceCandidateInit[],
      expectedScreenStreamId: null,
      voiceStreamId: null,
    };
    return await handleSessionSignal(
      "local",
      session,
      { kind: "offer", sdp: { type: "offer", sdp: "not-a-valid-sdp" }, screenStreamId: null },
      () => null,
      () => null,
      () => {},
      () => {}
    );
  } finally {
    pc.close();
  }
}

function snapshot(id: Id) {
  const c = clients.get(id)!;
  return {
    watched: [...c.watched],
    pendingWatched: c.pendingWatched ? [...c.pendingWatched] : null,
    remote: c.remoteStreams.map((s) => ({
      peerId: s.peerId,
      video: s.stream.getVideoTracks().map((t) => ({ readyState: t.readyState, muted: t.muted })),
      audio: s.stream.getAudioTracks().length,
    })),
    speaking: { ...c.speaking },
    peers: Array.from((c.engine as unknown as { peers: Map<string, unknown> }).peers.keys()),
    failed: [...c.failed],
    errors: [...c.errors],
  };
}

/**
 * Eski soket olayları yeni oturumu bozmamalı.
 *
 * Yeniden bağlanırken önceki soket hâlâ CONNECTING olabilir; gecikmiş
 * `open/message/close` olayları yeni soketin durumunu, gelen mesajlarını veya
 * keepalive'ini ezmemelidir. Sahte WebSocket ile deterministik doğrulanır.
 */
async function signalingStaleEventsCheck(): Promise<boolean> {
  const RealWebSocket = window.WebSocket;
  const statuses: string[] = [];
  const received: string[] = [];
  const sockets: FakeSocket[] = [];

  class FakeSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    sent: string[] = [];
    constructor(public url: string) {
      sockets.push(this);
    }
    open(): void {
      this.readyState = 1;
      this.onopen?.();
    }
    send(data: string): void {
      this.sent.push(data);
    }
    close(): void {
      this.readyState = 3;
      this.onclose?.();
    }
  }

  (window as unknown as { WebSocket: typeof WebSocket }).WebSocket =
    FakeSocket as unknown as typeof WebSocket;
  const client = new SignalingClient();
  const hello = {
    type: "hello" as const,
    clientId: "stale-client",
    nickname: "Eski",
    avatarColor: "#000000",
    action: "join" as const,
  };
  try {
    client.connect({
      serverUrl: "ws://local.invalid/ws",
      hello,
      onMessage: (m) => received.push(m.type),
      onStatus: (s) => statuses.push(s),
    });
    client.connect({
      serverUrl: "ws://local.invalid/ws",
      hello: { ...hello, action: "reconnect" },
      onMessage: (m) => received.push(m.type),
      onStatus: (s) => statuses.push(s),
    });
    const stale = sockets[0];
    const current = sockets[1];
    statuses.length = 0;
    received.length = 0;

    stale.open();
    stale.onmessage?.({ data: JSON.stringify({ type: "kicked", reason: "stale" }) });
    stale.onclose?.();
    await new Promise((r) => setTimeout(r, 30));
    const staleIgnored = statuses.length === 0 && received.length === 0;

    current.open();
    const helloOnCurrent =
      current.sent.length === 1 &&
      JSON.parse(current.sent[0]).action === "reconnect";
    client.send({ type: "ping", ts: 7 });
    const stillAlive = current.sent.length === 2;

    client.disconnect();
    return staleIgnored && helloOnCurrent && stillAlive;
  } finally {
    (window as unknown as { WebSocket: typeof WebSocket }).WebSocket = RealWebSocket;
  }
}

/**
 * Üyelik sıçraması ses kuralı: aynı eş aynı kanalda yeniden görünürse
 * (eski sunucu `peer-joined` gönderse bile) giriş sesi çalınmaz; yeni eş
 * gerçekten kanala girerse çalınır. `peer-resumed` her zaman sessizdir.
 */
function membershipCueCheck(): { dedupe: boolean; realJoin: boolean; resumeSilent: boolean } {  const original = soundEngine.play;
  let joins = 0;
  soundEngine.play = () => {
    joins += 1;
  };
  try {
    const peer = { ...peerModel(clients.get("A")!), channelId: VOICE } as PeerState;
    const me = { ...peer, clientId: "B", nickname: "Izleyici" } as PeerState;
    let prev: RoomSnapshot = {
      roomId: "r1", name: "R", inviteCode: "KRD-XXXX", ownerId: "A",
      channels: [{ id: VOICE, name: "Genel", kind: "voice", order: 0 }],
      messages: [], members: [], peers: [{ ...peer }], hasPin: false,
    };
    const ctx = {
      rtc: () => null,
      you: () => me,
      peer: () => null,
      watched: () => [] as string[],
      setRoom: (updater: (p: RoomSnapshot | null) => RoomSnapshot | null) => {
        prev = updater(prev) ?? prev;
      },
      setActiveView: () => {},
      setFailedPeerIds: () => {},
      requestWatch: () => {},
      dropWatch: () => {},
      resetLocalVoiceUi: () => {},
      clearPeerTyping: () => {},
    };

    joins = 0;
    handlePeerJoined(ctx, peer);
    const dedupe = joins === 0;

    prev = { ...prev, peers: [] };
    joins = 0;
    handlePeerJoined(ctx, peer);
    const realJoin = joins === 1;

    prev = { ...prev, peers: [{ ...peer }] };
    joins = 0;
    handlePeerResumed(ctx, peer);
    const resumeSilent = joins === 0;

    return { dedupe, realJoin, resumeSilent };
  } finally {
    soundEngine.play = original;
  }
}

/** Sağlıklı eşte gereksiz PeerConnection yıkımı olmadığını doğrular. */
function mediaResumePolicyCheck(): { joinedSame: boolean; resumed: boolean; newJoin: boolean } {
  const calls = { reconcile: 0, reset: 0, sync: 0 };
  const rtc = {
    reconcilePeer: async () => { calls.reconcile += 1; },
    resetPeer: () => { calls.reset += 1; },
    syncPeers: async () => { calls.sync += 1; },
  } as unknown as import("@app/types/mediaTransport").MediaTransport;
  const peer = { ...peerModel(clients.get("A")!), channelId: VOICE } as PeerState;
  const me = { ...peer, clientId: "B", nickname: "Izleyici" } as PeerState;
  let prev: RoomSnapshot = {
    roomId: "r1", name: "R", inviteCode: "KRD-XXXX", ownerId: "A",
    channels: [{ id: VOICE, name: "Genel", kind: "voice", order: 0 }],
    messages: [], members: [], peers: [{ ...peer }], hasPin: false,
  };
  const ctx = {
    rtc: () => rtc,
    you: () => me,
    peer: () => null,
    watched: () => [] as string[],
    setRoom: (updater: (p: RoomSnapshot | null) => RoomSnapshot | null) => {
      prev = updater(prev) ?? prev;
    },
    setActiveView: () => {},
    setFailedPeerIds: () => {},
    requestWatch: () => {},
    dropWatch: () => {},
    resetLocalVoiceUi: () => {},
    clearPeerTyping: () => {},
  };
  const reset = () => { calls.reconcile = 0; calls.reset = 0; calls.sync = 0; };

  reset();
  handlePeerJoined(ctx, peer);
  const joinedSame = calls.reconcile === 1 && calls.reset === 0;

  reset();
  handlePeerResumed(ctx, peer);
  const resumed = calls.reconcile === 1 && calls.reset === 0;

  prev = { ...prev, peers: [] };
  reset();
  handlePeerJoined(ctx, peer);
  const newJoin = calls.reset === 1 && calls.reconcile === 0;

  return { joinedSame, resumed, newJoin };
}

/**
 * Geçici yayın duraklaması ile bilinçli durdurmayı ayıran handler kuralları.
 * `streamingPending` false olan geçici resume izleme niyetini silmemeli;
 * gerçek durdurma/ayrılış temizlemeli, gerçek yayın dönünce niyet sürmeli.
 */
function streamPendingPolicyCheck(): Record<string, boolean> {
  const original = soundEngine.play;
  let sounds: string[] = [];
  soundEngine.play = (name) => { sounds.push(name); };
  try {
    const basePeer: PeerState = {
      clientId: "A",
      nickname: "Yayinci",
      avatarColor: "#b91c1c",
      channelId: VOICE,
      muted: false,
      deafened: false,
      streaming: true,
      isOwner: true,
      role: "owner",
    };
    const me: PeerState = { ...basePeer, clientId: "B", nickname: "Izleyici", isOwner: false, role: "member", streaming: false };
    let watched = ["A"];
    let requested = 0;
    let dropped = 0;
    let previous: PeerState = { ...basePeer };
    let roomPrev: RoomSnapshot = {
      roomId: "r1", name: "R", inviteCode: "KRD-XXXX", ownerId: "A",
      channels: [{ id: VOICE, name: "Genel", kind: "voice", order: 0 }],
      messages: [], members: [], peers: [{ ...basePeer }], hasPin: false,
    };
    const ctx = {
      rtc: () => null,
      you: () => me,
      peer: () => previous,
      watched: () => watched,
      setRoom: (updater: (p: RoomSnapshot | null) => RoomSnapshot | null) => {
        roomPrev = updater(roomPrev) ?? roomPrev;
      },
      setActiveView: () => {},
      setFailedPeerIds: () => {},
      requestWatch: (id: string) => { requested += 1; if (!watched.includes(id)) watched.push(id); },
      dropWatch: (id: string) => { dropped += 1; watched = watched.filter((w) => w !== id); },
      resetLocalVoiceUi: () => {},
      clearPeerTyping: () => {},
    };

    previous = { ...basePeer, streaming: true };
    sounds = []; requested = 0; dropped = 0;
    handlePeerUpdated(ctx, { ...basePeer, streaming: false, streamingPending: true });
    const pendingKeeps = watched.includes("A") && dropped === 0 && requested === 1 && !sounds.includes("stream_off");

    previous = { ...basePeer, streaming: false, streamingPending: true };
    dropped = 0;
    handlePeerUpdated(ctx, { ...basePeer, streaming: false });
    const stopClears = dropped === 1 && !watched.includes("A");

    watched = ["A"]; dropped = 0; requested = 0; sounds = [];
    previous = { ...basePeer, streaming: false };
    handlePeerUpdated(ctx, { ...basePeer, streaming: true });
    const liveRestarts = watched.includes("A") && requested === 1 && !sounds.includes("stream_off");

    watched = ["A"]; dropped = 0;
    handlePeerLeft(ctx, "A");
    const leaveClears = dropped === 1 && watched.length === 0;

    return { pendingKeeps, stopClears, liveRestarts, leaveClears };
  } finally {
    soundEngine.play = original;
  }
}

/** Saf politika kontrolleri: sınırlı yeniden bağlanma ve iz sınıflandırma. */
function unitChecks(): Record<string, boolean> {
  const rec = new BoundedRecovery(60_000, 2, 1_500);
  const t0 = 1_000_000;
  const first = rec.canAttempt("reset", t0);
  rec.noteAttempt("reset", t0);
  const gapBlocked = !rec.canAttempt("reset", t0 + 500);
  rec.noteAttempt("reset", t0 + 2_000);
  const exhausted = !rec.canAttempt("reset", t0 + 3_000);
  rec.markHealthy();
  const healthyReset = rec.canAttempt("reset", t0 + 3_100);
  const windowFreed = (() => {
    const r2 = new BoundedRecovery(60_000, 1, 0);
    r2.noteAttempt("ice", t0);
    return !r2.canAttempt("ice", t0 + 1_000) && r2.canAttempt("ice", t0 + 60_001);
  })();

  const fakeAudio = { kind: "audio" } as MediaStreamTrack;
  const fakeVideo = { kind: "video" } as MediaStreamTrack;
  const voiceStream = { id: "voice-1", getVideoTracks: () => [] as MediaStreamTrack[] } as unknown as MediaStream;
  const screenStreamAudio = { id: "screen-1", getVideoTracks: () => [fakeVideo] } as unknown as MediaStream;
  const screenIdStream = { id: "screen-1", getVideoTracks: () => [] as MediaStreamTrack[] } as unknown as MediaStream;
  const voicePlain = isScreenAudioTrack(fakeAudio, voiceStream, "screen-1", "voice-1") === false;
  const screenWithVideo = isScreenAudioTrack(fakeAudio, screenStreamAudio, null, "voice-1") === true;
  const screenById = isScreenAudioTrack(fakeAudio, screenIdStream, "screen-1", null);
  const newVoiceAfterReconnect = isScreenAudioTrack(fakeAudio, voiceStream, "screen-1", "old-voice") === false;
  const videoNeverScreenAudio = isScreenAudioTrack(fakeVideo, screenStreamAudio, "screen-1", null) === false;

  const livenessChecks = (() => {
    const K = 5_000;
    const T = 15_000;
    const idle = decideLiveness(3_000, 0, 0, K, T) === "idle";
    const ping = decideLiveness(6_000, 0, 0, K, T) === "ping";
    const noPingStorm = decideLiveness(9_000, 0, 6_000, K, T) === "idle";
    const reconnect = decideLiveness(20_000, 0, 5_000, K, T) === "reconnect";
    const healthyPong = decideLiveness(15_000, 11_000, 13_000, K, T, 10_000) === "idle";
    const delayedProbe = decideLiveness(100_000, 51_000, 50_000, K, T, 5_000) === "probe";
    const delayedOutstanding = decideLiveness(100_000, 10_000, 50_000, K, T, 50_000) === "probe";
    const probeGetsFullWindow = decideLiveness(105_000, 10_000, 100_000, K, T, 100_000, 100_000) === "idle";
    const probeReplyKeepsSocket = decideLiveness(105_000, 100_050, 100_000, K, T, 100_000, 100_000) === "idle";
    const delayedDead = decideLiveness(120_000, 10_000, 100_000, K, T, 100_000, 100_000) === "reconnect";
    const noPrematureReconnect = decideLiveness(15_000, 0, 10_000, K, T, 10_000) === "idle";
    return {
      base: idle && ping && noPingStorm && reconnect,
      healthyPong,
      delayedProbe,
      delayedOutstanding,
      probeGetsFullWindow,
      probeReplyKeepsSocket,
      delayedDead,
      noPrematureReconnect,
    };
  })();

  // Kısa sürede tekrar bozulan bağlantıda oturum tazeleme döngüsünü engeller.
  const resetBudget = (() => {
    const b = new ResetBudget(300_000, 2);
    const t = 5_000_000;
    const first = b.canReset("p", t);
    b.noteReset("p", t);
    b.noteReset("p", t + 1);
    const stopped = !b.canReset("p", t + 2);
    const windowFreed = b.canReset("p", t + 300_001);
    b.clear("p");
    const manual = b.canReset("p", t + 3);
    return first && stopped && windowFreed && manual;
  })();

  const resetBudgetIsolation = (() => {
    const b = new ResetBudget(300_000, 1);
    const t = 6_000_000;
    b.noteReset("p1", t);
    b.noteReset("p2", t);
    b.clear("p1");
    return b.canReset("p1", t + 1) && !b.canReset("p2", t + 1);
  })();

  return {
    recoveryFirst: first,
    recoveryGapBlocked: gapBlocked,
    recoveryExhausted: exhausted,
    recoveryHealthyReset: healthyReset,
    recoveryWindowFreed: windowFreed,
    voiceNotScreenAudio: voicePlain,
    screenByVideoTrack: screenWithVideo,
    screenByStreamId: screenById,
    newVoiceStreamNotScreenAudio: newVoiceAfterReconnect,
    videoNeverScreenAudio,
    liveness: livenessChecks.base,
    livenessHealthyPong: livenessChecks.healthyPong,
    livenessDelayedProbe: livenessChecks.delayedProbe,
    livenessDelayedOutstanding: livenessChecks.delayedOutstanding,
    livenessProbeGetsFullWindow: livenessChecks.probeGetsFullWindow,
    livenessProbeReplyKeepsSocket: livenessChecks.probeReplyKeepsSocket,
    livenessDelayedDead: livenessChecks.delayedDead,
    livenessNoPrematureReconnect: livenessChecks.noPrematureReconnect,
    resetBudget,
    resetBudgetIsolation,
  };
}

declare global {
  interface Window {
    __fx: Record<string, unknown>;
  }
}

window.__fx = {
  boot,
  unitChecks,
  startStream: () => startStream(clients.get("A")!),
  watch: (viewer: Id, target: Id) => watch(clients.get(viewer)!, target),
  unwatch: (viewer: Id, target: Id) => unwatch(clients.get(viewer)!, target),
  retryWatch: (viewer: Id, target: Id) => retryWatch(clients.get(viewer)!, target),
  reconnectReplacing,
  resumeReplacing,
  resumeOldClient,
  snapshot,
  diag,
  stats,
  streamConfig,
  recoveryState,
  clearRecovery,
  forceRecover,
  forceHealthy,
  exhaustIce,
  exhaustRecoveryBudgets,
  exhaustResetBudget,
  clearResetBudget,
  retryPeerOnly,
  negotiationCandidateIsolation,
  negotiationSdpFailure,
  signalingStaleEvents: signalingStaleEventsCheck,
  membershipCues: membershipCueCheck,
  mediaResumePolicy: mediaResumePolicyCheck,
  streamPendingPolicy: streamPendingPolicyCheck,
};

document.getElementById("log")!.textContent = "fixture-ready";
