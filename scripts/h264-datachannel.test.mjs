import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const fakeState = {
  decodedChunks: [],
  closedFrames: 0,
  trackStopped: 0,
  resetCount: 0,
};

class FakeEncodedVideoChunk {
  constructor(init) {
    Object.assign(this, init);
  }
}

class FakeVideoFrame {
  constructor(w, h) {
    this.codedWidth = w;
    this.codedHeight = h;
    this.displayWidth = w;
    this.displayHeight = h;
  }
  close() {
    fakeState.closedFrames += 1;
  }
}

class FakeVideoDecoder {
  static async isConfigSupported(cfg) {
    return { supported: true, config: cfg };
  }
  constructor(init) {
    this._init = init;
    this.state = "unconfigured";
  }
  configure() {
    this.state = "configured";
  }
  reset() {
    this.state = "unconfigured";
    fakeState.resetCount += 1;
  }
  decode(chunk) {
    fakeState.decodedChunks.push(chunk);
    this._init.output(new FakeVideoFrame(1280, 720));
  }
  close() {
    this.state = "closed";
  }
}

class FakeTrackGenerator {
  constructor({ kind }) {
    this.kind = kind;
    this.readyState = "live";
    this.writable = {
      getWriter: () => ({
        desiredSize: 1,
        write: async () => {},
        close: async () => {},
      }),
    };
  }
  stop() {
    this.readyState = "ended";
    fakeState.trackStopped += 1;
  }
}

class FakeDataChannel {
  constructor(label) {
    this.label = label;
    this.readyState = "connecting";
    this.binaryType = "blob";
    this.bufferedAmount = 0;
    this.sent = [];
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
  }
  send(data) {
    this.sent.push(data);
  }
  close() {
    this.readyState = "closed";
    this.onclose?.();
  }
  emitOpen() {
    this.readyState = "open";
    this.onopen?.();
  }
  emitMessage(data) {
    this.onmessage?.({ data });
  }
}

globalThis.window = globalThis;
globalThis.VideoDecoder = FakeVideoDecoder;
globalThis.EncodedVideoChunk = FakeEncodedVideoChunk;
globalThis.MediaStreamTrackGenerator = FakeTrackGenerator;

const { outputFiles } = await build({
  stdin: {
    contents: [
      'export { H264PeerChannel, H264PublishCoordinator } from "./src/lib/h264DataChannel.ts";',
      'export { StreamStatsTracker } from "./src/lib/rtcStats.ts";',
      'export { chunkH264Frame } from "./src/lib/h264Wire.ts";',
    ].join("\n"),
    resolveDir: rootDir,
  },
  bundle: true,
  format: "esm",
  write: false,
  logLevel: "silent",
});

const { H264PeerChannel, H264PublishCoordinator, StreamStatsTracker, chunkH264Frame } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

test("H264PeerChannel viewer sends READY on open, decodes chunked frames, and requests keyframe on loss", async () => {
  fakeState.decodedChunks = [];
  fakeState.closedFrames = 0;
  fakeState.trackStopped = 0;

  let decodedTrack = null;
  let trackClosed = 0;
  const viewer = new H264PeerChannel({
    onDecodedTrack: (track) => {
      decodedTrack = track;
    },
    onDecodedTrackClosed: () => {
      trackClosed += 1;
    },
    onPeerReady: () => {},
    onPeerNeedKeyframe: () => {},
    onPeerUnsupported: () => {},
  });

  const ch = new FakeDataChannel("kordon-h264");
  viewer.attachChannel(ch);
  assert.equal(ch.binaryType, "arraybuffer");

  viewer.setWatching(true);
  assert.ok(decodedTrack);
  ch.emitOpen();
  assert.deepEqual(ch.sent, ["READY"]);

  // Send a chunked keyframe
  const keyChunks = chunkH264Frame(
    { width: 1280, height: 720, timestampUs: 1000, isKeyframe: true, payload: new Uint8Array(40_000) },
    1,
    16000
  );
  for (const c of keyChunks) ch.emitMessage(c.buffer);
  assert.equal(fakeState.decodedChunks.length, 1);

  // Drop chunk 0 of frame 2, then complete frame 3 -> triggers dropped=true -> sends KEYFRAME
  const f2 = chunkH264Frame(
    { width: 1280, height: 720, timestampUs: 2000, isKeyframe: false, payload: new Uint8Array(30_000) },
    2,
    16000
  );
  ch.emitMessage(f2[1].buffer);

  const f3 = chunkH264Frame(
    { width: 1280, height: 720, timestampUs: 3000, isKeyframe: false, payload: new Uint8Array(500) },
    3,
    16000
  );
  ch.emitMessage(f3[0].buffer);
  assert.ok(ch.sent.includes("KEYFRAME"));

  await viewer.setWatching(false);
  assert.equal(trackClosed, 1);
  assert.equal(fakeState.trackStopped, 1);
  viewer.close();
});

test("H264PeerChannel publisher reacts to READY/KEYFRAME/UNSUPPORTED and guards bufferedAmount with 512KB/768KB caps, 1500ms cooldown, and onCongestion", () => {
  let readyCount = 0;
  let keyframeCount = 0;
  let unsupportedCount = 0;
  const congestionEvents = [];
  let now = 1_000;

  const publisher = new H264PeerChannel({
    onDecodedTrack: () => {},
    onDecodedTrackClosed: () => {},
    onPeerReady: () => {
      readyCount += 1;
    },
    onPeerNeedKeyframe: () => {
      keyframeCount += 1;
    },
    onPeerUnsupported: () => {
      unsupportedCount += 1;
    },
    onCongestion: (congested) => {
      congestionEvents.push({ congested, at: now });
    },
    nowMs: () => now,
  });

  const ch = new FakeDataChannel("kordon-h264");
  publisher.attachChannel(ch);
  ch.emitOpen();

  assert.equal(publisher.isReadyForH264(), false);
  ch.emitMessage("READY");
  assert.equal(readyCount, 1);
  assert.equal(publisher.isReadyForH264(), true);

  ch.emitMessage("KEYFRAME");
  assert.equal(keyframeCount, 1);

  const deltaChunks = chunkH264Frame(
    { width: 1280, height: 720, timestampUs: 1000, isKeyframe: false, payload: new Uint8Array(2000) },
    10,
    16000
  );
  assert.equal(publisher.sendChunks(deltaChunks, false), true);
  assert.equal(ch.sent.length, 1);

  // 512 KB burst (within 512 KB budget) must NOT trigger congestion drop
  ch.bufferedAmount = 512 * 1024;
  assert.equal(publisher.sendChunks(deltaChunks, false), true);
  assert.equal(ch.sent.length, 2);
  assert.equal(keyframeCount, 1);
  assert.deepEqual(congestionEvents, []);

  // > 512 KB SCTP buffer pressure -> delta frame dropped, onCongestion(true) & keyframe requested (1500ms cooldown)
  ch.bufferedAmount = 512 * 1024 + 1;
  assert.equal(publisher.sendChunks(deltaChunks, false), true);
  assert.equal(ch.sent.length, 2);
  assert.equal(keyframeCount, 2);
  assert.deepEqual(congestionEvents, [{ congested: true, at: 1000 }]);

  // Subsequent drops within 1500ms must be throttled
  now += 1000;
  assert.equal(publisher.sendChunks(deltaChunks, false), true);
  assert.equal(ch.sent.length, 2);
  assert.equal(keyframeCount, 2);
  assert.equal(congestionEvents.length, 1);

  // After >= 1500ms while still congested, another keyframe request is allowed
  now += 600;
  assert.equal(publisher.sendChunks(deltaChunks, false), true);
  assert.equal(ch.sent.length, 2);
  assert.equal(keyframeCount, 3);

  // Critical congestion (> 768 KB): even keyframes are skipped and congestionDropped stays true
  const keyChunks = chunkH264Frame(
    { width: 1280, height: 720, timestampUs: 2000, isKeyframe: true, payload: new Uint8Array(2000) },
    11,
    16000
  );
  ch.bufferedAmount = 768 * 1024 + 1;
  assert.equal(publisher.sendChunks(keyChunks, true), true);
  assert.equal(ch.sent.length, 2);

  // Once buffer drains <= 768 KB, keyframe is sent and clears congestionDropped
  ch.bufferedAmount = 768 * 1024;
  assert.equal(publisher.sendChunks(keyChunks, true), true);
  assert.equal(ch.sent.length, 3);

  // Clean sends above 256 KB do not clear congestion state
  now += 2000;
  ch.bufferedAmount = 300 * 1024;
  assert.equal(publisher.sendChunks(deltaChunks, false), true);
  assert.equal(ch.sent.length, 4);
  assert.equal(congestionEvents.length, 1);

  // Clean sends <= 256 KB start the 4s recovery timer and clear after >= 4000ms
  ch.bufferedAmount = 256 * 1024;
  now += 1000;
  assert.equal(publisher.sendChunks(deltaChunks, false), true);
  assert.equal(congestionEvents.length, 1);
  now += 3999;
  assert.equal(publisher.sendChunks(deltaChunks, false), true);
  assert.equal(congestionEvents.length, 1);
  now += 1;
  assert.equal(publisher.sendChunks(deltaChunks, false), true);
  assert.deepEqual(congestionEvents, [
    { congested: true, at: 1000 },
    { congested: false, at: 9600 },
  ]);

  ch.emitMessage("UNSUPPORTED");
  assert.equal(unsupportedCount, 1);
  assert.equal(publisher.isUnsupported(), true);
  assert.equal(publisher.isReadyForH264(), false);
  publisher.close();
});

test("H264PublishCoordinator delivers H.264 DataChannel frames and falls back cleanly for legacy or unsupported viewers", async () => {
  let codec = "h264";
  let localFallbackCalls = 0;
  let releaseFallbackCalls = 0;
  let keyframeRequests = 0;
  let legacyAttachCalls = 0;
  let detachVideoCalls = 0;
  const activeViewers = new Set(["v1"]);
  const createdChannels = [];
  const createdChannelOpts = [];

  const peerCh = new H264PeerChannel({
    onDecodedTrack: () => {},
    onDecodedTrackClosed: () => {},
    onPeerReady: () => coord.onViewerReady("v1"),
    onPeerNeedKeyframe: () => coord.onViewerKeyframeRequest("v1"),
    onPeerUnsupported: () => coord.onViewerUnsupported("v1"),
  });
  const session = {
    pc: {
      createDataChannel(label, options) {
        const ch = new FakeDataChannel(label);
        createdChannels.push(ch);
        createdChannelOpts.push(options);
        return ch;
      },
    },
    screenVideoSender: null,
    h264: peerCh,
  };

  const coord = new H264PublishCoordinator({
    getSession: (id) => (id === "v1" ? session : undefined),
    isActiveViewer: (id) => activeViewers.has(id),
    activeViewerIds: () => activeViewers,
    getCaptureCodec: () => codec,
    getCaptureStream: () => ({ id: "screen-1" }),
    ensureLocalVideoTrack: () => {
      localFallbackCalls += 1;
      return { kind: "video" };
    },
    releaseLocalFallbackVideo: () => {
      releaseFallbackCalls += 1;
    },
    requestCaptureKeyframe: async () => {
      keyframeRequests += 1;
    },
    attachLegacySenders: async () => {
      legacyAttachCalls += 1;
    },
    detachVideoSender: () => {
      detachVideoCalls += 1;
    },
  });

  await coord.attachViewer("v1");
  assert.equal(createdChannels.length, 1);
  assert.deepEqual(createdChannelOpts[0], { ordered: true, maxRetransmits: 2 });
  assert.equal(localFallbackCalls, 0);

  // Viewer opens channel and sends READY -> no local fallback decode needed
  createdChannels[0].emitOpen();
  createdChannels[0].emitMessage("READY");
  assert.equal(keyframeRequests, 1);
  assert.equal(localFallbackCalls, 0);

  // Broadcast 24-byte loopback H.264 frame -> chunked and sent over DataChannel
  const h264Pkt = new ArrayBuffer(24 + 100);
  const dv = new DataView(h264Pkt);
  dv.setUint32(0, 1920, true);
  dv.setUint32(4, 1080, true);
  dv.setUint32(8, 3, true);
  dv.setBigUint64(12, 5000n, true);
  dv.setUint32(20, 1, true);
  coord.broadcastEncodedFrame(h264Pkt);
  assert.equal(createdChannels[0].sent.length, 1);

  // Unsupported viewer triggers legacy fallback decode on demand, and removing releases it
  createdChannels[0].emitMessage("UNSUPPORTED");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(localFallbackCalls, 1);
  assert.equal(coord.hasLegacyViewers(), true);
  assert.ok(legacyAttachCalls >= 2);
  coord.removeViewer("v1");
  assert.equal(coord.hasLegacyViewers(), false);
  assert.equal(releaseFallbackCalls, 1);

  // NV12 mode attaches legacy senders immediately without creating DataChannel
  codec = "nv12";
  const prevChannels = createdChannels.length;
  await coord.attachViewer("v1");
  assert.equal(createdChannels.length, prevChannels);
  assert.equal(detachVideoCalls, 0);
  coord.reset();
  peerCh.close();
});

test("H264PublishCoordinator exposes live GPU publish telemetry merged by StreamStatsTracker", async () => {
  let now = 10_000;
  let codec = "h264";
  const coord = new H264PublishCoordinator({
    getSession: () => undefined,
    isActiveViewer: () => false,
    activeViewerIds: () => [],
    getCaptureCodec: () => codec,
    getCaptureStream: () => ({ id: "screen-local" }),
    ensureLocalVideoTrack: () => null,
    releaseLocalFallbackVideo: () => {},
    requestCaptureKeyframe: async () => {},
    attachLegacySenders: async () => {},
    detachVideoSender: () => {},
    nowMs: () => now,
  });

  assert.equal(coord.getStats(), null);

  for (let i = 0; i < 60; i += 1) {
    const pkt = new ArrayBuffer(24 + 10_000);
    const dv = new DataView(pkt);
    dv.setUint32(0, 1920, true);
    dv.setUint32(4, 1080, true);
    dv.setUint32(8, 3, true);
    dv.setBigUint64(12, BigInt(i * 16_666), true);
    dv.setUint32(20, i === 0 ? 1 : 0, true);
    coord.broadcastEncodedFrame(pkt);
  }
  now += 1000;

  const tracker = new StreamStatsTracker();
  const snap = await tracker.poll(new Map(), new Set(), new Set(), true, () => coord.getStats());
  assert.ok(snap);
  assert.deepEqual(snap.local, {
    fps: 60,
    width: 1920,
    height: 1080,
    kbps: 4800,
    encoder: "GPU",
  });

  codec = "nv12";
  assert.equal(coord.getStats(), null);
  coord.reset();
});

test("H264PublishCoordinator.reset broadcasts RESET and keeps frameSeq monotonic across stream restarts", async () => {
  const activeViewers = new Set(["v1"]);
  const ch = new FakeDataChannel("kordon-h264");
  const peerCh = new H264PeerChannel({
    onDecodedTrack: () => {},
    onDecodedTrackClosed: () => {},
    onPeerReady: () => coord.onViewerReady("v1"),
    onPeerNeedKeyframe: () => coord.onViewerKeyframeRequest("v1"),
    onPeerUnsupported: () => coord.onViewerUnsupported("v1"),
  });
  const session = { pc: {}, screenVideoSender: null, h264: peerCh };
  const coord = new H264PublishCoordinator({
    getSession: (id) => (id === "v1" ? session : undefined),
    isActiveViewer: (id) => activeViewers.has(id),
    activeViewerIds: () => activeViewers,
    getCaptureCodec: () => "h264",
    getCaptureStream: () => ({ id: "screen-restart" }),
    ensureLocalVideoTrack: () => null,
    releaseLocalFallbackVideo: () => {},
    requestCaptureKeyframe: async () => {},
    attachLegacySenders: async () => {},
    detachVideoSender: () => {},
  });

  peerCh.attachChannel(ch);
  ch.emitOpen();
  ch.emitMessage("READY");

  const makePkt = (tsUs, keyframe) => {
    const buf = new ArrayBuffer(24 + 128);
    const dv = new DataView(buf);
    dv.setUint32(0, 1920, true);
    dv.setUint32(4, 1080, true);
    dv.setUint32(8, 3, true);
    dv.setBigUint64(12, BigInt(tsUs), true);
    dv.setUint32(20, keyframe ? 1 : 0, true);
    return buf;
  };

  for (let i = 1; i <= 50; i += 1) {
    coord.broadcastEncodedFrame(makePkt(i * 16_666, i === 1));
  }
  assert.equal(ch.sent.length, 50);
  const lastBeforeResetId = new DataView(ch.sent[49].buffer, ch.sent[49].byteOffset, 4).getUint32(0, true);
  assert.equal(lastBeforeResetId, 50);

  coord.reset();
  assert.equal(ch.sent[50], "RESET");

  coord.broadcastEncodedFrame(makePkt(1000, true));
  assert.equal(ch.sent.length, 52);
  const firstAfterResetId = new DataView(ch.sent[51].buffer, ch.sent[51].byteOffset, 4).getUint32(0, true);
  assert.equal(firstAfterResetId, 51);
  peerCh.close();
});

test("H264PeerChannel viewer handles RESET by clearing reassembler, resetting decoder, and accepting lower frameIds", async () => {
  fakeState.decodedChunks = [];
  fakeState.resetCount = 0;

  const viewer = new H264PeerChannel({
    onDecodedTrack: () => {},
    onDecodedTrackClosed: () => {},
    onPeerReady: () => {},
    onPeerNeedKeyframe: () => {},
    onPeerUnsupported: () => {},
  });
  const ch = new FakeDataChannel("kordon-h264");
  viewer.attachChannel(ch);
  viewer.setWatching(true);
  ch.emitOpen();

  const key50 = chunkH264Frame(
    { width: 1920, height: 1080, timestampUs: 50_000, isKeyframe: true, payload: new Uint8Array(1000) },
    50,
    16000
  );
  for (const c of key50) ch.emitMessage(c.buffer);
  assert.equal(fakeState.decodedChunks.length, 1);

  ch.emitMessage("RESET");
  assert.equal(fakeState.resetCount, 1);
  assert.equal(ch.sent[ch.sent.length - 1], "KEYFRAME");

  // Even if a lower frameId arrives after RESET, reassembler accepts it instead of dropping as stale.
  const key1AfterReset = chunkH264Frame(
    { width: 1280, height: 720, timestampUs: 1000, isKeyframe: true, payload: new Uint8Array(1000) },
    1,
    16000
  );
  for (const c of key1AfterReset) ch.emitMessage(c.buffer);
  assert.equal(fakeState.decodedChunks.length, 2);

  await viewer.setWatching(false);
  viewer.close();
});

test("H264PublishCoordinator requests capture keyframe immediately on congestionDropped with 1500ms cooldown", async () => {
  let now = 5_000;
  let keyframeRequests = 0;
  const activeViewers = new Set(["v1"]);
  const ch = new FakeDataChannel("kordon-h264");
  const peerCh = new H264PeerChannel({
    onDecodedTrack: () => {},
    onDecodedTrackClosed: () => {},
    onPeerReady: () => coord.onViewerReady("v1"),
    onPeerNeedKeyframe: () => coord.onViewerKeyframeRequest("v1"),
    onPeerUnsupported: () => coord.onViewerUnsupported("v1"),
    nowMs: () => now,
  });
  const session = { pc: {}, screenVideoSender: null, h264: peerCh };
  const coord = new H264PublishCoordinator({
    getSession: (id) => (id === "v1" ? session : undefined),
    isActiveViewer: (id) => activeViewers.has(id),
    activeViewerIds: () => activeViewers,
    getCaptureCodec: () => "h264",
    getCaptureStream: () => ({ id: "screen-congestion" }),
    ensureLocalVideoTrack: () => null,
    releaseLocalFallbackVideo: () => {},
    requestCaptureKeyframe: async () => {
      keyframeRequests += 1;
    },
    attachLegacySenders: async () => {},
    detachVideoSender: () => {},
    nowMs: () => now,
  });

  peerCh.attachChannel(ch);
  ch.emitOpen();
  ch.emitMessage("READY");
  assert.equal(keyframeRequests, 1);

  const makeDelta = (tsUs) => {
    const buf = new ArrayBuffer(24 + 512);
    const dv = new DataView(buf);
    dv.setUint32(0, 1920, true);
    dv.setUint32(4, 1080, true);
    dv.setUint32(8, 3, true);
    dv.setBigUint64(12, BigInt(tsUs), true);
    dv.setUint32(20, 0, true);
    return buf;
  };

  ch.bufferedAmount = 512 * 1024 + 1024;
  coord.broadcastEncodedFrame(makeDelta(16_666));
  assert.equal(keyframeRequests, 2);

  now += 1000;
  coord.broadcastEncodedFrame(makeDelta(33_333));
  assert.equal(keyframeRequests, 2);

  now += 600;
  coord.broadcastEncodedFrame(makeDelta(50_000));
  assert.equal(keyframeRequests, 3);

  coord.reset();
  peerCh.close();
});
