import { loadRnnoise, RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";
import rnnoiseWorkletUrl from "@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url";
import rnnoiseWasmUrl from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url";
import rnnoiseSimdWasmUrl from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url";
import { APP_CONFIG } from "../config/appConfig";

let wasmCachePromise: Promise<ArrayBuffer> | null = null;
const registeredContexts = new WeakMap<AudioContext, Promise<void>>();

export interface StudioMicChain {
  analyser: AnalyserNode;
  gateGain: GainNode;
  cleanup: () => void;
}

function forceMono(node: AudioNode): void {
  node.channelCount = 1;
  node.channelCountMode = "explicit";
  node.channelInterpretation = "speakers";
}

export function measureAnalyserDb(
  analyser: AnalyserNode,
  buf: Float32Array<ArrayBuffer>
): number {
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i += 1) {
    sum += buf[i] * buf[i];
  }
  const rms = Math.sqrt(sum / buf.length);
  return 20 * Math.log10(Math.max(rms, 1e-5));
}

export function dbToMeterPct(db: number): number {
  const { meterMinDb, meterMaxDb } = APP_CONFIG.audio;
  const pct = ((db - meterMinDb) / (meterMaxDb - meterMinDb)) * 100;
  return Math.max(0, Math.min(100, pct));
}

export class AutoVadTracker {
  private noiseFloorDb = -52;

  reset(): void {
    this.noiseFloorDb = -52;
  }

  update(db: number, isSpeaking: boolean): number {
    if (db < this.noiseFloorDb) {
      this.noiseFloorDb = this.noiseFloorDb * 0.92 + db * 0.08;
    } else if (!isSpeaking && db <= this.noiseFloorDb + 8) {
      this.noiseFloorDb = this.noiseFloorDb * 0.992 + db * 0.008;
    }
    this.noiseFloorDb = Math.max(
      APP_CONFIG.audio.autoVadFloorMinDb,
      Math.min(APP_CONFIG.audio.autoVadFloorMaxDb, this.noiseFloorDb)
    );
    const openDb = Math.min(
      APP_CONFIG.audio.autoVadMaxOpenDb,
      this.noiseFloorDb + APP_CONFIG.audio.autoVadMarginDb
    );
    return dbToMeterPct(openDb);
  }
}

async function getWasmBinary(): Promise<ArrayBuffer> {
  if (!wasmCachePromise) {
    wasmCachePromise = loadRnnoise({
      url: rnnoiseWasmUrl,
      simdUrl: rnnoiseSimdWasmUrl,
    }).catch((err) => {
      wasmCachePromise = null;
      throw err;
    });
  }
  return wasmCachePromise;
}

export async function createRnnoiseNode(
  ctx: AudioContext
): Promise<RnnoiseWorkletNode | null> {
  if (!ctx.audioWorklet || (ctx.state as string) === "closed") return null;

  try {
    let reg = registeredContexts.get(ctx);
    if (!reg) {
      reg = ctx.audioWorklet.addModule(rnnoiseWorkletUrl);
      registeredContexts.set(ctx, reg);
    }
    await reg;
    if ((ctx.state as string) === "closed") return null;

    const wasm = await getWasmBinary();
    if ((ctx.state as string) === "closed") return null;

    // Pass an independent copy so the cached WASM buffer is never detached on transfer
    const node = new RnnoiseWorkletNode(ctx, {
      maxChannels: 1,
      wasmBinary: wasm.slice(0),
    });
    forceMono(node);
    return node;
  } catch {
    return null;
  }
}

/**
 * Shared centered-mono vocal chain with a 40ms look-ahead audio delay branch so VAD opens
 * before initial consonants arrive at `gateGain`, eliminating word-start clipping.
 */
export function buildStudioMicChain(
  ctx: AudioContext,
  source: MediaStreamAudioSourceNode,
  rnnoiseNode: RnnoiseWorkletNode | null,
  noiseSuppression: boolean
): StudioMicChain {
  const monoIn = ctx.createGain();
  forceMono(monoIn);

  const makeupGain = ctx.createGain();
  makeupGain.gain.setValueAtTime(
    noiseSuppression && rnnoiseNode
      ? APP_CONFIG.audio.micMakeupGainRnnoise
      : APP_CONFIG.audio.micMakeupGainRaw,
    ctx.currentTime
  );
  forceMono(makeupGain);

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(APP_CONFIG.audio.micLimiterThresholdDb, ctx.currentTime);
  limiter.knee.setValueAtTime(6, ctx.currentTime);
  limiter.ratio.setValueAtTime(8, ctx.currentTime);
  limiter.attack.setValueAtTime(0.003, ctx.currentTime);
  limiter.release.setValueAtTime(0.08, ctx.currentTime);
  forceMono(limiter);

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;

  const lookahead = ctx.createDelay(0.1);
  lookahead.delayTime.setValueAtTime(APP_CONFIG.audio.vadLookaheadSec, ctx.currentTime);
  forceMono(lookahead);

  const gateGain = ctx.createGain();
  forceMono(gateGain);

  let splitter: ChannelSplitterNode | null = null;
  source.connect(monoIn);
  if (rnnoiseNode) {
    // Extract strictly ch0 because 1-ch AudioWorkletNode can emit silent zeros on ch1
    splitter = ctx.createChannelSplitter(2);
    monoIn.connect(rnnoiseNode);
    rnnoiseNode.connect(splitter);
    splitter.connect(makeupGain, 0);
  } else {
    monoIn.connect(makeupGain);
  }
  makeupGain.connect(limiter);
  limiter.connect(analyser);
  limiter.connect(lookahead);
  lookahead.connect(gateGain);

  const cleanup = () => {
    for (const node of [
      source,
      monoIn,
      splitter,
      makeupGain,
      limiter,
      analyser,
      lookahead,
      gateGain,
    ]) {
      if (node) {
        try {
          node.disconnect();
        } catch {
          // ignore
        }
      }
    }
    if (rnnoiseNode) {
      try {
        rnnoiseNode.disconnect();
        rnnoiseNode.destroy();
      } catch {
        // ignore
      }
    }
  };

  return { analyser, gateGain, cleanup };
}
