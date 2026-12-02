import { APP_CONFIG } from "../config/appConfig";
import type { StreamConfig } from "../types/protocol";
import { applySenderBitrate, applyVoiceSenderPriority } from "./rtcNegotiation";

export type CongestionTier = "good" | "degraded" | "poor";

export interface PeerNetworkHealth {
  rttMs: number | null;
  lossRatio: number;
  tier: CongestionTier;
}

export interface AdaptivePeerTarget {
  pc: RTCPeerConnection;
  voiceSender: RTCRtpSender | null;
  screenVideoSender: RTCRtpSender | null;
}

interface HysteresisEntry {
  tier: CongestionTier;
  cleanStreak: number;
}

function voiceBitrateForTier(tier: CongestionTier): number {
  if (tier === "poor") return 24_000;
  if (tier === "degraded") return 36_000;
  return APP_CONFIG.audio.opusMaxBitrateBps;
}

function scaledStreamConfig(config: StreamConfig, tier: CongestionTier): StreamConfig {
  if (tier === "good") return config;
  if (tier === "degraded") {
    return {
      ...config,
      bitrateMbps: Math.max(1.5, +(config.bitrateMbps * 0.55).toFixed(2)),
    };
  }
  return {
    ...config,
    bitrateMbps: Math.max(1.0, +(config.bitrateMbps * 0.3).toFixed(2)),
    fps: Math.min(config.fps, 30) as 30 | 60,
  };
}

function rawTierFor(rttMs: number | null, lossRatio: number): CongestionTier {
  if ((rttMs !== null && rttMs >= 170) || lossRatio >= 0.06) return "poor";
  if ((rttMs !== null && rttMs >= 90) || lossRatio >= 0.02) return "degraded";
  return "good";
}

function tierSeverity(tier: CongestionTier): number {
  return tier === "poor" ? 2 : tier === "degraded" ? 1 : 0;
}

function effectiveVideoBitrateBps(
  screenConfig: StreamConfig,
  worstTier: CongestionTier,
  dcScale: number
): number {
  const tierBps = Math.round(scaledStreamConfig(screenConfig, worstTier).bitrateMbps * 1_000_000);
  if (dcScale >= 1) return tierBps;
  const minBps = APP_CONFIG.stream.minBitrateMbps * 1_000_000;
  const dcBps = Math.max(minBps, Math.round(screenConfig.bitrateMbps * dcScale * 1_000_000));
  return Math.min(tierBps, dcBps);
}

/**
 * Automatically throttles stream bitrate/FPS and lowers Opus voice bitrate when a peer's
 * RTT or packet loss spikes, and smoothly restores full quality once 3 clean checks pass.
 */
export class AdaptiveCongestionController {
  private states = new Map<string, HysteresisEntry>();
  private dcCongestedPeers = new Set<string>();
  private worstTier: CongestionTier = "good";
  private dcScale = 1.0;
  private lastNotifiedBitrateBps: number | null = null;

  removePeer(peerId: string): void {
    this.states.delete(peerId);
    this.dcCongestedPeers.delete(peerId);
    if (this.dcCongestedPeers.size === 0 && this.dcScale < 0.85) {
      this.dcScale = 0.85;
    }
  }

  reset(): void {
    this.states.clear();
    this.dcCongestedPeers.clear();
    this.worstTier = "good";
    this.dcScale = 1.0;
    this.lastNotifiedBitrateBps = null;
  }

  setDataChannelCongestion(
    peerId: string,
    congested: boolean,
    screenConfig: StreamConfig | null,
    onVideoBitrateBps?: (bps: number) => void
  ): void {
    if (congested) {
      this.dcCongestedPeers.add(peerId);
      this.dcScale = 0.7;
    } else {
      if (!this.dcCongestedPeers.delete(peerId)) return;
      if (this.dcCongestedPeers.size === 0) {
        this.dcScale = 0.85;
      }
    }
    if (!onVideoBitrateBps || !screenConfig) return;
    const bps = effectiveVideoBitrateBps(screenConfig, this.worstTier, this.dcScale);
    if (bps !== this.lastNotifiedBitrateBps) {
      this.lastNotifiedBitrateBps = bps;
      onVideoBitrateBps(bps);
    }
  }

  private async inspectPeer(pc: RTCPeerConnection): Promise<{
    rttMs: number | null;
    lossRatio: number;
  }> {
    let rttMs: number | null = null;
    let lossRatio = 0;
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
          rttMs = rttMs === null ? ms : Math.min(rttMs, ms);
        } else if (
          report.type === "remote-inbound-rtp" &&
          typeof report.fractionLost === "number"
        ) {
          lossRatio = Math.max(lossRatio, Math.max(0, report.fractionLost));
        }
      });
    } catch {
      // Ignore stats error on closing connections
    }
    return { rttMs, lossRatio };
  }

  async evaluateAll(
    peers: Map<string, AdaptivePeerTarget>,
    screenConfig: StreamConfig | null,
    onVideoBitrateBps?: (bps: number) => void
  ): Promise<number | null> {
    let bestRttMs: number | null = null;
    let worstTier: CongestionTier = "good";

    for (const [peerId, session] of peers) {
      const { rttMs, lossRatio } = await this.inspectPeer(session.pc);
      if (rttMs !== null) {
        bestRttMs = bestRttMs === null ? rttMs : Math.min(bestRttMs, rttMs);
      }

      const raw = rawTierFor(rttMs, lossRatio);
      const prev = this.states.get(peerId) ?? { tier: "good", cleanStreak: 0 };
      let nextTier = prev.tier;
      let cleanStreak = prev.cleanStreak;

      if (tierSeverity(raw) > tierSeverity(prev.tier)) {
        nextTier = raw;
        cleanStreak = 0;
      } else if (tierSeverity(raw) < tierSeverity(prev.tier)) {
        cleanStreak += 1;
        if (cleanStreak >= 3) {
          nextTier = raw;
          cleanStreak = 0;
        }
      } else {
        cleanStreak = 0;
      }

      this.states.set(peerId, { tier: nextTier, cleanStreak });
      if (tierSeverity(nextTier) > tierSeverity(worstTier)) {
        worstTier = nextTier;
      }

      if (nextTier !== prev.tier) {
        if (session.voiceSender) {
          await applyVoiceSenderPriority(session.voiceSender, voiceBitrateForTier(nextTier));
        }
        if (session.screenVideoSender && screenConfig) {
          await applySenderBitrate(
            session.screenVideoSender,
            scaledStreamConfig(screenConfig, nextTier)
          );
        }
      }
    }

    this.worstTier = worstTier;
    if (this.dcCongestedPeers.size === 0 && this.dcScale < 1.0) {
      this.dcScale = 1.0;
    }

    if (onVideoBitrateBps && screenConfig && peers.size > 0) {
      const bps = effectiveVideoBitrateBps(screenConfig, worstTier, this.dcScale);
      if (bps !== this.lastNotifiedBitrateBps) {
        this.lastNotifiedBitrateBps = bps;
        onVideoBitrateBps(bps);
      }
    }

    return bestRttMs;
  }
}
