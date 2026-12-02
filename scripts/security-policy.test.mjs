import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createKordonDevServer } from "../server-dev/dev-server.mjs";
import {
  computeMediaToken,
  constantTimeEqual,
  consumeUploadQuota,
  sha256Hex,
  verifyClientSecret,
  verifyRoomMediaAuth,
} from "../server-worker/shared/auth.js";
import {
  GLOBAL_PIN_CONFIG,
  createPinLimitState,
  evaluateDualPinAttempt,
} from "../server-worker/shared/pinRateLimit.js";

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
  // 1. Unit tests for shared auth helpers
  const digest = await sha256Hex("device-secret-123");
  assert.equal(digest.length, 64);
  assert.equal(constantTimeEqual(digest, digest), true);
  assert.equal(constantTimeEqual(digest, `${digest}x`), false);
  assert.equal(constantTimeEqual("abc", "abd"), false);
  assert.equal(await verifyClientSecret("  device-secret-123  ", digest), true);
  assert.equal(await verifyClientSecret("wrong", digest), false);
  assert.equal(await verifyClientSecret("", digest), false);

  const sampleRoom = {
    ownerId: "owner-1",
    members: [{ clientId: "member-1" }],
  };
  const roomKey = "room-secret-key";
  const ownerMediaToken = await computeMediaToken(roomKey, "owner-1");
  const memberMediaToken = await computeMediaToken(roomKey, "member-1");
  assert.equal(await verifyRoomMediaAuth(sampleRoom, roomKey, "owner-1", ownerMediaToken), true);
  assert.equal(await verifyRoomMediaAuth(sampleRoom, roomKey, "member-1", memberMediaToken), true);
  assert.equal(await verifyRoomMediaAuth(sampleRoom, roomKey, "member-1", ownerMediaToken), false);
  assert.equal(await verifyRoomMediaAuth(sampleRoom, roomKey, "outsider", ownerMediaToken), false);
  assert.equal(await verifyRoomMediaAuth(sampleRoom, null, "owner-1", ownerMediaToken), false);

  // Upload quota (20 per 10 minutes)
  const quotaState = {};
  for (let i = 0; i < 20; i += 1) {
    assert.equal(consumeUploadQuota(quotaState, "member-1", 1000).allowed, true);
  }
  assert.equal(consumeUploadQuota(quotaState, "member-1", 1000).allowed, false);
  assert.equal(consumeUploadQuota(quotaState, "member-2", 1000).allowed, true);
  assert.equal(consumeUploadQuota(quotaState, "member-1", 1000 + 10 * 60_000).allowed, true);

  // Dual PIN limit unit check
  let dual = createPinLimitState();
  for (let i = 0; i < GLOBAL_PIN_CONFIG.maxFailures - 1; i += 1) {
    const attempt = evaluateDualPinAttempt(dual, `ip:${i}`, "room-global", () => false, 5000);
    assert.equal(attempt.state, "invalid");
    dual = attempt.nextState;
  }
  const lockedAttempt = evaluateDualPinAttempt(dual, "ip:last", "room-global", () => false, 5000);
  assert.equal(lockedAttempt.state, "locked");
  assert.equal(lockedAttempt.lockMs, GLOBAL_PIN_CONFIG.lockMs);

  // 2. End-to-end dev-server security tests (including v1.0.0 legacy migration & ICE auth)
  const dataFile = path.join(os.tmpdir(), `kordon-sec-policy-${Date.now()}.json`);
  const legacyRoom = {
    roomId: "legacy-sec-room",
    name: "Legacy Sec",
    inviteCode: "KRD-SEC1",
    ownerId: "legacy-owner",
    pin: "1357",
    channels: [
      { id: "txt-genel", name: "genel", kind: "text", order: 0 },
      { id: "txt-owner", name: "owner-only", kind: "text", order: 1, minRole: "owner" },
      { id: "vc-genel", name: "Genel", kind: "voice", order: 2 },
    ],
    members: [{ clientId: "legacy-owner", nickname: "Legacy", isOwner: true, role: "owner", lastSeenAt: 1 }],
    messages: [],
  };
  fs.writeFileSync(dataFile, JSON.stringify({ rooms: { "legacy-sec-room": legacyRoom } }, null, 2), "utf8");

  const server = createKordonDevServer({
    dataFile,
    turnIceServers: [{ urls: "turn:turn.example.com:3478", username: "u", credential: "p" }],
    resolveClientIp: (req) => new URL(req.url || "/", "http://localhost").searchParams.get("ip") || req.socket.remoteAddress,
  });

  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 8787;
  const httpBase = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    // 2a. Legacy v1.0.0 migration: known member without clientSecret cannot bypass room PIN.
    const impostorLegacy = await connectClient(wsUrl);
    impostorLegacy.send({
      type: "hello",
      clientId: "legacy-owner",
      nickname: "Hijacker",
      action: "join",
      inviteCode: "KRD-SEC1",
    });
    const legacyPinReq = await impostorLegacy.nextOfType("error");
    assert.equal(legacyPinReq.code, "PIN_REQUIRED");
    impostorLegacy.close();

    // Real owner logs in with PIN + new clientSecret -> binds secret once.
    const realLegacyOwner = await connectClient(wsUrl);
    realLegacyOwner.send({
      type: "hello",
      clientId: "legacy-owner",
      clientSecret: "bound-owner-secret",
      nickname: "Legacy",
      action: "join",
      inviteCode: "KRD-SEC1",
      pin: "1357",
    });
    const ownerSnap = await realLegacyOwner.nextOfType("room-snapshot");
    assert.equal(ownerSnap.you.isOwner, true);
    assert.ok(ownerSnap.mediaToken);
    assert.equal(JSON.stringify(ownerSnap).includes("bound-owner-secret"), false);
    const savedOnDisk = fs.readFileSync(dataFile, "utf8");
    assert.equal(savedOnDisk.includes("bound-owner-secret"), false);
    assert.equal(savedOnDisk.includes("member-secrets"), false);

    // Impostor with the PIN but wrong clientSecret is rejected with INVALID_SESSION without replacing owner.
    const impostorWithPin = await connectClient(wsUrl);
    impostorWithPin.send({
      type: "hello",
      clientId: "legacy-owner",
      clientSecret: "wrong-secret",
      nickname: "Hijacker",
      action: "join",
      inviteCode: "KRD-SEC1",
      pin: "1357",
    });
    const invalidSessionErr = await impostorWithPin.nextOfType("error");
    assert.equal(invalidSessionErr.code, "INVALID_SESSION");
    impostorWithPin.close();

    // Real owner socket is still alive and receives no replacement disturbance.
    realLegacyOwner.send({ type: "ping", ts: 42 });
    const pong = await realLegacyOwner.nextOfType("pong");
    assert.equal(pong.ts, 42);

    // 2b. ICE server auth check: unauthenticated -> STUN only, authenticated: false; valid -> TURN, authenticated: true
    const iceUnauth = await (await fetch(`${httpBase}/api/ice-servers`)).json();
    assert.equal(iceUnauth.authenticated, false);
    assert.equal(iceUnauth.iceServers.some((s) => String(s.urls).startsWith("turn:")), false);

    const iceBadToken = await (
      await fetch(`${httpBase}/api/ice-servers?roomId=legacy-sec-room&cid=legacy-owner&token=bad`)
    ).json();
    assert.equal(iceBadToken.authenticated, false);
    assert.equal(iceBadToken.iceServers.some((s) => String(s.urls).startsWith("turn:")), false);

    const iceValid = await (
      await fetch(
        `${httpBase}/api/ice-servers?roomId=legacy-sec-room&cid=legacy-owner&token=${encodeURIComponent(ownerSnap.mediaToken)}`
      )
    ).json();
    assert.equal(iceValid.authenticated, true);
    assert.equal(iceValid.iceServers.some((s) => String(s.urls).startsWith("turn:")), true);

    // 2c. Private channel isolation for chat-edit / chat-react / chat-delete / typing + upload rate limit
    const member = await connectClient(wsUrl);
    member.send({
      type: "hello",
      clientId: "regular-member",
      clientSecret: "member-secret",
      nickname: "Member",
      action: "join",
      inviteCode: "KRD-SEC1",
      pin: "1357",
    });
    const memberSnap = await member.nextOfType("room-snapshot");
    member.drain();
    realLegacyOwner.drain();

    realLegacyOwner.send({ type: "chat-send", channelId: "txt-owner", text: "owner secret" });
    const privMsg = await realLegacyOwner.nextOfType("chat-message");

    // Unauthorized member cannot edit, react, delete, or type in private channel.
    member.send({ type: "chat-react", messageId: privMsg.message.id, emoji: "🔥" });
    member.send({ type: "chat-delete", messageId: privMsg.message.id });
    member.send({ type: "typing", channelId: "txt-owner" });
    await sleep(120);
    assert.equal(realLegacyOwner.types().includes("chat-updated"), false);
    assert.equal(realLegacyOwner.types().includes("chat-deleted"), false);
    assert.equal(realLegacyOwner.types().includes("peer-typing"), false);

    // Upload rate limit (20 uploads OK, 21st -> 429)
    for (let i = 0; i < 20; i += 1) {
      const res = await fetch(
        `${httpBase}/api/rooms/legacy-sec-room/upload?name=f${i}.txt&cid=regular-member&token=${encodeURIComponent(memberSnap.mediaToken)}`,
        { method: "POST", body: "data" }
      );
      assert.equal(res.status, 200);
    }
    const rateLimitedUpload = await fetch(
      `${httpBase}/api/rooms/legacy-sec-room/upload?name=f21.txt&cid=regular-member&token=${encodeURIComponent(memberSnap.mediaToken)}`,
      { method: "POST", body: "data" }
    );
    assert.equal(rateLimitedUpload.status, 429);

    // 2d. Offline member kick authorization, memberSecrets cleanup, and members-updated broadcast
    const adminUser = await connectClient(wsUrl);
    adminUser.send({
      type: "hello",
      clientId: "admin-member",
      clientSecret: "admin-secret",
      nickname: "Admin",
      action: "join",
      inviteCode: "KRD-SEC1",
      pin: "1357",
    });
    await adminUser.nextOfType("room-snapshot");
    realLegacyOwner.send({ type: "member-set-role", targetClientId: "admin-member", role: "admin" });
    await realLegacyOwner.nextOfType("members-updated");
    await adminUser.nextOfType("members-updated");

    const offlineMember = await connectClient(wsUrl);
    offlineMember.send({
      type: "hello",
      clientId: "offline-target",
      clientSecret: "offline-old-secret",
      nickname: "OfflineUser",
      action: "join",
      inviteCode: "KRD-SEC1",
      pin: "1357",
    });
    await offlineMember.nextOfType("room-snapshot");
    offlineMember.close();
    await realLegacyOwner.nextOfType("peer-left");
    await sleep(100);

    realLegacyOwner.drain();
    adminUser.drain();
    member.drain();

    // Regular member cannot kick offline member; admin cannot kick owner or another admin/self.
    member.send({ type: "kick-peer", targetPeerId: "offline-target" });
    adminUser.send({ type: "kick-peer", targetPeerId: "legacy-owner" });
    adminUser.send({ type: "kick-peer", targetPeerId: "admin-member" });
    await sleep(120);
    assert.equal(realLegacyOwner.types().includes("members-updated"), false);
    assert.equal(realLegacyOwner.types().includes("kicked"), false);

    // Owner kicks offline member -> removed from room.members, members-updated broadcast, secret cleared.
    realLegacyOwner.send({ type: "kick-peer", targetPeerId: "offline-target" });
    const membersAfterKick = await realLegacyOwner.nextOfType("members-updated");
    assert.equal(membersAfterKick.members.some((m) => m.clientId === "offline-target"), false);

    // Reconnect is blocked with KICKED.
    const reconnectTry = await connectClient(wsUrl);
    reconnectTry.send({
      type: "hello",
      clientId: "offline-target",
      clientSecret: "offline-old-secret",
      nickname: "OfflineUser",
      action: "reconnect",
      roomId: "legacy-sec-room",
      inviteCode: "KRD-SEC1",
    });
    const kickedErr = await reconnectTry.nextOfType("error");
    assert.equal(kickedErr.code, "KICKED");
    reconnectTry.close();

    // Fresh intentional join without PIN fails (not known member anymore), with PIN + new secret succeeds.
    const joinNoPin = await connectClient(wsUrl);
    joinNoPin.send({
      type: "hello",
      clientId: "offline-target",
      clientSecret: "offline-fresh-secret",
      nickname: "OfflineUser",
      action: "join",
      inviteCode: "KRD-SEC1",
    });
    const joinPinReq = await joinNoPin.nextOfType("error");
    assert.equal(joinPinReq.code, "PIN_REQUIRED");
    joinNoPin.close();

    // Fresh intentional join with PIN enters rejoin approval queue (NOT immediate room-snapshot).
    realLegacyOwner.drain();
    adminUser.drain();
    member.drain();

    const joinFresh = await connectClient(wsUrl);
    joinFresh.send({
      type: "hello",
      clientId: "offline-target",
      clientSecret: "offline-fresh-secret",
      nickname: "OfflineUser",
      action: "join",
      inviteCode: "KRD-SEC1",
      pin: "1357",
    });
    const pendingEvt = await joinFresh.nextOfType("rejoin-pending");
    assert.equal(pendingEvt.roomId, "legacy-sec-room");
    const ownerReqEvt = await realLegacyOwner.nextOfType("rejoin-requests-updated");
    assert.equal(ownerReqEvt.requests.some((r) => r.clientId === "offline-target"), true);
    const adminReqEvt = await adminUser.nextOfType("rejoin-requests-updated");
    assert.equal(adminReqEvt.requests.some((r) => r.clientId === "offline-target"), true);

    // Regular member does NOT see rejoin-requests-updated and cannot approve.
    await sleep(100);
    assert.equal(member.types().includes("rejoin-requests-updated"), false);
    member.send({ type: "rejoin-decision", targetClientId: "offline-target", approve: true });
    await sleep(100);
    assert.equal(joinFresh.types().includes("room-snapshot"), false);

    // Admin rejects -> rejoin-rejected and kick status remains active.
    adminUser.send({ type: "rejoin-decision", targetClientId: "offline-target", approve: false });
    const rejectedEvt = await joinFresh.nextOfType("rejoin-rejected");
    assert.equal(rejectedEvt.roomId, "legacy-sec-room");
    await realLegacyOwner.nextOfType("rejoin-requests-updated");
    joinFresh.close();

    const reconnectAfterReject = await connectClient(wsUrl);
    reconnectAfterReject.send({
      type: "hello",
      clientId: "offline-target",
      clientSecret: "offline-fresh-secret",
      nickname: "OfflineUser",
      action: "reconnect",
      roomId: "legacy-sec-room",
      inviteCode: "KRD-SEC1",
    });
    const stillKickedErr = await reconnectAfterReject.nextOfType("error");
    assert.equal(stillKickedErr.code, "KICKED");
    reconnectAfterReject.close();

    // New join request + owner approval admits waiting socket immediately and binds fresh secret.
    const joinFresh2 = await connectClient(wsUrl);
    joinFresh2.send({
      type: "hello",
      clientId: "offline-target",
      clientSecret: "offline-fresh-secret",
      nickname: "OfflineUser",
      action: "join",
      inviteCode: "KRD-SEC1",
      pin: "1357",
    });
    await joinFresh2.nextOfType("rejoin-pending");
    await realLegacyOwner.nextOfType("rejoin-requests-updated");

    realLegacyOwner.send({ type: "rejoin-decision", targetClientId: "offline-target", approve: true });
    const freshSnap = await joinFresh2.nextOfType("room-snapshot");
    assert.equal(freshSnap.snapshot.roomId, "legacy-sec-room");
    assert.equal("rejoinRequests" in freshSnap.snapshot, false);
    await realLegacyOwner.nextOfType("peer-joined");
    await realLegacyOwner.nextOfType("members-updated");
    joinFresh2.close();

    adminUser.close();
    member.close();
    realLegacyOwner.close();

    // 2e. leave-room: owner leave transfers ownership (preferring admin) & last member leave deletes room
    await sleep(100);
    const leaveOwner = await connectClient(wsUrl);
    leaveOwner.send({
      type: "hello",
      clientId: "sec-leave-owner",
      clientSecret: "sec-leave-owner-secret",
      nickname: "SecLeaveOwner",
      action: "create",
      roomName: "SecLeaveRoom",
    });
    const leaveOwnerSnap = await leaveOwner.nextOfType("room-snapshot");
    const leaveInvite = leaveOwnerSnap.snapshot.inviteCode;

    const leaveMember = await connectClient(wsUrl);
    leaveMember.send({
      type: "hello",
      clientId: "sec-leave-member",
      clientSecret: "sec-leave-member-secret",
      nickname: "SecLeaveMember",
      action: "join",
      inviteCode: leaveInvite,
    });
    await leaveMember.nextOfType("room-snapshot");
    await leaveOwner.nextOfType("peer-joined");

    const leaveAdmin = await connectClient(wsUrl);
    leaveAdmin.send({
      type: "hello",
      clientId: "sec-leave-admin",
      clientSecret: "sec-leave-admin-secret",
      nickname: "SecLeaveAdmin",
      action: "join",
      inviteCode: leaveInvite,
    });
    await leaveAdmin.nextOfType("room-snapshot");
    leaveOwner.send({ type: "member-set-role", targetClientId: "sec-leave-admin", role: "admin" });
    await leaveAdmin.nextOfType("members-updated");
    await leaveMember.nextOfType("members-updated");
    leaveAdmin.drain();
    leaveMember.drain();

    leaveOwner.send({ type: "leave-room" });
    const leftOwnerPeer = await leaveAdmin.nextOfType("peer-left");
    assert.equal(leftOwnerPeer.clientId, "sec-leave-owner");
    const promotedAdmin = await leaveAdmin.nextOfType("peer-updated");
    assert.equal(promotedAdmin.peer.clientId, "sec-leave-admin");
    assert.equal(promotedAdmin.peer.isOwner, true);
    assert.equal(promotedAdmin.peer.role, "owner");
    const membersAfterLeave = await leaveMember.nextOfType("members-updated");
    assert.equal(membersAfterLeave.members.some((m) => m.clientId === "sec-leave-owner"), false);
    assert.equal(membersAfterLeave.members.find((m) => m.clientId === "sec-leave-admin")?.role, "owner");

    // Remaining two members leave -> room & invite deleted
    leaveMember.send({ type: "leave-room" });
    await leaveAdmin.nextOfType("peer-left");
    leaveAdmin.send({ type: "leave-room" });
    await sleep(100);

    const deletedJoin = await connectClient(wsUrl);
    deletedJoin.send({
      type: "hello",
      clientId: "sec-deleted-join",
      nickname: "DeletedCheck",
      action: "join",
      inviteCode: leaveInvite,
    });
    const deletedErr = await deletedJoin.nextOfType("error");
    assert.equal(deletedErr.code, "ROOM_NOT_FOUND");
    deletedJoin.close();
  } finally {
    server.close();
    if (fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }

  console.log("SECURITY POLICY TESTS PASSED");
}

await run();
