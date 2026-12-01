import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const { outputFiles } = await build({
  stdin: {
    contents: [
      'export { parseH264LoopbackPacket, chunkH264Frame, H264FrameReassembler } from "./src/lib/h264Wire.ts";',
    ].join("\n"),
    resolveDir: rootDir,
  },
  bundle: true,
  format: "esm",
  write: false,
  logLevel: "silent",
});

const { parseH264LoopbackPacket, chunkH264Frame, H264FrameReassembler } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

function makeLoopbackBuffer({ width, height, fmt = 3, timestampUs, flags, payload }) {
  const buf = new ArrayBuffer(24 + payload.byteLength);
  const view = new DataView(buf);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  view.setUint32(8, fmt, true);
  view.setBigUint64(12, BigInt(timestampUs), true);
  view.setUint32(20, flags, true);
  new Uint8Array(buf, 24).set(payload);
  return buf;
}

function makePatternPayload(size, seed = 17) {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    out[i] = (i * 31 + seed) & 0xff;
  }
  return out;
}

test("parseH264LoopbackPacket decodes 24-byte LE header and rejects invalid packets", () => {
  const payload = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x28]);
  const buf = makeLoopbackBuffer({
    width: 1920,
    height: 1080,
    fmt: 3,
    timestampUs: 987_654_321,
    flags: 1,
    payload,
  });

  const parsed = parseH264LoopbackPacket(buf);
  assert.ok(parsed);
  assert.equal(parsed.width, 1920);
  assert.equal(parsed.height, 1080);
  assert.equal(parsed.timestampUs, 987_654_321);
  assert.equal(parsed.isKeyframe, true);
  assert.deepEqual(parsed.payload, payload);

  const deltaBuf = makeLoopbackBuffer({
    width: 1280,
    height: 720,
    fmt: 3,
    timestampUs: 1234,
    flags: 0,
    payload: new Uint8Array([0x00, 0x00, 0x01, 0x41]),
  });
  const delta = parseH264LoopbackPacket(deltaBuf);
  assert.ok(delta);
  assert.equal(delta.isKeyframe, false);

  assert.equal(parseH264LoopbackPacket(new ArrayBuffer(24)), null);
  assert.equal(
    parseH264LoopbackPacket(
      makeLoopbackBuffer({ width: 1280, height: 720, fmt: 2, timestampUs: 1, flags: 0, payload })
    ),
    null
  );
  assert.equal(
    parseH264LoopbackPacket(
      makeLoopbackBuffer({ width: 0, height: 720, fmt: 3, timestampUs: 1, flags: 0, payload })
    ),
    null
  );
});

test("chunkH264Frame splits large 85 KB frame and H264FrameReassembler restores it", () => {
  const payload = makePatternPayload(85 * 1024, 5);
  const pkt = {
    width: 2560,
    height: 1440,
    timestampUs: 4_500_000,
    isKeyframe: true,
    payload,
  };

  const chunks = chunkH264Frame(pkt, 42, 16000);
  assert.equal(chunks.length, Math.ceil((85 * 1024) / 16000));

  const view0 = new DataView(chunks[0].buffer, chunks[0].byteOffset, chunks[0].byteLength);
  assert.equal(view0.getUint32(0, true), 42);
  assert.equal(view0.getUint16(4, true), 0);
  assert.equal(view0.getUint16(6, true), chunks.length);
  assert.equal(view0.getUint32(8, true), 1);
  assert.equal(view0.getUint32(12, true), 2560);
  assert.equal(view0.getUint32(16, true), 1440);
  assert.equal(Number(view0.getBigUint64(20, true)), 4_500_000);
  assert.equal(chunks[0].byteLength, 12 + 16 + 16000);

  const view1 = new DataView(chunks[1].buffer, chunks[1].byteOffset, chunks[1].byteLength);
  assert.equal(view1.getUint16(4, true), 1);
  assert.equal(chunks[1].byteLength, 12 + 16000);

  const reassembler = new H264FrameReassembler();
  for (let i = 0; i < chunks.length - 1; i += 1) {
    const res = reassembler.pushChunk(chunks[i]);
    assert.equal(res.frame, null);
    assert.equal(res.dropped, false);
  }
  const done = reassembler.pushChunk(chunks[chunks.length - 1]);
  assert.equal(done.dropped, false);
  assert.ok(done.frame);
  assert.equal(done.frame.frameId, 42);
  assert.equal(done.frame.width, 2560);
  assert.equal(done.frame.height, 1440);
  assert.equal(done.frame.timestampUs, 4_500_000);
  assert.equal(done.frame.isKeyframe, true);
  assert.deepEqual(done.frame.payload, payload);
  assert.equal(reassembler.pendingCount(), 0);
});

test("H264FrameReassembler handles out-of-order chunks including chunk 0 arriving last", () => {
  const payload = makePatternPayload(50_000, 99);
  const pkt = {
    width: 1920,
    height: 1080,
    timestampUs: 88_000,
    isKeyframe: false,
    payload,
  };
  const chunks = chunkH264Frame(pkt, 7, 16000);
  assert.equal(chunks.length, 4);

  const reassembler = new H264FrameReassembler();
  assert.equal(reassembler.pushChunk(chunks[3]).frame, null);
  assert.equal(reassembler.pushChunk(chunks[1]).frame, null);
  assert.equal(reassembler.pushChunk(chunks[2]).frame, null);
  const res = reassembler.pushChunk(chunks[0]);

  assert.equal(res.dropped, false);
  assert.ok(res.frame);
  assert.equal(res.frame.width, 1920);
  assert.equal(res.frame.height, 1080);
  assert.equal(res.frame.timestampUs, 88_000);
  assert.equal(res.frame.isKeyframe, false);
  assert.deepEqual(res.frame.payload, payload);
});

test("H264FrameReassembler evicts lost frames without leaking and signals dropped=true", () => {
  const reassembler = new H264FrameReassembler();
  const deltaPayload = makePatternPayload(40_000, 11);

  // Frame 1 loses chunk 1
  const f1 = chunkH264Frame({ width: 1280, height: 720, timestampUs: 1000, isKeyframe: false, payload: deltaPayload }, 1, 16000);
  assert.deepEqual(reassembler.pushChunk(f1[0]), { frame: null, dropped: false });
  assert.equal(reassembler.pendingCount(), 1);

  // Frame 2 completes cleanly -> drops incomplete older frame 1 and reports dropped=true
  const f2 = chunkH264Frame({ width: 1280, height: 720, timestampUs: 2000, isKeyframe: false, payload: makePatternPayload(1000, 22) }, 2, 16000);
  const res2 = reassembler.pushChunk(f2[0]);
  assert.equal(res2.dropped, true);
  assert.ok(res2.frame);
  assert.equal(res2.frame.frameId, 2);
  assert.equal(reassembler.pendingCount(), 0);

  // Queue > 4 incomplete frames -> bounded at 4 and sets dropped=true
  for (let id = 10; id <= 14; id += 1) {
    const chunks = chunkH264Frame({ width: 1280, height: 720, timestampUs: id * 1000, isKeyframe: false, payload: deltaPayload }, id, 16000);
    const res = reassembler.pushChunk(chunks[0]);
    if (id < 14) {
      assert.equal(res.dropped, false);
    } else {
      assert.equal(res.dropped, true);
    }
  }
  assert.ok(reassembler.pendingCount() <= 4);

  // New keyframe immediately drops older pending incomplete frames and signals dropped=true
  const key = chunkH264Frame({ width: 1920, height: 1080, timestampUs: 99_000, isKeyframe: true, payload: deltaPayload }, 20, 16000);
  const keyStart = reassembler.pushChunk(key[0]);
  assert.equal(keyStart.dropped, true);
  assert.equal(reassembler.pendingCount(), 1);
});
