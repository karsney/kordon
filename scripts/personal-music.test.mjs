import assert from "node:assert/strict";
import { applyVoiceMusicAction } from "../server-worker/shared/voiceMusic.js";
import {
  MAX_LIKED_TRACKS,
  MAX_PERSONAL_PLAYLISTS,
  addTrackToPersonalPlaylist,
  createPersonalPlaylist,
  deletePersonalPlaylist,
  emptyPersonalLibrary,
  getTrackKey,
  isTrackInPersonalPlaylist,
  isTrackLiked,
  removeTrackFromPersonalPlaylist,
  restorePersonalPlaylist,
  toPersonalTrack,
  toggleLikedTrack,
} from "../src/lib/personalMusicLibrary.ts";

// Canonical keys
assert.equal(getTrackKey({ provider: "youtube", videoId: "dQw4w9WgXcQ" }), "yt:dQw4w9WgXcQ");
assert.equal(
  getTrackKey({ provider: "soundcloud", sourceUrl: "https://soundcloud.com/artist/track" }),
  "sc:https://soundcloud.com/artist/track"
);
assert.equal(
  getTrackKey({ provider: "audio", sourceUrl: "https://cdn.example.com/song.mp3" }),
  "audio:https://cdn.example.com/song.mp3"
);
assert.equal(getTrackKey({ provider: "audio", sourceUrl: "http://insecure.example.com/song.mp3" }), "");

// Normalization
const ytTrack = toPersonalTrack({ videoId: "dQw4w9WgXcQ", title: "  Test Song  ", author: "Artist" }, 100);
assert.ok(ytTrack);
assert.equal(ytTrack.key, "yt:dQw4w9WgXcQ");
assert.equal(ytTrack.title, "Test Song");

const scTrack = toPersonalTrack(
  { provider: "soundcloud", videoId: "", sourceUrl: "https://soundcloud.com/artist/track", title: "SC Track", author: "Artist" },
  200
);
assert.ok(scTrack);
assert.equal(scTrack.key, "sc:https://soundcloud.com/artist/track");

// Like / unlike dedupe
let lib = emptyPersonalLibrary();
assert.equal(isTrackLiked(lib, ytTrack), false);
const likedRes = toggleLikedTrack(lib, ytTrack);
assert.equal(likedRes.liked, true);
lib = likedRes.library;
assert.equal(lib.liked.length, 1);
assert.equal(isTrackLiked(lib, ytTrack), true);
const unlikedRes = toggleLikedTrack(lib, ytTrack);
assert.equal(unlikedRes.liked, false);
lib = unlikedRes.library;
assert.equal(lib.liked.length, 0);

// Create personal playlist with initial track & duplicate check
const badName = createPersonalPlaylist(lib, "   ");
assert.equal(badName.error, "invalidName");
const created = createPersonalPlaylist(lib, "Favorites", ytTrack, 300);
assert.equal(created.error, null);
assert.ok(created.playlist);
assert.equal(created.playlist.tracks.length, 1);
lib = created.library;
const dupName = createPersonalPlaylist(lib, "favorites");
assert.equal(dupName.error, "duplicate");

// Add / duplicate / remove track in playlist
const dupTrack = addTrackToPersonalPlaylist(lib, created.playlist.id, ytTrack, 350);
assert.equal(dupTrack.error, "duplicate");
assert.equal(dupTrack.added, false);

const addSc = addTrackToPersonalPlaylist(lib, created.playlist.id, scTrack, 400);
assert.equal(addSc.error, null);
assert.equal(addSc.added, true);
lib = addSc.library;
assert.equal(isTrackInPersonalPlaylist(lib, created.playlist.id, scTrack), true);

lib = removeTrackFromPersonalPlaylist(lib, created.playlist.id, ytTrack.key, 450);
assert.equal(isTrackInPersonalPlaylist(lib, created.playlist.id, ytTrack), false);
assert.equal(isTrackInPersonalPlaylist(lib, created.playlist.id, scTrack), true);

// Limit check
let fillLib = emptyPersonalLibrary();
for (let i = 0; i < MAX_PERSONAL_PLAYLISTS; i += 1) {
  const res = createPersonalPlaylist(fillLib, `List ${i}`, null, 1000 + i);
  assert.equal(res.error, null);
  fillLib = res.library;
}
const overLimit = createPersonalPlaylist(fillLib, "Overflow", null, 2000);
assert.equal(overLimit.error, "limitReached");

// Delete and restore playlist
const deletedRef = lib.playlists[0];
lib = deletePersonalPlaylist(lib, created.playlist.id);
assert.equal(lib.playlists.length, 0);
lib = restorePersonalPlaylist(lib, deletedRef);
assert.equal(lib.playlists.length, 1);
assert.equal(lib.playlists[0].name, "Favorites");

// Liked songs hard limit does not silently drop oldest track
let fullLikes = emptyPersonalLibrary();
for (let i = 0; i < MAX_LIKED_TRACKS; i += 1) {
  const t = toPersonalTrack({ sourceUrl: `https://cdn.example.com/s${i}.mp3`, title: `Song ${i}`, author: "A" }, i);
  const r = toggleLikedTrack(fullLikes, t);
  assert.equal(r.liked, true);
  fullLikes = r.library;
}
const extraLike = toPersonalTrack({ sourceUrl: "https://cdn.example.com/extra.mp3", title: "Extra", author: "A" }, 9999);
const blockedLike = toggleLikedTrack(fullLikes, extraLike);
assert.equal(blockedLike.liked, false);
assert.equal(blockedLike.limitReached, true);
assert.equal(blockedLike.library.liked.length, MAX_LIKED_TRACKS);

// Solo-mode reducer flow with SoundCloud/audio omitted videoId
const actor = { clientId: "local", nickname: "You" };
const soloStart = applyVoiceMusicAction(
  null,
  "solo",
  {
    action: "replace-batch",
    items: [
      { provider: "youtube", videoId: "dQw4w9WgXcQ", title: "One", author: "A" },
      { provider: "soundcloud", sourceUrl: "https://soundcloud.com/artist/track", title: "Two", author: "B" },
    ],
  },
  actor,
  10000
);
assert.equal(soloStart.changed, true);
assert.equal(soloStart.state.current.title, "One");
assert.equal(soloStart.state.queue.length, 1);
assert.equal(soloStart.state.queue[0].provider, "soundcloud");

// Play-now via play-next + skip preserves existing queue
const queuedNext = applyVoiceMusicAction(
  soloStart.state,
  "solo",
  { action: "play-next", sourceUrl: "https://cdn.example.com/now.mp3", title: "Now", author: "C" },
  actor,
  11000
);
const skippedToNow = applyVoiceMusicAction(
  queuedNext.state,
  "solo",
  { action: "skip", expectedItemId: soloStart.state.current.id },
  actor,
  11001
);
assert.equal(skippedToNow.state.current.title, "Now");
assert.equal(skippedToNow.state.queue.length, 1);
assert.equal(skippedToNow.state.queue[0].title, "Two");

// Auto-pause on joining voice channel preserves queue and position
const soloPaused = applyVoiceMusicAction(soloStart.state, "solo", { action: "pause" }, actor, 15000);
assert.equal(soloPaused.changed, true);
assert.equal(soloPaused.state.playing, false);
assert.equal(soloPaused.state.positionSec, 5);
assert.equal(soloPaused.state.queue.length, 1);

console.log("PERSONAL MUSIC TESTS PASSED");
