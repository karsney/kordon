import { Channel, invoke } from "@tauri-apps/api/core";
import { t } from "../i18n";
import type { StreamConfig } from "../types/protocol";

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export class NativeCaptureBridge {
  private stream: MediaStream | null = null;
  private nativeWriter: WritableStreamDefaultWriter<unknown> | null = null;
  private nativeAudioWriter: WritableStreamDefaultWriter<unknown> | null = null;
  private nativeCanvas: HTMLCanvasElement | null = null;
  private nativeCanvasCtx: CanvasRenderingContext2D | null = null;
  private writingFrame = false;

  getStream(): MediaStream | null {
    return this.stream;
  }

  async start(
    config: StreamConfig,
    onEnded: () => void,
    onError: (msg: string) => void
  ): Promise<MediaStream | null> {
    await this.stop();

    if (isTauriEnv) {
      const createdTracks: MediaStreamTrack[] = [];
      try {
        type TrackGenCtor = new (opts: {
          kind: "video" | "audio";
        }) => MediaStreamTrack & {
          writable: WritableStream<unknown>;
        };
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
          canvas.width = config.width || 1920;
          canvas.height = config.height || 1080;
          this.nativeCanvas = canvas;
          this.nativeCanvasCtx = canvas.getContext("2d");
          const canvasStream = canvas.captureStream(config.fps);
          videoTrack = canvasStream.getVideoTracks()[0];
        }

        if ("contentHint" in videoTrack) {
          // Avoid "motion" (aggressive downscaling) and "detail" on 60 FPS (15 FPS cap)
          videoTrack.contentHint = config.fps >= 60 ? "" : "detail";
        }
        createdTracks.push(videoTrack);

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
        const channel = new Channel<ArrayBuffer>();

        channel.onmessage = (buffer) => {
          try {
            if (buffer.byteLength <= 12) return;
            const view = new DataView(buffer);
            const width = view.getUint32(0, true);
            const height = view.getUint32(4, true);
            const fmt = view.getUint32(8, true);
            const payload = new Uint8Array(buffer, 12);

            if (
              fmt === 1 &&
              this.nativeWriter &&
              typeof VideoFrame !== "undefined" &&
              payload.byteLength === (width * height * 3) / 2
            ) {
              if (this.writingFrame) {
                void invoke("ack_capture_frame").catch(() => {});
                return;
              }
              this.writingFrame = true;
              const frame = new VideoFrame(payload, {
                format: "I420",
                codedWidth: width,
                codedHeight: height,
                timestamp: Math.round(performance.now() * 1000),
                colorSpace: {
                  matrix: "smpte170m",
                  fullRange: false,
                },
              });
              void this.nativeWriter
                .write(frame)
                .catch(() => {})
                .finally(() => {
                  frame.close();
                  this.writingFrame = false;
                  void invoke("ack_capture_frame").catch(() => {});
                });
              return;
            }

            if (fmt === 0 && payload.byteLength === width * height * 4) {
              if (this.nativeWriter && typeof VideoFrame !== "undefined") {
                if (this.writingFrame) {
                  void invoke("ack_capture_frame").catch(() => {});
                  return;
                }
                this.writingFrame = true;
                const frame = new VideoFrame(payload, {
                  format: "RGBA",
                  codedWidth: width,
                  codedHeight: height,
                  timestamp: Math.round(performance.now() * 1000),
                });
                void this.nativeWriter
                  .write(frame)
                  .catch(() => {})
                  .finally(() => {
                    frame.close();
                    this.writingFrame = false;
                    void invoke("ack_capture_frame").catch(() => {});
                  });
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
          } catch {
            // Drop malformed frame without breaking capture channel
          }
          void invoke("ack_capture_frame").catch(() => {});
        };

        await invoke("start_native_capture", {
          sourceId: config.sourceId,
          sourceKind: config.sourceKind,
          maxWidth: config.width,
          maxHeight: config.height,
          fps: config.fps,
          onFrame: channel,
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
      const displayMedia = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: config.width, max: config.width },
          height: { ideal: config.height, max: config.height },
          frameRate: { ideal: config.fps, max: config.fps },
        },
        audio: config.shareAudio,
      });

      const videoTrack = displayMedia.getVideoTracks()[0];
      if (!videoTrack) {
        for (const t of displayMedia.getTracks()) t.stop();
        return null;
      }
      videoTrack.onended = () => {
        void this.stop();
        onEnded();
      };

      this.stream = displayMedia;
      this.setPaused(true);
      return this.stream;
    } catch {
      return null;
    }
  }

  setPaused(paused: boolean): void {
    if (!this.stream) return;
    if (isTauriEnv) {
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
    this.writingFrame = false;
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
