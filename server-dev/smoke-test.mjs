import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createKordonDevServer } from "./dev-server.mjs";
import { MEMBER_RECONNECT_GRACE_MS, memberReconnectGraceMs } from "../server-worker/shared/membershipGrace.js";
import { canModeratePeer } from "../server-worker/shared/roomPolicy.js";

const tmpDataFile = path.join(os.tmpdir(), `kordon-smoke-${Date.now()}.json`);
const testSecret = (...parts) => parts.join("-");
const server = createKordonDevServer({ dataFile: tmpDataFile });

function connectClient(url) {  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue = [];
    const waiters = [];

    ws.addEventListener("open", () => {
      resolve({
        ws,
        send: (obj) => ws.send(JSON.stringify(obj)),
        nextOfType: (type, timeoutMs = 4000) => {
          const idx = queue.findIndex((m) => m.type === type);
          if (idx !== -1) {
            return Promise.resolve(queue.splice(idx, 1)[0]);
          }
          return new Promise((res, rej) => {
            const timer = setTimeout(
              () => rej(new Error(`Timeout waiting for ${type}`)),
              timeoutMs
            );
            waiters.push({ type, res, timer });
          });
        },
        close: () => ws.close(),
        drain: () => queue.splice(0, queue.length),
        types: () => queue.map((m) => m.type),
      });
    });

    ws.addEventListener("message", (ev) => {
      const parsed = JSON.parse(String(ev.data));
      const waiterIdx = waiters.findIndex((w) => w.type === parsed.type);
      if (waiterIdx !== -1) {
        const w = waiters.splice(waiterIdx, 1)[0];
        clearTimeout(w.timer);
        w.res(parsed);
      } else {
        queue.push(parsed);
      }
    });

    ws.addEventListener("error", reject);
  });
}

async function waitChannels(client, predicate) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const event = await client.nextOfType("channels-updated");
    if (predicate(event.channels)) return event;
  }
  throw new Error("Expected channels-updated payload did not arrive");
}

async function nextPeer(client, predicate) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const event = await client.nextOfType("peer-updated");
    if (predicate(event.peer)) return event.peer;
  }
  throw new Error("Expected peer-updated payload did not arrive");
}

try {
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 8787;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  assert.equal(
    canModeratePeer({ ownerId: "o", adminIds: ["a"], channels: [] }, "o", "m"),
    true,
    "sahip üyeyi yönetebilmeli"
  );
  assert.equal(
    canModeratePeer({ ownerId: "o", adminIds: ["a"], channels: [] }, "a", "m"),
    true,
    "yönetici üyeyi yönetebilmeli"
  );
  assert.equal(
    canModeratePeer({ ownerId: "o", adminIds: ["a"], channels: [] }, "a", "o"),
    false,
    "yönetici sahibi hedefleyememeli"
  );
  assert.equal(
    canModeratePeer({ ownerId: "o", adminIds: ["a"], channels: [] }, "m", "a"),
    false,
    "üye yetkiliyi hedefleyememeli"
  );

  const iceResp = await fetch(`http://127.0.0.1:${port}/api/ice-servers`);
  assert.equal(iceResp.status, 200);
  const iceJson = await iceResp.json();
  assert.ok(Array.isArray(iceJson.iceServers) && iceJson.iceServers.length >= 1);

  const clientA = await connectClient(wsUrl);
  clientA.send({
    type: "hello",
    clientId: "player-a",
    clientSecret: testSecret("secret", "a"),
    nickname: "TaktikA",
    avatarColor: "#5865f2",
    action: "create",
    roomName: "CS2 Ekip",
  });
  const snapA = await clientA.nextOfType("room-snapshot");
  assert.equal(snapA.snapshot.name, "CS2 Ekip");
  assert.ok(snapA.snapshot.inviteCode.startsWith("KRD-"));
  assert.ok(snapA.snapshot.channels.some((c) => c.kind === "text"));
  assert.ok(snapA.snapshot.channels.some((c) => c.kind === "voice"));
  assert.ok(typeof snapA.mediaToken === "string" && snapA.mediaToken.length === 64);
  const inviteCode = snapA.snapshot.inviteCode;
  const roomId = snapA.snapshot.roomId;

  const clientB = await connectClient(wsUrl);
  clientB.send({
    type: "hello",
    clientId: "player-b",
    clientSecret: testSecret("secret", "b"),
    nickname: "TaktikB",
    avatarColor: "#23a55a",
    action: "join",
    inviteCode,
  });
  const snapB = await clientB.nextOfType("room-snapshot");
  assert.equal(snapB.snapshot.roomId, roomId);
  assert.ok(typeof snapB.mediaToken === "string" && snapB.mediaToken.length === 64);
  await clientA.nextOfType("peer-joined");

  // Owner impersonation attempt with wrong or missing clientSecret is rejected without replacing owner's socket.
  const impostor = await connectClient(wsUrl);
  impostor.send({
    type: "hello",
    clientId: "player-a",
    clientSecret: testSecret("wrong", "secret"),
    nickname: "Impostor",
    action: "join",
    inviteCode,
  });
  const impostorErr = await impostor.nextOfType("error");
  assert.equal(impostorErr.code, "INVALID_SESSION");
  impostor.close();

  clientA.send({ type: "join-channel", channelId: "vc-genel" });
  const timerStartA = await clientA.nextOfType("channels-updated");
  assert.ok(timerStartA.channels.find((c) => c.id === "vc-genel")?.voiceStartedAt > 0);
  const timerStartB = await clientB.nextOfType("channels-updated");
  assert.ok(timerStartB.channels.find((c) => c.id === "vc-genel")?.voiceStartedAt > 0);
  clientB.send({ type: "join-channel", channelId: "vc-genel" });
  await clientB.nextOfType("peer-updated");

  clientA.send({
    type: "stream-state",
    streaming: true,
    streamInfo: { label: "1080p 60fps", fps: 60, bitrateMbps: 8, viewerCount: 0 },
  });
  await clientB.nextOfType("peer-updated");

  clientB.send({ type: "stream-watch", targetPeerId: "player-a" });
  const watchReq = await clientA.nextOfType("stream-watch-request");
  assert.equal(watchReq.viewerId, "player-b");

  clientA.send({
    type: "rtc-signal",
    targetPeerId: "player-b",
    payload: { kind: "offer", sdp: { type: "offer", sdp: "v=0-dummy" } },
  });
  const signalB = await clientB.nextOfType("rtc-signal");
  assert.equal(signalB.fromPeerId, "player-a");
  assert.equal(signalB.payload.kind, "offer");

  clientB.send({ type: "stream-unwatch", targetPeerId: "player-a" });
  const unwatchReq = await clientA.nextOfType("stream-unwatch-request");
  assert.equal(unwatchReq.viewerId, "player-b");

  const fakeWebp = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
  clientA.send({
    type: "chat-send",
    channelId: "txt-genel",
    text: "Lobi linki: steam://connect/127.0.0.1:27015",
    imageDataUrl: fakeWebp,
  });
  const chatMsgB = await clientB.nextOfType("chat-message");
  assert.equal(chatMsgB.message.channelId, "txt-genel");
  assert.ok(chatMsgB.message.text.includes("steam://connect/"));
  assert.equal(chatMsgB.message.imageDataUrl, fakeWebp);

  clientA.send({
    type: "chat-edit",
    messageId: chatMsgB.message.id,
    text: "Düzenlendi",
  });
  const editedB = await clientB.nextOfType("chat-updated");
  assert.equal(editedB.message.text, "Düzenlendi");
  assert.ok(editedB.message.editedAt);

  clientA.send({ type: "chat-delete", messageId: chatMsgB.message.id });
  const deletedB = await clientB.nextOfType("chat-deleted");
  assert.equal(deletedB.messageId, chatMsgB.message.id);

  clientA.send({
    type: "chat-send",
    channelId: "txt-genel",
    text: "Kalıcı mesaj",
  });
  const persistentMsg = await clientB.nextOfType("chat-message");

  clientB.send({ type: "chat-react", messageId: persistentMsg.message.id, emoji: "🔥" });
  const reactedMsg = await clientB.nextOfType("chat-updated");
  assert.deepEqual(reactedMsg.message.reactions?.["🔥"], ["player-b"]);

  clientA.send({ type: "room-update", pin: "2026" });
  const updatedRoom = await clientB.nextOfType("room-updated");
  assert.equal(updatedRoom.hasPin, true);

  clientA.send({ type: "channel-rename", channelId: "txt-genel", name: "Duyuru Alani" });
  const renamedCh = await clientB.nextOfType("channels-updated");
  assert.equal(renamedCh.channels.find((c) => c.id === "txt-genel")?.name, "Duyuru-Alani");
  clientA.send({ type: "channel-update", channelId: "txt-genel", name: "Genel" });
  const updatedName = await clientB.nextOfType("channels-updated");
  assert.equal(updatedName.channels.find((c) => c.id === "txt-genel")?.name, "Genel");

  clientA.send({ type: "channel-create", name: "yonetici-odasi", kind: "text", minRole: "admin", pin: "7777" });
  const createdAdminCh = await clientB.nextOfType("channels-updated");
  assert.ok(!createdAdminCh.channels.some((c) => c.name === "yonetici-odasi"));

  clientA.send({ type: "member-set-role", targetClientId: "player-b", role: "admin" });
  await clientB.nextOfType("peer-updated");
  const updatedRoles = await clientB.nextOfType("members-updated");
  assert.equal(updatedRoles.members.find((m) => m.clientId === "player-b")?.role, "admin");
  const adminChannels = await clientB.nextOfType("channels-updated");
  const lockedSecret = adminChannels.channels.find((c) => c.name === "yonetici-odasi");
  assert.ok(lockedSecret && lockedSecret.hasPin === true && lockedSecret.unlocked === false);

  clientB.send({ type: "channel-unlock", channelId: lockedSecret.id, pin: "7777" });
  await clientB.nextOfType("channels-updated");
  const unlockedEvt = await clientB.nextOfType("channel-unlocked");
  assert.equal(unlockedEvt.channelId, lockedSecret.id);

  clientA.send({ type: "channel-create", name: "Oda 2", kind: "voice" });
  const afterVc2 = await clientB.nextOfType("channels-updated");
  const vc2 = afterVc2.channels.find((c) => c.name === "Oda 2");
  clientA.send({ type: "move-peer", targetPeerId: "player-b", targetChannelId: vc2.id });
  let movedB = await clientB.nextOfType("peer-updated");
  for (let i = 0; i < 4 && movedB.peer.channelId !== vc2.id; i += 1) {
    movedB = await clientB.nextOfType("peer-updated");
  }
  assert.equal(movedB.peer.channelId, vc2.id);

  // --- Yetkili ses bağlantısını kesme (sunucu/sohbet oturumu açık kalır) ---
  {
    const memberC = await connectClient(wsUrl);
    memberC.send({
      type: "hello", clientId: "player-d", nickname: "UyeD",
      action: "join", inviteCode, pin: "2026",
    });
    const snapC = await memberC.nextOfType("room-snapshot");
    assert.equal(snapC.you.channelId, null);
    memberC.send({ type: "join-channel", channelId: "vc-genel" });
    await nextPeer(memberC, (p) => p.clientId === "player-d" && p.channelId === "vc-genel");
    await nextPeer(clientA, (p) => p.clientId === "player-d" && p.channelId === "vc-genel");

    // Yetkisiz üye kimseyi sesinden atamaz.
    clientA.drain();
    memberC.send({ type: "voice-disconnect", targetPeerId: "player-a" });
    let memberDenied = false;
    try {
      const denied = await clientA.nextOfType("peer-updated", 300);
      if (denied.peer.clientId === "player-a" && denied.peer.channelId === null) memberDenied = true;
    } catch {
      memberDenied = false;
    }
    assert.equal(memberDenied, false, "üye ses bağlantısını kesememeli");

    // Yönetici üyeyi yalnız ses kanalından ayırır.
    clientB.send({ type: "voice-disconnect", targetPeerId: "player-d" });
    const cCut = await nextPeer(memberC, (p) => p.clientId === "player-d" && p.channelId === null);
    assert.equal(cCut.streaming, false);
    assert.equal(cCut.voiceRestoreBlocked, true, "otomatik geri yükleme engellenmeli");

    // Sunucu/sohbet oturumu açık: hedef hâlâ mesaj gönderebiliyor.
    memberC.send({ type: "chat-send", channelId: "txt-genel", text: "ses kesildi ama oturum açık" });
    const stillThere = await clientA.nextOfType("chat-message");
    assert.equal(stillThere.message.clientId, "player-d");

    // Açık katılım kaydı temizler ve kanala döner.
    memberC.send({ type: "join-channel", channelId: "vc-genel" });
    await nextPeer(memberC, (p) => p.clientId === "player-d" && p.channelId === "vc-genel");

    // Eşit/daha yüksek rol hedeflenemez.
    clientA.drain();
    clientB.send({ type: "voice-disconnect", targetPeerId: "player-a" });
    let adminDenied = false;
    try {
      const denied = await clientA.nextOfType("peer-updated", 300);
      if (denied.peer.clientId === "player-a" && denied.peer.channelId === null) adminDenied = true;
    } catch {
      adminDenied = false;
    }
    assert.equal(adminDenied, false, "yönetici sahibi sesinden atamamalı");

    // Sahip yöneticiyi ayırabilir; akış/yayın durumu da kapanır.
    clientA.send({ type: "voice-disconnect", targetPeerId: "player-b" });
    const bCut = await nextPeer(clientB, (p) => p.clientId === "player-b" && p.channelId === null);
    assert.equal(bCut.streaming, false);
    assert.equal(Boolean(bCut.streamingPending), false);
    clientB.send({ type: "chat-send", channelId: "txt-genel", text: "b oturumu açık" });
    await clientA.nextOfType("chat-message");

    // Soket kopsa bile otomatik reconnect eski kanalı geri yüklemez.
    clientB.close();
    const bAgain = await connectClient(wsUrl);
    bAgain.send({
      type: "hello", clientId: "player-b", clientSecret: testSecret("secret", "b"), nickname: "OyuncuB",
      action: "reconnect", roomId, inviteCode,
      voiceChannelId: vc2.id,
    });
    const bAgainSnap = await bAgain.nextOfType("room-snapshot");
    assert.equal(bAgainSnap.you.channelId, null, "kesilen kanal otomatik geri yüklenmemeli");

    // Açık katılım sonrası normal yeniden bağlanma yine kanalı korur.
    bAgain.send({ type: "join-channel", channelId: vc2.id });
    await nextPeer(bAgain, (p) => p.clientId === "player-b" && p.channelId === vc2.id);
    bAgain.close();
    const bThird = await connectClient(wsUrl);
    bThird.send({
      type: "hello", clientId: "player-b", clientSecret: testSecret("secret", "b"), nickname: "OyuncuB",
      action: "reconnect", roomId, inviteCode,
      voiceChannelId: vc2.id,
    });
    const bThirdSnap = await bThird.nextOfType("room-snapshot");
    assert.equal(bThirdSnap.you.channelId, vc2.id, "açık katılım sonrası kanal korunmalı");
    bThird.close();
    memberC.close();
  }

  clientA.close();
  clientB.close();

  const clientWrongPin = await connectClient(wsUrl);
  clientWrongPin.send({ type: "hello", clientId: "player-c", nickname: "Misafir", action: "join", inviteCode, pin: "0000" });
  const pinErr = await clientWrongPin.nextOfType("error");
  assert.equal(pinErr.code, "PIN_REQUIRED");
  clientWrongPin.close();

  const clientExistingB = await connectClient(wsUrl);
  clientExistingB.send({ type: "hello", clientId: "player-b", clientSecret: testSecret("secret", "b"), nickname: "OyuncuB", action: "join", inviteCode });
  const snapB2 = await clientExistingB.nextOfType("room-snapshot");
  assert.equal(snapB2.snapshot.roomId, roomId);
  clientExistingB.close();

  const clientA2 = await connectClient(wsUrl);
  clientA2.send({
    type: "hello",
    clientId: "player-a",
    clientSecret: testSecret("secret", "a"),
    nickname: "TaktikA",
    action: "join",
    inviteCode,
  });
  const snapA2 = await clientA2.nextOfType("room-snapshot");
  assert.equal(snapA2.snapshot.roomId, roomId);
  assert.equal(snapA2.snapshot.messages.length, 3);
  assert.equal(snapA2.snapshot.messages[0].channelId, "txt-genel");
  clientA2.close();

  assert.match(inviteCode, /^[A-Z0-9]{3}-[A-Z0-9]{4}$/);

  const fixedDataFile = path.join(os.tmpdir(), `kordon-smoke-invite-${Date.now()}.json`);
  const fixedServer = createKordonDevServer({
    dataFile: fixedDataFile,
    inviteCodeGenerator: () => "KRD-TEST",
  });
  await new Promise((res) => fixedServer.listen(0, "127.0.0.1", res));
  const fixedAddr = fixedServer.address();
  const fixedPort = typeof fixedAddr === "object" && fixedAddr ? fixedAddr.port : 8787;
  const fixedUrl = `ws://127.0.0.1:${fixedPort}/ws`;
  try {
    const ownerA = await connectClient(fixedUrl);
    ownerA.send({ type: "hello", clientId: "owner-a", nickname: "Sahip", action: "create", roomName: "Oda A" });
    const snapOwnerA = await ownerA.nextOfType("room-snapshot");
    assert.equal(snapOwnerA.snapshot.inviteCode, "KRD-TEST");

    const ownerB = await connectClient(fixedUrl);
    ownerB.send({ type: "hello", clientId: "owner-b", nickname: "Sahip B", action: "create", roomName: "Oda B" });
    const exhausted = await ownerB.nextOfType("error");
    assert.equal(exhausted.code, "INVITE_EXHAUSTED");
    ownerB.close();

    ownerA.send({ type: "rotate-invite" });
    const rotateExhausted = await ownerA.nextOfType("error");
    assert.equal(rotateExhausted.code, "INVITE_EXHAUSTED");

    const joiner = await connectClient(fixedUrl);
    joiner.send({ type: "hello", clientId: "joiner", nickname: "Katilan", action: "join", inviteCode: "KRD-TEST" });
    const snapJoin = await joiner.nextOfType("room-snapshot");
    assert.equal(snapJoin.snapshot.roomId, snapOwnerA.snapshot.roomId);
    joiner.close();
    ownerA.close();
  } finally {
    fixedServer.close();
    if (fs.existsSync(fixedDataFile)) {
      fs.unlinkSync(fixedDataFile);
    }
  }

  // --- New PIN contract: exactly 4 ASCII digits, leading zeros preserved ---------
  const pinDataFile = path.join(os.tmpdir(), `kordon-smoke-pin-${Date.now()}.json`);
  const legacyRoom = {
    roomId: "legacy-room",
    name: "Eski Oda",
    inviteCode: "KRD-LEG1",
    ownerId: "legacy-owner",
    pin: "77",
    channels: [
      { id: "txt-genel", name: "genel", kind: "text", order: 0 },
      { id: "vc-eski", name: "Eski Kanal", kind: "voice", order: 1, pin: "9" },
    ],
    messages: [],
    members: [],
  };
  fs.writeFileSync(
    pinDataFile,
    JSON.stringify({ rooms: { "legacy-room": legacyRoom } }, null, 2),
    "utf8"
  );
  const pinServer = createKordonDevServer({ dataFile: pinDataFile });
  await new Promise((res) => pinServer.listen(0, "127.0.0.1", res));
  const pinAddr = pinServer.address();
  const pinPort = typeof pinAddr === "object" && pinAddr ? pinAddr.port : 8787;
  const pinUrl = `ws://127.0.0.1:${pinPort}/ws`;
  try {
    const owner = await connectClient(pinUrl);
    owner.send({ type: "hello", clientId: "pin-owner", nickname: "Sahip", action: "create", roomName: "PIN Odası" });
    const pinSnap = await owner.nextOfType("room-snapshot");
    const pinInvite = pinSnap.snapshot.inviteCode;

    owner.send({ type: "room-update", pin: "0042" });
    const pinSet = await owner.nextOfType("room-updated");
    assert.equal(pinSet.hasPin, true);

    owner.send({ type: "room-update", pin: "12" });
    const badRoomPin = await owner.nextOfType("error");
    assert.equal(badRoomPin.code, "PIN_INVALID");

    const wrongPin = await connectClient(pinUrl);
    wrongPin.send({ type: "hello", clientId: "pin-wrong", nickname: "Yanlis", action: "join", inviteCode: pinInvite, pin: "42" });
    const wrongPinErr = await wrongPin.nextOfType("error");
    assert.equal(wrongPinErr.code, "PIN_REQUIRED");
    wrongPin.close();

    const member = await connectClient(pinUrl);
    member.send({ type: "hello", clientId: "pin-member", nickname: "Uye", action: "join", inviteCode: pinInvite, pin: "0042" });
    const memberSnap = await member.nextOfType("room-snapshot");
    assert.equal(memberSnap.snapshot.roomId, pinSnap.snapshot.roomId);

    owner.send({ type: "channel-create", name: "Gizli Oda", kind: "voice", pin: "12" });
    const badChannelPin = await owner.nextOfType("error");
    assert.equal(badChannelPin.code, "PIN_INVALID");

    owner.send({ type: "channel-create", name: "Kilitli Oda", kind: "voice", pin: "0042" });
    const pinChannels = await owner.nextOfType("channels-updated");
    const lockedChannels = pinChannels.channels.filter((c) => c.name === "Kilitli Oda");
    assert.equal(lockedChannels.length, 1);
    assert.equal(lockedChannels[0].hasPin, true);

    member.send({ type: "channel-unlock", channelId: lockedChannels[0].id, pin: "42" });
    const badUnlock = await member.nextOfType("error");
    assert.equal(badUnlock.code, "CHANNEL_PIN_INVALID");
    member.send({ type: "channel-unlock", channelId: lockedChannels[0].id, pin: "0042" });
    const unlocked = await member.nextOfType("channel-unlocked");
    assert.equal(unlocked.channelId, lockedChannels[0].id);

    owner.send({ type: "channel-update", channelId: lockedChannels[0].id, pin: "abc" });
    const badChannelUpdate = await owner.nextOfType("error");
    assert.equal(badChannelUpdate.code, "PIN_INVALID");

    const laterMember = await connectClient(pinUrl);
    laterMember.send({ type: "hello", clientId: "pin-later", nickname: "Sonraki", action: "join", inviteCode: pinInvite, pin: "0042" });
    await laterMember.nextOfType("room-snapshot");
    laterMember.send({ type: "channel-unlock", channelId: lockedChannels[0].id, pin: "0042" });
    const laterUnlock = await laterMember.nextOfType("channel-unlocked");
    assert.equal(laterUnlock.channelId, lockedChannels[0].id);
    laterMember.close();

    owner.send({ type: "channel-update", channelId: lockedChannels[0].id, pin: "" });
    const channelCleared = await owner.nextOfType("channels-updated");
    assert.equal(channelCleared.channels.find((c) => c.id === lockedChannels[0].id)?.hasPin, false);

    owner.send({ type: "room-update", pin: "" });
    const roomCleared = await owner.nextOfType("room-updated");
    assert.equal(roomCleared.hasPin, false);

    const openJoin = await connectClient(pinUrl);
    openJoin.send({ type: "hello", clientId: "pin-open", nickname: "Acik", action: "join", inviteCode: pinInvite });
    const openSnap = await openJoin.nextOfType("room-snapshot");
    assert.equal(openSnap.snapshot.roomId, pinSnap.snapshot.roomId);
    openJoin.close();
    member.close();
    owner.close();

    // Stored legacy PINs stay usable in the normal join / unlock fields.
    const legacyJoin = await connectClient(pinUrl);
    legacyJoin.send({ type: "hello", clientId: "legacy-member", nickname: "Eski", action: "join", inviteCode: "KRD-LEG1", pin: "77" });
    const legacySnap = await legacyJoin.nextOfType("room-snapshot");
    assert.equal(legacySnap.snapshot.roomId, "legacy-room");
    legacyJoin.send({ type: "channel-unlock", channelId: "vc-eski", pin: "9" });
    const legacyUnlock = await legacyJoin.nextOfType("channel-unlocked");
    assert.equal(legacyUnlock.channelId, "vc-eski");
    legacyJoin.close();
  } finally {
    pinServer.close();
    if (fs.existsSync(pinDataFile)) {
      fs.unlinkSync(pinDataFile);
    }
  }

  // --- Channel deletion: shared confirmation PIN gate, both kinds, last guard ---
  const deleteDataFile = path.join(os.tmpdir(), `kordon-smoke-delete-${Date.now()}.json`);
  const deleteRoom = {
    roomId: "delete-room",
    name: "Silme Odası",
    inviteCode: "KRD-DEL1",
    ownerId: "delete-owner",
    channels: [
      { id: "txt-genel", name: "genel", kind: "text", order: 0 },
      { id: "txt-sil", name: "silinecek", kind: "text", order: 1, pin: "77" },
      { id: "txt-kilit", name: "kilitli", kind: "text", order: 2, pin: "1234" },
      { id: "txt-sahip", name: "sahip", kind: "text", order: 3, minRole: "owner" },
      { id: "vc-genel", name: "Genel", kind: "voice", order: 4 },
      { id: "vc-sil", name: "Eski Oda", kind: "voice", order: 5, pin: "9" },
      { id: "vc-yedek", name: "Yedek", kind: "voice", order: 6 },
    ],
    messages: [],
    members: [],
  };
  fs.writeFileSync(deleteDataFile, JSON.stringify({ rooms: { "delete-room": deleteRoom } }, null, 2), "utf8");
  const deleteServer = createKordonDevServer({ dataFile: deleteDataFile });
  await new Promise((res) => deleteServer.listen(0, "127.0.0.1", res));
  const deleteAddr = deleteServer.address();
  const deletePort = typeof deleteAddr === "object" && deleteAddr ? deleteAddr.port : 8787;
  const deleteUrl = `ws://127.0.0.1:${deletePort}/ws`;
  try {
    const owner = await connectClient(deleteUrl);
    owner.send({ type: "hello", clientId: "delete-owner", nickname: "Sahip", action: "join", roomId: "delete-room", inviteCode: "KRD-DEL1" });
    await owner.nextOfType("room-snapshot");

    const member = await connectClient(deleteUrl);
    member.send({ type: "hello", clientId: "delete-member", nickname: "Uye", action: "join", inviteCode: "KRD-DEL1" });
    await member.nextOfType("room-snapshot");

    member.send({ type: "channel-delete", channelId: "txt-genel" });
    const memberDenied = await member.nextOfType("error");
    assert.equal(memberDenied.code, "CHANNEL_DELETE_DENIED");

    owner.send({ type: "member-set-role", targetClientId: "delete-member", role: "admin" });
    await member.nextOfType("peer-updated");
    await member.nextOfType("members-updated");
    await waitChannels(member, () => true);
    member.send({ type: "channel-delete", channelId: "txt-sahip" });
    const ownerOnlyDenied = await member.nextOfType("error");
    assert.equal(ownerOnlyDenied.code, "CHANNEL_DELETE_DENIED");

    owner.send({ type: "channel-delete", channelId: "txt-sil", requestId: "del-req-1" });
    const pinRequired = await owner.nextOfType("error");
    assert.equal(pinRequired.code, "CHANNEL_DELETE_PIN_REQUIRED");
    assert.equal(pinRequired.channelId, "txt-sil");
    assert.equal(pinRequired.requestId, "del-req-1");
    owner.send({ type: "channel-delete", channelId: "txt-sil", pin: "0000", requestId: "del-req-2" });
    const badDeletePin = await owner.nextOfType("error");
    assert.equal(badDeletePin.code, "CHANNEL_DELETE_PIN_INVALID");
    assert.equal(badDeletePin.channelId, "txt-sil");
    assert.equal(badDeletePin.requestId, "del-req-2");
    assert.ok(badDeletePin.message.includes("Kalan deneme"));
    owner.send({ type: "channel-delete", channelId: "txt-sil", pin: "77" });
    await waitChannels(owner, (chs) => !chs.some((c) => c.id === "txt-sil"));

    owner.send({ type: "channel-delete", channelId: "vc-sil" });
    const voicePinRequired = await owner.nextOfType("error");
    assert.equal(voicePinRequired.code, "CHANNEL_DELETE_PIN_REQUIRED");
    owner.send({ type: "channel-delete", channelId: "vc-sil", pin: "9" });
    await waitChannels(owner, (chs) => !chs.some((c) => c.id === "vc-sil"));

    member.send({ type: "join-channel", channelId: "vc-genel" });
    await nextPeer(member, (p) => p.clientId === "delete-member" && p.channelId === "vc-genel");

    owner.send({ type: "channel-delete", channelId: "vc-genel" });
    await waitChannels(owner, (chs) => !chs.some((c) => c.id === "vc-genel"));
    const clearedPeer = await nextPeer(member, (p) => p.clientId === "delete-member");
    assert.equal(clearedPeer.channelId, null);
    assert.equal(clearedPeer.streaming, false);

    owner.send({ type: "channel-create", name: "Limit Sil", kind: "text", pin: "4321" });
    const limitChannel = await waitChannels(owner, (chs) => chs.some((c) => c.name === "Limit-Sil"));
    const limitDeleteId = limitChannel.channels.find((c) => c.name === "Limit-Sil").id;
    for (let i = 1; i <= 4; i += 1) {
      owner.send({ type: "channel-delete", channelId: limitDeleteId, pin: "0000" });
      const err = await owner.nextOfType("error");
      assert.equal(err.code, "CHANNEL_DELETE_PIN_INVALID");
    }
    owner.send({ type: "channel-delete", channelId: limitDeleteId, pin: "0000" });
    const deleteLocked = await owner.nextOfType("error");
    assert.equal(deleteLocked.code, "CHANNEL_DELETE_RATE_LIMITED");
    assert.ok(deleteLocked.message.includes("1 dakika"));

    owner.send({ type: "channel-update", channelId: limitDeleteId, pin: "" });
    await waitChannels(owner, (chs) => chs.find((c) => c.id === limitDeleteId)?.hasPin === false);
    owner.send({ type: "channel-delete", channelId: limitDeleteId });
    await waitChannels(owner, (chs) => !chs.some((c) => c.id === limitDeleteId));

    owner.send({ type: "channel-delete", channelId: "txt-kilit", pin: "1234" });
    await waitChannels(owner, (chs) => !chs.some((c) => c.id === "txt-kilit"));
    owner.send({ type: "channel-delete", channelId: "txt-genel" });
    const afterGenel = await waitChannels(owner, (chs) => !chs.some((c) => c.id === "txt-genel"));
    assert.equal(afterGenel.channels.filter((c) => c.kind === "text").length, 1);
    assert.equal(afterGenel.channels.find((c) => c.kind === "text").id, "txt-sahip");
    owner.send({ type: "channel-delete", channelId: "txt-sahip" });
    const lastGuard = await owner.nextOfType("error");
    assert.equal(lastGuard.code, "CHANNEL_DELETE_LAST_CHANNEL");

    owner.close();
    member.close();
  } finally {
    deleteServer.close();
    if (fs.existsSync(deleteDataFile)) fs.unlinkSync(deleteDataFile);
  }

  // --- PIN rate limiting: normal failures, short lock, legitimate reconnect ---
  const limitDataFile = path.join(os.tmpdir(), `kordon-smoke-limit-${Date.now()}.json`);
  const limitServer = createKordonDevServer({ dataFile: limitDataFile });
  await new Promise((res) => limitServer.listen(0, "127.0.0.1", res));
  const limitAddr = limitServer.address();
  const limitPort = typeof limitAddr === "object" && limitAddr ? limitAddr.port : 8787;
  const limitUrl = `ws://127.0.0.1:${limitPort}/ws`;
  try {
    const owner = await connectClient(limitUrl);
    owner.send({ type: "hello", clientId: "limit-owner", nickname: "Sahip", action: "create", roomName: "Limit Odası" });
    const limitSnap = await owner.nextOfType("room-snapshot");
    const limitInvite = limitSnap.snapshot.inviteCode;
    owner.send({ type: "room-update", pin: "0042" });
    await owner.nextOfType("room-updated");

    const member = await connectClient(limitUrl);
    member.send({ type: "hello", clientId: "limit-member", clientSecret: testSecret("secret", "limit", "member"), nickname: "Uye", action: "join", inviteCode: limitInvite, pin: "0042" });
    const memberSnap = await member.nextOfType("room-snapshot");
    assert.equal(memberSnap.snapshot.roomId, limitSnap.snapshot.roomId);

    // Four normal wrong attempts prompt again; the fifth starts the short lock.
    for (let i = 1; i <= 4; i += 1) {
      const guest = await connectClient(limitUrl);
      guest.send({ type: "hello", clientId: `limit-guest-${i}`, nickname: "Misafir", action: "join", inviteCode: limitInvite, pin: "9999" });
      const err = await guest.nextOfType("error");
      assert.equal(err.code, "PIN_REQUIRED");
      guest.close();
    }
    const lockedGuest = await connectClient(limitUrl);
    lockedGuest.send({ type: "hello", clientId: "limit-guest-5", nickname: "Misafir", action: "join", inviteCode: limitInvite, pin: "9999" });
    const lockErr = await lockedGuest.nextOfType("error");
    assert.equal(lockErr.code, "PIN_RATE_LIMITED");
    assert.ok(lockErr.message.includes("1 dakika"));
    lockedGuest.close();

    // Known members still reconnect without re-entering the PIN.
    const memberAgain = await connectClient(limitUrl);

    // Channel PIN failures keep their own key and show a short remaining count.
    owner.send({ type: "channel-create", name: "Limit Kanal", kind: "voice", pin: "1234" });
    const limitChannels = await member.nextOfType("channels-updated");
    const limitCh = limitChannels.channels.find((c) => c.name === "Limit Kanal");
    assert.ok(limitCh && limitCh.hasPin === true);
    member.send({ type: "channel-unlock", channelId: limitCh.id, pin: "0000" });
    const firstChErr = await member.nextOfType("error");
    assert.equal(firstChErr.code, "CHANNEL_PIN_INVALID");
    assert.ok(firstChErr.message.includes("Kalan deneme"));
    for (let i = 2; i <= 4; i += 1) {
      member.send({ type: "channel-unlock", channelId: limitCh.id, pin: "0000" });
      await member.nextOfType("error");
    }
    member.send({ type: "channel-unlock", channelId: limitCh.id, pin: "0000" });
    const chLockErr = await member.nextOfType("error");
    assert.equal(chLockErr.code, "PIN_RATE_LIMITED");
    assert.ok(chLockErr.message.includes("1 dakika"));

    memberAgain.send({ type: "hello", clientId: "limit-member", clientSecret: testSecret("secret", "limit", "member"), nickname: "Uye", action: "reconnect", inviteCode: limitInvite });
    const againSnap = await memberAgain.nextOfType("room-snapshot");
    assert.equal(againSnap.snapshot.roomId, limitSnap.snapshot.roomId);

    member.close(); memberAgain.close(); owner.close();
  } finally {
    limitServer.close();
    if (fs.existsSync(limitDataFile)) fs.unlinkSync(limitDataFile);
  }

  // --- Sinyal yeniden bağlanma sırası (Worker "Replaced by new session") ---
  // Eski soket hâlâ kayıtlıyken aynı clientId ile hello gelirse karşı tarafa
  // yalnız `peer-joined` gider; `peer-left` gitmez. İstemci medya toparlanması
  // bu sözleşmeye dayanır, bu yüzden burada sabitlenir.
  {
    const rcDataFile = path.join(os.tmpdir(), `kordon-smoke-rc-${Date.now()}.json`);
    const rcServer = createKordonDevServer({ dataFile: rcDataFile });
    await new Promise((res) => rcServer.listen(0, "127.0.0.1", res));
    const rcAddr = rcServer.address();
    const rcPort = typeof rcAddr === "object" && rcAddr ? rcAddr.port : 8787;
    const rcUrl = `ws://127.0.0.1:${rcPort}/ws`;
    try {
      const owner = await connectClient(rcUrl);
      owner.send({ type: "hello", clientId: "rc-owner", nickname: "Yayinci", action: "create", roomName: "RC" });
      const rcSnap = await owner.nextOfType("room-snapshot");
      const viewer = await connectClient(rcUrl);
      viewer.send({ type: "hello", clientId: "rc-viewer", nickname: "Izleyici", action: "join", inviteCode: rcSnap.snapshot.inviteCode });
      await viewer.nextOfType("room-snapshot");
      owner.send({ type: "join-channel", channelId: "vc-genel" });
      await owner.nextOfType("peer-updated");
      viewer.send({ type: "join-channel", channelId: "vc-genel" });
      await viewer.nextOfType("peer-updated");
      await owner.nextOfType("peer-updated");
      owner.send({ type: "stream-state", streaming: true, streamInfo: { label: "720p", fps: 30, bitrateMbps: 2, viewerCount: 0 } });
      await viewer.nextOfType("peer-updated");

      const ownerAgain = await connectClient(rcUrl);
      ownerAgain.send({
        type: "hello",
        clientId: "rc-owner",
        nickname: "Yayinci",
        action: "reconnect",
        roomId: rcSnap.snapshot.roomId,
        inviteCode: rcSnap.snapshot.inviteCode,
        voiceChannelId: "vc-genel",
      });
      const againSnap = await ownerAgain.nextOfType("room-snapshot");
      assert.equal(againSnap.you.channelId, "vc-genel");
      assert.equal(againSnap.snapshot.peers.filter((p) => p.clientId === "rc-owner").length, 1);

      const joined = await viewer.nextOfType("peer-joined");
      assert.equal(joined.peer.clientId, "rc-owner");
      assert.equal(joined.peer.channelId, "vc-genel");
      assert.equal(joined.peer.streaming, false, "yeni soket yayınsız açılmalı");
      assert.equal(joined.peer.streamingPending, true, "yayın geçici olarak beklemede işaretlenmeli");

      // Yayıncı istemcisi gerçek durumunu yeniden ilan eder: CANLI geri gelir,
      // beklenti işareti kalkar ve izleyicinin niyeti otomatik sürer.
      ownerAgain.send({
        type: "stream-state",
        streaming: true,
        streamInfo: { label: "720p", fps: 30, bitrateMbps: 2, viewerCount: 0 },
      });
      const resumedLive = await nextPeer(
        viewer,
        (p) => p.clientId === "rc-owner" && p.streaming === true
      );
      assert.equal(resumedLive.streaming, true, "yayıncı yeniden ilan edince yayın açık olmalı");
      assert.equal(Boolean(resumedLive.streamingPending), false, "beklenti işareti kalkmalı");

      // Eşleşmeyen eski PeerConnection'ı istemci tazeleyecek; sunucu tarafında
      // kanal politikası yeni soket üzerinden sinyali taşımaya devam etmeli.
      viewer.send({ type: "rtc-signal", targetPeerId: "rc-owner", payload: { kind: "offer", sdp: { type: "offer", sdp: "v=0-rc" } } });
      const routed = await ownerAgain.nextOfType("rtc-signal");
      assert.equal(routed.fromPeerId, "rc-viewer");

      viewer.send({ type: "stream-watch", targetPeerId: "rc-owner" });
      const watchAfter = await ownerAgain.nextOfType("stream-watch-request");
      assert.equal(watchAfter.viewerId, "rc-viewer");

      let sawPeerLeft = false;
      try {
        await viewer.nextOfType("peer-left", 600);
        sawPeerLeft = true;
      } catch {
        sawPeerLeft = false;
      }
      assert.equal(sawPeerLeft, false, "replacement must not emit peer-left");

      owner.close(); viewer.close(); ownerAgain.close();
    } finally {
      rcServer.close();
      if (fs.existsSync(rcDataFile)) fs.unlinkSync(rcDataFile);
    }
  }

  // --- Geçici soket kopması: kısa dönüş normal çıkıştan ayrılmalı ---
  // Kullanıcı ses kanalından gerçekten ayrılmadan soketi kısa süre koparsa
  // karşı tarafa `peer-left` → `peer-joined` sıçraması ve çıkış/giriş sesi
  // gitmemeli. Aynı üye pencere içinde dönerse üyelik `peer-updated` ile
  // tazelenir, medya için `peer-resumed` ipucu gönderilir. Pencere dolarsa
  // gerçek ayrılış normal `peer-left` olarak yayılır.
  {
    const graceDataFile = path.join(os.tmpdir(), `kordon-smoke-grace-${Date.now()}.json`);
    const graceServer = createKordonDevServer({ dataFile: graceDataFile });
    await new Promise((res) => graceServer.listen(0, "127.0.0.1", res));
    const graceAddr = graceServer.address();
    const gracePort = typeof graceAddr === "object" && graceAddr ? graceAddr.port : 8787;
    const graceUrl = `ws://127.0.0.1:${gracePort}/ws`;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      const owner = await connectClient(graceUrl);
      owner.send({ type: "hello", clientId: "grace-owner", nickname: "Sahip", action: "create", roomName: "Grace" });
      const graceSnap = await owner.nextOfType("room-snapshot");
      const member = await connectClient(graceUrl);
      member.send({ type: "hello", clientId: "grace-member", nickname: "Uye", action: "join", inviteCode: graceSnap.snapshot.inviteCode });
      await member.nextOfType("room-snapshot");
      await owner.nextOfType("peer-joined");
      owner.send({ type: "join-channel", channelId: "vc-genel" });
      member.send({ type: "join-channel", channelId: "vc-genel" });
      await member.nextOfType("peer-updated");
      await owner.nextOfType("peer-updated");
      member.send({ type: "voice-state", muted: true, deafened: true });
      await owner.nextOfType("peer-updated");
      member.send({
        type: "stream-state",
        streaming: true,
        streamInfo: { label: "720p", fps: 30, bitrateMbps: 2, viewerCount: 0 },
      });
      const liveBeforeDrop = await nextPeer(
        owner,
        (p) => p.clientId === "grace-member" && p.streaming === true
      );
      assert.equal(liveBeforeDrop.streaming, true, "kopma öncesi yayın açık olmalı");
      owner.drain();
      member.drain();

      // Eski istemci sözleşmesi: eski istemci hello'da mute alanı göndermez.
      member.close();
      await sleep(120);
      const memberAgain = await connectClient(graceUrl);
      const resumeHello = {
        type: "hello",
        clientId: "grace-member",
        nickname: "Uye",
        action: "reconnect",
        roomId: graceSnap.snapshot.roomId,
        inviteCode: graceSnap.snapshot.inviteCode,
        voiceChannelId: "vc-genel",
      };
      memberAgain.send(resumeHello);
      const resumedSnap = await memberAgain.nextOfType("room-snapshot");
      assert.equal(resumedSnap.you.channelId, "vc-genel");
      assert.equal(resumedSnap.you.muted, true, "kısa dönüş mute durumunu korumalı");
      assert.equal(resumedSnap.you.deafened, true, "kısa dönüş deafen durumunu korumalı");
      assert.equal(resumedSnap.you.streaming, false, "yeni soket yayınsız açılmalı");
      assert.equal(resumedSnap.you.streamingPending, true, "önceki yayın geçici beklemede olmalı");
      await sleep(250);
      const resumeTypes = owner.types();
      assert.equal(resumeTypes.includes("peer-left"), false, "kısa dönüş peer-left yaymamalı");
      assert.equal(resumeTypes.includes("peer-joined"), false, "kısa dönüş peer-joined yaymamalı");
      assert.ok(resumeTypes.includes("peer-updated"), "üyelik peer-updated ile tazelenmeli");
      assert.ok(resumeTypes.includes("peer-resumed"), "medya tazeleme ipucu gitmeli");

      // İlk dönüş yayını yeniden ilan edemeden bir kopma daha yaşanıyor.
      owner.drain();
      memberAgain.close();
      await sleep(MEMBER_RECONNECT_GRACE_MS + 200);
      const memberRecovered = await connectClient(graceUrl);
      memberRecovered.send(resumeHello);
      const recoveredSnap = await memberRecovered.nextOfType("room-snapshot");
      assert.equal(recoveredSnap.you.streamingPending, true, "ikinci kopmada yayın beklentisi korunmalı");
      await owner.nextOfType("peer-resumed");
      assert.equal(owner.types().includes("peer-left"), false, "yayıncı geçici kopmada çıkmış görünmemeli");
      assert.equal(owner.types().includes("peer-joined"), false, "yayıncı geçici kopmada yeni üye görünmemeli");
      memberRecovered.send({
        type: "stream-state",
        streaming: true,
        streamInfo: { label: "720p", fps: 30, bitrateMbps: 2, viewerCount: 0 },
      });
      const resumedLive = await nextPeer(
        owner,
        (p) => p.clientId === "grace-member" && p.streaming === true
      );
      assert.equal(resumedLive.streaming, true, "gerçek yayın ilanı geri gelmeli");
      assert.equal(Boolean(resumedLive.streamingPending), false, "beklenti işareti kalkmalı");

      // Pencere dolarsa gerçek ayrılış bir kez yayılır.
      owner.drain();
      memberRecovered.close();
      await sleep(memberReconnectGraceMs(true) + 400);
      assert.equal(owner.types().filter((t) => t === "peer-left").length, 1, "pencere dolunca tek peer-left");

      // Açık kanal bırakma beklemez: pencere içinde olsa bile ayrılış anında yayılır.
      const memberThird = await connectClient(graceUrl);
      memberThird.send({
        type: "hello",
        clientId: "grace-member",
        nickname: "Uye",
        action: "reconnect",
        roomId: graceSnap.snapshot.roomId,
        inviteCode: graceSnap.snapshot.inviteCode,
        voiceChannelId: "vc-genel",
      });
      await memberThird.nextOfType("room-snapshot");
      memberThird.send({ type: "join-channel", channelId: "vc-genel" });
      await owner.nextOfType("peer-updated");
      owner.drain();
      memberThird.send({ type: "join-channel", channelId: null });
      await owner.nextOfType("peer-updated");
      owner.drain();
      memberThird.close();
      await sleep(300);
      assert.ok(owner.types().includes("peer-left"), "açık çıkışta peer-left anında gitmeli");

      // Kick gerçek ayrılıştır: bekleme penceresini iptal eder, sessiz dönüşe izin vermez.
      await sleep(MEMBER_RECONNECT_GRACE_MS);
      const memberFourth = await connectClient(graceUrl);
      memberFourth.send({
        type: "hello",
        clientId: "grace-member",
        nickname: "Uye",
        action: "reconnect",
        roomId: graceSnap.snapshot.roomId,
        inviteCode: graceSnap.snapshot.inviteCode,
        voiceChannelId: "vc-genel",
      });
      await memberFourth.nextOfType("room-snapshot");
      memberFourth.send({ type: "join-channel", channelId: "vc-genel" });
      await owner.nextOfType("peer-updated");
      owner.drain();
      memberFourth.close();
      await sleep(150);
      owner.drain();
      owner.send({ type: "kick-peer", targetPeerId: "grace-member" });
      const kicked = await owner.nextOfType("peer-left", 1200);
      assert.equal(kicked.clientId, "grace-member", "kick beklemedeki üyeyi anında düşürmeli");

      const memberFifth = await connectClient(graceUrl);
      memberFifth.send({
        type: "hello",
        clientId: "grace-member",
        nickname: "Uye",
        action: "reconnect",
        roomId: graceSnap.snapshot.roomId,
        inviteCode: graceSnap.snapshot.inviteCode,
        voiceChannelId: "vc-genel",
      });
      const kickedReconnect = await memberFifth.nextOfType("error");
      assert.equal(kickedReconnect.code, "KICKED", "atılan üye otomatik reconnect ile dönememeli");
      await sleep(250);
      const afterKickTypes = owner.types();
      assert.equal(afterKickTypes.includes("peer-resumed"), false, "kick sonrası sessiz dönüş olmamalı");
      assert.equal(afterKickTypes.includes("peer-joined"), false, "kick sonrası otomatik katılım olmamalı");
      memberFifth.close();

      // Atılan üye bilinçli `join` denediğinde doğrudan giremez; onay bekler.
      const memberSixth = await connectClient(graceUrl);
      memberSixth.send({
        type: "hello",
        clientId: "grace-member",
        nickname: "Uye",
        action: "join",
        inviteCode: graceSnap.snapshot.inviteCode,
      });
      const pendingSixth = await memberSixth.nextOfType("rejoin-pending");
      assert.equal(pendingSixth.roomId, graceSnap.snapshot.roomId);
      const reqUpdate = await owner.nextOfType("rejoin-requests-updated");
      assert.equal(reqUpdate.requests.some((r) => r.clientId === "grace-member"), true);

      owner.send({ type: "rejoin-decision", targetClientId: "grace-member", approve: true });
      const rejoinSnap = await memberSixth.nextOfType("room-snapshot");
      assert.equal(rejoinSnap.snapshot.roomId, graceSnap.snapshot.roomId, "onaylanan katılım odaya girmeli");
      const rejoined = await owner.nextOfType("peer-joined");
      assert.equal(rejoined.peer.clientId, "grace-member", "onaylanan katılım roster'a gelmeli");
      memberSixth.close();
      owner.close();
    } finally {
      graceServer.close();
      if (fs.existsSync(graceDataFile)) fs.unlinkSync(graceDataFile);
    }
  }

  // --- Sahiplik devri (transfer-ownership) ---
  {
    const transferDataFile = path.join(os.tmpdir(), `kordon-smoke-transfer-${Date.now()}.json`);
    const transferServer = createKordonDevServer({ dataFile: transferDataFile });
    await new Promise((res) => transferServer.listen(0, "127.0.0.1", res));
    const transferAddr = transferServer.address();
    const transferPort = typeof transferAddr === "object" && transferAddr ? transferAddr.port : 8787;
    const transferUrl = `ws://127.0.0.1:${transferPort}/ws`;
    try {
      const ownerA = await connectClient(transferUrl);
      ownerA.send({
        type: "hello",
        clientId: "transfer-owner",
        nickname: "SahipA",
        action: "create",
        roomName: "Devir Odasi",
      });
      const snapOwner = await ownerA.nextOfType("room-snapshot");
      const transferInvite = snapOwner.snapshot.inviteCode;

      ownerA.send({ type: "channel-create", name: "sahip-ozel", kind: "text", minRole: "owner" });
      await waitChannels(ownerA, (chs) => chs.some((c) => c.name === "sahip-ozel"));

      const memberB = await connectClient(transferUrl);
      memberB.send({
        type: "hello",
        clientId: "transfer-target",
        nickname: "UyeB",
        action: "join",
        inviteCode: transferInvite,
      });
      const snapB = await memberB.nextOfType("room-snapshot");
      assert.equal(snapB.snapshot.channels.some((c) => c.name === "sahip-ozel"), false);

      const memberC = await connectClient(transferUrl);
      memberC.send({
        type: "hello",
        clientId: "transfer-other",
        nickname: "UyeC",
        action: "join",
        inviteCode: transferInvite,
      });
      await memberC.nextOfType("room-snapshot");

      // Yetkisiz devir reddedilmeli.
      memberB.send({ type: "transfer-ownership", targetClientId: "transfer-other" });
      const forbiddenErr = await memberB.nextOfType("error");
      assert.equal(forbiddenErr.code, "FORBIDDEN");

      // Kendine devir ve olmayan uye reddedilmeli.
      ownerA.send({ type: "transfer-ownership", targetClientId: "transfer-owner" });
      const selfErr = await ownerA.nextOfType("error");
      assert.equal(selfErr.code, "INVALID_TARGET");

      ownerA.send({ type: "transfer-ownership", targetClientId: "unknown-client" });
      const missingErr = await ownerA.nextOfType("error");
      assert.equal(missingErr.code, "MEMBER_NOT_FOUND");

      ownerA.drain();
      memberB.drain();
      memberC.drain();

      // Gecerli sahiplik devri.
      ownerA.send({ type: "transfer-ownership", targetClientId: "transfer-target" });

      const transferredA = await ownerA.nextOfType("ownership-transferred");
      const transferredB = await memberB.nextOfType("ownership-transferred");
      const transferredC = await memberC.nextOfType("ownership-transferred");
      assert.equal(transferredA.ownerId, "transfer-target");
      assert.equal(transferredA.previousOwnerId, "transfer-owner");
      assert.equal(transferredB.ownerId, "transfer-target");
      assert.equal(transferredC.ownerId, "transfer-target");

      const updatedTargetPeer = await nextPeer(
        memberB,
        (p) => p.clientId === "transfer-target" && p.role === "owner"
      );
      assert.equal(updatedTargetPeer.isOwner, true);
      const updatedPrevOwnerPeer = await nextPeer(
        ownerA,
        (p) => p.clientId === "transfer-owner" && p.role === "admin"
      );
      assert.equal(updatedPrevOwnerPeer.isOwner, false);

      const membersB = await memberB.nextOfType("members-updated");
      const newOwnerMember = membersB.members.find((m) => m.clientId === "transfer-target");
      const prevOwnerMember = membersB.members.find((m) => m.clientId === "transfer-owner");
      assert.equal(newOwnerMember?.role, "owner");
      assert.equal(newOwnerMember?.isOwner, true);
      assert.equal(prevOwnerMember?.role, "admin");
      assert.equal(prevOwnerMember?.isOwner, false);

      await waitChannels(memberB, (chs) => chs.some((c) => c.name === "sahip-ozel"));
      await waitChannels(ownerA, (chs) => !chs.some((c) => c.name === "sahip-ozel"));

      // Eski sahip artik yonetici, yeniden devir istegi FORBIDDEN olmali.
      ownerA.send({ type: "transfer-ownership", targetClientId: "transfer-other" });
      const oldOwnerErr = await ownerA.nextOfType("error");
      assert.equal(oldOwnerErr.code, "FORBIDDEN");

      ownerA.close();
      memberB.close();
      memberC.close();

      // Kalicilik kontrolu: yeniden baglanan yeni sahip owner kalmali.
      const memberBRejoin = await connectClient(transferUrl);
      memberBRejoin.send({
        type: "hello",
        clientId: "transfer-target",
        nickname: "UyeB",
        action: "join",
        inviteCode: transferInvite,
      });
      const persistedSnap = await memberBRejoin.nextOfType("room-snapshot");
      assert.equal(persistedSnap.snapshot.ownerId, "transfer-target");
      assert.equal(persistedSnap.you.isOwner, true);
      assert.equal(persistedSnap.you.role, "owner");
      memberBRejoin.close();
    } finally {
      transferServer.close();
      if (fs.existsSync(transferDataFile)) fs.unlinkSync(transferDataFile);
    }
  }

  // --- Security: private channel isolation, media auth, global PIN lockout ---
  {
    const secDataFile = path.join(os.tmpdir(), `kordon-smoke-sec-${Date.now()}.json`);
    const secServer = createKordonDevServer({
      dataFile: secDataFile,
      resolveClientIp: (req) => new URL(req.url || "/", "http://localhost").searchParams.get("ip") || req.socket.remoteAddress,
    });
    await new Promise((res) => secServer.listen(0, "127.0.0.1", res));
    const secAddr = secServer.address();
    const secPort = typeof secAddr === "object" && secAddr ? secAddr.port : 8787;
    const secBaseHttp = `http://127.0.0.1:${secPort}`;
    const secWsUrl = `ws://127.0.0.1:${secPort}/ws`;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      const owner = await connectClient(secWsUrl);
      owner.send({
        type: "hello",
        clientId: "sec-owner",
        clientSecret: testSecret("sec", "owner", "secret"),
        nickname: "SecOwner",
        action: "create",
        roomName: "SecRoom",
      });
      const ownerSnap = await owner.nextOfType("room-snapshot");
      const secRoomId = ownerSnap.snapshot.roomId;
      const secInvite = ownerSnap.snapshot.inviteCode;
      const ownerToken = ownerSnap.mediaToken;

      owner.send({ type: "channel-create", name: "gizli-sohbet", kind: "text", minRole: "owner" });
      const chUpdated = await waitChannels(owner, (chs) => chs.some((c) => c.name === "gizli-sohbet"));
      const privateCh = chUpdated.channels.find((c) => c.name === "gizli-sohbet");

      const member = await connectClient(secWsUrl);
      member.send({
        type: "hello",
        clientId: "sec-member",
        clientSecret: testSecret("sec", "member", "secret"),
        nickname: "SecMember",
        action: "join",
        inviteCode: secInvite,
      });
      const memberSnap = await member.nextOfType("room-snapshot");
      const memberToken = memberSnap.mediaToken;
      member.drain();
      owner.drain();

      // Upload attachment to private channel: unauthorized member gets 403, unauthenticated gets 401.
      const unauthUpload = await fetch(`${secBaseHttp}/api/rooms/${encodeURIComponent(secRoomId)}/upload?name=secret.txt`, {
        method: "POST",
        body: "top-secret",
      });
      assert.equal(unauthUpload.status, 401);

      const deniedUpload = await fetch(
        `${secBaseHttp}/api/rooms/${encodeURIComponent(secRoomId)}/upload?name=secret.txt&channelId=${encodeURIComponent(privateCh.id)}&cid=sec-member&token=${encodeURIComponent(memberToken)}`,
        { method: "POST", body: "top-secret" }
      );
      assert.equal(deniedUpload.status, 403);

      const okUpload = await fetch(
        `${secBaseHttp}/api/rooms/${encodeURIComponent(secRoomId)}/upload?name=secret.txt&channelId=${encodeURIComponent(privateCh.id)}&cid=sec-owner&token=${encodeURIComponent(ownerToken)}`,
        { method: "POST", body: "top-secret" }
      );
      assert.equal(okUpload.status, 200);
      const { attachment } = await okUpload.json();

      // Member cannot download attachment from private channel.
      const deniedGet = await fetch(
        `${secBaseHttp}${attachment.url}?cid=sec-member&token=${encodeURIComponent(memberToken)}`
      );
      assert.equal(deniedGet.status, 403);

      const okGet = await fetch(
        `${secBaseHttp}${attachment.url}?cid=sec-owner&token=${encodeURIComponent(ownerToken)}`
      );
      assert.equal(okGet.status, 200);
      assert.equal(okGet.headers.get("cache-control"), "private, no-store");
      assert.equal(await okGet.text(), "top-secret");

      // Private channel chat-send, chat-edit, chat-react, typing must NOT reach unauthorized member.
      owner.send({ type: "chat-send", channelId: privateCh.id, text: "gizli mesaj", attachment });
      const privMsg = await owner.nextOfType("chat-message");
      owner.send({ type: "chat-edit", messageId: privMsg.message.id, text: "gizli duzenlendi" });
      await owner.nextOfType("chat-updated");
      owner.send({ type: "chat-react", messageId: privMsg.message.id, emoji: "🔒" });
      await owner.nextOfType("chat-updated");
      owner.send({ type: "typing", channelId: privateCh.id });
      await sleep(150);
      assert.equal(member.types().includes("chat-message"), false);
      assert.equal(member.types().includes("chat-updated"), false);
      assert.equal(member.types().includes("peer-typing"), false);

      // Deleting the message deletes the attachment (404 afterwards).
      owner.send({ type: "chat-delete", messageId: privMsg.message.id });
      await owner.nextOfType("chat-deleted");
      const deletedGet = await fetch(
        `${secBaseHttp}${attachment.url}?cid=sec-owner&token=${encodeURIComponent(ownerToken)}`
      );
      assert.equal(deletedGet.status, 404);

      // Room-global PIN lockout across distinct IPs.
      owner.send({ type: "room-update", pin: "4321" });
      await owner.nextOfType("room-updated");
      for (let i = 1; i <= 19; i += 1) {
        const attacker = await connectClient(`${secWsUrl}?ip=10.0.0.${i}`);
        attacker.send({
          type: "hello",
          clientId: `attacker-${i}`,
          nickname: "Attacker",
          action: "join",
          inviteCode: secInvite,
          pin: "0000",
        });
        const err = await attacker.nextOfType("error");
        assert.equal(err.code, "PIN_REQUIRED");
        attacker.close();
      }
      const twentieth = await connectClient(`${secWsUrl}?ip=10.0.0.20`);
      twentieth.send({
        type: "hello",
        clientId: "attacker-20",
        nickname: "Attacker20",
        action: "join",
        inviteCode: secInvite,
        pin: "0000",
      });
      const globalLock = await twentieth.nextOfType("error");
      assert.equal(globalLock.code, "PIN_RATE_LIMITED");
      assert.ok(globalLock.message.includes("5 dakika"));
      twentieth.close();

      owner.close();
      member.close();
    } finally {
      secServer.close();
      if (fs.existsSync(secDataFile)) fs.unlinkSync(secDataFile);
    }
  }

  // --- Offline member kick & secret/role cleanup ---
  {
    const kickDataFile = path.join(os.tmpdir(), `kordon-smoke-offline-kick-${Date.now()}.json`);
    const kickServer = createKordonDevServer({ dataFile: kickDataFile });
    await new Promise((res) => kickServer.listen(0, "127.0.0.1", res));
    const kickAddr = kickServer.address();
    const kickPort = typeof kickAddr === "object" && kickAddr ? kickAddr.port : 8787;
    const kickUrl = `ws://127.0.0.1:${kickPort}/ws`;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      const owner = await connectClient(kickUrl);
      owner.send({
        type: "hello",
        clientId: "kick-owner",
        clientSecret: testSecret("kick", "owner", "secret"),
        nickname: "Sahip",
        action: "create",
        roomName: "Kick Oda",
      });
      const ownerSnap = await owner.nextOfType("room-snapshot");
      const kickRoomId = ownerSnap.snapshot.roomId;
      const kickInvite = ownerSnap.snapshot.inviteCode;

      owner.send({ type: "room-update", pin: "2468" });
      await owner.nextOfType("room-updated");

      const admin = await connectClient(kickUrl);
      admin.send({
        type: "hello",
        clientId: "kick-admin",
        clientSecret: testSecret("kick", "admin", "secret"),
        nickname: "Yonetici",
        action: "join",
        inviteCode: kickInvite,
        pin: "2468",
      });
      await admin.nextOfType("room-snapshot");
      await owner.nextOfType("peer-joined");

      owner.send({ type: "member-set-role", targetClientId: "kick-admin", role: "admin" });
      await owner.nextOfType("members-updated");
      await admin.nextOfType("members-updated");

      const regular = await connectClient(kickUrl);
      regular.send({
        type: "hello",
        clientId: "kick-regular",
        clientSecret: testSecret("kick", "regular", "secret"),
        nickname: "Uye",
        action: "join",
        inviteCode: kickInvite,
        pin: "2468",
      });
      await regular.nextOfType("room-snapshot");

      const offlineUser = await connectClient(kickUrl);
      offlineUser.send({
        type: "hello",
        clientId: "kick-offline",
        clientSecret: testSecret("offline", "secret", "1"),
        nickname: "Cevrimdisi",
        action: "join",
        inviteCode: kickInvite,
        pin: "2468",
      });
      await offlineUser.nextOfType("room-snapshot");
      offlineUser.close();
      await owner.nextOfType("peer-left");
      await sleep(100);

      owner.drain();
      admin.drain();
      regular.drain();

      // Regular member cannot kick offline member.
      regular.send({ type: "kick-peer", targetPeerId: "kick-offline" });
      // Admin cannot kick owner or self.
      admin.send({ type: "kick-peer", targetPeerId: "kick-owner" });
      admin.send({ type: "kick-peer", targetPeerId: "kick-admin" });
      await sleep(120);
      assert.equal(owner.types().includes("members-updated"), false);
      assert.equal(owner.types().includes("kicked"), false);

      // Owner kicks offline member -> removed from room.members & members-updated broadcast.
      owner.send({ type: "kick-peer", targetPeerId: "kick-offline" });
      const afterKickOwner = await owner.nextOfType("members-updated");
      const afterKickRegular = await regular.nextOfType("members-updated");
      assert.equal(afterKickOwner.members.some((m) => m.clientId === "kick-offline"), false);
      assert.equal(afterKickRegular.members.some((m) => m.clientId === "kick-offline"), false);

      // Kicked offline member cannot auto-reconnect.
      const offlineReconnect = await connectClient(kickUrl);
      offlineReconnect.send({
        type: "hello",
        clientId: "kick-offline",
        clientSecret: testSecret("offline", "secret", "1"),
        nickname: "Cevrimdisi",
        action: "reconnect",
        roomId: kickRoomId,
        inviteCode: kickInvite,
      });
      const reconnectErr = await offlineReconnect.nextOfType("error");
      assert.equal(reconnectErr.code, "KICKED");
      offlineReconnect.close();

      // Kicked offline member's memberSecrets entry was cleared: must pass room PIN and can bind a fresh secret.
      const offlineNoPin = await connectClient(kickUrl);
      offlineNoPin.send({
        type: "hello",
        clientId: "kick-offline",
        clientSecret: testSecret("offline", "secret", "2"),
        nickname: "Cevrimdisi",
        action: "join",
        inviteCode: kickInvite,
      });
      const noPinErr = await offlineNoPin.nextOfType("error");
      assert.equal(noPinErr.code, "PIN_REQUIRED");
      offlineNoPin.close();

      const offlineRejoin = await connectClient(kickUrl);
      offlineRejoin.send({
        type: "hello",
        clientId: "kick-offline",
        clientSecret: testSecret("offline", "secret", "2"),
        nickname: "Cevrimdisi",
        action: "join",
        inviteCode: kickInvite,
        pin: "2468",
      });
      const offlinePending = await offlineRejoin.nextOfType("rejoin-pending");
      assert.equal(offlinePending.roomId, kickRoomId);
      const ownerReqUpdate = await owner.nextOfType("rejoin-requests-updated");
      assert.equal(ownerReqUpdate.requests.some((r) => r.clientId === "kick-offline"), true);
      const adminReqUpdate = await admin.nextOfType("rejoin-requests-updated");
      assert.equal(adminReqUpdate.requests.some((r) => r.clientId === "kick-offline"), true);

      // Regular member does not receive rejoin-requests-updated and cannot decide.
      await sleep(80);
      assert.equal(regular.types().includes("rejoin-requests-updated"), false);
      regular.send({ type: "rejoin-decision", targetClientId: "kick-offline", approve: true });
      await sleep(80);
      assert.equal(offlineRejoin.types().includes("room-snapshot"), false);

      // Owner rejects -> rejoin-rejected and user stays kicked.
      owner.send({ type: "rejoin-decision", targetClientId: "kick-offline", approve: false });
      const rejectedEvt = await offlineRejoin.nextOfType("rejoin-rejected");
      assert.equal(rejectedEvt.roomId, kickRoomId);
      const afterRejectOwnerReqs = await owner.nextOfType("rejoin-requests-updated");
      assert.equal(afterRejectOwnerReqs.requests.some((r) => r.clientId === "kick-offline"), false);
      offlineRejoin.close();

      // Still kicked on next join attempt -> pending again; owner/admin snapshot includes rejoinRequests, member does not.
      const offlineRejoin2 = await connectClient(kickUrl);
      offlineRejoin2.send({
        type: "hello",
        clientId: "kick-offline",
        clientSecret: testSecret("offline", "secret", "2"),
        nickname: "Cevrimdisi",
        action: "join",
        inviteCode: kickInvite,
        pin: "2468",
      });
      await offlineRejoin2.nextOfType("rejoin-pending");
      await owner.nextOfType("rejoin-requests-updated");

      const regularCheck = await connectClient(kickUrl);
      regularCheck.send({
        type: "hello",
        clientId: "kick-regular-2",
        nickname: "Uye2",
        action: "join",
        inviteCode: kickInvite,
        pin: "2468",
      });
      const regularCheckSnap = await regularCheck.nextOfType("room-snapshot");
      assert.equal("rejoinRequests" in regularCheckSnap.snapshot, false);
      regularCheck.close();

      const adminSnapCheck = await connectClient(kickUrl);
      adminSnapCheck.send({
        type: "hello",
        clientId: "kick-admin",
        clientSecret: testSecret("kick", "admin", "secret"),
        nickname: "Yonetici",
        action: "join",
        inviteCode: kickInvite,
      });
      const adminSnapWithReqs = await adminSnapCheck.nextOfType("room-snapshot");
      assert.equal(
        adminSnapWithReqs.snapshot.rejoinRequests?.some((r) => r.clientId === "kick-offline"),
        true
      );
      await sleep(50);
      owner.drain();
      regular.drain();

      // Admin approves waiting socket -> immediate room-snapshot + peer-joined + members-updated.
      adminSnapCheck.send({ type: "rejoin-decision", targetClientId: "kick-offline", approve: true });
      const rejoinSnap = await offlineRejoin2.nextOfType("room-snapshot");
      assert.equal(rejoinSnap.snapshot.roomId, kickRoomId);
      assert.equal("rejoinRequests" in rejoinSnap.snapshot, false);
      const joinedBroadcast = await owner.nextOfType("peer-joined");
      assert.equal(joinedBroadcast.peer.clientId, "kick-offline");
      const membersAfterApprove = await regular.nextOfType("members-updated");
      assert.equal(membersAfterApprove.members.some((m) => m.clientId === "kick-offline"), true);
      offlineRejoin2.close();

      // Owner kicks offline admin -> removed from room.members and adminIds.
      adminSnapCheck.close();
      await owner.nextOfType("peer-left");
      await sleep(100);
      owner.drain();
      owner.send({ type: "kick-peer", targetPeerId: "kick-admin" });
      const afterAdminKick = await owner.nextOfType("members-updated");
      assert.equal(afterAdminKick.members.some((m) => m.clientId === "kick-admin"), false);

      const adminRejoin = await connectClient(kickUrl);
      adminRejoin.send({
        type: "hello",
        clientId: "kick-admin",
        clientSecret: testSecret("kick", "admin", "secret", "2"),
        nickname: "Yonetici",
        action: "join",
        inviteCode: kickInvite,
        pin: "2468",
      });
      await adminRejoin.nextOfType("rejoin-pending");
      await owner.nextOfType("rejoin-requests-updated");
      // Waiting socket disconnects before owner approves -> approval still clears kick status for next join!
      adminRejoin.close();
      await sleep(80);
      owner.send({ type: "rejoin-decision", targetClientId: "kick-admin", approve: true });
      await owner.nextOfType("rejoin-requests-updated");

      const adminRejoinAfterApprove = await connectClient(kickUrl);
      adminRejoinAfterApprove.send({
        type: "hello",
        clientId: "kick-admin",
        clientSecret: testSecret("kick", "admin", "secret", "2"),
        nickname: "Yonetici",
        action: "join",
        inviteCode: kickInvite,
        pin: "2468",
      });
      const adminRejoinSnap = await adminRejoinAfterApprove.nextOfType("room-snapshot");
      assert.equal(adminRejoinSnap.you.role, "member");
      adminRejoinAfterApprove.close();

      regular.close();
      owner.close();
    } finally {
      kickServer.close();
      if (fs.existsSync(kickDataFile)) fs.unlinkSync(kickDataFile);
    }
  }

  // --- leave-room: empty room deletion & owner promotion ---
  {
    const leaveDataFile = path.join(os.tmpdir(), `kordon-smoke-leave-${Date.now()}.json`);
    const leaveServer = createKordonDevServer({ dataFile: leaveDataFile });
    await new Promise((res) => leaveServer.listen(0, "127.0.0.1", res));
    const leaveAddr = leaveServer.address();
    const leavePort = typeof leaveAddr === "object" && leaveAddr ? leaveAddr.port : 8787;
    const leaveUrl = `ws://127.0.0.1:${leavePort}/ws`;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      // 1. Single/last member creates room and sends leave-room -> room & invite deleted
      const solo = await connectClient(leaveUrl);
      solo.send({
        type: "hello",
        clientId: "solo-owner",
        clientSecret: testSecret("solo", "secret"),
        nickname: "Solo",
        action: "create",
        roomName: "Solo Oda",
      });
      const soloSnap = await solo.nextOfType("room-snapshot");
      const soloRoomId = soloSnap.snapshot.roomId;
      const soloInvite = soloSnap.snapshot.inviteCode;

      solo.send({ type: "leave-room" });
      await sleep(100);

      const joinDeletedByInvite = await connectClient(leaveUrl);
      joinDeletedByInvite.send({
        type: "hello",
        clientId: "late-user",
        nickname: "Late",
        action: "join",
        inviteCode: soloInvite,
      });
      const notFoundInvite = await joinDeletedByInvite.nextOfType("error");
      assert.equal(notFoundInvite.code, "ROOM_NOT_FOUND");
      joinDeletedByInvite.close();

      const joinDeletedById = await connectClient(leaveUrl);
      joinDeletedById.send({
        type: "hello",
        clientId: "late-user",
        nickname: "Late",
        action: "join",
        roomId: soloRoomId,
        inviteCode: soloInvite,
      });
      const notFoundId = await joinDeletedById.nextOfType("error");
      assert.equal(notFoundId.code, "ROOM_NOT_FOUND");
      joinDeletedById.close();

      // 2. Room with 2 members: owner sends leave-room -> ownership transfers, peer-left & members-updated received
      const owner2 = await connectClient(leaveUrl);
      owner2.send({
        type: "hello",
        clientId: "owner-2",
        clientSecret: testSecret("owner", "2", "secret"),
        nickname: "Owner2",
        action: "create",
        roomName: "Transfer Oda",
      });
      const snap2 = await owner2.nextOfType("room-snapshot");
      const invite2 = snap2.snapshot.inviteCode;

      const member2 = await connectClient(leaveUrl);
      member2.send({
        type: "hello",
        clientId: "member-2",
        clientSecret: testSecret("member", "2", "secret"),
        nickname: "Member2",
        action: "join",
        inviteCode: invite2,
      });
      await member2.nextOfType("room-snapshot");
      await owner2.nextOfType("peer-joined");
      member2.drain();

      owner2.send({ type: "leave-room" });
      const leftEvt = await member2.nextOfType("peer-left");
      assert.equal(leftEvt.clientId, "owner-2");
      const promotedPeer = await member2.nextOfType("peer-updated");
      assert.equal(promotedPeer.peer.clientId, "member-2");
      assert.equal(promotedPeer.peer.isOwner, true);
      assert.equal(promotedPeer.peer.role, "owner");
      const ownershipEvt = await member2.nextOfType("ownership-transferred");
      assert.equal(ownershipEvt.ownerId, "member-2");
      assert.equal(ownershipEvt.previousOwnerId, "owner-2");
      const membersEvt = await member2.nextOfType("members-updated");
      assert.equal(membersEvt.members.length, 1);
      assert.equal(membersEvt.members[0].clientId, "member-2");
      assert.equal(membersEvt.members[0].isOwner, true);
      assert.equal(membersEvt.members[0].role, "owner");

      // Last remaining member leaves -> room & invite deleted
      member2.send({ type: "leave-room" });
      await sleep(100);
      const afterAllLeft = await connectClient(leaveUrl);
      afterAllLeft.send({
        type: "hello",
        clientId: "check-empty",
        nickname: "Check",
        action: "join",
        inviteCode: invite2,
      });
      const errAfterAll = await afterAllLeft.nextOfType("error");
      assert.equal(errAfterAll.code, "ROOM_NOT_FOUND");
      afterAllLeft.close();
    } finally {
      leaveServer.close();
      if (fs.existsSync(leaveDataFile)) fs.unlinkSync(leaveDataFile);
    }
  }

  // --- Locale-aware default channels (en -> general/General, tr -> genel/Genel) ---
  {
    const localeDataFile = path.join(os.tmpdir(), `kordon-smoke-locale-${Date.now()}.json`);
    const localeServer = createKordonDevServer({ dataFile: localeDataFile });
    await new Promise((res) => localeServer.listen(0, "127.0.0.1", res));
    const localeAddr = localeServer.address();
    const localePort = typeof localeAddr === "object" && localeAddr ? localeAddr.port : 8787;
    const localeUrl = `ws://127.0.0.1:${localePort}/ws`;
    try {
      const enOwner = await connectClient(localeUrl);
      enOwner.send({
        type: "hello",
        clientId: "locale-en-owner",
        nickname: "EnOwner",
        action: "create",
        roomName: "English Room",
        locale: "en",
      });
      const enSnap = await enOwner.nextOfType("room-snapshot");
      assert.deepEqual(
        enSnap.snapshot.channels.map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
        [
          { id: "txt-genel", name: "general", kind: "text" },
          { id: "vc-genel", name: "General", kind: "voice" },
        ]
      );
      enOwner.close();

      const trOwner = await connectClient(localeUrl);
      trOwner.send({
        type: "hello",
        clientId: "locale-tr-owner",
        nickname: "TrOwner",
        action: "create",
        roomName: "Turkce Oda",
        locale: "tr",
      });
      const trSnap = await trOwner.nextOfType("room-snapshot");
      assert.deepEqual(
        trSnap.snapshot.channels.map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
        [
          { id: "txt-genel", name: "genel", kind: "text" },
          { id: "vc-genel", name: "Genel", kind: "voice" },
        ]
      );
      trOwner.close();
    } finally {
      localeServer.close();
      if (fs.existsSync(localeDataFile)) fs.unlinkSync(localeDataFile);
    }
  }

  console.log("ALL SMOKE TESTS PASSED");
} finally {
  server.close();
  if (fs.existsSync(tmpDataFile)) {
    fs.unlinkSync(tmpDataFile);
  }
}
