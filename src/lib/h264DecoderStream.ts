import type { H264LoopbackPacket, ReassembledH264Frame } from "./h264Wire";
import type { LiveStreamStats } from "./rtcStats";

const CANDIDATE_H264_CODECS = [
  "avc1.4D4033",
  "avc1.640033",
  "avc1.4D4028",
  "avc1.42E028",
  "avc1.640028",
  "avc1.42001E",
] as const;

const DEFAULT_KEYFRAME_THROTTLE_MS = 700;
const MAX_DECODE_QUEUE_SIZE = 4;
const SOFTWARE_FALLBACK_ERROR_THRESHOLD = 3;
const FATAL_ERROR_THRESHOLD = 6;

type TrackGenInstance = MediaStreamTrack & {
  writable: WritableStream<unknown>;
};

type TrackGenCtor = new (opts: { kind: "video" | "audio" }) => TrackGenInstance;

export interface H264DecoderStreamOptions {
  onNeedKeyframe?: () => void;
  onFatalError?: () => void;
  keyframeThrottleMs?: number;
  nowMs?: () => number;
}

/** Returns true when WebCodecs VideoDecoder and MediaStreamTrackGenerator are available. */
export function isWebCodecsH264Supported(): boolean {
  return (
    typeof window !== "undefined" &&
    "VideoDecoder" in window &&
    "MediaStreamTrackGenerator" in window &&
    typeof VideoDecoder !== "undefined" &&
    typeof EncodedVideoChunk !== "undefined"
  );
}

async function selectSupportedCodec(): Promise<string> {
  if (typeof VideoDecoder === "undefined" || typeof VideoDecoder.isConfigSupported !== "function") {
    return CANDIDATE_H264_CODECS[0];
  }
  for (const codec of CANDIDATE_H264_CODECS) {
    try {
      const res = await VideoDecoder.isConfigSupported({
        codec,
        hardwareAcceleration: "no-preference",
        optimizeForLatency: true,
      });
      if (res.supported) return codec;
    } catch {
      // Try next profile
    }
  }
  return CANDIDATE_H264_CODECS[0];
}

/** Decodes reassembled Annex B H.264 frames via WebCodecs into a MediaStreamTrack. */
export class H264DecoderStream {
  private readonly track: TrackGenInstance;
  private writer: WritableStreamDefaultWriter<unknown> | null;
  private decoder: VideoDecoder | null = null;
  private selectedCodec: string = "avc1.4D4028";
  private configuredWidth = 0;
  private configuredHeight = 0;
  private hardwareAccel: HardwareAcceleration = "no-preference";
  private consecutiveErrors = 0;
  private fatalReported = false;
  private awaitingKeyframe = true;
  private closed = false;
  private lastKeyframeReqAt = -Infinity;
  private readonly onNeedKeyframe?: () => void;
  private readonly onFatalError?: () => void;
  private readonly keyframeThrottleMs: number;
  private readonly nowMs: () => number;

  private decodedFrames = 0;
  private bytesReceived = 0;
  private lastWidth = 0;
  private lastHeight = 0;
  private lastStatsAt = 0;
  private lastStatsFrames = 0;
  private lastStatsBytes = 0;

  constructor(options: H264DecoderStreamOptions = {}) {
    const TrackGen = (
      window as unknown as { MediaStreamTrackGenerator?: TrackGenCtor }
    ).MediaStreamTrackGenerator;
    if (!TrackGen || typeof VideoDecoder === "undefined") {
      throw new Error("WebCodecs H.264 decoding is unsupported in this environment");
    }

    this.onNeedKeyframe = options.onNeedKeyframe;
    this.onFatalError = options.onFatalError;
    this.keyframeThrottleMs = options.keyframeThrottleMs ?? DEFAULT_KEYFRAME_THROTTLE_MS;
    this.nowMs = options.nowMs ?? (() => Date.now());

    this.track = new TrackGen({ kind: "video" });
    if ("contentHint" in this.track) {
      this.track.contentHint = "motion";
    }
    this.writer = this.track.writable.getWriter();

    this.decoder = new VideoDecoder({
      output: (frame) => this.handleDecodedFrame(frame),
      error: () => this.handleDecodeFailure(),
    });

    void selectSupportedCodec().then((codec) => {
      if (!this.closed) this.selectedCodec = codec;
    });
  }

  getTrack(): MediaStreamTrack {
    return this.track;
  }

  private handleDecodeFailure(): void {
    this.consecutiveErrors += 1;
    this.awaitingKeyframe = true;
    this.configuredWidth = 0;
    this.configuredHeight = 0;
    if (
      this.consecutiveErrors >= SOFTWARE_FALLBACK_ERROR_THRESHOLD &&
      this.hardwareAccel !== "prefer-software"
    ) {
      this.hardwareAccel = "prefer-software";
    }
    if (this.consecutiveErrors >= FATAL_ERROR_THRESHOLD && !this.fatalReported) {
      this.fatalReported = true;
      this.onFatalError?.();
    }
    this.triggerKeyframeRequest();
  }

  private triggerKeyframeRequest(): void {
    if (this.closed || !this.onNeedKeyframe) return;
    const now = this.nowMs();
    if (now - this.lastKeyframeReqAt < this.keyframeThrottleMs) return;
    this.lastKeyframeReqAt = now;
    this.onNeedKeyframe();
  }

  private handleDecodedFrame(frame: VideoFrame): void {
    if (this.closed || !this.writer) {
      frame.close();
      return;
    }
    const w = frame.displayWidth || frame.codedWidth;
    const h = frame.displayHeight || frame.codedHeight;
    if (w > 0 && h > 0) {
      this.lastWidth = w;
      this.lastHeight = h;
    }
    this.consecutiveErrors = 0;
    this.decodedFrames += 1;

    if (this.writer.desiredSize !== null && this.writer.desiredSize <= 0) {
      frame.close();
      return;
    }
    try {
      void this.writer
        .write(frame)
        .catch(() => {})
        .finally(() => {
          frame.close();
        });
    } catch {
      frame.close();
    }
  }

  private ensureConfigured(width: number, height: number): boolean {
    if (!this.decoder || this.decoder.state === "closed") return false;
    if (
      this.decoder.state === "configured" &&
      this.configuredWidth === width &&
      this.configuredHeight === height
    ) {
      return true;
    }
    if (this.decoder.state === "configured") {
      this.decoder.reset();
    }
    this.decoder.configure({
      codec: this.selectedCodec,
      codedWidth: width,
      codedHeight: height,
      hardwareAcceleration: this.hardwareAccel,
      optimizeForLatency: true,
    });
    this.configuredWidth = width;
    this.configuredHeight = height;
    return true;
  }

  resetForStreamChange(): void {
    if (this.closed) return;
    this.awaitingKeyframe = true;
    this.configuredWidth = 0;
    this.configuredHeight = 0;
    this.lastKeyframeReqAt = -Infinity;
    if (this.decoder && this.decoder.state !== "closed") {
      try {
        this.decoder.reset();
      } catch {
        // Ignore reset failure; next keyframe will reconfigure
      }
    }
    this.triggerKeyframeRequest();
  }

  notifyPacketLoss(): void {
    if (this.closed) return;
    this.awaitingKeyframe = true;
    this.triggerKeyframeRequest();
  }

  pushFrame(frame: H264LoopbackPacket | ReassembledH264Frame): void {
    if (this.closed || !this.decoder) return;
    if (this.awaitingKeyframe && !frame.isKeyframe) {
      this.triggerKeyframeRequest();
      return;
    }
    if (!frame.isKeyframe && (this.decoder.decodeQueueSize ?? 0) > MAX_DECODE_QUEUE_SIZE) {
      this.awaitingKeyframe = true;
      this.triggerKeyframeRequest();
      return;
    }

    try {
      if (frame.isKeyframe) {
        if (!this.ensureConfigured(frame.width, frame.height)) return;
        this.awaitingKeyframe = false;
      } else if (this.decoder.state !== "configured") {
        this.awaitingKeyframe = true;
        this.triggerKeyframeRequest();
        return;
      }

      this.bytesReceived += frame.payload.byteLength;
      const chunk = new EncodedVideoChunk({
        type: frame.isKeyframe ? "key" : "delta",
        timestamp: Math.max(0, Math.trunc(frame.timestampUs)),
        data: frame.payload,
      });
      this.decoder.decode(chunk);
    } catch {
      this.handleDecodeFailure();
    }
  }

  getStats(): LiveStreamStats | null {
    if (this.closed) return null;
    if (this.decodedFrames === 0 && this.lastWidth === 0) return null;

    const now = this.nowMs();
    let fps: number | null = null;
    let kbps: number | null = null;
    if (this.lastStatsAt > 0 && now - this.lastStatsAt >= 250) {
      const dtMs = now - this.lastStatsAt;
      if (this.decodedFrames >= this.lastStatsFrames) {
        fps = Math.round(((this.decodedFrames - this.lastStatsFrames) * 1000) / dtMs);
      }
      if (this.bytesReceived >= this.lastStatsBytes) {
        kbps = Math.round(((this.bytesReceived - this.lastStatsBytes) * 8) / dtMs);
      }
    }
    this.lastStatsAt = now;
    this.lastStatsFrames = this.decodedFrames;
    this.lastStatsBytes = this.bytesReceived;

    return {
      fps,
      width: this.lastWidth > 0 ? this.lastWidth : null,
      height: this.lastHeight > 0 ? this.lastHeight : null,
      kbps,
      encoder: "GPU",
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const dec = this.decoder;
    this.decoder = null;
    if (dec && dec.state !== "closed") {
      try {
        dec.close();
      } catch {
        // ignore
      }
    }
    const writer = this.writer;
    this.writer = null;
    if (writer) {
      try {
        await writer.close();
      } catch {
        // ignore
      }
    }
    try {
      this.track.stop();
    } catch {
      // ignore
    }
  }
}
