import type { PeerAudioNodes } from "./peerAudioPlayback";

export interface DeviceEventTargetLike {
  addEventListener(type: "devicechange", listener: () => void): void;
  removeEventListener(type: "devicechange", listener: () => void): void;
}

const DEFAULT_RETRY_DELAYS_MS = [600, 1500, 3000];

/**
 * Listens for OS audio device changes (such as a wireless headset reconnecting)
 * and runs bounded debounced recovery retries without blocking UI or leaving
 * stale timers around after leaving voice.
 */
export class AudioDeviceRecovery {
  private retryDelaysMs: readonly number[];
  private target: DeviceEventTargetLike | null;
  private recoverFn: (() => Promise<boolean>) | null = null;
  private listener: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private running = false;

  constructor(
    retryDelaysMs: readonly number[] = DEFAULT_RETRY_DELAYS_MS,
    target?: DeviceEventTargetLike | null
  ) {
    this.retryDelaysMs = retryDelaysMs;
    this.target =
      target !== undefined
        ? target
        : typeof navigator !== "undefined" && navigator.mediaDevices
          ? navigator.mediaDevices
          : null;
  }

  start(recoverFn: () => Promise<boolean>): void {
    this.stop();
    this.recoverFn = recoverFn;
    if (!this.target) return;
    const onChange = () => this.trigger();
    this.listener = onChange;
    this.target.addEventListener("devicechange", onChange);
  }

  trigger(): void {
    if (!this.recoverFn) return;
    this.generation += 1;
    this.clearTimer();
    this.scheduleAttempt(0, this.generation);
  }

  stop(): void {
    this.generation += 1;
    this.clearTimer();
    if (this.target && this.listener) {
      this.target.removeEventListener("devicechange", this.listener);
    }
    this.listener = null;
    this.recoverFn = null;
    this.running = false;
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleAttempt(attemptIdx: number, gen: number): void {
    if (attemptIdx >= this.retryDelaysMs.length || gen !== this.generation) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.runAttempt(attemptIdx, gen);
    }, this.retryDelaysMs[attemptIdx]);
  }

  private async runAttempt(attemptIdx: number, gen: number): Promise<void> {
    if (gen !== this.generation || !this.recoverFn || this.running) return;
    this.running = true;
    let recovered = false;
    try {
      recovered = await this.recoverFn();
    } catch {
      recovered = false;
    } finally {
      this.running = false;
    }
    if (!recovered && gen === this.generation) {
      this.scheduleAttempt(attemptIdx + 1, gen);
    }
  }
}

export interface VoiceDeviceRecoveryHost {
  isVoiceJoined: () => boolean;
  outputDeviceId: () => string;
  sessions: () => Iterable<{ pc: RTCPeerConnection; voiceSender: RTCRtpSender | null; audioNodes: PeerAudioNodes | null }>;
  applyOutput: (nodes: PeerAudioNodes, outputDeviceId: string) => Promise<void>;
  resumeOutput: (nodes: PeerAudioNodes) => void;
  isMicLive: () => boolean;
  acquireMic: () => Promise<MediaStreamTrack | null>;
  micStream: () => MediaStream | null;
  applyMicPriority: (sender: RTCRtpSender) => Promise<void>;
}

/** Re-binds output sinks and recovers a dropped wireless mic track without leaving voice. */
export async function recoverVoiceAudioDevices(host: VoiceDeviceRecoveryHost): Promise<boolean> {
  if (!host.isVoiceJoined()) return true;
  const outputId = host.outputDeviceId();
  for (const s of host.sessions()) {
    if (s.audioNodes) {
      await host.applyOutput(s.audioNodes, outputId);
      host.resumeOutput(s.audioNodes);
    }
  }
  if (host.isMicLive()) return true;
  const track = await host.acquireMic();
  const stream = host.micStream();
  if (!track || !stream || !host.isVoiceJoined()) return false;
  for (const s of host.sessions()) {
    if (s.voiceSender) await s.voiceSender.replaceTrack(track);
    else {
      s.voiceSender = s.pc.addTrack(track, stream);
      void host.applyMicPriority(s.voiceSender);
    }
  }
  return true;
}
