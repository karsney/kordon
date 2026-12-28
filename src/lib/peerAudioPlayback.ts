import { APP_CONFIG } from "../config/appConfig";

export interface PeerAudioNodes {
  audioCtx: AudioContext;
  source: MediaStreamAudioSourceNode;
  gainNode: GainNode;
  analyser: AnalyserNode;
  dest: MediaStreamAudioDestinationNode;
  sinkPrimerEl: HTMLAudioElement;
  audioEl: HTMLAudioElement;
}

let sharedAudioCtx: AudioContext | null = null;
const activeNodes = new Set<PeerAudioNodes>();
let gestureHooked = false;

function getSharedAudioContext(): AudioContext {
  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    const ctx = new AudioContext();
    ctx.onstatechange = () => {
      if (ctx.state === "suspended" && activeNodes.size > 0) {
        void ctx.resume().catch(() => {});
      }
    };
    sharedAudioCtx = ctx;
  }
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function resumeActivePlayback(): void {
  if (activeNodes.size === 0) return;
  if (sharedAudioCtx?.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => {});
  }
  for (const node of activeNodes) {
    if (node.sinkPrimerEl.paused && node.sinkPrimerEl.srcObject) {
      void node.sinkPrimerEl.play().catch(() => {});
    }
    if (node.audioEl.paused && node.audioEl.srcObject) {
      void node.audioEl.play().catch(() => {});
    }
  }
}

export function resumePeerAudioNode(nodes: PeerAudioNodes): void {
  if (nodes.audioCtx.state === "suspended") {
    void nodes.audioCtx.resume().catch(() => {});
  }
  if (nodes.sinkPrimerEl.paused && nodes.sinkPrimerEl.srcObject) {
    void nodes.sinkPrimerEl.play().catch(() => {});
  }
  if (nodes.audioEl.paused && nodes.audioEl.srcObject) {
    void nodes.audioEl.play().catch(() => {});
  }
}

export function primePeerAudioPlayback(): void {
  getSharedAudioContext();
  resumeActivePlayback();
  if (!gestureHooked && typeof window !== "undefined" && typeof window.addEventListener === "function") {
    gestureHooked = true;
    window.addEventListener("pointerdown", resumeActivePlayback, { passive: true });
    window.addEventListener("keydown", resumeActivePlayback, { passive: true });
    window.addEventListener("focus", resumeActivePlayback, { passive: true });
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", resumeActivePlayback, { passive: true });
    }
  }
}

export function createPeerAudioNodes(
  stream: MediaStream,
  volumePct: number,
  deafened: boolean,
  outputDeviceId: string
): PeerAudioNodes {
  primePeerAudioPlayback();

  // Chromium/WebView2 issue #933677: WebRTC remote MediaStream stays silent in
  // AudioContext unless it is also attached to a live (muted) HTMLAudioElement.
  const sinkPrimerEl = new Audio();
  sinkPrimerEl.muted = true;
  sinkPrimerEl.autoplay = true;
  sinkPrimerEl.srcObject = stream;
  void sinkPrimerEl.play().catch(() => {});

  const audioCtx = getSharedAudioContext();
  const source = audioCtx.createMediaStreamSource(stream);
  const gainNode = audioCtx.createGain();
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 128;
  const dest = audioCtx.createMediaStreamDestination();

  source.connect(gainNode);
  gainNode.connect(analyser);
  analyser.connect(dest);

  const audioEl = new Audio();
  audioEl.autoplay = true;
  audioEl.srcObject = dest.stream;

  const nodes: PeerAudioNodes = {
    audioCtx,
    source,
    gainNode,
    analyser,
    dest,
    sinkPrimerEl,
    audioEl,
  };
  activeNodes.add(nodes);
  applyPeerAudioGain(nodes, volumePct, deafened);
  void applyPeerOutputDevice(nodes, outputDeviceId).finally(() => {
    if (nodes.audioEl.srcObject) void audioEl.play().catch(() => {});
  });
  return nodes;
}

export function applyPeerAudioGain(
  nodes: PeerAudioNodes,
  volumePct: number,
  deafened: boolean
): void {
  if (nodes.audioCtx.state === "suspended") {
    void nodes.audioCtx.resume().catch(() => {});
  }
  if (deafened) {
    nodes.gainNode.gain.value = 0;
    return;
  }
  const clamped = Math.max(
    APP_CONFIG.audio.minPeerVolumePct,
    Math.min(APP_CONFIG.audio.maxPeerVolumePct, volumePct)
  );
  nodes.gainNode.gain.value = clamped / 100;
}

export async function applyPeerOutputDevice(
  nodes: PeerAudioNodes,
  outputDeviceId: string
): Promise<void> {
  const sinkCapable = nodes.audioEl as HTMLAudioElement & {
    setSinkId?: (id: string) => Promise<void>;
  };
  if (typeof sinkCapable.setSinkId !== "function") return;
  const target = outputDeviceId || "default";
  try {
    await sinkCapable.setSinkId(target);
  } catch {
    if (target !== "default") {
      try { await sinkCapable.setSinkId("default"); } catch { /* ignore fallback failure */ }
    }
  }
}

export function isPeerAudioActive(nodes: PeerAudioNodes): boolean {
  const buf = new Uint8Array(nodes.analyser.frequencyBinCount);
  nodes.analyser.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i += 2) {
    const v = (buf[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / (buf.length / 2)) > 0.015;
}

export function destroyPeerAudioNodes(nodes: PeerAudioNodes): void {
  activeNodes.delete(nodes);
  try {
    (nodes.source as { disconnect?: () => void }).disconnect?.();
    (nodes.gainNode as { disconnect?: () => void }).disconnect?.();
    (nodes.analyser as { disconnect?: () => void }).disconnect?.();
    (nodes.dest as unknown as { disconnect?: () => void }).disconnect?.();
  } catch {
    // Ignore disconnect errors on torn-down nodes
  }
  nodes.sinkPrimerEl.pause();
  nodes.sinkPrimerEl.srcObject = null;
  nodes.audioEl.pause();
  nodes.audioEl.srcObject = null;
  if (
    activeNodes.size === 0 &&
    sharedAudioCtx &&
    sharedAudioCtx.state === "running" &&
    typeof sharedAudioCtx.suspend === "function"
  ) {
    void sharedAudioCtx.suspend().catch(() => {});
  }
}
