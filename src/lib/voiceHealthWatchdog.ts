import {
  createPeerAudioNodes,
  destroyPeerAudioNodes,
  resumePeerAudioNode,
} from "./peerAudioPlayback";
import type { PeerSession } from "./rtcPeerSession";

const WATCHDOG_INTERVAL_MS = 2_000;
const STALL_TICKS_BEFORE_REBUILD = 3;

export interface VoiceWatchdogDeps {
  isVoiceJoined: () => boolean;
  peers: () => Iterable<[string, PeerSession]>;
  micTrack: () => MediaStreamTrack | null;
  peerVolume: (peerId: string) => number;
  isDeafened: () => boolean;
  outputDeviceId: () => string;
}

function findLiveVoiceReceiverTrack(session: PeerSession): MediaStreamTrack | null {
  const receivers = session.pc.getReceivers?.() ?? [];
  for (const receiver of receivers) {
    const track = receiver.track;
    if (!track || track.kind !== "audio" || track.readyState !== "live") continue;
    if (session.screenAudioTrack && track.id === session.screenAudioTrack.id) continue;
    const camAudio = session.remoteCameraStream?.getAudioTracks?.() ?? [];
    if (camAudio.some((t) => t.id === track.id)) continue;
    return track;
  }
  return null;
}

/**
 * Independent background health watchdog for active voice calls.
 * Runs regardless of window focus (e.g., while playing fullscreen games).
 * Never resets a PeerConnection simply because a peer is quiet, muted, or using PTT.
 */
export class VoiceHealthWatchdog {
  private timer: number | null = null;
  private stallCounts = new Map<string, number>();
  private missingNodeCounts = new Map<string, number>();
  private deps: VoiceWatchdogDeps;

  constructor(deps: VoiceWatchdogDeps) {
    this.deps = deps;
  }

  start(): void {
    if (this.timer !== null || typeof window === "undefined") return;
    this.timer = window.setInterval(() => {
      void this.tick();
    }, WATCHDOG_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.stallCounts.clear();
    this.missingNodeCounts.clear();
  }

  async tick(): Promise<void> {
    if (!this.deps.isVoiceJoined()) return;
    const micTrack = this.deps.micTrack();
    const liveMic = micTrack && micTrack.readyState === "live" ? micTrack : null;
    const activeIds = new Set<string>();

    for (const [peerId, session] of this.deps.peers()) {
      if (session.closed) continue;
      activeIds.add(peerId);

      // 1. Ensure outbound microphone track is attached cleanly per peer.
      if (liveMic && session.voiceSender && session.voiceSender.track !== liveMic) {
        try {
          await session.voiceSender.replaceTrack(liveMic);
        } catch {
          // Isolate per-peer failures so other peers stay healthy.
        }
      }

      // 2. If AudioContext or HTMLAudioElement got suspended/paused, resume it.
      if (session.audioNodes) {
        this.missingNodeCounts.delete(peerId);
        const nodes = session.audioNodes;
        const pausedOrSuspended =
          nodes.audioCtx.state === "suspended" ||
          nodes.audioEl.paused ||
          nodes.sinkPrimerEl.paused;
        if (pausedOrSuspended) resumePeerAudioNode(nodes);

        const receiverTrack = findLiveVoiceReceiverTrack(session);
        const hasAudioError = Boolean(nodes.audioEl.error);
        const stalled =
          Boolean(receiverTrack && !receiverTrack.muted) &&
          (hasAudioError || nodes.audioEl.readyState === 0);

        if (stalled) {
          const next = (this.stallCounts.get(peerId) ?? 0) + 1;
          if (next >= STALL_TICKS_BEFORE_REBUILD) {
            this.stallCounts.delete(peerId);
            const stream = new MediaStream([receiverTrack!]);
            destroyPeerAudioNodes(nodes);
            session.audioNodes = createPeerAudioNodes(
              stream,
              this.deps.peerVolume(peerId),
              this.deps.isDeafened(),
              this.deps.outputDeviceId()
            );
          } else {
            this.stallCounts.set(peerId, next);
          }
        } else {
          this.stallCounts.delete(peerId);
        }
        continue;
      }

      // 3. Connected peer has a live inbound audio track but no audioNodes (missed ontrack).
      this.stallCounts.delete(peerId);
      const isConnected =
        session.pc.connectionState === "connected" ||
        session.pc.iceConnectionState === "connected" ||
        session.pc.iceConnectionState === "completed";
      const receiverTrack = isConnected ? findLiveVoiceReceiverTrack(session) : null;
      if (receiverTrack) {
        const next = (this.missingNodeCounts.get(peerId) ?? 0) + 1;
        if (next >= STALL_TICKS_BEFORE_REBUILD) {
          this.missingNodeCounts.delete(peerId);
          session.voiceStreamId = session.voiceStreamId || `watchdog-${receiverTrack.id}`;
          session.audioNodes = createPeerAudioNodes(
            new MediaStream([receiverTrack]),
            this.deps.peerVolume(peerId),
            this.deps.isDeafened(),
            this.deps.outputDeviceId()
          );
        } else {
          this.missingNodeCounts.set(peerId, next);
        }
      } else {
        this.missingNodeCounts.delete(peerId);
      }
    }

    for (const id of Array.from(this.stallCounts.keys())) {
      if (!activeIds.has(id)) this.stallCounts.delete(id);
    }
    for (const id of Array.from(this.missingNodeCounts.keys())) {
      if (!activeIds.has(id)) this.missingNodeCounts.delete(id);
    }
  }
}
