import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createKordonDevServer } from "../server-dev/dev-server.mjs";
import {
  MAX_MUSIC_QUEUE,
  applyVoiceMusicAction,
  computeMusicPosition,
  parseMusicSource,
  parseYouTubePlaylistId,
  parseYouTubePlaylistXml,
  parseYouTubeVideoId,
} from "../server-worker/shared/voiceMusic.js";

function connectClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue = [];
    const waiters = [];
    ws.addEventListener("open", () => {
      resolve({
        ws,
        send: (obj) => ws.send(JSON.stringify(obj)),
        nextOfType: (type, timeoutMs = 4000) => {
          const idx = queue.findIndex((m) => m.type === type);
          if (idx !== -1) return Promise.resolve(queue.splice(idx, 1)[0]);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error(`Timeout waiting for ${type}`)), timeoutMs);
            waiters.push({ type, res, timer });
          });
        },
        drain: () => queue.splice(0, queue.length),
        types: () => queue.map((m) => m.type),
        close: () => ws.close(),
      });
    });
    ws.addEventListener("message", (ev) => {
      const parsed = JSON.parse(String(ev.data));
      const idx = waiters.findIndex((w) => w.type === parsed.type);
      if (idx !== -1) {
        const w = waiters.splice(idx, 1)[0];
        clearTimeout(w.timer);
        w.res(parsed);
      } else {
        queue.push(parsed);
      }
    });
    ws.addEventListener("error", reject);
  });
}

async function run() {
  // 1. parseYouTubeVideoId unit checks
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?t=42"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=abc"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://evil.example.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(parseYouTubeVideoId("not-a-valid-video-id"), null);
  assert.equal(parseYouTubeVideoId("too-short"), null);
  assert.equal(parseYouTubeVideoId(""), null);

  // 1b. Playlist & multi-source parsers
  assert.equal(
    parseYouTubePlaylistId("https://www.youtube.com/playlist?list=PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj"),
    "PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj"
  );
  assert.equal(
    parseYouTubePlaylistId("https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj"),
    "PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj"
  );
  assert.equal(parseYouTubePlaylistId("https://evil.example.com/playlist?list=PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj"), null);

  assert.deepEqual(parseMusicSource("https://soundcloud.com/forss/flickermood"), {
    provider: "soundcloud",
    sourceUrl: "https://soundcloud.com/forss/flickermood",
  });
  assert.deepEqual(parseMusicSource("https://cdn.example.com/tracks/song.mp3?token=1"), {
    provider: "audio",
    sourceUrl: "https://cdn.example.com/tracks/song.mp3?token=1",
  });
  assert.equal(parseMusicSource("http://insecure.example.com/song.mp3"), null);
  assert.equal(parseMusicSource("https://example.com/page.html"), null);

  const sampleXml = `
    <feed>
      <entry>
        <yt:videoId>dQw4w9WgXcQ</yt:videoId>
        <title>Song &amp; Title</title>
        <author><name>Artist One</name></author>
      </entry>
      <entry>
        <yt:videoId>M7lc1UVf-VE</yt:videoId>
        <title>Second Track</title>
        <author><name>Artist &quot;Two&quot;</name></author>
      </entry>
    </feed>
  `;
  const parsedFeed = parseYouTubePlaylistXml(sampleXml, 10);
  assert.equal(parsedFeed.length, 2);
  assert.equal(parsedFeed[0].title, "Song & Title");
  assert.equal(parsedFeed[1].author, 'Artist "Two"');

  // 2. Pure reducer checks
  const actor = { clientId: "u1", nickname: "Alice" };
  let r = applyVoiceMusicAction(null, "vc-genel", { action: "enqueue", url: "https://youtu.be/dQw4w9WgXcQ", title: "Track One", author: "Artist A" }, actor, 1000);
  assert.equal(r.changed, true);
  assert.equal(r.state.current.videoId, "dQw4w9WgXcQ");
  assert.equal(r.state.playing, true);
  assert.equal(r.state.queue.length, 0);

  let state = r.state;
  assert.equal(computeMusicPosition(state, 11000), 10);

  // Queue up to MAX_MUSIC_QUEUE
  for (let i = 0; i < MAX_MUSIC_QUEUE; i += 1) {
    const id = `vid${String(i).padStart(8, "0")}`;
    r = applyVoiceMusicAction(state, "vc-genel", { action: "enqueue", videoId: id, title: `Q${i}` }, actor, 2000 + i);
    assert.equal(r.changed, true);
    state = r.state;
  }
  const overflow = applyVoiceMusicAction(state, "vc-genel", { action: "enqueue", videoId: "overflow001", title: "Nope" }, actor, 3000);
  assert.equal(overflow.changed, false);
  assert.equal(overflow.error, "MUSIC_QUEUE_FULL");

  // Pause & resume & seek
  r = applyVoiceMusicAction(state, "vc-genel", { action: "pause" }, actor, 11000);
  assert.equal(r.changed, true);
  assert.equal(r.state.playing, false);
  assert.equal(r.state.positionSec, 10);
  state = r.state;
  assert.equal(computeMusicPosition(state, 20000), 10);

  r = applyVoiceMusicAction(state, "vc-genel", { action: "seek", positionSec: 45 }, actor, 20000);
  assert.equal(r.state.positionSec, 45);
  state = r.state;

  r = applyVoiceMusicAction(state, "vc-genel", { action: "play" }, actor, 21000);
  assert.equal(r.state.playing, true);
  assert.equal(r.state.positionSec, 45);
  state = r.state;

  // Duplicate ended events advance only once
  const firstId = state.current.id;
  const secondId = state.queue[0].id;
  r = applyVoiceMusicAction(state, "vc-genel", { action: "ended", itemId: firstId }, actor, 30000);
  assert.equal(r.changed, true);
  assert.equal(r.state.current.id, secondId);
  state = r.state;
  const dup = applyVoiceMusicAction(state, "vc-genel", { action: "ended", itemId: firstId }, actor, 30100);
  assert.equal(dup.changed, false);

  // Remove queued item
  const removeTarget = state.queue[0].id;
  r = applyVoiceMusicAction(state, "vc-genel", { action: "remove", itemId: removeTarget }, actor, 30200);
  assert.equal(r.changed, true);
  assert.equal(r.state.queue.some((x) => x.id === removeTarget), false);
  state = r.state;

  // Clear
  r = applyVoiceMusicAction(state, "vc-genel", { action: "clear" }, actor, 30300);
  assert.equal(r.changed, true);
  assert.equal(r.state, null);

  // Batch enqueue (playlist) with cap enforcement
  const batchItems = Array.from({ length: 30 }, (_, i) => ({
    videoId: `plv${String(i).padStart(8, "0")}`,
    title: `Playlist Track ${i + 1}`,
    author: "List",
  }));
  r = applyVoiceMusicAction(null, "vc-genel", { action: "enqueue-batch", items: batchItems }, actor, 40000);
  assert.equal(r.changed, true);
  assert.equal(r.state.current.title, "Playlist Track 1");
  assert.equal(r.state.queue.length, MAX_MUSIC_QUEUE);

  // 3. End-to-end dev-server sync, authorization, and empty-channel auto-cleanup
  const dataFile = path.join(os.tmpdir(), `kordon-music-test-${Date.now()}.json`);
  const server = createKordonDevServer({ dataFile });
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
    const httpBase = `http://127.0.0.1:${addr.port}`;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    // Playlist endpoint validation (rejects bad IDs with 400)
    const badPlaylistRes = await fetch(`${httpBase}/api/music/playlist?list=bad`);
    assert.equal(badPlaylistRes.status, 400);
    const c1 = await connectClient(wsUrl);
    c1.send({ type: "hello", clientId: "m-owner", clientSecret: "s1", nickname: "Owner", action: "create", roomName: "MusicRoom", locale: "tr" });
    const s1 = await c1.nextOfType("room-snapshot");
    const { roomId, inviteCode } = s1.snapshot;
    const vcId = s1.snapshot.channels.find((c) => c.kind === "voice").id;

    const c2 = await connectClient(wsUrl);
    c2.send({ type: "hello", clientId: "m-peer", clientSecret: "s2", nickname: "Peer", action: "join", roomId, inviteCode });
    await c2.nextOfType("room-snapshot");

    // Non-voice participant cannot enqueue
    c1.drain();
    c2.drain();
    c2.send({ type: "music-action", channelId: vcId, action: "enqueue", videoId: "dQw4w9WgXcQ", title: "Blocked" });
    await sleep(100);
    assert.equal(c1.types().includes("music-updated"), false);

    // Join voice channel -> enqueue broadcasts to both
    c1.send({ type: "join-channel", channelId: vcId });
    await c1.nextOfType("peer-updated");
    c2.send({ type: "join-channel", channelId: vcId });
    await c2.nextOfType("peer-updated");

    c1.send({ type: "music-action", channelId: vcId, action: "enqueue", videoId: "dQw4w9WgXcQ", title: "Sync Song", author: "Artist" });
    const m1 = await c1.nextOfType("music-updated");
    const m2 = await c2.nextOfType("music-updated");
    assert.equal(m1.channelId, vcId);
    assert.equal(m1.state.current.title, "Sync Song");
    assert.equal(m2.state.current.title, "Sync Song");

    // Late joiner receives voiceMusic inside room-snapshot
    const c3 = await connectClient(wsUrl);
    c3.send({ type: "hello", clientId: "m-late", clientSecret: "s3", nickname: "Late", action: "join", roomId, inviteCode });
    const s3 = await c3.nextOfType("room-snapshot");
    assert.equal(s3.snapshot.voiceMusic?.[vcId]?.current?.title, "Sync Song");
    c3.close();

    // Leaving voice until channel is empty clears music automatically
    c1.send({ type: "join-channel", channelId: null });
    await c2.nextOfType("peer-updated");
    c2.send({ type: "join-channel", channelId: null });
    const cleared = await c1.nextOfType("music-updated");
    assert.equal(cleared.channelId, vcId);
    assert.equal(cleared.state, null);

    c1.close();
    c2.close();
  } finally {
    server.close();
    if (fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }

  console.log("VOICE MUSIC TESTS PASSED");
}

await run();
