import { H264DecoderStream, isWebCodecsH264Supported } from "./h264DecoderStream";
import { chunkH264Frame, H264FrameReassembler, parseH264LoopbackPacket } from "./h264Wire";
import type { LiveStreamStats } from "./rtcStats";

export const H264_DATA_CHANNEL_LABEL = "kordon-h264";
export const DATA_CHANNEL_OPTIONS: RTCDataChannelInit = {
  ordered: true,
  maxRetransmits: 2,
};
const MAX_CHANNEL_BUFFERED_BYTES = 512 * 1024;
const CRITICAL_KEYFRAME_BUFFER_BYTES = 768 * 1024;
const CONGESTION_CLEAR_BUFFER_BYTES = 256 * 1024;
const CONGESTION_KEYFRAME_COOLDOWN_MS = 1500;
const CONGESTION_NOTIFY_THROTTLE_MS = 1500;
const CONGESTION_RECOVERY_MS = 4000;
const LEGACY_FALLBACK_TIMEOUT_MS = 1500;

export interface H264PeerChannelCallbacks {
  onDecodedTrack: (track: MediaStreamTrack) => void;
  onDecodedTrackClosed: () => void;
  onPeerReady: () => void;
  onPeerNeedKeyframe: () => void;
  onPeerUnsupported: () => void;
  onCongestion?: (congested: boolean) => void;
  nowMs?: () => number;
}

/** Manages the encrypted WebRTC DataChannel, frame reassembly, and WebCodecs decode for one peer. */
export class H264PeerChannel {
  private channel: RTCDataChannel | null = null;
  private peerReady = false;
  private peerUnsupported = false;
  private watching = false;
  private congestionDropped = false;
  private lastCongestionKeyframeAt = -Infinity;
  private isCongested = false;
  private lastCongestionNotifyAt = -Infinity;
  private cleanSinceAt: number | null = null;
  private readonly reassembler = new H264FrameReassembler();
  private decoder: H264DecoderStream | null = null;
  private readonly callbacks: H264PeerChannelCallbacks;
  private readonly nowMs: () => number;

  constructor(callbacks: H264PeerChannelCallbacks) {
    this.callbacks = callbacks;
    this.nowMs = callbacks.nowMs ?? (() => Date.now());
  }

  private triggerCongestionKeyframe(): void {
    const now = this.nowMs();
    if (now - this.lastCongestionKeyframeAt < CONGESTION_KEYFRAME_COOLDOWN_MS) {
      return;
    }
    this.lastCongestionKeyframeAt = now;
    this.callbacks.onPeerNeedKeyframe();
  }

  private notifyCongestionStart(now: number): void {
    this.cleanSinceAt = null;
    if (!this.isCongested && now - this.lastCongestionNotifyAt >= CONGESTION_NOTIFY_THROTTLE_MS) {
      this.isCongested = true;
      this.lastCongestionNotifyAt = now;
      this.callbacks.onCongestion?.(true);
    }
  }

  private noteCleanSend(now: number, bufferedAmount: number): void {
    if (!this.isCongested) return;
    if (bufferedAmount <= CONGESTION_CLEAR_BUFFER_BYTES) {
      if (this.cleanSinceAt === null) {
        this.cleanSinceAt = now;
      } else if (now - this.cleanSinceAt >= CONGESTION_RECOVERY_MS) {
        this.isCongested = false;
        this.cleanSinceAt = null;
        this.callbacks.onCongestion?.(false);
      }
    } else {
      this.cleanSinceAt = null;
    }
  }

  private resetCongestionState(): void {
    const wasCongested = this.isCongested;
    this.congestionDropped = false;
    this.lastCongestionKeyframeAt = -Infinity;
    this.isCongested = false;
    this.lastCongestionNotifyAt = -Infinity;
    this.cleanSinceAt = null;
    if (wasCongested) {
      this.callbacks.onCongestion?.(false);
    }
  }

  private sendControl(msg: "READY" | "KEYFRAME" | "UNSUPPORTED" | "RESET"): void {
    if (!this.channel || this.channel.readyState !== "open") return;
    try {
      this.channel.send(msg);
    } catch {
      // Ignore send failure on closing DataChannel
    }
  }

  sendReset(): void {
    this.sendControl("RESET");
  }

  private ensureDecoder(): H264DecoderStream | null {
    if (this.decoder) return this.decoder;
    if (!isWebCodecsH264Supported()) return null;
    const dec = new H264DecoderStream({
      onNeedKeyframe: () => this.sendControl("KEYFRAME"),
      onFatalError: () => {
        if (this.channel?.readyState === "open") this.sendControl("UNSUPPORTED");
      },
    });
    this.decoder = dec;
    this.callbacks.onDecodedTrack(dec.getTrack());
    return dec;
  }

  attachChannel(ch: RTCDataChannel): void {
    if (this.channel === ch) return;
    if (this.channel) {
      this.channel.onopen = null;
      this.channel.onmessage = null;
      this.channel.onclose = null;
      if (this.channel.readyState !== "closed") {
        try {
          this.channel.close();
        } catch {
          // ignore
        }
      }
    }
    this.channel = ch;
    this.peerReady = false;
    this.peerUnsupported = false;
    this.resetCongestionState();
    ch.binaryType = "arraybuffer";

    ch.onopen = () => {
      if (this.channel !== ch || !this.watching) return;
      if (isWebCodecsH264Supported()) {
        this.ensureDecoder();
        this.sendControl("READY");
      } else {
        this.sendControl("UNSUPPORTED");
      }
    };

    ch.onmessage = (event) => {
      if (this.channel !== ch) return;
      if (typeof event.data === "string") {
        if (event.data === "READY") {
          this.peerReady = true;
          this.peerUnsupported = false;
          this.callbacks.onPeerReady();
        } else if (event.data === "KEYFRAME") {
          this.peerReady = true;
          this.callbacks.onPeerNeedKeyframe();
        } else if (event.data === "UNSUPPORTED") {
          this.peerReady = false;
          this.peerUnsupported = true;
          this.callbacks.onPeerUnsupported();
        } else if (event.data === "RESET") {
          this.resetCongestionState();
          this.reassembler.reset();
          if (this.watching) {
            this.decoder?.resetForStreamChange();
          }
        }
        return;
      }

      if (!this.watching) return;
      if (!(event.data instanceof ArrayBuffer) && !ArrayBuffer.isView(event.data)) return;
      const dec = this.ensureDecoder();
      if (!dec) return;
      const buf =
        event.data instanceof ArrayBuffer
          ? event.data
          : new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
      const res = this.reassembler.pushChunk(buf);
      if (res.dropped) dec.notifyPacketLoss();
      if (res.frame) dec.pushFrame(res.frame);
    };

    ch.onclose = () => {
      if (this.channel !== ch) return;
      this.peerReady = false;
      this.channel = null;
    };
  }

  ensureCreated(pc: RTCPeerConnection): void {
    if (this.channel && this.channel.readyState !== "closed") return;
    if (typeof pc.createDataChannel !== "function") return;
    try {
      const ch = pc.createDataChannel(H264_DATA_CHANNEL_LABEL, DATA_CHANNEL_OPTIONS);
      this.attachChannel(ch);
    } catch {
      // Ignore if PeerConnection is closed
    }
  }

  setWatching(watching: boolean): MediaStreamTrack | null {
    this.watching = watching;
    if (watching) {
      if (!isWebCodecsH264Supported()) {
        if (this.channel?.readyState === "open") this.sendControl("UNSUPPORTED");
        return null;
      }
      const dec = this.ensureDecoder();
      if (this.channel?.readyState === "open") {
        this.sendControl("READY");
      }
      return dec?.getTrack() ?? null;
    }

    this.reassembler.reset();
    const dec = this.decoder;
    if (dec) {
      this.decoder = null;
      void dec.close();
      this.callbacks.onDecodedTrackClosed();
    }
    return null;
  }

  sendChunks(chunks: Uint8Array[], isKeyframe: boolean): boolean {
    if (!this.channel || this.channel.readyState !== "open" || !this.peerReady) {
      return false;
    }
    const now = this.nowMs();
    const bufferedAmount = this.channel.bufferedAmount;
    if (isKeyframe && bufferedAmount > CRITICAL_KEYFRAME_BUFFER_BYTES) {
      this.congestionDropped = true;
      this.notifyCongestionStart(now);
      return true;
    }
    if (!isKeyframe && (this.congestionDropped || bufferedAmount > MAX_CHANNEL_BUFFERED_BYTES)) {
      this.congestionDropped = true;
      this.notifyCongestionStart(now);
      this.triggerCongestionKeyframe();
      return true;
    }
    if (isKeyframe) {
      this.congestionDropped = false;
    }
    try {
      for (const chunk of chunks) {
        this.channel.send(chunk as Uint8Array<ArrayBuffer>);
      }
      this.noteCleanSend(now, this.channel.bufferedAmount);
      return true;
    } catch {
      return false;
    }
  }

  isReadyForH264(): boolean {
    return this.peerReady && this.channel?.readyState === "open";
  }

  isUnsupported(): boolean {
    return this.peerUnsupported;
  }

  getDecoderTrack(): MediaStreamTrack | null {
    return this.decoder?.getTrack() ?? null;
  }

  getDecoderStats(): LiveStreamStats | null {
    return this.decoder?.getStats() ?? null;
  }

  close(): void {
    this.watching = false;
    this.peerReady = false;
    this.peerUnsupported = false;
    this.resetCongestionState();
    this.reassembler.reset();
    const dec = this.decoder;
    this.decoder = null;
    if (dec) void dec.close();
    const ch = this.channel;
    this.channel = null;
    if (ch) {
      ch.onopen = null;
      ch.onmessage = null;
      ch.onclose = null;
      if (ch.readyState !== "closed") {
        try {
          ch.close();
        } catch {
          // ignore
        }
      }
    }
  }
}

export interface H264PublishTarget {
  pc: RTCPeerConnection;
  screenVideoSender: RTCRtpSender | null;
  h264: H264PeerChannel;
}

export interface H264PublishHost {
  getSession: (peerId: string) => H264PublishTarget | undefined;
  isActiveViewer: (peerId: string) => boolean;
  activeViewerIds: () => Iterable<string>;
  getCaptureCodec: () => "h264" | "nv12";
  getCaptureStream: () => MediaStream | null;
  ensureLocalVideoTrack: () => MediaStreamTrack | null;
  releaseLocalFallbackVideo: () => void;
  requestCaptureKeyframe: () => Promise<void>;
  attachLegacySenders: (session: H264PublishTarget, stream: MediaStream) => Promise<void>;
  detachVideoSender: (session: H264PublishTarget) => void;
  nowMs?: () => number;
}

/** Coordinates H.264 DataChannel fan-out and legacy <0.15.0 WebRTC video fallback. */
export class H264PublishCoordinator {
  private frameSeq = 0;
  private legacyViewers = new Set<string>();
  private fallbackTimers = new Map<string, number>();
  private readonly host: H264PublishHost;
  private readonly nowMs: () => number;
  private encodedFrames = 0;
  private bytesEncoded = 0;
  private lastWidth = 0;
  private lastHeight = 0;
  private lastStatsAt = 0;
  private lastStatsFrames = 0;
  private lastStatsBytes = 0;

  constructor(host: H264PublishHost) {
    this.host = host;
    this.nowMs = host.nowMs ?? (() => Date.now());
  }

  private clearTimer(peerId: string): void {
    const t = this.fallbackTimers.get(peerId);
    if (t !== undefined) {
      window.clearTimeout(t);
      this.fallbackTimers.delete(peerId);
    }
  }

  async attachViewer(peerId: string): Promise<void> {
    const session = this.host.getSession(peerId);
    const stream = this.host.getCaptureStream();
    if (!session || !stream) return;

    if (this.host.getCaptureCodec() !== "h264") {
      await this.host.attachLegacySenders(session, stream);
      return;
    }

    // Attach screen audio track immediately if present (video goes via DataChannel).
    await this.host.attachLegacySenders(session, stream);

    if (session.h264.isReadyForH264()) {
      this.clearTimer(peerId);
      this.legacyViewers.delete(peerId);
      this.host.detachVideoSender(session);
      await this.host.requestCaptureKeyframe();
      return;
    }

    if (session.h264.isUnsupported()) {
      await this.activateLegacyFallback(peerId);
      return;
    }

    session.h264.ensureCreated(session.pc);
    if (!this.fallbackTimers.has(peerId)) {
      const timer = window.setTimeout(() => {
        this.fallbackTimers.delete(peerId);
        if (this.host.isActiveViewer(peerId) && !session.h264.isReadyForH264()) {
          void this.activateLegacyFallback(peerId);
        }
      }, LEGACY_FALLBACK_TIMEOUT_MS);
      this.fallbackTimers.set(peerId, timer);
    }
  }

  async activateLegacyFallback(peerId: string): Promise<void> {
    this.clearTimer(peerId);
    if (!this.host.isActiveViewer(peerId) || this.host.getCaptureCodec() !== "h264") return;
    const session = this.host.getSession(peerId);
    if (!session || session.h264.isReadyForH264()) return;
    this.legacyViewers.add(peerId);
    this.host.ensureLocalVideoTrack();
    const stream = this.host.getCaptureStream();
    if (stream) await this.host.attachLegacySenders(session, stream);
  }

  onViewerReady(peerId: string): void {
    this.clearTimer(peerId);
    if (this.legacyViewers.delete(peerId)) {
      const session = this.host.getSession(peerId);
      if (session) this.host.detachVideoSender(session);
      if (this.legacyViewers.size === 0) {
        this.host.releaseLocalFallbackVideo();
      }
    }
    if (this.host.isActiveViewer(peerId) && this.host.getCaptureCodec() === "h264") {
      void this.host.requestCaptureKeyframe();
    }
  }

  onViewerUnsupported(peerId: string): void {
    void this.activateLegacyFallback(peerId);
  }

  onViewerKeyframeRequest(peerId: string): void {
    if (this.host.isActiveViewer(peerId) && this.host.getCaptureCodec() === "h264") {
      void this.host.requestCaptureKeyframe();
    }
  }

  removeViewer(peerId: string): void {
    this.clearTimer(peerId);
    if (this.legacyViewers.delete(peerId) && this.legacyViewers.size === 0) {
      this.host.releaseLocalFallbackVideo();
    }
  }

  hasLegacyViewers(): boolean {
    return this.legacyViewers.size > 0;
  }

  getStats(): LiveStreamStats | null {
    if (this.host.getCaptureCodec() !== "h264") return null;
    if (this.encodedFrames === 0 && this.lastWidth === 0) return null;

    const now = this.nowMs();
    let fps: number | null = null;
    let kbps: number | null = null;
    if (this.lastStatsAt > 0 && now - this.lastStatsAt >= 250) {
      const dtMs = now - this.lastStatsAt;
      if (this.encodedFrames >= this.lastStatsFrames) {
        fps = Math.round(((this.encodedFrames - this.lastStatsFrames) * 1000) / dtMs);
      }
      if (this.bytesEncoded >= this.lastStatsBytes) {
        kbps = Math.round(((this.bytesEncoded - this.lastStatsBytes) * 8) / dtMs);
      }
    }
    this.lastStatsAt = now;
    this.lastStatsFrames = this.encodedFrames;
    this.lastStatsBytes = this.bytesEncoded;

    return {
      fps,
      width: this.lastWidth > 0 ? this.lastWidth : null,
      height: this.lastHeight > 0 ? this.lastHeight : null,
      kbps,
      encoder: "GPU",
    };
  }

  reset(): void {
    for (const peerId of this.host.activeViewerIds()) {
      const s = this.host.getSession(peerId);
      s?.h264.sendReset();
    }
    for (const timer of this.fallbackTimers.values()) {
      window.clearTimeout(timer);
    }
    this.fallbackTimers.clear();
    this.legacyViewers.clear();
    this.encodedFrames = 0;
    this.bytesEncoded = 0;
    this.lastWidth = 0;
    this.lastHeight = 0;
    this.lastStatsAt = 0;
    this.lastStatsFrames = 0;
    this.lastStatsBytes = 0;
  }

  broadcastEncodedFrame(buf: ArrayBuffer): void {
    const pkt = parseH264LoopbackPacket(buf);
    if (!pkt) return;
    if (this.lastStatsAt === 0) {
      this.lastStatsAt = this.nowMs();
    }
    this.encodedFrames += 1;
    this.bytesEncoded += pkt.payload.byteLength;
    this.lastWidth = pkt.width;
    this.lastHeight = pkt.height;
    const readySessions: H264PublishTarget[] = [];
    for (const peerId of this.host.activeViewerIds()) {
      const s = this.host.getSession(peerId);
      if (s && s.h264.isReadyForH264()) {
        readySessions.push(s);
      }
    }
    if (readySessions.length === 0) return;
    this.frameSeq = (this.frameSeq + 1) >>> 0;
    const chunks = chunkH264Frame(pkt, this.frameSeq);
    for (const s of readySessions) {
      s.h264.sendChunks(chunks, pkt.isKeyframe);
    }
  }
}
