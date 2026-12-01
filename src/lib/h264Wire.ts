export const LOOPBACK_HEADER_BYTES = 24;
export const LOOPBACK_FMT_H264 = 3;
export const H264_FLAG_KEYFRAME = 1;
export const CHUNK_HEADER_BYTES = 12;
export const CHUNK_META_BYTES = 16;
export const DEFAULT_MAX_CHUNK_PAYLOAD = 16000;
const MAX_PENDING_FRAMES = 4;

export interface H264LoopbackPacket {
  width: number;
  height: number;
  timestampUs: number;
  isKeyframe: boolean;
  payload: Uint8Array;
}

export interface ReassembledH264Frame {
  frameId: number;
  width: number;
  height: number;
  timestampUs: number;
  isKeyframe: boolean;
  payload: Uint8Array;
}

export interface ReassembleResult {
  frame: ReassembledH264Frame | null;
  dropped: boolean;
}

interface PendingFrame {
  frameId: number;
  chunkCount: number;
  isKeyframe: boolean;
  width: number;
  height: number;
  timestampUs: number;
  receivedCount: number;
  totalPayloadBytes: number;
  chunks: Array<Uint8Array | null>;
}

/** Parses a 24-byte LE loopback WebSocket packet emitted by the native H.264 pipeline. */
export function parseH264LoopbackPacket(buf: ArrayBuffer): H264LoopbackPacket | null {
  if (buf.byteLength <= LOOPBACK_HEADER_BYTES) return null;
  const view = new DataView(buf);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  const fmt = view.getUint32(8, true);
  const timestampUs = Number(view.getBigUint64(12, true));
  const flags = view.getUint32(20, true);
  if (fmt !== LOOPBACK_FMT_H264 || width === 0 || height === 0) return null;
  return {
    width,
    height,
    timestampUs,
    isKeyframe: (flags & H264_FLAG_KEYFRAME) !== 0,
    payload: new Uint8Array(buf, LOOPBACK_HEADER_BYTES),
  };
}

/** Splits an encoded H.264 access unit into DataChannel chunks with a 12-byte header. */
export function chunkH264Frame(
  pkt: H264LoopbackPacket,
  frameId: number,
  maxChunkPayload = DEFAULT_MAX_CHUNK_PAYLOAD
): Uint8Array[] {
  const payloadLen = pkt.payload.byteLength;
  if (payloadLen === 0 || maxChunkPayload <= 0) return [];
  const chunkCount = Math.ceil(payloadLen / maxChunkPayload);
  if (chunkCount > 0xffff) {
    throw new RangeError(`Frame too large to chunk: ${chunkCount} chunks`);
  }

  const flags = pkt.isKeyframe ? H264_FLAG_KEYFRAME : 0;
  const normalizedId = frameId >>> 0;
  const tsBig = BigInt(Math.max(0, Math.trunc(pkt.timestampUs)));
  const out: Uint8Array[] = new Array(chunkCount);

  for (let idx = 0; idx < chunkCount; idx += 1) {
    const start = idx * maxChunkPayload;
    const end = Math.min(payloadLen, start + maxChunkPayload);
    const slice = pkt.payload.subarray(start, end);
    const hdrSize = idx === 0 ? CHUNK_HEADER_BYTES + CHUNK_META_BYTES : CHUNK_HEADER_BYTES;
    const chunk = new Uint8Array(hdrSize + slice.byteLength);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, normalizedId, true);
    view.setUint16(4, idx, true);
    view.setUint16(6, chunkCount, true);
    view.setUint32(8, flags, true);
    if (idx === 0) {
      view.setUint32(12, pkt.width >>> 0, true);
      view.setUint32(16, pkt.height >>> 0, true);
      view.setBigUint64(20, tsBig, true);
    }
    chunk.set(slice, hdrSize);
    out[idx] = chunk;
  }
  return out;
}

function isOlderFrameId(candidate: number, reference: number): boolean {
  const diff = (reference - candidate) >>> 0;
  return diff > 0 && diff < 0x80000000;
}

/** Bounded reassembler that evicts incomplete or stale frames without leaking memory. */
export class H264FrameReassembler {
  private pending = new Map<number, PendingFrame>();
  private lastCompletedId: number | null = null;

  pendingCount(): number {
    return this.pending.size;
  }

  reset(): void {
    this.pending.clear();
    this.lastCompletedId = null;
  }

  private dropOlderThan(targetFrameId: number): boolean {
    let dropped = false;
    for (const id of Array.from(this.pending.keys())) {
      if (isOlderFrameId(id, targetFrameId)) {
        this.pending.delete(id);
        dropped = true;
      }
    }
    return dropped;
  }

  pushChunk(raw: ArrayBuffer | Uint8Array): ReassembleResult {
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    if (bytes.byteLength < CHUNK_HEADER_BYTES) return { frame: null, dropped: false };

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const frameId = view.getUint32(0, true);
    const chunkIdx = view.getUint16(4, true);
    const chunkCount = view.getUint16(6, true);
    const flags = view.getUint32(8, true);
    const isKeyframe = (flags & H264_FLAG_KEYFRAME) !== 0;

    if (chunkCount === 0 || chunkIdx >= chunkCount) {
      return { frame: null, dropped: false };
    }
    if (this.lastCompletedId !== null && (frameId === this.lastCompletedId || isOlderFrameId(frameId, this.lastCompletedId))) {
      return { frame: null, dropped: false };
    }

    const hdrSize = chunkIdx === 0 ? CHUNK_HEADER_BYTES + CHUNK_META_BYTES : CHUNK_HEADER_BYTES;
    if (bytes.byteLength <= hdrSize) return { frame: null, dropped: false };

    let dropped = false;
    if (isKeyframe) {
      if (this.dropOlderThan(frameId)) dropped = true;
    }

    let entry = this.pending.get(frameId);
    if (entry && (entry.chunkCount !== chunkCount || entry.isKeyframe !== isKeyframe)) {
      this.pending.delete(frameId);
      entry = undefined;
    }

    if (!entry) {
      entry = {
        frameId,
        chunkCount,
        isKeyframe,
        width: 0,
        height: 0,
        timestampUs: 0,
        receivedCount: 0,
        totalPayloadBytes: 0,
        chunks: new Array<Uint8Array | null>(chunkCount).fill(null),
      };
      this.pending.set(frameId, entry);
      while (this.pending.size > MAX_PENDING_FRAMES) {
        const oldestKey = this.pending.keys().next().value;
        if (oldestKey === undefined) break;
        this.pending.delete(oldestKey);
        dropped = true;
      }
    }

    if (chunkIdx === 0) {
      entry.width = view.getUint32(12, true);
      entry.height = view.getUint32(16, true);
      entry.timestampUs = Number(view.getBigUint64(20, true));
    }

    if (entry.chunks[chunkIdx] === null) {
      const slice = bytes.slice(hdrSize);
      entry.chunks[chunkIdx] = slice;
      entry.receivedCount += 1;
      entry.totalPayloadBytes += slice.byteLength;
    }

    if (entry.receivedCount < entry.chunkCount) {
      return { frame: null, dropped };
    }

    this.pending.delete(frameId);
    if (this.dropOlderThan(frameId)) dropped = true;
    this.lastCompletedId = frameId;

    if (entry.width === 0 || entry.height === 0) {
      return { frame: null, dropped: true };
    }

    const payload = new Uint8Array(entry.totalPayloadBytes);
    let offset = 0;
    for (const part of entry.chunks) {
      if (!part) return { frame: null, dropped: true };
      payload.set(part, offset);
      offset += part.byteLength;
    }

    return {
      frame: {
        frameId,
        width: entry.width,
        height: entry.height,
        timestampUs: entry.timestampUs,
        isKeyframe: entry.isKeyframe,
        payload,
      },
      dropped,
    };
  }
}
