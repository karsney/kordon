import assert from "node:assert/strict";
import { isBroadcastMention, isPersonalMention, messageMentionsMember } from "../src/lib/mentions.ts";
import { bindChatMentions } from "../server-worker/shared/chatIdentities.js";
import {
  resolveMentionTarget,
  resolveMentionTokenTargets,
  resolveMessageAuthor,
  resolveReplyNickname,
} from "../src/lib/profileTargets.ts";
import {
  addUnread,
  addUnreadDelta,
  clearUnreadChannel,
  clearUnreadRoom,
  markSeenMessage,
  mentionCountsByRoom,
} from "../src/lib/unreadState.ts";
import {
  isMutedIn,
  resolveNotificationPrefs,
  shouldNotifyForServer,
  shouldPlayMessageCue,
  shouldRequestAttention,
  toggleMutedChannel,
  unreadDelta,
} from "../src/lib/notificationPolicy.ts";

const results = [];
const test = (name, fn) => {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.error(`FAIL ${name} :: ${err.message}`);
  }
};

test("bound mentions track the same member through a rename and edit", () => {
  const original = { clientId: "a", nickname: "Cobolokko" };
  const renamed = { ...original, nickname: "karsney" };
  const namesake = { clientId: "b", nickname: original.nickname };
  const text = "@Cobolokko! @all https://example.com/@Cobolokko";
  const ids = bindChatMentions(text, [], [original]);
  assert.deepEqual(ids, { cobolokko: "a" });
  assert.deepEqual(bindChatMentions("@Cobolokko", [], [original, namesake]), {});
  assert.deepEqual(bindChatMentions("edited @Cobolokko", [], [renamed, namesake], ids), ids);
  assert.deepEqual(bindChatMentions("no mention", [], [renamed, namesake], ids), {});
  assert.equal(messageMentionsMember(text, renamed.nickname, renamed.clientId, ids), true);
  assert.equal(messageMentionsMember(text, namesake.nickname, namesake.clientId, ids), false);
});

test("quotes use the parent identity or their saved identity after eviction", () => {
  const parent = { id: "m", clientId: "a", nickname: "Old name" };
  const quote = { id: "m", nickname: parent.nickname, text: "hello" };
  const live = { ...parent, nickname: "Live name" };
  const offline = { ...parent, nickname: "Roster name" };
  assert.equal(resolveReplyNickname(quote, parent, [live], [offline]), "Live name");
  assert.equal(resolveReplyNickname({ ...quote, clientId: "a" }, undefined, [], [offline]), "Roster name");
  assert.equal(resolveReplyNickname(quote, undefined, [live], [offline]), "Old name");
});

test("personal mention is an exact token", () => {
  assert.equal(isPersonalMention("selam @Ben", "Ben"), true);
  assert.equal(isPersonalMention("@Ben, akşam görüşürüz", "Ben"), true);
  assert.equal(isPersonalMention("@Benjamin selam", "Ben"), false);
  assert.equal(isPersonalMention("eposta ben@kordon.dev", "Ben"), false);
  assert.equal(isPersonalMention("@ben ve @ada", "Ben"), true);
});

test("broadcast mention accepts all/herkes and rejects self-like names", () => {
  assert.equal(isBroadcastMention("@all toplantı"), true);
  assert.equal(isBroadcastMention("(@herkes) bakın"), true);
  assert.equal(isBroadcastMention("@all🔥 yayın"), true);
  assert.equal(isBroadcastMention("@ally selam"), false);
});

test("server notification preferences only affect delivery for their own server", () => {
  const settings = { serverNotifications: {
    muted: { muted: true, mode: "all" },
    tagged: { mode: "mentions" },
    disabled: { mode: "off" },
    reenabled: { muted: false, mode: "mentions" },
  } };
  assert.equal(shouldNotifyForServer({}, "room", false), true);
  assert.equal(shouldNotifyForServer(settings, "other", false), true);
  assert.equal(shouldNotifyForServer(settings, "muted", true), false);
  assert.equal(shouldNotifyForServer(settings, "tagged", false), false);
  assert.equal(shouldNotifyForServer(settings, "tagged", true), true);
  assert.equal(shouldNotifyForServer(settings, "disabled", true), false);
  assert.equal(shouldNotifyForServer(settings, "reenabled", false), false);
  assert.equal(shouldNotifyForServer(settings, "reenabled", true), true);
});

test("unread counters are per server and per channel", () => {
  let state = {};
  state = addUnread(state, "room-a", "genel", true);
  state = addUnread(state, "room-a", "genel", false);
  state = addUnread(state, "room-a", "rastgele", false);
  state = addUnread(state, "room-b", "genel", true);
  assert.deepEqual(state["room-a"]["genel"], { total: 2, mentions: 1 });
  assert.deepEqual(state["room-a"]["rastgele"], { total: 1, mentions: 0 });
  assert.deepEqual(state["room-b"]["genel"], { total: 1, mentions: 1 });
});

test("reading one channel keeps sibling channels and other servers", () => {
  let state = {};
  state = addUnread(state, "room-a", "genel", true);
  state = addUnread(state, "room-a", "rastgele", true);
  state = addUnread(state, "room-b", "genel", true);
  state = clearUnreadChannel(state, "room-a", "genel");
  assert.equal(state["room-a"]["genel"], undefined);
  assert.deepEqual(state["room-a"]["rastgele"], { total: 1, mentions: 1 });
  assert.deepEqual(state["room-b"]["genel"], { total: 1, mentions: 1 });
});

test("clearing a server removes its badge without touching others", () => {
  let state = {};
  state = addUnread(state, "room-a", "genel", true);
  state = addUnread(state, "room-b", "genel", true);
  state = clearUnreadRoom(state, "room-a");
  assert.equal(state["room-a"], undefined);
  assert.deepEqual(mentionCountsByRoom(state), { "room-b": 1 });
});

test("server badge aggregates mentions and omits zero counts", () => {
  let state = {};
  state = addUnread(state, "room-a", "genel", true);
  state = addUnread(state, "room-a", "genel", false);
  state = addUnread(state, "room-a", "rastgele", true);
  state = addUnread(state, "room-b", "genel", false);
  assert.deepEqual(mentionCountsByRoom(state), { "room-a": 2 });
});

test("replayed message ids count once and the seen guard is bounded", () => {
  const seen = new Set();
  const order = [];
  assert.equal(markSeenMessage(seen, order, "room-a:m1", 2), true);
  assert.equal(markSeenMessage(seen, order, "room-a:m1", 2), false);
  assert.equal(markSeenMessage(seen, order, "room-a:m2", 2), true);
  assert.equal(markSeenMessage(seen, order, "room-a:m3", 2), true);
  assert.equal(seen.has("room-a:m1"), false);
  assert.equal(markSeenMessage(seen, order, "room-a:m3", 2), false);
});

const peer = (clientId, nickname, extra = {}) => ({
  clientId, nickname, channelId: null, muted: false, deafened: false, streaming: false,
  isOwner: false, role: "member", presenceStatus: "online", ...extra,
});

test("author identity uses client id, not a reused nickname", () => {
  const live = peer("ada", "Ada Yeni");
  const members = [
    { clientId: "ada", nickname: "Ada Eski", isOwner: false, role: "member", lastSeenAt: 0 },
  ];
  const author = resolveMessageAuthor(
    { id: "m1", channelId: "genel", clientId: "ada", nickname: "Ada Eski", text: "x", createdAt: 1 },
    [live],
    members
  );
  assert.equal(author.peer.clientId, "ada");
  assert.equal(author.peer.nickname, "Ada Yeni");
  assert.equal(author.offline, false);
});

test("removed author falls back to public message metadata with no voice state", () => {
  const author = resolveMessageAuthor(
    { id: "m2", channelId: "genel", clientId: "gone", nickname: "Eski Kişi", avatarColor: "#123456", text: "x", createdAt: 1 },
    [],
    []
  );
  assert.equal(author.legacy, true);
  assert.equal(author.offline, true);
  assert.equal(author.peer.nickname, "Eski Kişi");
  assert.equal(author.peer.avatarUrl, undefined);
  assert.equal(author.peer.channelId, null);
});

test("offline roster mention resolves to an offline card", () => {
  const target = resolveMentionTarget(
    [peer("me", "Ben")],
    [{ clientId: "deniz", nickname: "Deniz", isOwner: false, role: "member", lastSeenAt: 0 }],
    "deniz"
  );
  assert.equal(target?.peer.clientId, "deniz");
  assert.equal(target?.offline, true);
});

test("ambiguous mention nickname stays unresolved instead of guessing", () => {
  const peers = [peer("a", "Ada"), peer("b", "Ada")];
  assert.equal(resolveMentionTarget(peers, [], "Ada"), null);
  const mixed = resolveMentionTarget(
    [peer("a", "Ada")],
    [{ clientId: "b", nickname: "Ada", isOwner: false, role: "member", lastSeenAt: 0 }],
    "Ada"
  );
  assert.equal(mixed, null);
});

test("ambiguous mention offers distinct live and roster profiles once each", () => {
  const peers = [peer("a", "Ada"), peer("b", "Ada")];
  const members = [peer("a", "Ada"), peer("c", "Ada"), peer("other", "Ece")];
  const targets = resolveMentionTokenTargets(peers, members, "@Ada,!🔥");
  assert.deepEqual(targets.map(({ peer, offline }) => [peer.clientId, offline]), [
    ["a", false], ["b", false], ["c", true],
  ]);
});

test("notification defaults keep curated groups on", () => {
  assert.deepEqual(resolveNotificationPrefs({}), {
    desktopAttention: true,
    showUnreadBadges: true,
    messageSound: true,
    mentionSound: true,
    peerPresenceSound: true,
    streamSound: true,
    viewerSound: false,
    suppressBroadcastMention: false,
  });
});

test("notification switches override defaults per group", () => {
  const prefs = resolveNotificationPrefs({
    muteNormalMessageSounds: true,
    mentionSound: false,
    peerPresenceSound: false,
    streamSound: false,
    viewerSound: true,
    desktopAttention: false,
    showUnreadBadges: false,
    suppressBroadcastMention: true,
  });
  assert.equal(prefs.messageSound, false);
  assert.equal(prefs.mentionSound, false);
  assert.equal(prefs.peerPresenceSound, false);
  assert.equal(prefs.streamSound, false);
  assert.equal(prefs.viewerSound, true);
  assert.equal(prefs.desktopAttention, false);
  assert.equal(prefs.showUnreadBadges, false);
  assert.equal(prefs.suppressBroadcastMention, true);
});

test("muted channel raises only the mention badge", () => {
  assert.deepEqual(unreadDelta(false, false), { total: 1, mention: 0 });
  assert.deepEqual(unreadDelta(false, true), { total: 1, mention: 1 });
  assert.deepEqual(unreadDelta(true, false), { total: 0, mention: 0 });
  assert.deepEqual(unreadDelta(true, true), { total: 0, mention: 1 });
});

test("a quiet muted message leaves the unread state untouched", () => {
  const state = addUnread({}, "room-a", "genel", false);
  assert.equal(addUnreadDelta(state, "room-a", "genel", 0, 0), state);
  const muted = addUnreadDelta(state, "room-a", "genel", 0, 1);
  assert.deepEqual(muted["room-a"].genel, { total: 1, mentions: 1 });
});

test("message cue respects mute, active channel and switches", () => {
  const prefs = resolveNotificationPrefs({});
  assert.equal(
    shouldPlayMessageCue(prefs, { isMention: false, isViewing: false, muted: false, dnd: false }),
    true
  );
  assert.equal(
    shouldPlayMessageCue(prefs, { isMention: false, isViewing: true, muted: false, dnd: false }),
    false
  );
  assert.equal(
    shouldPlayMessageCue(prefs, { isMention: true, isViewing: true, muted: false, dnd: false }),
    true
  );
  assert.equal(
    shouldPlayMessageCue(prefs, { isMention: true, isViewing: false, muted: true, dnd: false }),
    false
  );
  assert.equal(
    shouldPlayMessageCue(prefs, { isMention: true, isViewing: false, muted: false, dnd: true }),
    false
  );
  const noMention = resolveNotificationPrefs({ mentionSound: false });
  assert.equal(
    shouldPlayMessageCue(noMention, { isMention: true, isViewing: false, muted: false, dnd: false }),
    false
  );
});

test("taskbar attention respects its switch, mute and dnd", () => {
  const prefs = resolveNotificationPrefs({});
  assert.equal(
    shouldRequestAttention(prefs, { windowHidden: true, focused: false, muted: false, dnd: false }),
    true
  );
  assert.equal(
    shouldRequestAttention(prefs, { windowHidden: false, focused: true, muted: false, dnd: false }),
    false
  );
  assert.equal(
    shouldRequestAttention(prefs, { windowHidden: true, focused: false, muted: true, dnd: false }),
    false
  );
  const off = resolveNotificationPrefs({ desktopAttention: false });
  assert.equal(
    shouldRequestAttention(off, { windowHidden: true, focused: false, muted: false, dnd: false }),
    false
  );
});

test("channel mute map toggles per room without touching others", () => {
  let map = toggleMutedChannel({}, "room-a", "genel");
  assert.deepEqual(map, { "room-a": ["genel"] });
  assert.equal(isMutedIn(map, "room-a", "genel"), true);
  assert.equal(isMutedIn(map, "room-a", "rastgele"), false);
  assert.equal(isMutedIn(map, "room-b", "genel"), false);
  map = toggleMutedChannel(map, "room-a", "rastgele");
  assert.deepEqual(map["room-a"], ["genel", "rastgele"]);
  map = toggleMutedChannel(map, "room-a", "genel");
  assert.deepEqual(map, { "room-a": ["rastgele"] });
  map = toggleMutedChannel(map, "room-a", "rastgele");
  assert.deepEqual(map, {});
});

const failed = results.filter((r) => !r.ok).length;
console.log(`\nUNREAD STATE ${results.length - failed}/${results.length} PASS`);
process.exit(failed ? 1 : 0);
