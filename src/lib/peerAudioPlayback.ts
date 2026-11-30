import { APP_CONFIG } from "../config/appConfig";

export interface PeerAudioNodes {
  audioCtx: AudioContext;
  gainNode: GainNode;
  analyser: AnalyserNode;
  sinkPrimerEl: HTMLAudioElement;
  audioEl: HTMLAudioElement;
}

export function createPeerAudioNodes(
  stream: MediaStream,
  volumePct: number,
  deafened: boolean,
  outputDeviceId: string
): PeerAudioNodes {
  // Chromium/WebView2 issue #933677: WebRTC remote MediaStream stays silent in
  // AudioContext unless it is also attached to a live (muted) HTMLAudioElement.
  const sinkPrimerEl = new Audio();
  sinkPrimerEl.muted = true;
  sinkPrimerEl.autoplay = true;
  sinkPrimerEl.srcObject = stream;
  void sinkPrimerEl.play().catch(() => {});

  const audioCtx = new AudioContext();
  void audioCtx.resume().catch(() => {});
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
    gainNode,
    analyser,
    sinkPrimerEl,
    audioEl,
  };
  applyPeerAudioGain(nodes, volumePct, deafened);
  void applyPeerOutputDevice(nodes, outputDeviceId);
  void audioEl.play().catch(() => {});
  return nodes;
}

export function applyPeerAudioGain(
  nodes: PeerAudioNodes,
  volumePct: number,
  deafened: boolean
): void {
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
  if (typeof sinkCapable.setSinkId === "function") {
    try {
      await sinkCapable.setSinkId(outputDeviceId || "default");
    } catch {
      // Ignore unsupported sinkId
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
  nodes.sinkPrimerEl.pause();
  nodes.sinkPrimerEl.srcObject = null;
  nodes.audioEl.pause();
  nodes.audioEl.srcObject = null;
  void nodes.audioCtx.close();
}
