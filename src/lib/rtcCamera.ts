import { APP_CONFIG } from "../config/appConfig";
import type { RemoteStreamEntry } from "../types/mediaTransport";

export interface CameraStartOptions {
  shareAudio?: boolean;
  audioDeviceId?: string;
}

export interface CameraPeerTarget {
  pc: RTCPeerConnection;
  cameraVideoSender: RTCRtpSender | null;
  cameraAudioSender: RTCRtpSender | null;
  remoteCameraStream: MediaStream | null;
  expectedCameraStreamId: string | null;
}

/** Acquires and manages the local webcam/capture-card MediaStream with optional stereo audio. */
export class LocalCameraPipeline {
  private stream: MediaStream | null = null;
  private onEnded: (() => void) | null = null;

  getStream(): MediaStream | null {
    return this.stream;
  }

  async start(
    deviceId?: string,
    onEnded?: () => void,
    options?: CameraStartOptions
  ): Promise<MediaStream> {
    this.stop();
    this.onEnded = onEnded ?? null;

    const baseVideo: MediaTrackConstraints = {
      width: { ideal: APP_CONFIG.camera.width },
      height: { ideal: APP_CONFIG.camera.height },
      frameRate: { ideal: APP_CONFIG.camera.fps, max: APP_CONFIG.camera.fps },
    };

    const trimmed = deviceId?.trim();
    const withDevice =
      trimmed && trimmed !== "default"
        ? { ...baseVideo, deviceId: { exact: trimmed } }
        : baseVideo;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: withDevice, audio: false });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (trimmed && trimmed !== "default" && (name === "OverconstrainedError" || name === "NotFoundError")) {
        stream = await navigator.mediaDevices.getUserMedia({ video: baseVideo, audio: false });
      } else {
        throw err;
      }
    }

    if (options?.shareAudio) {
      await attachOptionalCameraAudio(stream, options.audioDeviceId);
    }

    const track = stream.getVideoTracks()[0];
    if (track) {
      if ("contentHint" in track) track.contentHint = "motion";
      track.onended = () => {
        if (this.stream !== stream) return;
        this.stream = null;
        this.onEnded?.();
      };
    }

    this.stream = stream;
    return stream;
  }

  stop(): void {
    const cur = this.stream;
    this.stream = null;
    this.onEnded = null;
    if (!cur) return;
    for (const track of cur.getTracks()) {
      track.onended = null;
      try {
        track.stop();
      } catch {
        // ignore track cleanup error
      }
    }
  }
}

async function attachOptionalCameraAudio(stream: MediaStream, audioDeviceId?: string): Promise<void> {
  const rawAudio: MediaTrackConstraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 2,
  };
  const trimmed = audioDeviceId?.trim();
  const withDevice =
    trimmed && trimmed !== "default"
      ? { ...rawAudio, deviceId: { exact: trimmed } }
      : rawAudio;
  try {
    let audioStream: MediaStream;
    try {
      audioStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: withDevice });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (trimmed && trimmed !== "default" && (name === "OverconstrainedError" || name === "NotFoundError")) {
        audioStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: rawAudio });
      } else {
        throw err;
      }
    }
    for (const audioTrack of audioStream.getAudioTracks()) {
      stream.addTrack(audioTrack);
    }
  } catch {
    // Keep video active if optional camera audio device cannot open
  }
}

function capCameraBitrate(sender: RTCRtpSender): void {
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
    params.encodings[0].maxBitrate = APP_CONFIG.camera.maxBitrateBps;
    params.encodings[0].maxFramerate = APP_CONFIG.camera.fps;
    void sender.setParameters(params).catch(() => {});
  } catch {
    // Browser may restrict setParameters until negotiated
  }
}

export function attachCameraSender(
  session: {
    pc: RTCPeerConnection;
    cameraVideoSender: RTCRtpSender | null;
    cameraAudioSender: RTCRtpSender | null;
  },
  stream: MediaStream
): void {
  const track = stream.getVideoTracks()[0];
  if (track) {
    if (session.cameraVideoSender) {
      void session.cameraVideoSender.replaceTrack(track).catch(() => {});
    } else {
      session.cameraVideoSender = session.pc.addTrack(track, stream);
    }
    capCameraBitrate(session.cameraVideoSender);
  }

  const audioTrack = stream.getAudioTracks()[0] ?? null;
  if (audioTrack) {
    if (session.cameraAudioSender) {
      void session.cameraAudioSender.replaceTrack(audioTrack).catch(() => {});
    } else {
      session.cameraAudioSender = session.pc.addTrack(audioTrack, stream);
    }
  } else if (session.cameraAudioSender) {
    try {
      session.pc.removeTrack(session.cameraAudioSender);
    } catch {
      // PeerConnection may already be closed
    }
    session.cameraAudioSender = null;
  }
}

export function detachCameraSender(
  session: {
    pc: RTCPeerConnection;
    cameraVideoSender: RTCRtpSender | null;
    cameraAudioSender: RTCRtpSender | null;
  }
): void {
  for (const sender of [session.cameraVideoSender, session.cameraAudioSender]) {
    if (!sender) continue;
    try {
      session.pc.removeTrack(sender);
    } catch {
      // PeerConnection may already be closed
    }
  }
  session.cameraVideoSender = null;
  session.cameraAudioSender = null;
}

export function collectRemoteCameraEntries(
  peers: Iterable<[string, CameraPeerTarget]>
): RemoteStreamEntry[] {
  const entries: RemoteStreamEntry[] = [];
  for (const [peerId, s] of peers) {
    if (
      s.expectedCameraStreamId !== null &&
      s.remoteCameraStream?.getVideoTracks().some((t) => t.readyState === "live" && !t.muted)
    ) {
      entries.push({ peerId, stream: s.remoteCameraStream });
    }
  }
  return entries;
}
