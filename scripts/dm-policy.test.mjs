import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  isDmChannelId,
  isDmParticipant,
  makeDmChannelId,
  otherDmParticipant,
  parseDmChannelId,
  pruneRoomMessages,
} from "../server-worker/shared/dmChannel.js";
import { createKordonDevServer } from "../server-dev/dev-server.mjs";

test("makeDmChannelId produces deterministic symmetrical IDs and rejects invalid pairs", () => {
  assert.equal(makeDmChannelId("alice", "bob"), "dm:alice:bob");
  assert.equal(makeDmChannelId("bob", "alice"), "dm:alice:bob");
  assert.equal(makeDmChannelId("alice", "alice"), null);
  assert.equal(makeDmChannelId("", "bob"), null);
  assert.equal(makeDmChannelId("a:b", "c"), null);

  assert.deepEqual(parseDmChannelId("dm:alice:bob"), ["alice", "bob"]);
  assert.equal(parseDmChannelId("txt-genel"), null);
  assert.equal(parseDmChannelId("dm:alice:bob:extra"), null);
  assert.equal(isDmChannelId("dm:alice:bob"), true);
  assert.equal(isDmParticipant("dm:alice:bob", "bob"), true);
  assert.equal(isDmParticipant("dm:alice:bob", "charlie"), false);
  assert.equal(otherDmParticipant("dm:alice:bob", "alice"), "bob");
  assert.equal(otherDmParticipant("dm:alice:bob", "charlie"), null);
});

test("pruneRoomMessages caps public channels at 150, each DM thread at 50, and total DMs at 200", () => {
  const msgs = [];
  for (let i = 0; i < 160; i += 1) {
    msgs.push({ id: `pub-${i}`, channelId: "txt-genel" });
  }
  for (let i = 0; i < 65; i += 1) {
    msgs.push({ id: `dm1-${i}`, channelId: "dm:a:b", attachment: { id: `att-${i}` } });
  }
  for (let t = 0; t < 5; t += 1) {
    for (let i = 0; i < 45; i += 1) {
      msgs.push({ id: `bulk-${t}-${i}`, channelId: `dm:u0:u${t + 1}` });
    }
  }

  const { kept, evicted } = pruneRoomMessages(msgs);
  const keptPub = kept.filter((m) => m.channelId === "txt-genel");
  const keptDm1 = kept.filter((m) => m.channelId === "dm:a:b");
  const keptAllDm = kept.filter((m) => isDmChannelId(m.channelId));

  assert.equal(keptPub.length, 150);
  assert.equal(keptPub[0].id, "pub-10");
  assert.equal(keptDm1.length <= 50, true);
  assert.equal(keptAllDm.length, 200);
  assert.equal(evicted.length, msgs.length - kept.length);
  assert.ok(evicted.some((m) => m.attachment?.id === "att-0"));
});

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue = [];
    const waiters = [];
    ws.addEventListener("open", () => {
      resolve({
        send: (obj) => ws.send(JSON.stringify(obj)),
        nextOfType: (type, timeoutMs = 3000) => {
          const idx = queue.findIndex((m) => m.type === type);
          if (idx !== -1) return Promise.resolve(queue.splice(idx, 1)[0]);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error(`Timeout waiting for ${type}`)), timeoutMs);
            waiters.push({ type, res, timer });
          });
        },
        drain: () => queue.splice(0, queue.length),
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

test("dev-server isolates DMs so non-participants including room owner cannot read, receive, send, or delete", async () => {
  const dataFile = path.join(os.tmpdir(), `kordon-dm-test-${Date.now()}.json`);
  const server = createKordonDevServer({ dataFile });
  await server.listen(0);
  const { port } = server.address();
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  const owner = await connectWs(wsUrl);
  const alice = await connectWs(wsUrl);
  const bob = await connectWs(wsUrl);

  try {
    owner.send({ type: "hello", clientId: "owner-1", clientSecret: "s".repeat(64), nickname: "Owner", action: "create", roomName: "TestRoom" });
    const ownerSnap = await owner.nextOfType("room-snapshot");
    const { roomId, inviteCode } = ownerSnap.snapshot;

    alice.send({ type: "hello", clientId: "alice-1", clientSecret: "a".repeat(64), nickname: "Alice", action: "join", roomId, inviteCode });
    await alice.nextOfType("room-snapshot");
    bob.send({ type: "hello", clientId: "bob-1", clientSecret: "b".repeat(64), nickname: "Bob", action: "join", roomId, inviteCode });
    await bob.nextOfType("room-snapshot");

    owner.drain();
    alice.drain();
    bob.drain();

    const dmId = makeDmChannelId("alice-1", "bob-1");
    alice.send({ type: "chat-send", channelId: dmId, text: "Top secret to Bob" });

    const aliceMsg = await alice.nextOfType("chat-message");
    const bobMsg = await bob.nextOfType("chat-message");
    assert.equal(aliceMsg.message.channelId, dmId);
    assert.equal(bobMsg.message.text, "Top secret to Bob");

    // Room owner must NOT receive the DM broadcast
    await assert.rejects(() => owner.nextOfType("chat-message", 250), /Timeout waiting for chat-message/);

    // Owner cannot inject or delete Alice<->Bob's DM even as room owner
    owner.send({ type: "chat-send", channelId: dmId, text: "Snooping" });
    owner.send({ type: "chat-delete", messageId: aliceMsg.message.id });
    bob.send({ type: "chat-delete", messageId: aliceMsg.message.id });
    await new Promise((r) => setTimeout(r, 200));

    // Reconnecting owner still sees 0 DM messages in room-snapshot, while Bob sees the untouched DM
    owner.close();
    const ownerRejoin = await connectWs(wsUrl);
    ownerRejoin.send({ type: "hello", clientId: "owner-1", clientSecret: "s".repeat(64), nickname: "Owner", action: "join", roomId, inviteCode });
    const rejoinSnap = await ownerRejoin.nextOfType("room-snapshot");
    assert.equal(rejoinSnap.snapshot.messages.some((m) => m.channelId === dmId), false);
    ownerRejoin.close();

    bob.close();
    const bobRejoin = await connectWs(wsUrl);
    bobRejoin.send({ type: "hello", clientId: "bob-1", clientSecret: "b".repeat(64), nickname: "Bob", action: "join", roomId, inviteCode });
    const bobSnap = await bobRejoin.nextOfType("room-snapshot");
    assert.equal(bobSnap.snapshot.messages.some((m) => m.id === aliceMsg.message.id), true);
    bobRejoin.close();
  } finally {
    alice.close();
    await server.close();
    fs.rmSync(dataFile, { force: true });
  }
});
