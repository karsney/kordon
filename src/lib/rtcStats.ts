import type { PeerSession } from "./rtcPeerSession";

export interface LiveStreamStats {
  fps: number | null;
  width: number | null;
  height: number | null;
  kbps: number | null;
  encoder?: "GPU" | "CPU";
  limitation?: "cpu" | "bandwidth" | "other";
}

export type VideoStreamStats = LiveStreamStats;

export interface StreamStatsSnapshot {
  local: LiveStreamStats | null;
  remote: Record<string, LiveStreamStats>;
}

interface PrevSample {
  tsMs: number;
  bytes: number;
  frames: number | null;
}

const STATS_INTERVAL_MS = 2000;
const GPU_IMPL_RE = /externalencoder|mediafoundation|nvenc|amf|qsv|v4l2|videotoolbox|d3d11|dxva/i;
const CPU_IMPL_RE = /libvpx|libaom|openh264|ffmpeg|software/i;

function classifyImplementation(impl: unknown): "GPU" | "CPU" | undefined {
  if (typeof impl !== "string" || !impl) return undefined;
  if (GPU_IMPL_RE.test(impl)) return "GPU";
  if (CPU_IMPL_RE.test(impl)) return "CPU";
  return undefined;
}

function readLimitation(raw: unknown): "cpu" | "bandwidth" | "other" | undefined {
  if (raw === "cpu" || raw === "bandwidth" || raw === "other") return raw;
  return undefined;
}

function readVideoStats(
  reports: RTCStatsReport,
  type: "outbound-rtp" | "inbound-rtp",
  prevMap: Map<string, PrevSample>,
  key: string
): LiveStreamStats | null {
  const byteField = type === "outbound-rtp" ? "bytesSent" : "bytesReceived";
  let picked: Record<string, unknown> | null = null;
  reports.forEach((raw) => {
    const r = raw as unknown as Record<string, unknown>;
    if (r.type !== type || (r.kind !== "video" && r.mediaType !== "video")) return;
    if (typeof r[byteField] !== "number") return;
    if (!picked || (r[byteField] as number) > Number(picked[byteField] ?? 0)) {
      picked = r;
    }
  });
  if (!picked) return null;

  const r = picked as Record<string, unknown>;
  const tsMs = typeof r.timestamp === "number" ? r.timestamp : 0;
  const bytes = Number(r[byteField]);
  const framesRaw =
    type === "outbound-rtp"
      ? (typeof r.framesEncoded === "number" ? r.framesEncoded : r.framesSent)
      : (typeof r.framesDecoded === "number" ? r.framesDecoded : r.framesReceived);
  const frames = typeof framesRaw === "number" ? framesRaw : null;
  const width = typeof r.frameWidth === "number" && r.frameWidth > 0 ? Math.round(r.frameWidth) : null;
  const height = typeof r.frameHeight === "number" && r.frameHeight > 0 ? Math.round(r.frameHeight) : null;
  const reportedFps = typeof r.framesPerSecond === "number" && r.framesPerSecond > 0 ? Math.round(r.framesPerSecond) : null;
  const implField = type === "outbound-rtp" ? "encoderImplementation" : "decoderImplementation";
  const encoder = classifyImplementation(r[implField]);
  const limitation = type === "outbound-rtp" ? readLimitation(r.qualityLimitationReason) : undefined;

  const prev = prevMap.get(key);
  prevMap.set(key, { tsMs, bytes, frames });

  let kbps: number | null = null;
  let fps: number | null = reportedFps;
  if (prev && tsMs - prev.tsMs >= 250) {
    const dtMs = tsMs - prev.tsMs;
    if (bytes >= prev.bytes) kbps = Math.round(((bytes - prev.bytes) * 8) / dtMs);
    if (frames !== null && prev.frames !== null && frames >= prev.frames) {
      fps = Math.round(((frames - prev.frames) * 1000) / dtMs);
    }
  }
  if (!width && !height && fps === null && kbps === null) return null;
  return {
    fps,
    width,
    height,
    kbps,
    ...(encoder ? { encoder } : {}),
    ...(limitation ? { limitation } : {}),
  };
}

/** Periodically reads outbound/inbound video FPS, resolution, and bitrate from RTCPeerConnection stats. */
export class StreamStatsTracker {
  private prev = new Map<string, PrevSample>();
  private lastPollAt = 0;

  reset(): void {
    this.prev.clear();
    this.lastPollAt = 0;
  }

  async poll(
    peers: Map<string, PeerSession>,
    activeViewers: Set<string>,
    watchedPeers: Set<string>,
    hasLocalStream: boolean,
    getLocalH264Stats?: () => LiveStreamStats | null
  ): Promise<StreamStatsSnapshot | null> {
    const now = Date.now();
    if (now - this.lastPollAt < STATS_INTERVAL_MS - 150) return null;
    this.lastPollAt = now;
    if (!hasLocalStream && watchedPeers.size === 0) {
      this.prev.clear();
      return { local: null, remote: {} };
    }

    let local: LiveStreamStats | null = hasLocalStream ? (getLocalH264Stats?.() ?? null) : null;
    const remote: Record<string, LiveStreamStats> = {};

    for (const [peerId, session] of peers) {
      const wantOut = hasLocalStream && activeViewers.has(peerId);
      const wantIn = watchedPeers.has(peerId) && Boolean(session.remoteVideoStream);
      if (!wantOut && !wantIn) continue;
      if (wantIn) {
        const h264Stats = session.h264.getDecoderStats();
        if (h264Stats) remote[peerId] = h264Stats;
      }
      if ((wantOut && !local) || (wantIn && !remote[peerId])) {
        try {
          const reports = await session.pc.getStats();
          if (wantOut && !local) {
            local = readVideoStats(reports, "outbound-rtp", this.prev, `out:${peerId}`);
          }
          if (wantIn && !remote[peerId]) {
            const inStats = readVideoStats(reports, "inbound-rtp", this.prev, `in:${peerId}`);
            if (inStats) remote[peerId] = inStats;
          }
        } catch {
          // Ignore stats error on closing connections
        }
      }
    }
    return { local, remote };
  }
}
