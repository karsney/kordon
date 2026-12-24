import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createKordonDevServer } from "../server-dev/dev-server.mjs";
import {
  MAX_MUSIC_QUEUE,
  MAX_SAVED_PLAYLISTS,
  applySavedPlaylistAction,
  applyVoiceMusicAction,
  computeMusicPosition,
  parseMusicSource,
  parseSavedPlaylistSource,
  parseYouTubePlaylistHtml,
  parseYouTubePlaylistId,
  parseYouTubePlaylistXml,
  parseYouTubeRadioHtml,
  parseYouTubeRadioJson,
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

  // 1c. HTML playlist parser (dedup, unicode unescape, runs & simpleText, cap)
  const sampleHtml = [
    '{"playlistVideoRenderer":{"videoId":"dQw4w9WgXcQ","title":{"runs":[{"text":"Track \\u0026 One"}]},"shortBylineText":{"runs":[{"text":"Ch \\"A\\""}]}}}',
    '{"playlistVideoRenderer":{"videoId":"dQw4w9WgXcQ","title":{"runs":[{"text":"Duplicate"}]}}}',
    '{"playlistVideoRenderer":{"videoId":"M7lc1UVf-VE","title":{"simpleText":"Simple \\/ Two"}}}',
  ].join("");
  const parsedHtml = parseYouTubePlaylistHtml(sampleHtml, 10);
  assert.equal(parsedHtml.length, 2);
  assert.equal(parsedHtml[0].title, "Track & One");
  assert.equal(parsedHtml[0].author, 'Ch "A"');
  assert.equal(parsedHtml[1].title, "Simple / Two");

  // 1d. Radio mix HTML parser (nested accessibility object, seed exclusion, dedup)
  const sampleRadioHtml = [
    '{"playlistPanelVideoRenderer":{"title":{"accessibility":{"accessibilityData":{"label":"Seed"}},"simpleText":"Seed"},"longBylineText":{"runs":[{"text":"Artist S"}]},"videoId":"CEEy-kPqUFs"}}',
    '{"playlistPanelVideoRenderer":{"title":{"accessibility":{"accessibilityData":{"label":"Italy Forma"}},"simpleText":"Italy Forma"},"longBylineText":{"runs":[{"text":"Ati242"}]},"videoId":"eN6hMB18P1w"}}',
    '{"playlistPanelVideoRenderer":{"title":{"simpleText":"Duplicate"},"videoId":"eN6hMB18P1w"}}',
    '{"playlistPanelVideoRenderer":{"title":{"runs":[{"text":"Alt \\u0026 Track"}]},"shortBylineText":{"runs":[{"text":"Singer"}]},"videoId":"n4t7qCdiXpk"}}',
  ].join("");
  const parsedRadio = parseYouTubeRadioHtml(sampleRadioHtml, "CEEy-kPqUFs", 10);
  assert.equal(parsedRadio.length, 2);
  assert.equal(parsedRadio[0].videoId, "eN6hMB18P1w");
  assert.equal(parsedRadio[0].title, "Italy Forma");
  assert.equal(parsedRadio[0].author, "Ati242");
  assert.equal(parsedRadio[1].title, "Alt & Track");
  assert.equal(parsedRadio[1].author, "Singer");

  const parsedRadioJson = parseYouTubeRadioJson({
    contents: {
      twoColumnWatchNextResults: {
        playlist: {
          playlist: {
            contents: [
              { playlistPanelVideoRenderer: { videoId: "CEEy-kPqUFs", title: { simpleText: "Seed" }, longBylineText: { runs: [{ text: "A" }] } } },
              { playlistPanelVideoRenderer: { videoId: "eN6hMB18P1w", title: { simpleText: "Italy Forma" }, longBylineText: { runs: [{ text: "Ati242" }] } } },
              { playlistPanelVideoRenderer: { videoId: "l8u2bq6x5_4", title: { runs: [{ text: "Yarasalar" }] }, shortBylineText: { runs: [{ text: "Ati242" }] } } },
            ],
          },
        },
      },
    },
  }, "CEEy-kPqUFs", 10);
  assert.equal(parsedRadioJson.length, 2);
  assert.equal(parsedRadioJson[0].title, "Italy Forma");
  assert.equal(parsedRadioJson[1].title, "Yarasalar");

  // YouTube Music WEB_REMIX response shape + diversity preference
  const ytmMock = {
    contents: {
      singleColumnMusicWatchNextResultsRenderer: {
        tabbedRenderer: {
          watchNextTabbedResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  content: {
                    musicQueueRenderer: {
                      content: {
                        playlistPanelRenderer: {
                          contents: [
                            { playlistPanelVideoRenderer: { videoId: "CEEy-kPqUFs", title: { runs: [{ text: "Maybach" }] }, longBylineText: { runs: [{ text: "Ati242" }] } } },
                            { playlistPanelVideoRenderer: { videoId: "aaa11111111", title: { runs: [{ text: "A1" }] }, longBylineText: { runs: [{ text: "Ati242" }] } } },
                            { playlistPanelVideoRenderer: { videoId: "bbb22222222", title: { runs: [{ text: "A2" }] }, longBylineText: { runs: [{ text: "Ati242" }] } } },
                            { playlistPanelVideoRenderer: { videoId: "ccc33333333", title: { runs: [{ text: "A3" }] }, longBylineText: { runs: [{ text: "Ati242" }] } } },
                            { playlistPanelVideoRenderer: { videoId: "ddd44444444", title: { runs: [{ text: "A4" }] }, longBylineText: { runs: [{ text: "Ati242" }] } } },
                            { playlistPanelVideoRenderer: { videoId: "eee55555555", title: { runs: [{ text: "A5" }] }, longBylineText: { runs: [{ text: "Ati242" }] } } },
                            { playlistPanelVideoRenderer: { videoId: "fff66666666", title: { runs: [{ text: "U1" }] }, longBylineText: { runs: [{ text: "UZI" }] } } },
                            { playlistPanelVideoRenderer: { videoId: "ggg77777777", title: { runs: [{ text: "M1" }] }, longBylineText: { runs: [{ text: "Motive" }] } } },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        },
      },
    },
  };
  const parsedYtm = parseYouTubeRadioJson(ytmMock, "CEEy-kPqUFs", 6);
  assert.equal(parsedYtm.length, 6);
  assert.equal(parsedYtm.some((x) => x.author === "UZI"), true);
  assert.equal(parsedYtm.some((x) => x.author === "Motive"), true);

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
  assert.equal(r.state.current, null);
  assert.equal(r.state.queue.length, 0);
  assert.ok(r.state.history.length >= 1, "clear should preserve played history");

  // Clear history when idle removes state completely
  r = applyVoiceMusicAction(r.state, "vc-genel", { action: "clear-history" }, actor, 30350);
  assert.equal(r.changed, true);
  assert.equal(r.state, null);

  // Batch enqueue (playlist) with cap enforcement (MAX_MUSIC_QUEUE = 100)
  const batchItems = Array.from({ length: 120 }, (_, i) => ({
    videoId: `plv${String(i).padStart(8, "0")}`,
    title: `Playlist Track ${i + 1}`,
    author: "List",
  }));
  r = applyVoiceMusicAction(null, "vc-genel", { action: "enqueue-batch", items: batchItems }, actor, 40000);
  assert.equal(r.changed, true);
  assert.equal(r.state.current.title, "Playlist Track 1");
  assert.equal(r.state.queue.length, MAX_MUSIC_QUEUE);

  // Skip expectedItemId race guard + history preservation when queue empties
  let st = applyVoiceMusicAction(null, "vc-genel", { action: "enqueue", videoId: "aaa11111111", title: "A" }, actor, 50000).state;
  st = applyVoiceMusicAction(st, "vc-genel", { action: "enqueue", videoId: "bbb22222222", title: "B" }, actor, 50001).state;
  st = applyVoiceMusicAction(st, "vc-genel", { action: "enqueue", videoId: "ccc33333333", title: "C" }, actor, 50002).state;

  const staleSkip = applyVoiceMusicAction(st, "vc-genel", { action: "skip", expectedItemId: "wrong-id" }, actor, 50010);
  assert.equal(staleSkip.changed, false);

  const okSkip = applyVoiceMusicAction(st, "vc-genel", { action: "skip", expectedItemId: st.current.id }, actor, 50011);
  assert.equal(okSkip.changed, true);
  assert.equal(okSkip.state.current.title, "B");
  assert.equal(okSkip.state.history.length, 1);
  assert.equal(okSkip.state.history[0].title, "A");
  st = okSkip.state;

  // Reorder race-safe ID move (C before B's next item / moving queue items)
  st = applyVoiceMusicAction(st, "vc-genel", { action: "enqueue", videoId: "ddd44444444", title: "D" }, actor, 50012).state;
  const cId = st.queue[0].id;
  const dId = st.queue[1].id;
  const reordered = applyVoiceMusicAction(st, "vc-genel", { action: "reorder", itemId: dId, targetItemId: cId, position: "before" }, actor, 50013);
  assert.equal(reordered.changed, true);
  assert.equal(reordered.state.queue[0].title, "D");
  assert.equal(reordered.state.queue[1].title, "C");
  st = reordered.state;

  // Play-next moves queued item to index 0
  const movedNext = applyVoiceMusicAction(st, "vc-genel", { action: "play-next", itemId: cId }, actor, 50014);
  assert.equal(movedNext.changed, true);
  assert.equal(movedNext.state.queue[0].title, "C");
  st = movedNext.state;

  // Play-next with new track inserts at index 0
  const insertedNext = applyVoiceMusicAction(st, "vc-genel", { action: "play-next", videoId: "eee55555555", title: "E" }, actor, 50015);
  assert.equal(insertedNext.changed, true);
  assert.equal(insertedNext.state.queue[0].title, "E");
  st = insertedNext.state;

  // Jump backward from history mints a fresh ID so stale ended cannot skip it
  const oldHistId = st.history[0].id;
  const jumpedBack = applyVoiceMusicAction(st, "vc-genel", { action: "jump", itemId: oldHistId }, actor, 50016);
  assert.equal(jumpedBack.changed, true);
  assert.equal(jumpedBack.state.current.title, "A");
  assert.notEqual(jumpedBack.state.current.id, oldHistId);
  const staleEndedOnReplay = applyVoiceMusicAction(jumpedBack.state, "vc-genel", { action: "ended", itemId: oldHistId }, actor, 50017);
  assert.equal(staleEndedOnReplay.changed, false);
  st = jumpedBack.state;

  // Jump on current restarts at 0
  const restarted = applyVoiceMusicAction(st, "vc-genel", { action: "jump", itemId: st.current.id }, actor, 50020);
  assert.equal(restarted.changed, true);
  assert.equal(restarted.state.positionSec, 0);

  // Replace-batch swaps queue while preserving current in history
  const replaced = applyVoiceMusicAction(st, "vc-genel", { action: "replace-batch", items: [{ videoId: "fff66666666", title: "New1" }, { videoId: "ggg77777777", title: "New2" }] }, actor, 50030);
  assert.equal(replaced.changed, true);
  assert.equal(replaced.state.current.title, "New1");
  assert.equal(replaced.state.queue.length, 1);
  assert.equal(replaced.state.history.at(-1).title, "A");

  // Shuffle no-op on < 2 queued items, swaps order on >= 2 items preserving current & history
  const noShuffle = applyVoiceMusicAction(replaced.state, "vc-genel", { action: "shuffle" }, actor, 50030);
  assert.equal(noShuffle.changed, false);
  let shufBase = applyVoiceMusicAction(replaced.state, "vc-genel", { action: "enqueue", videoId: "hhh88888888", title: "New3" }, actor, 50030).state;
  const beforeIds = shufBase.queue.map((q) => q.id).join(",");
  const shuffled = applyVoiceMusicAction(shufBase, "vc-genel", { action: "shuffle" }, actor, 50030);
  assert.equal(shuffled.changed, true);
  assert.equal(shuffled.state.current.title, "New1");
  assert.notEqual(shuffled.state.queue.map((q) => q.id).join(","), beforeIds);
  assert.equal(shuffled.state.history.length, shufBase.history.length);

  // Skipping last item preserves history with current: null
  let lastSt = applyVoiceMusicAction(replaced.state, "vc-genel", { action: "skip" }, actor, 50031).state;
  lastSt = applyVoiceMusicAction(lastSt, "vc-genel", { action: "skip" }, actor, 50032).state;
  assert.equal(lastSt.current, null);
  assert.equal(lastSt.queue.length, 0);
  assert.ok(lastSt.history.length >= 2);

  // 2b. Saved playlists reducer (save, duplicate, cap, rename/delete auth)
  const peerActor = { clientId: "u2", nickname: "Bob" };
  let pls = [];
  let pr = applySavedPlaylistAction(pls, { action: "save", name: "Roadtrip", url: "https://music.youtube.com/playlist?list=PL11111111111" }, peerActor, "member", 60000);
  assert.equal(pr.changed, true);
  assert.equal(pr.playlists.length, 1);
  pls = pr.playlists;

  const dupPl = applySavedPlaylistAction(pls, { action: "save", name: "Dup", url: "https://www.youtube.com/playlist?list=PL11111111111" }, actor, "owner", 60001);
  assert.equal(dupPl.changed, false);
  assert.equal(dupPl.error, "PLAYLIST_DUPLICATE");

  const thirdPartyDel = applySavedPlaylistAction(pls, { action: "delete", id: pls[0].id }, { clientId: "u3", nickname: "Eve" }, "member", 60002);
  assert.equal(thirdPartyDel.changed, false);
  assert.equal(thirdPartyDel.error, "FORBIDDEN");

  const adminDel = applySavedPlaylistAction(pls, { action: "delete", id: pls[0].id }, actor, "admin", 60003);
  assert.equal(adminDel.changed, true);
  assert.equal(adminDel.playlists.length, 0);

  let fullPls = [];
  for (let i = 0; i < MAX_SAVED_PLAYLISTS; i += 1) {
    const res = applySavedPlaylistAction(fullPls, { action: "save", name: `L${i}`, url: `https://www.youtube.com/playlist?list=PL${String(i).padStart(12, "0")}` }, actor, "owner", 61000 + i);
    assert.equal(res.changed, true);
    fullPls = res.playlists;
  }
  const overPl = applySavedPlaylistAction(fullPls, { action: "save", name: "Over", url: "https://www.youtube.com/playlist?list=PL999999999999" }, actor, "owner", 62000);
  assert.equal(overPl.changed, false);
  assert.equal(overPl.error, "PLAYLIST_LIMIT_REACHED");

  // 2c. Universal saved playlists (SoundCloud set + direct audio + duplicate check)
  assert.deepEqual(parseSavedPlaylistSource("https://soundcloud.com/forss/sets/soulhack"), {
    kind: "soundcloud",
    url: "https://soundcloud.com/forss/sets/soulhack",
  });
  assert.deepEqual(parseSavedPlaylistSource("https://cdn.example.com/live/mix.mp3"), {
    kind: "audio",
    url: "https://cdn.example.com/live/mix.mp3",
  });
  assert.equal(parseSavedPlaylistSource("http://insecure.example.com/live.mp3"), null);
  let uniPls = [];
  let ur = applySavedPlaylistAction(uniPls, { action: "save", name: "SC Set", url: "https://soundcloud.com/forss/sets/soulhack" }, actor, "owner", 63000);
  assert.equal(ur.changed, true);
  assert.equal(ur.playlists[0].kind, "soundcloud");
  uniPls = ur.playlists;
  const dupSc = applySavedPlaylistAction(uniPls, { action: "save", name: "SC Dup", url: "https://soundcloud.com/forss/sets/soulhack" }, actor, "owner", 63001);
  assert.equal(dupSc.changed, false);
  assert.equal(dupSc.error, "PLAYLIST_DUPLICATE");
  ur = applySavedPlaylistAction(uniPls, { action: "save", name: "Radio", url: "https://cdn.example.com/live/mix.mp3" }, actor, "owner", 63002);
  assert.equal(ur.changed, true);
  assert.equal(ur.playlists[1].kind, "audio");

  // 3. End-to-end dev-server sync, authorization, and empty-channel auto-cleanup
  const dataFile = path.join(os.tmpdir(), `kordon-music-test-${Date.now()}.json`);
  const server = createKordonDevServer({ dataFile });
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
    const httpBase = `http://127.0.0.1:${addr.port}`;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    // Playlist & Radio endpoint validation (rejects bad IDs with 400)
    const badPlaylistRes = await fetch(`${httpBase}/api/music/playlist?list=bad`);
    assert.equal(badPlaylistRes.status, 400);
    const badRadioRes = await fetch(`${httpBase}/api/music/radio?v=bad`);
    assert.equal(badRadioRes.status, 400);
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

    // Save & delete playlist syncs via music-playlists-updated
    c1.send({ type: "music-playlist", action: "save", name: "Chill", url: "https://www.youtube.com/playlist?list=PL1234567890AB" });
    const pl1 = await c1.nextOfType("music-playlists-updated");
    const pl2 = await c2.nextOfType("music-playlists-updated");
    assert.equal(pl1.playlists.length, 1);
    assert.equal(pl2.playlists[0].name, "Chill");

    // Non-creator member cannot delete owner's saved playlist
    c2.send({ type: "music-playlist", action: "delete", id: pl1.playlists[0].id });
    const forbidErr = await c2.nextOfType("error");
    assert.equal(forbidErr.code, "FORBIDDEN");

    // Owner deletes saved playlist
    c1.send({ type: "music-playlist", action: "delete", id: pl1.playlists[0].id });
    const plDel = await c2.nextOfType("music-playlists-updated");
    assert.equal(plDel.playlists.length, 0);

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
