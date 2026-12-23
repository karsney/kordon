import { APP_CONFIG } from "../config/appConfig";
import type { RtcSignalPayload, StreamConfig } from "../types/protocol";

export interface NegotiableSession {
  peerId: string;
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  handlingSignal?: boolean;
  pendingNegotiation?: boolean;
  pendingIce: RTCIceCandidateInit[];
  expectedScreenStreamId: string | null;
  expectedCameraStreamId: string | null;
  voiceStreamId: string | null;
  /** Son yerel teklifin gönderildiği an; yanıtsız kalan teklifi yakalamak için. */
  localOfferAt?: number;
  /** Ertelenen pazarlığı stable duruma dönünce tetikler. */
  runNegotiation?: () => void;
}

export type SignalResult = "ok" | "ignored" | "stale" | "sdp-failed";

export function preferMediaQualitySdp(
  sdp: string,
  maxBitrateMbps: number | null
): string {
  const maxKbps = maxBitrateMbps !== null ? Math.round(maxBitrateMbps * 1000) : null;
  const startKbps =
    maxKbps !== null
      ? Math.min(maxKbps, Math.max(2500, Math.round(maxKbps * 0.65)))
      : null;
  const minKbps =
    maxKbps !== null && startKbps !== null
      ? Math.min(startKbps, Math.max(1000, Math.round(maxKbps * 0.25)))
      : null;
  const videoFmtpParams =
    maxKbps !== null
      ? `x-google-min-bitrate=${minKbps};x-google-start-bitrate=${startKbps};x-google-max-bitrate=${maxKbps}`
      : null;

  const sections = sdp.split(/(?=m=)/);
  let audioSectionIndex = 0;
  return sections
    .map((sec) => {
      if (sec.startsWith("m=audio")) {
        const isFirstAudio = audioSectionIndex === 0;
        audioSectionIndex += 1;
        const audioParams = isFirstAudio
          ? `useinbandfec=1;stereo=0;ptime=20;maxaveragebitrate=${APP_CONFIG.audio.opusMaxBitrateBps}`
          : "stereo=1;sprop-stereo=1;maxaveragebitrate=128000;useinbandfec=1";
        return sec.replace(/a=fmtp:111 (.+)\r\n/g, (_m, rest) => {
          const text = String(rest);
          if (text.includes("maxaveragebitrate")) return `a=fmtp:111 ${text}\r\n`;
          return `a=fmtp:111 ${text};${audioParams}\r\n`;
        });
      }
      if (sec.startsWith("m=video") && videoFmtpParams && maxKbps !== null) {
        let out = sec.replace(/a=fmtp:(\d+) (.+)\r\n/g, (_m, pt, rest) => {
          const text = String(rest);
          if (text.includes("apt=") || text.includes("x-google-max-bitrate")) {
            return `a=fmtp:${pt} ${text}\r\n`;
          }
          return `a=fmtp:${pt} ${text};${videoFmtpParams}\r\n`;
        });
        if (!out.includes("b=AS:")) {
          out = out.replace(
            /c=IN .+\r\n/,
            (line) => `${line}b=AS:${maxKbps}\r\nb=TIAS:${maxKbps * 1000}\r\n`
          );
        }
        return out;
      }
      return sec;
    })
    .join("");
}

export function preferHardwareVideoCodecs(pc: RTCPeerConnection): void {
  try {
    const caps = RTCRtpSender.getCapabilities?.("video")?.codecs;
    if (!caps || caps.length === 0) return;

    const score = (codec: RTCRtpCodec): number => {
      const mime = codec.mimeType.toLowerCase();
      if (mime === "video/rtx" || mime === "video/red" || mime === "video/ulpfec") {
        return 90;
      }
      if (mime === "video/h264") {
        const fmtp = codec.sdpFmtpLine || "";
        return fmtp.includes("packetization-mode=1") ? 0 : 1;
      }
      if (mime === "video/vp9") return 2;
      if (mime === "video/av1") return 3;
      if (mime === "video/vp8") return 4;
      return 10;
    };

    const ordered = [...caps].sort((a, b) => score(a) - score(b));
    for (const t of pc.getTransceivers()) {
      if (t.sender.track?.kind === "video" || t.receiver.track?.kind === "video") {
        t.setCodecPreferences(ordered);
      }
    }
  } catch {
    // Ignore browser codec preference restrictions
  }
}

export function preferResilientAudioCodecs(pc: RTCPeerConnection): void {
  try {
    const caps = RTCRtpSender.getCapabilities?.("audio")?.codecs;
    if (!caps || caps.length === 0) return;

    const score = (codec: RTCRtpCodec): number => {
      const mime = codec.mimeType.toLowerCase();
      if (mime === "audio/red") return 0;
      if (mime === "audio/opus") return 1;
      if (mime === "audio/cn" || mime === "audio/telephone-event") return 90;
      return 10;
    };

    const ordered = [...caps].sort((a, b) => score(a) - score(b));
    for (const t of pc.getTransceivers()) {
      if (t.sender.track?.kind === "audio" || t.receiver.track?.kind === "audio") {
        t.setCodecPreferences(ordered);
      }
    }
  } catch {
    // Ignore browser codec preference restrictions
  }
}

export async function applyVoiceSenderPriority(
  sender: RTCRtpSender | null,
  maxBitrateBps: number = APP_CONFIG.audio.opusMaxBitrateBps
): Promise<void> {
  if (!sender) return;
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].priority = "high";
    params.encodings[0].networkPriority = "high";
    params.encodings[0].maxBitrate = maxBitrateBps;
    await sender.setParameters(params);
  } catch {
    // Ignore browser restriction on setParameters
  }
}

export async function applySenderBitrate(
  sender: RTCRtpSender,
  config: StreamConfig
): Promise<void> {
  try {
    const params = sender.getParameters();
    params.degradationPreference = "balanced";
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].scaleResolutionDownBy = 1.0;
    params.encodings[0].maxBitrate = Math.round(config.bitrateMbps * 1_000_000);
    params.encodings[0].maxFramerate = config.fps;
    params.encodings[0].priority = "medium";
    params.encodings[0].networkPriority = "medium";
    params.encodings[0].active = true;
    await sender.setParameters(params);
  } catch {
    // Ignore browser restriction on setParameters
  }
}

export async function measureBestPeerRttMs(
  pcs: Iterable<RTCPeerConnection>
): Promise<number | null> {
  let bestRttMs: number | null = null;
  for (const pc of pcs) {
    try {
      const stats = await pc.getStats();
      stats.forEach((report) => {
        if (
          report.type === "candidate-pair" &&
          report.state === "succeeded" &&
          report.nominated &&
          typeof report.currentRoundTripTime === "number"
        ) {
          const ms = Math.max(1, Math.round(report.currentRoundTripTime * 1000));
          bestRttMs = bestRttMs === null ? ms : Math.min(bestRttMs, ms);
        }
      });
    } catch {
      // ignore stats read error
    }
  }
  return bestRttMs;
}

export async function handleSessionSignal(
  localClientId: string,
  session: NegotiableSession,
  payload: RtcSignalPayload,
  getLocalScreenStreamId: () => string | null,
  getTargetBitrateMbps: () => number | null,
  onRemoteAnswerApplied: () => void,
  sendSignal: (targetPeerId: string, payload: RtcSignalPayload) => void,
  getLocalCameraStreamId?: () => string | null,
  onCameraStateChanged?: () => void
): Promise<SignalResult> {
  const pc = session.pc;
  if (payload.kind === "offer" || payload.kind === "answer") {
    if (!payload.sdp) return "stale";
    if (payload.screenStreamId !== undefined) {
      session.expectedScreenStreamId = payload.screenStreamId ?? null;
    }
    if (payload.cameraStreamId !== undefined) {
      session.expectedCameraStreamId = payload.cameraStreamId ?? null;
      onCameraStateChanged?.();
    }

    const offerCollision =
      payload.kind === "offer" &&
      (session.makingOffer || pc.signalingState !== "stable");

    const polite = localClientId < session.peerId;
    session.ignoreOffer = !polite && offerCollision;
    if (session.ignoreOffer) return "ignored";

    const remoteDesc = {
      ...payload.sdp,
      sdp: payload.sdp.sdp
        ? preferMediaQualitySdp(payload.sdp.sdp, getTargetBitrateMbps())
        : payload.sdp.sdp,
    };
    session.handlingSignal = true;
    try {
      if (payload.kind === "offer" && pc.signalingState === "have-local-offer") {
        session.pendingIce = [];
        await pc.setLocalDescription({ type: "rollback" });
      }
      await pc.setRemoteDescription(new RTCSessionDescription(remoteDesc));

      if (payload.kind === "offer") {
        session.localOfferAt = undefined;
        const answer = await pc.createAnswer();
        if (answer.sdp) {
          answer.sdp = preferMediaQualitySdp(answer.sdp, getTargetBitrateMbps());
        }
        await pc.setLocalDescription(answer);
        if (pc.localDescription) {
          sendSignal(session.peerId, {
            kind: "answer",
            sdp: pc.localDescription,
            screenStreamId: getLocalScreenStreamId(),
            cameraStreamId: getLocalCameraStreamId?.() ?? null,
          });
        }
      } else {
        session.localOfferAt = undefined;
        onRemoteAnswerApplied();
      }
    } catch {
      // Yalnız SDP uygulanamadığında toparlanma bildir; ICE adayı hataları
      // SDP sonucundan ayrıdır (aşağıdaki kuyruk boşaltımı).
      return payload.kind === "offer" ? "sdp-failed" : "stale";
    } finally {
      session.handlingSignal = false;
    }

    // SDP başarıyla uygulandı. Kuyruktaki her aday tek tek denenir: tek bir
    // kullanılamayan/eski aday kalan adayları veya sağlıklı oturumu engellemez.
    while (session.pendingIce.length > 0) {
      const candidate = session.pendingIce.shift();
      if (!candidate) continue;
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Kullanılamayan kuyruk adayı: yok say, kalanları işlemeye devam et.
      }
    }
    if (
      pc.signalingState === "stable" &&
      session.pendingNegotiation &&
      !session.makingOffer
    ) {
      session.pendingNegotiation = false;
      session.runNegotiation?.();
    }
    return "ok";
  }

  if (payload.kind === "ice" && payload.candidate) {
    if (session.ignoreOffer) {
      if (session.pendingIce.length < 64) {
        session.pendingIce.push(payload.candidate);
      }
      return "ok";
    }
    if (pc.remoteDescription) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // Eski ufrag/trickle adayı normaldir: oturumu düşürmeden yok say.
      }
    } else {
      session.pendingIce.push(payload.candidate);
    }
  }
  return "ok";
}
