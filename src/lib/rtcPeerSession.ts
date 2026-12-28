import { APP_CONFIG } from "../config/appConfig";
import type {
  AppSettings, IceServerConfig, RtcSignalPayload, StreamConfig,
} from "../types/protocol";
import type { PeerAudioNodes } from "./peerAudioPlayback";
import { createPeerAudioNodes, destroyPeerAudioNodes, resumePeerAudioNode } from "./peerAudioPlayback";
import {
  applySenderBitrate, preferHardwareVideoCodecs, preferMediaQualitySdp,
  preferResilientAudioCodecs, type NegotiableSession,
} from "./rtcNegotiation";
import {
  H264_DATA_CHANNEL_LABEL, H264PeerChannel,
} from "./h264DataChannel";
import { BoundedRecovery } from "./rtcRecovery";
import {
  attachInboundVideoTracks, collectInboundVideoTracks, isScreenAudioTrack,
} from "./rtcTracks";

export interface PeerSession extends NegotiableSession {
  sessionToken: number;
  closed: boolean;
  pendingNegotiation: boolean;
  voiceSender: RTCRtpSender | null;
  cameraVideoSender: RTCRtpSender | null;
  cameraAudioSender: RTCRtpSender | null;
  screenVideoSender: RTCRtpSender | null;
  screenAudioSender: RTCRtpSender | null;
  screenAudioTrack: MediaStreamTrack | null;
  audioNodes: PeerAudioNodes | null;
  remoteVideoStream: MediaStream | null;
  remoteCameraStream: MediaStream | null;
  h264: H264PeerChannel;
  recovery: BoundedRecovery;
  /** "disconnected" sonrası beklenen toparlanma kontrolü. */
  recoveryTimer: number | null;
  /** Ucuz ICE toparlanması sonrası ilerleme denetimi (motor tarafından yönetilir). */
  iceRecoveryTimer: number | null;
  /** Yanıtsız kalan yerel teklif denetimi. */
  offerTimer: number | null;
  /** Eşzamanlı ilk katılım çakışmasını önleyen erteleme zamanlayıcısı. */
  initialOfferTimer: number | null;
}

export type PeerRecoveryKind = "ice" | "offer";

export interface PeerSessionDeps {
  localClientId: () => string;
  iceServers: () => IceServerConfig[];
  screenConfig: () => StreamConfig | null;
  localScreenStreamId: () => string | null;
  localCameraStreamId: () => string | null;
  settings: () => AppSettings;
  peerVolume: (peerId: string) => number;
  isDeafened: () => boolean;
  micTrack: () => MediaStreamTrack | null;
  micStream: () => MediaStream | null;
  sendSignal: (peerId: string, payload: RtcSignalPayload) => void;
  emitRemoteStreams: () => void;
  emitRemoteCameraStreams: () => void;
  onRecover: (peerId: string, kind: PeerRecoveryKind) => void;
  onConnectionIssue: (peerId: string, failed: boolean) => void;
  onH264Ready?: (peerId: string) => void;
  onH264NeedKeyframe?: (peerId: string) => void;
  onH264Unsupported?: (peerId: string) => void;
  onH264Congestion?: (peerId: string, congested: boolean) => void;
  enqueueTask?: (peerId: string, fn: () => Promise<void>) => void;
}

/** Yanıtsız kalan tekliften sonra toparlanmaya geçmeden önce beklenen süre. */
const OFFER_ANSWER_TIMEOUT_MS = 7_000;
/** "disconnected" durumunun kendiliğinden düzelmesi için tanınan süre. */
const DISCONNECTED_GRACE_MS = 3_000;

let nextSessionToken = 1;

function clearTimer(timer: number | null): null {
  if (timer !== null) window.clearTimeout(timer);
  return null;
}

export function createPeerSession(
  peerId: string,
  deps: PeerSessionDeps,
  recovery: BoundedRecovery = new BoundedRecovery()
): PeerSession {
  const pc = new RTCPeerConnection({
    iceServers: deps.iceServers(),
    bundlePolicy: "max-bundle",
    rtcpMuxPolicy: "require",
  });

  const h264 = new H264PeerChannel({
    onDecodedTrack: (track) => {
      const tracks: MediaStreamTrack[] = [track];
      if (session.screenAudioTrack && session.screenAudioTrack.readyState !== "ended") {
        tracks.push(session.screenAudioTrack);
      }
      const next = attachInboundVideoTracks(session.remoteVideoStream, tracks);
      session.remoteVideoStream = next.stream;
      deps.emitRemoteStreams();
    },
    onDecodedTrackClosed: () => {
      session.remoteVideoStream = null;
      deps.emitRemoteStreams();
    },
    onPeerReady: () => deps.onH264Ready?.(peerId),
    onPeerNeedKeyframe: () => deps.onH264NeedKeyframe?.(peerId),
    onPeerUnsupported: () => deps.onH264Unsupported?.(peerId),
    onCongestion: (congested) => deps.onH264Congestion?.(peerId, congested),
  });

  const session: PeerSession = {
    peerId, sessionToken: nextSessionToken++, closed: false, pc, makingOffer: false, ignoreOffer: false, pendingNegotiation: false, pendingIce: [],
    expectedScreenStreamId: null, expectedCameraStreamId: null, voiceStreamId: null,
    voiceSender: null, cameraVideoSender: null, cameraAudioSender: null, screenVideoSender: null, screenAudioSender: null, screenAudioTrack: null,
    audioNodes: null, remoteVideoStream: null, remoteCameraStream: null, h264,
    recovery, recoveryTimer: null, iceRecoveryTimer: null, offerTimer: null, initialOfferTimer: null,
  };

  pc.ondatachannel = (event) => {
    if (session.closed) return;
    if (event.channel.label === H264_DATA_CHANNEL_LABEL) {
      session.h264.attachChannel(event.channel);
    }
  };

  const micTrack = deps.micTrack();
  const micStream = deps.micStream();
  if (micTrack && micStream) {
    session.voiceSender = pc.addTrack(micTrack, micStream);
    preferResilientAudioCodecs(pc);
    void applyVoiceSenderParams(session.voiceSender);
  } else if (typeof pc.addTransceiver === "function") {
    try {
      const tx = pc.addTransceiver("audio", { direction: "sendrecv" });
      session.voiceSender = tx.sender;
      preferResilientAudioCodecs(pc);
      void applyVoiceSenderParams(session.voiceSender);
    } catch {
      // Fallback: track will be added once mic is ready.
    }
  }

  const scheduleOfferWatchdog = () => {
    session.offerTimer = clearTimer(session.offerTimer);
    session.offerTimer = window.setTimeout(() => {
      session.offerTimer = null;
      if (!session.closed && pc.signalingState === "have-local-offer") deps.onRecover(peerId, "offer");
    }, OFFER_ANSWER_TIMEOUT_MS);
  };

  const executeNegotiation = async () => {
    if (session.closed || pc.signalingState === "closed") return;
    if (session.makingOffer || session.handlingSignal || pc.signalingState !== "stable") {
      session.pendingNegotiation = true;
      return;
    }
    session.initialOfferTimer = clearTimer(session.initialOfferTimer);
    session.pendingNegotiation = false;
    try {
      session.makingOffer = true;
      const offer = await pc.createOffer();
      if (session.closed || (pc.signalingState as RTCSignalingState) === "closed") return;
      if (offer.sdp) {
        offer.sdp = preferMediaQualitySdp(offer.sdp, deps.screenConfig()?.bitrateMbps ?? null);
      }
      if (session.closed || pc.signalingState !== "stable" || session.handlingSignal) {
        session.pendingNegotiation = true;
        return;
      }
      await pc.setLocalDescription(offer);
      if (!session.closed && pc.localDescription) {
        session.localOfferAt = Date.now();
        deps.sendSignal(peerId, {
          kind: "offer",
          sdp: pc.localDescription,
          screenStreamId: deps.localScreenStreamId(),
          cameraStreamId: deps.localCameraStreamId(),
        });
        scheduleOfferWatchdog();
      }
    } catch {
      // Geçici pazarlık hatası; sonraki gerçek değişiklikte yeniden denenir.
    } finally {
      session.makingOffer = false;
      if (!session.closed && session.pendingNegotiation && pc.signalingState === "stable" && !session.handlingSignal) {
        session.pendingNegotiation = false;
        queueMicrotask(() => { if (!session.closed) runNegotiation(); });
      }
    }
  };
  const runNegotiation = () => {
    if (deps.enqueueTask) deps.enqueueTask(peerId, executeNegotiation);
    else void executeNegotiation();
  };
  session.runNegotiation = runNegotiation;

  pc.onnegotiationneeded = () => {
    if (session.closed) return;
    // Eşzamanlı ilk katılımda teklif çakışmasını önlemek için büyük clientId
    // tarafı ilk teklifi kısa süre bekletir; karşı taraf göndermezse devreye girer.
    if (!pc.localDescription && !pc.remoteDescription && deps.localClientId() > peerId) {
      if (session.initialOfferTimer === null) {
        session.initialOfferTimer = window.setTimeout(() => {
          session.initialOfferTimer = null;
          if (!session.closed && !pc.localDescription && !pc.remoteDescription && pc.signalingState === "stable") {
            runNegotiation();
          }
        }, 1600);
      }
      return;
    }
    runNegotiation();
  };

  pc.onsignalingstatechange = () => {
    if (session.closed) return;
    if (pc.remoteDescription && session.initialOfferTimer !== null) {
      session.initialOfferTimer = clearTimer(session.initialOfferTimer);
    }
    if (pc.signalingState === "stable" && session.pendingNegotiation && !session.makingOffer && !session.handlingSignal) {
      session.pendingNegotiation = false;
      runNegotiation();
    }
  };

  pc.onicecandidate = (event) => {
    if (session.closed) return;
    if (event.candidate) {
      deps.sendSignal(peerId, { kind: "ice", candidate: event.candidate.toJSON() });
    }
  };

  const markHealthy = () => {
    session.recoveryTimer = clearTimer(session.recoveryTimer);
    session.offerTimer = clearTimer(session.offerTimer);
    session.recovery.markHealthy();
    if (session.audioNodes) resumePeerAudioNode(session.audioNodes);
    deps.onConnectionIssue(peerId, false);
  };

  /**
   * Aynı ağ arızası hem connectionState hem iceConnectionState olayı üretir.
   * Bekleyen "disconnected" grace zamanlayıcısını temizleyip toparlanmayı bir
   * kez bildir; motor tarafı ikinci olayı ucuz deneme sürerken birleştirir.
   */
  const notifyIceFailure = () => {
    session.recoveryTimer = clearTimer(session.recoveryTimer);
    deps.onRecover(peerId, "ice");
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "connected") {
      markHealthy();
      if (session.screenVideoSender && deps.screenConfig()) {
        void applySenderBitrate(session.screenVideoSender, deps.screenConfig()!);
      }
      return;
    }
    if (pc.connectionState === "failed") {
      notifyIceFailure();
    }
  };

  pc.oniceconnectionstatechange = () => {
    const state = pc.iceConnectionState;
    if (state === "connected" || state === "completed") {
      markHealthy();
      if (session.screenVideoSender && deps.screenConfig()) {
        void applySenderBitrate(session.screenVideoSender, deps.screenConfig()!);
      }
      return;
    }
    if (state === "failed") {
      notifyIceFailure();
      return;
    }
    if (state === "disconnected" && session.recoveryTimer === null) {
      session.recoveryTimer = window.setTimeout(() => {
        session.recoveryTimer = null;
        if (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") {
          deps.onRecover(peerId, "ice");
        }
      }, DISCONNECTED_GRACE_MS);
    }
  };

  pc.ontrack = (event) => {
    if (session.closed) return;
    const track = event.track;
    const stream = event.streams[0] || new MediaStream([track]);

    if (track.kind === "video") {
      if (session.expectedCameraStreamId !== null && stream.id === session.expectedCameraStreamId) {
        const attachCam = () => {
          const next = attachInboundVideoTracks(session.remoteCameraStream, [track]);
          session.remoteCameraStream = next.stream;
          deps.emitRemoteCameraStreams();
        };
        attachCam();
        track.onunmute = attachCam;
        track.onmute = () => deps.emitRemoteCameraStreams();
        track.onended = () => {
          if (!session.remoteCameraStream) return;
          session.remoteCameraStream.removeTrack(track);
          if (session.remoteCameraStream.getVideoTracks().length === 0) session.remoteCameraStream = null;
          deps.emitRemoteCameraStreams();
        };
        return;
      }
      const attach = () => {
        const next = attachInboundVideoTracks(session.remoteVideoStream, [track]);
        session.remoteVideoStream = next.stream;
        deps.emitRemoteStreams();
      };
      attach();
      track.onunmute = attach;
      track.onended = () => {
        if (!session.remoteVideoStream) return;
        session.remoteVideoStream.removeTrack(track);
        if (session.remoteVideoStream.getVideoTracks().length === 0) session.remoteVideoStream = null;
        deps.emitRemoteStreams();
      };
      return;
    }

    if (track.kind !== "audio") return;
    if (session.expectedCameraStreamId !== null && stream.id === session.expectedCameraStreamId) {
      const attachCamAudio = () => {
        const next = attachInboundVideoTracks(session.remoteCameraStream, [track]);
        session.remoteCameraStream = next.stream;
        deps.emitRemoteCameraStreams();
      };
      attachCamAudio();
      track.onunmute = attachCamAudio;
      track.onmute = () => deps.emitRemoteCameraStreams();
      track.onended = () => {
        if (!session.remoteCameraStream) return;
        session.remoteCameraStream.removeTrack(track);
        deps.emitRemoteCameraStreams();
      };
      return;
    }
    if (isScreenAudioTrack(track, stream, session.expectedScreenStreamId)) {
      session.screenAudioTrack = track;
      const attach = () => {
        const next = attachInboundVideoTracks(session.remoteVideoStream, [track]);
        session.remoteVideoStream = next.stream;
        deps.emitRemoteStreams();
      };
      attach();
      track.onunmute = attach;
      track.onended = () => {
        if (session.screenAudioTrack === track) session.screenAudioTrack = null;
        if (!session.remoteVideoStream) return;
        session.remoteVideoStream.removeTrack(track);
        if (session.remoteVideoStream.getTracks().length === 0) session.remoteVideoStream = null;
        deps.emitRemoteStreams();
      };
      return;
    }

    // Sesli sohbet izi: yeniden pazarlık sonrası yeni bir akış kimliğiyle
    // gelebilir; eski ses düğümlerini temizce kapatıp yenisini kur.
    session.voiceStreamId = stream.id;
    if (session.audioNodes) {
      destroyPeerAudioNodes(session.audioNodes);
      session.audioNodes = null;
    }
    session.audioNodes = createPeerAudioNodes(
      stream,
      deps.peerVolume(peerId),
      deps.isDeafened(),
      deps.settings().outputDeviceId
    );
    track.onunmute = () => {
      if (session.audioNodes) resumePeerAudioNode(session.audioNodes);
    };
  };

  return session;
}

async function applyVoiceSenderParams(sender: RTCRtpSender): Promise<void> {
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
    params.encodings[0].priority = "high";
    params.encodings[0].networkPriority = "high";
    params.encodings[0].maxBitrate = APP_CONFIG.audio.opusMaxBitrateBps;
    await sender.setParameters(params);
  } catch {
    // Tarayıcı kısıtlaması: yok sayılır.
  }
}

/** Bir göndericinin bağlı olduğu m-line kimliği (yoksa null). */
function senderMid(pc: RTCPeerConnection, sender: RTCRtpSender | null): string | null {
  if (!sender) return null;
  const tx = (sender as RTCRtpSender & { transceiver?: RTCRtpTransceiver }).transceiver;
  if (tx) return tx.mid;
  const found = pc.getTransceivers().find((t) => t.sender === sender);
  return found ? found.mid : null;
}

/** İzleyiciye ekran video/ses izlerini bağlar; gerekirse yeni m-line açar. */
export async function attachScreenSenders(
  session: PeerSession,
  stream: MediaStream,
  config: StreamConfig
): Promise<void> {
  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack) {
    if (session.screenVideoSender && senderMid(session.pc, session.screenVideoSender) !== null) {
      if (session.screenVideoSender.track !== videoTrack) {
        await session.screenVideoSender.replaceTrack(videoTrack);
      }
    } else {
      if (session.screenVideoSender) {
        try { session.pc.removeTrack(session.screenVideoSender); } catch { /* ignore */ }
        session.screenVideoSender = null;
      }
      session.screenVideoSender = session.pc.addTrack(videoTrack, stream);
      preferHardwareVideoCodecs(session.pc);
    }
  }

  const audioTrack = stream.getAudioTracks()[0];
  if (audioTrack) {
    if (session.screenAudioSender && senderMid(session.pc, session.screenAudioSender) !== null) {
      if (session.screenAudioSender.track !== audioTrack) {
        await session.screenAudioSender.replaceTrack(audioTrack);
      }
    } else {
      if (session.screenAudioSender) {
        try { session.pc.removeTrack(session.screenAudioSender); } catch { /* ignore */ }
        session.screenAudioSender = null;
      }
      session.screenAudioSender = session.pc.addTrack(audioTrack, stream);
    }
  }

  await applyVoiceSenderParamsIfPresent(session.voiceSender);
  await applyScreenAudioSenderPriority(session.screenAudioSender);
  if (session.screenVideoSender) {
    await applySenderBitrate(session.screenVideoSender, config);
  }
}

async function applyScreenAudioSenderPriority(sender: RTCRtpSender | null): Promise<void> {
  if (!sender) return;
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
    for (const enc of params.encodings) {
      enc.priority = "high";
      enc.networkPriority = "high";
    }
    await sender.setParameters(params);
  } catch {
    // Tarayıcı kısıtlaması: yok sayılır.
  }
}

async function applyVoiceSenderParamsIfPresent(sender: RTCRtpSender | null): Promise<void> {
  if (sender) await applyVoiceSenderParams(sender);
}

/**
 * Ekran yayınını eşe göndermeyi bırakır. `replaceTrack(null)` kullanılır:
 * m-line korunur, böylece izleyici bırakıp yeniden izlediğinde SDP m-line
 * sırası değişmez (eski oturumlarda görülen "order of m-lines" hatası).
 */
export function detachScreenVideoSender(session: PeerSession): void {
  if (session.screenVideoSender) {
    void session.screenVideoSender.replaceTrack(null).catch(() => {});
  }
}

export function detachScreenSenders(session: PeerSession): void {
  for (const sender of [session.screenVideoSender, session.screenAudioSender]) {
    if (sender) void sender.replaceTrack(null).catch(() => {});
  }
}

/** İzleyicinin hâlâ bağlı video izlerini yeniden görünür yapar (yeniden izleme). */
export function reattachInboundVideo(session: PeerSession): boolean {
  const h264Track = session.h264.getDecoderTrack();
  const tracks = h264Track ? [h264Track] : collectInboundVideoTracks(session.pc);
  if (tracks.length === 0) return false;
  if (session.screenAudioTrack && session.screenAudioTrack.readyState !== "ended") {
    tracks.push(session.screenAudioTrack);
  }
  const next = attachInboundVideoTracks(session.remoteVideoStream, tracks);
  const changed = next.changed || next.stream !== session.remoteVideoStream;
  session.remoteVideoStream = next.stream;
  return changed;
}

export function closePeerSession(session: PeerSession): void {
  session.closed = true;
  session.recoveryTimer = clearTimer(session.recoveryTimer);
  session.iceRecoveryTimer = clearTimer(session.iceRecoveryTimer);
  session.offerTimer = clearTimer(session.offerTimer);
  session.initialOfferTimer = clearTimer(session.initialOfferTimer);
  session.pc.onnegotiationneeded = null;
  session.pc.onsignalingstatechange = null;
  session.pc.onicecandidate = null;
  session.pc.onconnectionstatechange = null;
  session.pc.oniceconnectionstatechange = null;
  session.pc.ondatachannel = null;
  session.pc.ontrack = null;
  session.h264.close();
  session.cameraVideoSender = null;
  session.cameraAudioSender = null;
  session.screenAudioTrack = null;
  session.pendingNegotiation = false;
  session.runNegotiation = undefined;
  session.pendingIce = [];
  if (session.remoteCameraStream) {
    for (const track of session.remoteCameraStream.getTracks()) { track.onunmute = null; track.onmute = null; track.onended = null; }
    session.remoteCameraStream = null;
  }
  if (session.remoteVideoStream) {
    for (const track of session.remoteVideoStream.getTracks()) track.onended = null;
    session.remoteVideoStream = null;
  }
  if (session.audioNodes) {
    destroyPeerAudioNodes(session.audioNodes);
    session.audioNodes = null;
  }
  session.pc.close();
}
