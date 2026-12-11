import { APP_CONFIG } from "../config/appConfig";
import { t } from "../i18n";
import type { AppSettings } from "../types/protocol";
import {
  AutoVadTracker,
  buildStudioMicChain,
  createRnnoiseNode,
  dbToMeterPct,
  measureAnalyserDb,
} from "./rnnoiseEngine";

export class LocalMicPipeline {
  private rawStream: MediaStream | null = null;
  private outputStream: MediaStream | null = null;
  private track: MediaStreamTrack | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gateGain: GainNode | null = null;
  private chainCleanup: (() => void) | null = null;
  private meterTimer: number | null = null;
  private autoVad = new AutoVadTracker();

  private muted = false;
  private deafened = false;
  private pttPressed = false;
  private vadSpeaking = false;
  private currentLevelPct = 0;
  private vadHoldUntil = 0;
  private attackCount = 0;
  private acquireGen = 0;
  private acquiring = false;
  private onTrackEnded: (() => void) | null = null;
  private settings: AppSettings;

  constructor(initialSettings: AppSettings) {
    this.settings = initialSettings;
  }

  getStream(): MediaStream | null {
    return this.outputStream;
  }

  getTrack(): MediaStreamTrack | null {
    return this.track;
  }

  setOnTrackEnded(cb: (() => void) | null): void {
    this.onTrackEnded = cb;
  }

  isLive(): boolean {
    const rawLive = Boolean(this.rawStream?.getAudioTracks().some((t) => t.readyState === "live"));
    return rawLive && this.track?.readyState === "live";
  }

  getCurrentLevelPct(): number {
    return this.currentLevelPct;
  }

  isLocalSpeaking(): boolean {
    if (!this.track || this.muted || this.deafened) return false;
    if (this.settings.micMode === "ptt") {
      return (
        this.pttPressed &&
        this.currentLevelPct >= APP_CONFIG.audio.pttLevelFloorPct
      );
    }
    return this.vadSpeaking;
  }

  setVoiceFlags(muted: boolean, deafened: boolean): void {
    this.muted = muted;
    this.deafened = deafened;
    this.applyGate();
  }

  setPttPressed(pressed: boolean): void {
    if (this.pttPressed === pressed) return;
    this.pttPressed = pressed;
    this.applyGate();
  }

  async updateSettings(next: AppSettings): Promise<MediaStreamTrack | null> {
    const audioChanged =
      next.micDeviceId !== this.settings.micDeviceId ||
      next.noiseSuppression !== this.settings.noiseSuppression ||
      next.echoCancellation !== this.settings.echoCancellation;
    const modeChanged = next.micMode !== this.settings.micMode;

    this.settings = next;

    if (audioChanged && (this.rawStream || this.acquiring)) {
      return this.acquire(() => {});
    }
    if (modeChanged) {
      this.refreshMeterLoop();
    }
    this.applyGate();
    return this.track;
  }

  async acquire(onError: (msg: string) => void): Promise<MediaStreamTrack | null> {
    this.release();
    const myGen = ++this.acquireGen;
    this.acquiring = true;
    this.autoVad.reset();
    try {
      // Disable Chromium's legacy NS and AGC so idle mic gain isn't boosted into static hiss
      const getAudio = (specificId?: string) =>
        navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: specificId && specificId !== "default" ? { exact: specificId } : undefined,
            echoCancellation: this.settings.echoCancellation,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 1,
          },
          video: false,
        });
      let rawStream: MediaStream;
      try {
        rawStream = await getAudio(this.settings.micDeviceId);
      } catch (firstErr) {
        const name = firstErr instanceof Error ? firstErr.name : "";
        if (this.settings.micDeviceId && this.settings.micDeviceId !== "default" &&
            (name === "OverconstrainedError" || name === "NotFoundError")) {
          rawStream = await getAudio(undefined);
        } else {
          throw firstErr;
        }
      }

      if (myGen !== this.acquireGen) {
        for (const t of rawStream.getTracks()) t.stop();
        return null;
      }

      this.rawStream = rawStream;
      const ctx = new AudioContext({ sampleRate: 48000 });
      this.ctx = ctx;
      void ctx.resume().catch(() => {});

      const rnnoiseNode = this.settings.noiseSuppression
        ? await createRnnoiseNode(ctx)
        : null;

      if (myGen !== this.acquireGen) {
        if (rnnoiseNode) {
          try {
            rnnoiseNode.disconnect();
            rnnoiseNode.destroy();
          } catch {
            // ignore
          }
        }
        return null;
      }

      const source = ctx.createMediaStreamSource(rawStream);
      const chain = buildStudioMicChain(
        ctx,
        source,
        rnnoiseNode,
        this.settings.noiseSuppression
      );
      chain.gateGain.gain.setValueAtTime(0, ctx.currentTime);

      const dest = ctx.createMediaStreamDestination();
      chain.gateGain.connect(dest);

      this.chainCleanup = chain.cleanup;
      this.analyser = chain.analyser;
      this.gateGain = chain.gateGain;
      this.outputStream = dest.stream;
      this.track = dest.stream.getAudioTracks()[0] ?? null;
      const rawTrack = rawStream.getAudioTracks()[0];
      if (rawTrack) {
        rawTrack.onended = () => {
          if (myGen === this.acquireGen && this.rawStream === rawStream) this.onTrackEnded?.();
        };
      }

      this.refreshMeterLoop();
      this.applyGate();
      return this.track;
    } catch (err) {
      if (myGen !== this.acquireGen) return null;
      this.release();
      onError(
        t("errors.micAccessFailed", {
          reason: err instanceof Error ? err.message : t("errors.permissionDenied"),
        })
      );
      return null;
    } finally {
      if (myGen === this.acquireGen) {
        this.acquiring = false;
      }
    }
  }

  release(): void {
    this.acquireGen += 1;
    this.acquiring = false;
    this.stopMeterLoop();
    if (this.chainCleanup) {
      this.chainCleanup();
      this.chainCleanup = null;
    }
    this.gateGain = null;
    if (this.outputStream && this.outputStream !== this.rawStream) {
      for (const t of this.outputStream.getTracks()) t.stop();
    }
    if (this.rawStream) {
      for (const t of this.rawStream.getTracks()) t.stop();
    }
    this.rawStream = null;
    this.outputStream = null;
    this.track = null;

    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.analyser = null;
    }
  }

  private applyGate(): void {
    if (!this.track) return;
    const silenced = this.muted || this.deafened;
    // Keep WebAudio destination track always enabled; silencing via gateGain avoids WebRTC mute/unmute stalls.
    if (!this.track.enabled) this.track.enabled = true;
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }

    if (this.gateGain && this.ctx) {
      const open =
        !silenced &&
        (this.settings.micMode === "ptt" ? this.pttPressed : this.vadSpeaking);
      this.gateGain.gain.setTargetAtTime(
        open ? 1 : 0,
        this.ctx.currentTime,
        open ? 0.008 : 0.07
      );
    }
  }

  private refreshMeterLoop(): void {
    this.stopMeterLoop();
    if (!this.analyser) return;

    const buf = new Float32Array(this.analyser.fftSize);
    this.meterTimer = window.setInterval(() => {
      if (!this.analyser) return;
      const db = measureAnalyserDb(this.analyser, buf);
      const levelPct = dbToMeterPct(db);
      this.currentLevelPct = levelPct;

      if (this.settings.micMode === "vad") {
        const now = performance.now();
        const thresholdPct = this.settings.autoVadSensitivity
          ? this.autoVad.update(db, this.vadSpeaking)
          : this.settings.vadThreshold;

        if (levelPct >= thresholdPct) {
          this.attackCount += 1;
          this.vadHoldUntil = now + APP_CONFIG.audio.vadHoldMs;
          if (!this.vadSpeaking && this.attackCount >= APP_CONFIG.audio.vadAttackFrames) {
            this.vadSpeaking = true;
            this.applyGate();
          }
        } else {
          this.attackCount = 0;
          if (
            this.vadSpeaking &&
            now >= this.vadHoldUntil &&
            levelPct < Math.max(0, thresholdPct - 7)
          ) {
            this.vadSpeaking = false;
            this.applyGate();
          }
        }
      }
    }, APP_CONFIG.audio.vadPollIntervalMs);
  }

  private stopMeterLoop(): void {
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    this.vadSpeaking = false;
    this.currentLevelPct = 0;
    this.vadHoldUntil = 0;
    this.attackCount = 0;
  }
}
