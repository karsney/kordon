import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const decoderState = {
  configs: [],
  events: [],
  decoded: [],
  resetCount: 0,
  closedCount: 0,
  trackStopped: 0,
  writerClosed: 0,
  frameClosed: 0,
  writtenFrames: 0,
  desiredSize: 1,
};

class FakeEncodedVideoChunk {
  constructor(init) {
    Object.assign(this, init);
  }
}

class FakeVideoFrame {
  constructor(width, height) {
    this.codedWidth = width;
    this.codedHeight = height;
    this.displayWidth = width;
    this.displayHeight = height;
    this.closed = false;
  }
  close() {
    if (!this.closed) {
      this.closed = true;
      decoderState.frameClosed += 1;
    }
  }
}

class FakeVideoDecoder {
  static async isConfigSupported(cfg) {
    return { supported: cfg.codec === "avc1.42E028" || cfg.codec === "avc1.4D4028", config: cfg };
  }
  constructor(init) {
    this._init = init;
    this.state = "unconfigured";
    this.decodeQueueSize = 0;
    decoderState.lastDecoder = this;
  }
  configure(cfg) {
    this.state = "configured";
    decoderState.configs.push(cfg);
    decoderState.events.push(`configure:${cfg.codedWidth}x${cfg.codedHeight}`);
  }
  reset() {
    this.state = "unconfigured";
    decoderState.resetCount += 1;
    decoderState.events.push("reset");
  }
  decode(chunk) {
    decoderState.decoded.push(chunk);
    this._init.output(new FakeVideoFrame(1920, 1080));
  }
  close() {
    this.state = "closed";
    decoderState.closedCount += 1;
  }
}

class FakeTrackGenerator {
  constructor({ kind }) {
    this.kind = kind;
    this.contentHint = "";
    this.readyState = "live";
    this.writable = {
      getWriter: () => ({
        get desiredSize() {
          return decoderState.desiredSize;
        },
        write: async () => {
          decoderState.writtenFrames += 1;
        },
        close: async () => {
          decoderState.writerClosed += 1;
        },
      }),
    };
  }
  stop() {
    this.readyState = "ended";
    decoderState.trackStopped += 1;
  }
}

globalThis.window = globalThis;
globalThis.VideoDecoder = FakeVideoDecoder;
globalThis.EncodedVideoChunk = FakeEncodedVideoChunk;
globalThis.MediaStreamTrackGenerator = FakeTrackGenerator;

const { outputFiles } = await build({
  stdin: {
    contents: [
      'export { H264DecoderStream, isWebCodecsH264Supported } from "./src/lib/h264DecoderStream.ts";',
    ].join("\n"),
    resolveDir: rootDir,
  },
  bundle: true,
  format: "esm",
  write: false,
  logLevel: "silent",
});

const { H264DecoderStream, isWebCodecsH264Supported } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

function resetFakeState() {
  decoderState.configs = [];
  decoderState.events = [];
  decoderState.decoded = [];
  decoderState.resetCount = 0;
  decoderState.closedCount = 0;
  decoderState.trackStopped = 0;
  decoderState.writerClosed = 0;
  decoderState.frameClosed = 0;
  decoderState.writtenFrames = 0;
  decoderState.desiredSize = 1;
}

test("H264DecoderStream gates on keyframe, throttles keyframe requests, closes VideoFrames, and reports GPU stats", async () => {
  resetFakeState();
  assert.equal(isWebCodecsH264Supported(), true);

  let needKeyframeCalls = 0;
  let now = 1000;
  const stream = new H264DecoderStream({
    onNeedKeyframe: () => {
      needKeyframeCalls += 1;
    },
    nowMs: () => now,
  });

  // Delta before first keyframe must be dropped and trigger throttled keyframe request
  stream.pushFrame({
    frameId: 1,
    width: 1920,
    height: 1080,
    timestampUs: 1000,
    isKeyframe: false,
    payload: new Uint8Array(500),
  });
  assert.equal(decoderState.decoded.length, 0);
  assert.equal(needKeyframeCalls, 1);

  // Within 700ms throttle window -> no extra callback
  now += 300;
  stream.pushFrame({
    frameId: 2,
    width: 1920,
    height: 1080,
    timestampUs: 2000,
    isKeyframe: false,
    payload: new Uint8Array(500),
  });
  assert.equal(decoderState.decoded.length, 0);
  assert.equal(needKeyframeCalls, 1);

  // After 700ms -> triggers again
  now += 500;
  stream.notifyPacketLoss();
  assert.equal(needKeyframeCalls, 2);

  // Keyframe arrives -> configures and decodes
  stream.pushFrame({
    frameId: 3,
    width: 1920,
    height: 1080,
    timestampUs: 33_333,
    isKeyframe: true,
    payload: new Uint8Array(20_000),
  });
  assert.equal(decoderState.configs.length, 1);
  assert.equal(decoderState.configs[0].codec, "avc1.4D4028");
  assert.equal(decoderState.configs[0].hardwareAcceleration, "no-preference");
  assert.equal(decoderState.configs[0].optimizeForLatency, true);
  assert.equal(decoderState.decoded.length, 1);
  assert.equal(decoderState.decoded[0].type, "key");

  // Subsequent delta decodes immediately
  stream.pushFrame({
    frameId: 4,
    width: 1920,
    height: 1080,
    timestampUs: 66_666,
    isKeyframe: false,
    payload: new Uint8Array(5_000),
  });
  assert.equal(decoderState.decoded.length, 2);
  assert.equal(decoderState.decoded[1].type, "delta");

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(decoderState.writtenFrames, 2);
  assert.equal(decoderState.frameClosed, 2);

  // Stats calculation
  const firstStats = stream.getStats();
  assert.ok(firstStats);
  assert.equal(firstStats.width, 1920);
  assert.equal(firstStats.height, 1080);
  assert.equal(firstStats.encoder, "GPU");

  now += 1000;
  for (let i = 0; i < 60; i += 1) {
    stream.pushFrame({
      frameId: 5 + i,
      width: 1920,
      height: 1080,
      timestampUs: (5 + i) * 16_666,
      isKeyframe: false,
      payload: new Uint8Array(10_000),
    });
  }
  await new Promise((r) => setTimeout(r, 10));
  const nextStats = stream.getStats();
  assert.ok(nextStats);
  assert.equal(nextStats.fps, 60);
  assert.equal(nextStats.kbps, 4800);
  assert.equal(nextStats.encoder, "GPU");

  // Packet loss re-gates on keyframe
  now += 1000;
  stream.notifyPacketLoss();
  assert.equal(needKeyframeCalls, 3);
  const beforeDrop = decoderState.decoded.length;
  stream.pushFrame({
    frameId: 100,
    width: 1920,
    height: 1080,
    timestampUs: 2_000_000,
    isKeyframe: false,
    payload: new Uint8Array(1000),
  });
  assert.equal(decoderState.decoded.length, beforeDrop);

  await stream.close();
  assert.equal(decoderState.closedCount, 1);
  assert.equal(decoderState.writerClosed, 1);
  assert.equal(decoderState.trackStopped, 1);
});

test("H264DecoderStream resets VideoDecoder before reconfiguring on resolution change and resetForStreamChange", async () => {
  resetFakeState();
  let needKeyframeCalls = 0;
  let now = 5000;
  const stream = new H264DecoderStream({
    onNeedKeyframe: () => {
      needKeyframeCalls += 1;
    },
    nowMs: () => now,
  });

  stream.pushFrame({
    frameId: 1,
    width: 1920,
    height: 1080,
    timestampUs: 1000,
    isKeyframe: true,
    payload: new Uint8Array(10_000),
  });
  assert.deepEqual(decoderState.events, ["configure:1920x1080"]);

  // Resolution change must call decoder.reset() before decoder.configure()
  stream.pushFrame({
    frameId: 2,
    width: 1280,
    height: 720,
    timestampUs: 34_000,
    isKeyframe: true,
    payload: new Uint8Array(8_000),
  });
  assert.deepEqual(decoderState.events, [
    "configure:1920x1080",
    "reset",
    "configure:1280x720",
  ]);
  assert.equal(decoderState.decoded.length, 2);

  // resetForStreamChange resets decoder, requires keyframe, and bypasses throttle to request immediately
  now += 50;
  stream.notifyPacketLoss();
  assert.equal(needKeyframeCalls, 1);
  now += 10;
  stream.resetForStreamChange();
  assert.equal(decoderState.resetCount, 2);
  assert.equal(needKeyframeCalls, 2);

  // Delta after resetForStreamChange is gated until next keyframe
  stream.pushFrame({
    frameId: 3,
    width: 1280,
    height: 720,
    timestampUs: 50_000,
    isKeyframe: false,
    payload: new Uint8Array(2_000),
  });
  assert.equal(decoderState.decoded.length, 2);

  stream.pushFrame({
    frameId: 4,
    width: 2560,
    height: 1440,
    timestampUs: 66_000,
    isKeyframe: true,
    payload: new Uint8Array(12_000),
  });
  assert.equal(decoderState.decoded.length, 3);
  assert.deepEqual(decoderState.events, [
    "configure:1920x1080",
    "reset",
    "configure:1280x720",
    "reset",
    "configure:2560x1440",
  ]);

  await stream.close();
});

test("H264DecoderStream drops stale delta frames when decodeQueueSize > 4 and gates until keyframe", async () => {
  resetFakeState();
  let needKeyframeCalls = 0;
  let now = 2000;
  const stream = new H264DecoderStream({
    onNeedKeyframe: () => {
      needKeyframeCalls += 1;
    },
    nowMs: () => now,
  });

  stream.pushFrame({
    frameId: 1,
    width: 1920,
    height: 1080,
    timestampUs: 1000,
    isKeyframe: true,
    payload: new Uint8Array(10_000),
  });
  assert.equal(decoderState.decoded.length, 1);

  // Backpressure: decodeQueueSize > 4 drops delta and gates on keyframe
  decoderState.lastDecoder.decodeQueueSize = 5;
  stream.pushFrame({
    frameId: 2,
    width: 1920,
    height: 1080,
    timestampUs: 17_000,
    isKeyframe: false,
    payload: new Uint8Array(2_000),
  });
  assert.equal(decoderState.decoded.length, 1);
  assert.equal(needKeyframeCalls, 1);

  // Even after queue drains, subsequent delta is gated until keyframe (respecting throttle)
  decoderState.lastDecoder.decodeQueueSize = 0;
  now += 200;
  stream.pushFrame({
    frameId: 3,
    width: 1920,
    height: 1080,
    timestampUs: 33_000,
    isKeyframe: false,
    payload: new Uint8Array(2_000),
  });
  assert.equal(decoderState.decoded.length, 1);
  assert.equal(needKeyframeCalls, 1);

  // Keyframe resumes decoding
  now += 600;
  stream.pushFrame({
    frameId: 4,
    width: 1920,
    height: 1080,
    timestampUs: 50_000,
    isKeyframe: true,
    payload: new Uint8Array(10_000),
  });
  assert.equal(decoderState.decoded.length, 2);

  await stream.close();
});
