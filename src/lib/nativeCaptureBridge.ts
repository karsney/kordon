import { Channel, invoke } from "@tauri-apps/api/core";
import { buildLocalCaptureStreamUrl } from "../config/appConfig";
import { t } from "../i18n";
import type { StreamConfig } from "../types/protocol";
import { H264DecoderStream, isWebCodecsH264Supported } from "./h264DecoderStream";
import { LOOPBACK_FMT_H264, parseH264LoopbackPacket } from "./h264Wire";

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const PACKET_HEADER_BYTES = 20;

interface CaptureEndpointInfo {
  port: number;
  token: string;
  codec?: string;
  hardware?: boolean;
}

type TrackGenCtor = new (opts: { kind: "video" | "audio" }) => MediaStreamTrack & {
  writable: WritableStream<unknown>;
};

export class NativeCaptureBridge {
  private stream: MediaStream | null = null;
  private nativeWriter: WritableStreamDefaultWriter<unknown> | null = null;
  private nativeAudioWriter: WritableStreamDefaultWriter<unknown> | null = null;
  private nativeCanvas: HTMLCanvasElement | null = null;
  private nativeCanvasCtx: CanvasRenderingContext2D | null = null;
  private frameSocket: WebSocket | null = null;
  private lastVideoTimestampUs = -1;
  private usingNativeCapture = false;
  private activeCodec: "h264" | "nv12" = "nv12";
  private onEncodedFrame: ((buf: ArrayBuffer) => void) | null = null;
  private onFallbackToNv12: (() => void) | null = null;
  private fallbackDecoder: H264DecoderStream | null = null;
  private targetWidth = 1920;
  private targetHeight = 1080;
  private targetFps = 30;

  private enqueueVideoFrame(frame: VideoFrame): void {
    if (!this.nativeWriter) {
      frame.close();
      return;
    }
    try {
      void this.nativeWriter
        .write(frame)
        .catch(() => {})
        .finally(() => {
          frame.close();
        });
    } catch {
      frame.close();
    }
  }

  private nextMonotonicTimestampUs(rawTimestampUs: number): number {
    const next =
      Number.isFinite(rawTimestampUs) && rawTimestampUs > this.lastVideoTimestampUs
        ? rawTimestampUs
        : this.lastVideoTimestampUs + 1;
    this.lastVideoTimestampUs = next;
    return next;
  }

  private closeFrameSocket(): void {
    const ws = this.frameSocket;
    if (!ws) return;
    this.frameSocket = null;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    } catch {
      // ignore
    }
  }

  private handleBinaryFrame(buffer: ArrayBuffer, frameDurationUs: number): void {
    if (buffer.byteLength <= PACKET_HEADER_BYTES) return;
    const view = new DataView(buffer);
    const width = view.getUint32(0, true);
    const height = view.getUint32(4, true);
    const fmt = view.getUint32(8, true);

    if (fmt === LOOPBACK_FMT_H264) {
      if (buffer.byteLength <= 24) return;
      this.onEncodedFrame?.(buffer);
      if (this.fallbackDecoder) {
        const pkt = parseH264LoopbackPacket(buffer);
        if (pkt) this.fallbackDecoder.pushFrame(pkt);
      }
      return;
    }

    if (this.activeCodec === "h264" && (fmt === 0 || fmt === 1 || fmt === 2) && this.stream) {
      this.activeCodec = "nv12";
      this.onEncodedFrame = null;
      this.releaseLocalFallbackVideo();
      const videoTrack = this.createNv12VideoTrack(width || this.targetWidth, height || this.targetHeight, this.targetFps);
      this.stream.addTrack(videoTrack);
      this.onFallbackToNv12?.();
    }

    const rawTsUs = Number(view.getBigUint64(12, true));
    const payload = new Uint8Array(buffer, PACKET_HEADER_BYTES);

    if (
      (fmt === 1 || fmt === 2) &&
      this.nativeWriter &&
      typeof VideoFrame !== "undefined" &&
      payload.byteLength === (width * height * 3) / 2
    ) {
      if (this.nativeWriter.desiredSize !== null && this.nativeWriter.desiredSize <= 0) {
        return;
      }
      const frame = new VideoFrame(payload, {
        format: fmt === 2 ? "NV12" : "I420",
        codedWidth: width,
        codedHeight: height,
        timestamp: this.nextMonotonicTimestampUs(rawTsUs),
        duration: frameDurationUs,
        colorSpace: {
          matrix: "smpte170m",
          fullRange: false,
        },
      });
      this.enqueueVideoFrame(frame);
      return;
    }

    if (fmt === 0 && payload.byteLength === width * height * 4) {
      if (this.nativeWriter && typeof VideoFrame !== "undefined") {
        if (this.nativeWriter.desiredSize !== null && this.nativeWriter.desiredSize <= 0) {
          return;
        }
        const frame = new VideoFrame(payload, {
          format: "RGBA",
          codedWidth: width,
          codedHeight: height,
          timestamp: this.nextMonotonicTimestampUs(rawTsUs),
          duration: frameDurationUs,
        });
        this.enqueueVideoFrame(frame);
        return;
      }
      if (this.nativeCanvas && this.nativeCanvasCtx) {
        if (
          this.nativeCanvas.width !== width ||
          this.nativeCanvas.height !== height
        ) {
          this.nativeCanvas.width = width;
          this.nativeCanvas.height = height;
        }
        const imgData = new ImageData(
          new Uint8ClampedArray(payload),
          width,
          height
        );
        this.nativeCanvasCtx.putImageData(imgData, 0, 0);
      }
    }
  }

  private async connectFrameSocket(
    endpoint: CaptureEndpointInfo,
    targetFps: number,
    onUnexpectedClose: () => void
  ): Promise<void> {
    const frameDurationUs = Math.round(1_000_000 / Math.max(10, Math.min(60, targetFps || 30)));
    const ws = new WebSocket(buildLocalCaptureStreamUrl(endpoint.port, endpoint.token));
    ws.binaryType = "arraybuffer";
    this.frameSocket = ws;
    this.lastVideoTimestampUs = -1;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      ws.onopen = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      ws.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error("Local capture WebSocket connection failed"));
          return;
        }
        if (this.frameSocket === ws) {
          this.closeFrameSocket();
          onUnexpectedClose();
        }
      };
      ws.onclose = () => {
        if (!settled) {
          settled = true;
          reject(new Error("Local capture WebSocket closed before open"));
          return;
        }
        if (this.frameSocket === ws) {
          this.closeFrameSocket();
          onUnexpectedClose();
        }
      };
      ws.onmessage = (event) => {
        if (this.frameSocket !== ws || !(event.data instanceof ArrayBuffer)) return;
        try {
          this.handleBinaryFrame(event.data, frameDurationUs);
        } catch {
          // Drop malformed frame without breaking socket stream
        }
      };
    });
  }

  getStream(): MediaStream | null {
    return this.stream;
  }

  getCodec(): "h264" | "nv12" {
    return this.activeCodec;
  }

  private createNv12VideoTrack(width: number, height: number, fps: number): MediaStreamTrack {
    const TrackGen = (
      window as unknown as { MediaStreamTrackGenerator?: TrackGenCtor }
    ).MediaStreamTrackGenerator;
    let videoTrack: MediaStreamTrack;
    if (TrackGen && typeof VideoFrame !== "undefined") {
      const generator = new TrackGen({ kind: "video" });
      this.nativeWriter = generator.writable.getWriter();
      videoTrack = generator;
    } else {
      const canvas = document.createElement("canvas");
      canvas.width = width || 1920;
      canvas.height = height || 1080;
      this.nativeCanvas = canvas;
      this.nativeCanvasCtx = canvas.getContext("2d");
      videoTrack = canvas.captureStream(fps).getVideoTracks()[0];
    }
    if ("contentHint" in videoTrack) {
      videoTrack.contentHint = "motion";
    }
    return videoTrack;
  }

  ensureLocalVideoTrack(): MediaStreamTrack | null {
    if (!this.stream) return null;
    const existing = this.stream.getVideoTracks()[0];
    if (existing && existing.readyState !== "ended") return existing;
    if (existing) this.stream.removeTrack(existing);
    if (this.activeCodec !== "h264" || !isWebCodecsH264Supported()) return null;
    this.fallbackDecoder = new H264DecoderStream({
      onNeedKeyframe: () => {
        void this.requestCaptureKeyframe();
      },
    });
    const track = this.fallbackDecoder.getTrack();
    this.stream.addTrack(track);
    void this.requestCaptureKeyframe();
    return track;
  }

  releaseLocalFallbackVideo(): void {
    const dec = this.fallbackDecoder;
    if (!dec) return;
    this.fallbackDecoder = null;
    const track = dec.getTrack();
    this.stream?.removeTrack(track);
    void dec.close();
  }

  async requestCaptureKeyframe(): Promise<void> {
    if (!isTauriEnv || !this.usingNativeCapture || this.activeCodec !== "h264") return;
    await invoke("request_capture_keyframe").catch(() => {});
  }

  async setCaptureBitrate(bps: number): Promise<void> {
    if (!isTauriEnv || !this.usingNativeCapture || this.activeCodec !== "h264" || bps <= 0) return;
    await invoke("set_capture_bitrate", { bitrateBps: Math.round(bps) }).catch(() => {});
  }

  async start(
    config: StreamConfig,
    onEnded: () => void,
    onError: (msg: string) => void,
    onEncodedFrame?: (buf: ArrayBuffer) => void,
    onFallbackToNv12?: () => void
  ): Promise<MediaStream | null> {
    await this.stop();
    this.targetWidth = config.width || 1920;
    this.targetHeight = config.height || 1080;
    this.targetFps = config.fps || 30;

    if (isTauriEnv) {
      this.usingNativeCapture = true;
      const createdTracks: MediaStreamTrack[] = [];
      try {
        const TrackGen = (
          window as unknown as { MediaStreamTrackGenerator?: TrackGenCtor }
        ).MediaStreamTrackGenerator;

        const preferH264 = isWebCodecsH264Supported();
        const endpoint = await invoke<CaptureEndpointInfo>("start_native_capture", {
          sourceId: config.sourceId,
          sourceKind: config.sourceKind,
          maxWidth: config.width,
          maxHeight: config.height,
          fps: config.fps,
          preferH264,
        });

        this.activeCodec = endpoint.codec === "h264" ? "h264" : "nv12";
        this.onEncodedFrame = this.activeCodec === "h264" ? (onEncodedFrame ?? null) : null;
        this.onFallbackToNv12 = this.activeCodec === "h264" ? (onFallbackToNv12 ?? null) : null;

        if (this.activeCodec === "nv12") {
          createdTracks.push(this.createNv12VideoTrack(this.targetWidth, this.targetHeight, this.targetFps));
        }

        if (config.shareAudio && TrackGen && typeof AudioData !== "undefined") {
          try {
            const audioGen = new TrackGen({ kind: "audio" });
            this.nativeAudioWriter = audioGen.writable.getWriter();
            createdTracks.push(audioGen);
          } catch {
            this.nativeAudioWriter = null;
          }
        }

        this.stream = new MediaStream(createdTracks);

        if (this.activeCodec === "h264" && config.bitrateMbps > 0) {
          void this.setCaptureBitrate(Math.round(config.bitrateMbps * 1_000_000));
        }

        await this.connectFrameSocket(endpoint, config.fps, () => {
          void this.stop();
          onEnded();
        });

        if (this.nativeAudioWriter && typeof AudioData !== "undefined") {
          const audioChannel = new Channel<ArrayBuffer>();
          let audioTs = 0;
          audioChannel.onmessage = (buffer) => {
            if (!this.nativeAudioWriter || buffer.byteLength < 8) return;
            const frames = Math.floor(buffer.byteLength / 8);
            try {
              const audioData = new AudioData({
                format: "f32",
                sampleRate: 48000,
                numberOfFrames: frames,
                numberOfChannels: 2,
                timestamp: audioTs,
                data: new Uint8Array(buffer, 0, frames * 8),
              });
              audioTs += Math.round((frames * 1_000_000) / 48000);
              void this.nativeAudioWriter
                .write(audioData)
                .catch(() => {})
                .finally(() => {
                  audioData.close();
                });
            } catch {
              // Drop malformed frame without killing the channel
            }
          };

          await invoke("start_native_audio_capture", {
            sourcePid: config.sourceKind === "window" ? config.sourcePid ?? null : null,
            onAudio: audioChannel,
          });
        }

        this.setPaused(true);
        return this.stream;
      } catch (err) {
        for (const t of createdTracks) {
          t.stop();
        }
        onError(
          t("errors.screenCaptureFailed", {
            reason: err instanceof Error ? err.message : t("errors.unknownError"),
          })
        );
        await this.stop();
        return null;
      }
    }

    try {
      this.usingNativeCapture = false;
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getDisplayMedia) {
        throw new Error("Display capture is unavailable in this environment");
      }
      const videoConstraints: MediaTrackConstraints = {
        frameRate: { ideal: config.fps, max: config.fps },
      };
      if (config.width > 0 && config.height > 0) {
        videoConstraints.width = { ideal: config.width, max: config.width };
        videoConstraints.height = { ideal: config.height, max: config.height };
      }
      const displayMedia = await navigator.mediaDevices.getDisplayMedia({
        video: videoConstraints,
        audio: config.shareAudio,
      });

      const videoTrack = displayMedia.getVideoTracks()[0];
      if (!videoTrack) {
        for (const t of displayMedia.getTracks()) t.stop();
        return null;
      }
      if ("contentHint" in videoTrack) {
        videoTrack.contentHint = "motion";
      }
      videoTrack.onended = () => {
        void this.stop();
        onEnded();
      };

      this.stream = displayMedia;
      this.setPaused(true);
      return this.stream;
    } catch (err) {
      const name = err instanceof DOMException || err instanceof Error ? err.name : "";
      if (name !== "AbortError" && name !== "NotAllowedError") {
        onError(
          t("errors.screenCaptureFailed", {
            reason: err instanceof Error ? err.message : t("errors.unknownError"),
          })
        );
      }
      return null;
    }
  }

  setPaused(paused: boolean): void {
    if (!this.stream) return;
    if (isTauriEnv && this.usingNativeCapture) {
      void invoke("set_capture_paused", { paused }).catch(() => {});
      void invoke("set_audio_capture_paused", { paused }).catch(() => {});
    }
    for (const track of this.stream.getVideoTracks()) {
      track.enabled = !paused;
    }
    for (const track of this.stream.getAudioTracks()) {
      track.enabled = !paused;
    }
  }

  async stop(): Promise<void> {
    this.closeFrameSocket();
    this.lastVideoTimestampUs = -1;
    this.usingNativeCapture = false;
    this.activeCodec = "nv12";
    this.onEncodedFrame = null;
    this.onFallbackToNv12 = null;
    this.releaseLocalFallbackVideo();
    if (isTauriEnv) {
      await invoke("stop_native_capture").catch(() => {});
      await invoke("stop_native_audio_capture").catch(() => {});
    }
    if (this.nativeWriter) {
      try {
        await this.nativeWriter.close();
      } catch {
        // ignore
      }
      this.nativeWriter = null;
    }
    if (this.nativeAudioWriter) {
      try {
        await this.nativeAudioWriter.close();
      } catch {
        // ignore
      }
      this.nativeAudioWriter = null;
    }
    this.nativeCanvas = null;
    this.nativeCanvasCtx = null;

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.stream = null;
    }
  }
}
