import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const audioStats = { created: 0, closed: 0, paused: 0, sourcesCreated: 0, disconnected: 0 };

class FakeAudioEl {
  muted = false;
  autoplay = false;
  paused = false;
  srcObject = null;
  play() {
    return Promise.resolve();
  }
  pause() {
    audioStats.paused += 1;
  }
  setSinkId() {
    return Promise.resolve();
  }
}

class FakeAudioContext {
  state = "running";
  constructor() {
    audioStats.created += 1;
  }
  resume() {
    return Promise.resolve();
  }
  createMediaStreamSource() {
    audioStats.sourcesCreated += 1;
    return { connect() {}, disconnect() { audioStats.disconnected += 1; } };
  }
  createGain() {
    return { gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() { audioStats.disconnected += 1; } };
  }
  createOscillator() {
    return { type: "sine", frequency: { value: 440, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} };
  }
  createBiquadFilter() {
    return { type: "lowpass", frequency: { value: 1000, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, Q: { value: 1 }, connect() {} };
  }
  get currentTime() { return 0; }
  get destination() { return {}; }
  createAnalyser() {
    return { fftSize: 128, frequencyBinCount: 64, getByteTimeDomainData() {}, connect() {}, disconnect() { audioStats.disconnected += 1; } };
  }
  createMediaStreamDestination() {
    return { stream: { id: "dest-stream" }, disconnect() { audioStats.disconnected += 1; } };
  }
  close() {
    this.state = "closed";
    audioStats.closed += 1;
    return Promise.resolve();
  }
}

class FakeMediaStream {
  constructor(tracks = [], id = `stream-${Math.random().toString(36).slice(2, 8)}`) {
    this.id = id;
    this._tracks = [...tracks];
  }
  getTracks() {
    return [...this._tracks];
  }
  getVideoTracks() {
    return this._tracks.filter((t) => t.kind === "video");
  }
  getAudioTracks() {
    return this._tracks.filter((t) => t.kind === "audio");
  }
  addTrack(track) {
    if (!this._tracks.includes(track)) this._tracks.push(track);
  }
  removeTrack(track) {
    this._tracks = this._tracks.filter((t) => t !== track);
  }
}

class FakeRTCPeerConnection {
  static nextOfferSdp = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
  signalingState = "stable";
  connectionState = "new";
  iceConnectionState = "new";
  localDescription = null;
  remoteDescription = null;
  onnegotiationneeded = null;
  onsignalingstatechange = null;
  onicecandidate = null;
  onconnectionstatechange = null;
  oniceconnectionstatechange = null;
  ontrack = null;
  offersCreated = 0;

  async createOffer() {
    this.offersCreated += 1;
    return { type: "offer", sdp: FakeRTCPeerConnection.nextOfferSdp };
  }
  async createAnswer() {
    return { type: "answer", sdp: FakeRTCPeerConnection.nextOfferSdp };
  }
  async setLocalDescription(desc) {
    if (desc.type === "rollback") {
      this.localDescription = null;
      this.signalingState = "stable";
      return;
    }
    this.localDescription = desc;
    this.signalingState = desc.type === "offer" ? "have-local-offer" : "stable";
  }
  async setRemoteDescription(desc) {
    this.remoteDescription = desc;
    this.signalingState = desc.type === "offer" ? "have-remote-offer" : "stable";
  }
  async addIceCandidate() {}
  getTransceivers() {
    return [];
  }
  getReceivers() {
    return [];
  }
  addTrack(track) {
    const sender = {
      track,
      lastParams: null,
      getParameters: () => ({ encodings: [{}] }),
      setParameters: async (p) => {
        sender.lastParams = p;
      },
      replaceTrack: async (next) => {
        sender.track = next;
      },
    };
    return sender;
  }
  close() {
    this.signalingState = "closed";
  }
}

globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {},
};
globalThis.Audio = FakeAudioEl;
globalThis.AudioContext = FakeAudioContext;
globalThis.MediaStream = FakeMediaStream;
globalThis.RTCPeerConnection = FakeRTCPeerConnection;
globalThis.RTCRtpSender = { getCapabilities: () => null };
globalThis.RTCSessionDescription = class {
  constructor(init) {
    Object.assign(this, init);
  }
};
globalThis.RTCIceCandidate = class {
  constructor(init) {
    Object.assign(this, init);
  }
};

const { outputFiles } = await build({
  stdin: {
    contents: [
      'export { isScreenAudioTrack } from "./src/lib/rtcTracks.ts";',
      'export { createPeerSession, closePeerSession, attachScreenSenders } from "./src/lib/rtcPeerSession.ts";',
      'export { handleSessionSignal, preferMediaQualitySdp } from "./src/lib/rtcNegotiation.ts";',
      'export { handlePeerJoined, handlePeerResumed, handlePeerUpdated } from "./src/lib/sessionPeerHandlers.ts";',
      'export { VoiceHealthWatchdog } from "./src/lib/voiceHealthWatchdog.ts";',
      'export { DEFAULT_SETTINGS } from "./src/lib/storage.ts";',
    ].join("\n"),
    resolveDir: rootDir,
  },
  bundle: true,
  format: "esm",
  write: false,
  logLevel: "silent",
  define: {
    "import.meta.env": "{}",
  },
});

const {
  isScreenAudioTrack,
  createPeerSession,
  closePeerSession,
  attachScreenSenders,
  handleSessionSignal,
  preferMediaQualitySdp,
  handlePeerJoined,
  handlePeerResumed,
  handlePeerUpdated,
  VoiceHealthWatchdog,
  DEFAULT_SETTINGS,
} = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

function makeTrack(kind, id = `${kind}-1`) {
  return { kind, id, onunmute: null, onended: null };
}

test("isScreenAudioTrack routes reconnected voice streams and screen audio accurately", () => {
  const audioTrack = makeTrack("audio", "a1");
  const videoTrack = makeTrack("video", "v1");

  // 1. Reconnecting peer with expectedScreenStreamId === null and a new stream.id must remain voice audio.
  const reconnectedVoiceStream = new FakeMediaStream([audioTrack], "voice-stream-new");
  assert.equal(isScreenAudioTrack(audioTrack, reconnectedVoiceStream, null), false);

  // 2. Active screen share where stream.id matches expectedScreenStreamId is screen audio.
  const matchedScreenStream = new FakeMediaStream([audioTrack], "screen-stream-42");
  assert.equal(isScreenAudioTrack(audioTrack, matchedScreenStream, "screen-stream-42"), true);

  // 3. During active screen share, a mic stream with a different stream.id is voice audio.
  const micDuringScreenStream = new FakeMediaStream([audioTrack], "voice-stream-99");
  assert.equal(isScreenAudioTrack(audioTrack, micDuringScreenStream, "screen-stream-42"), false);

  // 4. Stream carrying a video track is always treated as screen audio.
  const combinedScreenStream = new FakeMediaStream([videoTrack, audioTrack], "any-stream-id");
  assert.equal(isScreenAudioTrack(audioTrack, combinedScreenStream, null), true);

  // Video track itself is never classified as screen audio.
  assert.equal(isScreenAudioTrack(videoTrack, combinedScreenStream, "any-stream-id"), false);
});

test("ontrack updates voiceStreamId and disposes prior audioNodes on stream change", () => {
  audioStats.created = 0;
  audioStats.closed = 0;
  audioStats.paused = 0;
  audioStats.sourcesCreated = 0;
  audioStats.disconnected = 0;

  const session = createPeerSession("peer-b", {
    localClientId: () => "peer-a",
    iceServers: () => [],
    screenConfig: () => null,
    localScreenStreamId: () => null,
    localCameraStreamId: () => null,
    settings: () => DEFAULT_SETTINGS,
    peerVolume: () => 100,
    isDeafened: () => false,
    micTrack: () => null,
    micStream: () => null,
    sendSignal: () => {},
    emitRemoteStreams: () => {},
    onRecover: () => {},
    onConnectionIssue: () => {},
  });

  try {
    const t1 = makeTrack("audio", "mic-1");
    const s1 = new FakeMediaStream([t1], "voice-old");
    session.pc.ontrack({ track: t1, streams: [s1] });
    assert.equal(session.voiceStreamId, "voice-old");
    assert.ok(session.audioNodes);
    assert.equal(audioStats.created, 1);
    assert.equal(audioStats.sourcesCreated, 1);
    assert.equal(audioStats.disconnected, 0);
    assert.equal(audioStats.closed, 0);

    // Remote peer reconnects with a brand new voice MediaStream.id while not screen sharing.
    session.expectedScreenStreamId = null;
    const t2 = makeTrack("audio", "mic-2");
    const s2 = new FakeMediaStream([t2], "voice-new");
    session.pc.ontrack({ track: t2, streams: [s2] });
    assert.equal(session.voiceStreamId, "voice-new");
    assert.equal(session.remoteVideoStream, null);
    assert.equal(audioStats.created, 1);
    assert.equal(audioStats.sourcesCreated, 2);
    assert.ok(audioStats.disconnected >= 1);
    assert.equal(audioStats.closed, 0);
    assert.equal(audioStats.paused, 2);
  } finally {
    closePeerSession(session);
  }
});

test("dropped onnegotiationneeded sets pendingNegotiation and flushes when stable", async () => {
  const sentSignals = [];
  const session = createPeerSession("peer-b", {
    localClientId: () => "peer-a",
    iceServers: () => [],
    screenConfig: () => null,
    localScreenStreamId: () => null,
    localCameraStreamId: () => null,
    settings: () => DEFAULT_SETTINGS,
    peerVolume: () => 100,
    isDeafened: () => false,
    micTrack: () => null,
    micStream: () => null,
    sendSignal: (_peerId, payload) => sentSignals.push(payload),
    emitRemoteStreams: () => {},
    onRecover: () => {},
    onConnectionIssue: () => {},
  });

  try {
    // Signaling is non-stable when negotiationneeded triggers: must queue instead of dropping.
    session.pc.signalingState = "have-local-offer";
    session.pc.onnegotiationneeded();
    assert.equal(session.pendingNegotiation, true);
    assert.equal(sentSignals.length, 0);

    // Returning to stable via remote answer flushes pendingNegotiation and sends a fresh offer.
    const result = await handleSessionSignal(
      "peer-a",
      session,
      { kind: "answer", sdp: { type: "answer", sdp: FakeRTCPeerConnection.nextOfferSdp } },
      () => null,
      () => null,
      () => {},
      () => {}
    );
    assert.equal(result, "ok");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(session.pendingNegotiation, false);
    assert.equal(sentSignals.filter((s) => s.kind === "offer").length, 1);
  } finally {
    closePeerSession(session);
  }
});

test("handlePeerJoined resets stale PeerSession for sameMemberInChannel while peer-resumed only reconciles", () => {
  const calls = { reset: 0, reconcile: 0, sync: 0 };
  const peer = {
    clientId: "peer-b",
    nickname: "PeerB",
    avatarColor: "#23a55a",
    channelId: "voice-1",
    muted: false,
    deafened: false,
    streaming: false,
    isOwner: false,
    role: "member",
  };
  const me = { ...peer, clientId: "peer-a", nickname: "PeerA" };
  let room = {
    roomId: "room-1",
    name: "Kordon",
    inviteCode: "KRD-1234",
    ownerId: "peer-a",
    channels: [{ id: "voice-1", name: "Genel", kind: "voice", order: 0 }],
    messages: [],
    members: [],
    peers: [{ ...peer }],
    hasPin: false,
  };
  const ctx = {
    rtc: () => ({
      resetPeer: () => { calls.reset += 1; },
      reconcilePeer: async () => { calls.reconcile += 1; },
      syncPeers: async () => { calls.sync += 1; },
    }),
    you: () => me,
    peer: () => null,
    watched: () => [],
    setRoom: (updater) => { room = updater(room) ?? room; },
    setActiveView: () => {},
    setFailedPeerIds: () => {},
    requestWatch: () => {},
    dropWatch: () => {},
    resetLocalVoiceUi: () => {},
    clearPeerTyping: () => {},
  };

  handlePeerJoined(ctx, peer);
  assert.equal(calls.reset, 1);
  assert.equal(calls.reconcile, 0);
  assert.equal(calls.sync, 1);

  calls.reset = 0;
  calls.reconcile = 0;
  calls.sync = 0;
  handlePeerResumed(ctx, peer);
  assert.equal(calls.reset, 0);
  assert.equal(calls.reconcile, 1);
  assert.equal(calls.sync, 1);
});

test("preferMediaQualitySdp keeps 1st m=audio mono 64kbps and sets 2nd+ m=audio stereo 128kbps", () => {
  const singleAudioSdp = [
    "v=0",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111",
    "c=IN IP4 0.0.0.0",
    "a=fmtp:111 minptime=10;useinbandfec=1",
    "",
  ].join("\r\n");

  const singleOut = preferMediaQualitySdp(singleAudioSdp, null);
  assert.ok(singleOut.includes("a=fmtp:111 minptime=10;useinbandfec=1;useinbandfec=1;stereo=0;ptime=20;maxaveragebitrate=64000\r\n"));

  const multiAudioSdp = [
    "v=0",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111",
    "c=IN IP4 0.0.0.0",
    "a=fmtp:111 minptime=10;useinbandfec=1",
    "m=video 9 UDP/TLS/RTP/SAVPF 96",
    "c=IN IP4 0.0.0.0",
    "a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111",
    "c=IN IP4 0.0.0.0",
    "a=fmtp:111 minptime=10",
    "",
  ].join("\r\n");

  const multiOut = preferMediaQualitySdp(multiAudioSdp, 10);
  const audioSections = multiOut.split(/(?=m=)/).filter((s) => s.startsWith("m=audio"));
  assert.equal(audioSections.length, 2);
  assert.ok(audioSections[0].includes("stereo=0;ptime=20;maxaveragebitrate=64000"));
  assert.ok(audioSections[1].includes("stereo=1;sprop-stereo=1;maxaveragebitrate=128000;useinbandfec=1"));
  assert.equal(preferMediaQualitySdp(multiOut, 10), multiOut);
});

test("attachScreenSenders sets high priority on screenAudioSender without capping bitrate to 64kbps", async () => {
  const micTrack = makeTrack("audio", "mic-1");
  const micStream = new FakeMediaStream([micTrack], "mic-stream");
  const session = createPeerSession("peer-b", {
    localClientId: () => "peer-a",
    iceServers: () => [],
    screenConfig: () => null,
    localScreenStreamId: () => null,
    localCameraStreamId: () => null,
    settings: () => DEFAULT_SETTINGS,
    peerVolume: () => 100,
    isDeafened: () => false,
    micTrack: () => micTrack,
    micStream: () => micStream,
    sendSignal: () => {},
    emitRemoteStreams: () => {},
    onRecover: () => {},
    onConnectionIssue: () => {},
  });

  try {
    const screenAudio = makeTrack("audio", "screen-audio-1");
    const screenVideo = makeTrack("video", "screen-video-1");
    const screenStream = new FakeMediaStream([screenVideo, screenAudio], "screen-stream-1");

    await attachScreenSenders(session, screenStream, {
      sourceId: 0,
      sourceKind: "monitor",
      sourceTitle: "Screen 1",
      sourcePid: null,
      shareAudio: true,
      preset: "1080p",
      width: 1920,
      height: 1080,
      fps: 60,
      bitrateMbps: 10,
    });

    assert.ok(session.screenAudioSender);
    assert.ok(session.screenAudioSender.lastParams);
    assert.equal(session.screenAudioSender.lastParams.encodings[0].priority, "high");
    assert.equal(session.screenAudioSender.lastParams.encodings[0].networkPriority, "high");
    assert.equal(session.screenAudioSender.lastParams.encodings[0].maxBitrate, undefined);
  } finally {
    closePeerSession(session);
  }
});

test("impolite peer queues incoming ICE candidates during offer collision and drains after answer", async () => {
  const session = createPeerSession("peer-a", {
    localClientId: () => "peer-z",
    iceServers: () => [],
    screenConfig: () => null,
    localScreenStreamId: () => null,
    localCameraStreamId: () => null,
    settings: () => DEFAULT_SETTINGS,
    peerVolume: () => 100,
    isDeafened: () => false,
    micTrack: () => null,
    micStream: () => null,
    sendSignal: () => {},
    emitRemoteStreams: () => {},
    onRecover: () => {},
    onConnectionIssue: () => {},
  });

  const addedCandidates = [];
  session.pc.addIceCandidate = async (candidate) => {
    addedCandidates.push(candidate.candidate);
  };

  try {
    session.pc.signalingState = "have-local-offer";
    const collisionRes = await handleSessionSignal(
      "peer-z",
      session,
      { kind: "offer", sdp: { type: "offer", sdp: FakeRTCPeerConnection.nextOfferSdp } },
      () => null,
      () => null,
      () => {},
      () => {}
    );
    assert.equal(collisionRes, "ignored");
    assert.equal(session.ignoreOffer, true);

    const iceRes = await handleSessionSignal(
      "peer-z",
      session,
      { kind: "ice", candidate: { candidate: "candidate:1 1 UDP 1 1.2.3.4 5000 typ host", sdpMid: "0", sdpMLineIndex: 0 } },
      () => null,
      () => null,
      () => {},
      () => {}
    );
    assert.equal(iceRes, "ok");
    assert.equal(session.pendingIce.length, 1);
    assert.equal(addedCandidates.length, 0);

    const ansRes = await handleSessionSignal(
      "peer-z",
      session,
      { kind: "answer", sdp: { type: "answer", sdp: FakeRTCPeerConnection.nextOfferSdp } },
      () => null,
      () => null,
      () => {},
      () => {}
    );
    assert.equal(ansRes, "ok");
    assert.equal(session.ignoreOffer, false);
    assert.equal(session.pendingIce.length, 0);
    assert.deepEqual(addedCandidates, ["candidate:1 1 UDP 1 1.2.3.4 5000 typ host"]);
  } finally {
    closePeerSession(session);
  }
});

test("track.onunmute resumes paused playback and polite peer rolls back on offer collision", async () => {
  const session = createPeerSession("peer-z", {
    localClientId: () => "peer-a",
    iceServers: () => [],
    screenConfig: () => null,
    localScreenStreamId: () => null,
    localCameraStreamId: () => null,
    settings: () => DEFAULT_SETTINGS,
    peerVolume: () => 100,
    isDeafened: () => false,
    micTrack: () => null,
    micStream: () => null,
    sendSignal: () => {},
    emitRemoteStreams: () => {},
    onRecover: () => {},
    onConnectionIssue: () => {},
  });

  try {
    const voiceTrack = makeTrack("audio", "mic-unmute");
    const voiceStream = new FakeMediaStream([voiceTrack], "voice-stream-unmute");
    session.pc.ontrack({ track: voiceTrack, streams: [voiceStream] });
    assert.ok(session.audioNodes);
    let resumedCtx = 0;
    let playedEl = 0;
    session.audioNodes.audioCtx.state = "suspended";
    session.audioNodes.audioCtx.resume = async () => { resumedCtx += 1; session.audioNodes.audioCtx.state = "running"; };
    session.audioNodes.audioEl.paused = true;
    session.audioNodes.audioEl.play = async () => { playedEl += 1; session.audioNodes.audioEl.paused = false; };
    voiceTrack.onunmute();
    assert.equal(resumedCtx, 1);
    assert.equal(playedEl, 1);

    const sent = [];
    session.pc.signalingState = "have-local-offer";
    const politeRes = await handleSessionSignal(
      "peer-a",
      session,
      { kind: "offer", sdp: { type: "offer", sdp: FakeRTCPeerConnection.nextOfferSdp } },
      () => null,
      () => null,
      () => {},
      (_peerId, payload) => sent.push(payload)
    );
    assert.equal(politeRes, "ok");
    assert.equal(sent.filter((p) => p.kind === "answer").length, 1);
    assert.equal(session.pc.signalingState, "stable");
  } finally {
    closePeerSession(session);
  }
});

test("voice channel switch sends join-channel before WebRTC offers and deduplicates mic acquire", () => {
  const sessionSrc = fs.readFileSync(path.join(rootDir, "src/hooks/useKordonSession.ts"), "utf8");
  const selectIdx = sessionSrc.indexOf("selectVoiceChannel: async");
  assert.ok(selectIdx > -1, "selectVoiceChannel must exist");
  const selectBlock = sessionSrc.slice(selectIdx, selectIdx + 700);
  const sendIdx = selectBlock.indexOf('type: "join-channel"');
  const joinRtcIdx = selectBlock.indexOf("joinVoiceChannel(");
  assert.ok(sendIdx > -1 && joinRtcIdx > -1 && sendIdx < joinRtcIdx, "selectVoiceChannel must send join-channel before joinVoiceChannel");

  const unlockIdx = sessionSrc.indexOf('case "channel-unlocked":');
  const membersIdx = sessionSrc.indexOf('case "members-updated":', unlockIdx);
  assert.ok(unlockIdx > -1 && membersIdx > unlockIdx, "channel-unlocked branch must exist");
  const unlockBlock = sessionSrc.slice(unlockIdx, membersIdx);
  const unlockSendIdx = unlockBlock.indexOf('type: "join-channel"');
  const unlockJoinIdx = unlockBlock.indexOf("joinVoiceChannel(");
  assert.ok(unlockSendIdx > -1 && unlockJoinIdx > -1 && unlockSendIdx < unlockJoinIdx, "channel-unlocked must send join-channel before joinVoiceChannel");

  const rtcSrc = fs.readFileSync(path.join(rootDir, "src/lib/rtcEngine.ts"), "utf8");
  assert.ok(rtcSrc.includes("micAcquirePromise"), "RtcEngine must deduplicate concurrent mic.acquire calls");
});

test("handlePeerUpdated resets peer session on voice channel enter and leave", () => {
  const resets = [];
  let room = {
    roomId: "r1",
    name: "Room",
    inviteCode: "INV",
    ownerId: "me",
    channels: [{ id: "vc-1", name: "Genel", kind: "voice", order: 0 }],
    peers: [
      { clientId: "me", nickname: "Me", channelId: "vc-1", muted: false, deafened: false, streaming: false, isOwner: true },
      { clientId: "peer-c", nickname: "C", channelId: "vc-1", muted: false, deafened: false, streaming: false, isOwner: false },
    ],
    messages: [],
  };
  const ctx = {
    rtc: () => ({
      resetPeer: (id) => resets.push(id),
      syncPeers: async () => {},
      joinVoiceChannel: async () => {},
      leaveVoiceChannel: async () => {},
      markWatchingPeer: () => {},
    }),
    you: () => room.peers.find((p) => p.clientId === "me") ?? null,
    peer: (id) => room.peers.find((p) => p.clientId === id) ?? null,
    watched: () => [],
    setRoom: (updater) => { room = updater(room); },
    setActiveView: () => {},
    setFailedPeerIds: () => {},
    requestWatch: () => {},
    dropWatch: () => {},
    resetLocalVoiceUi: () => {},
    clearPeerTyping: () => {},
  };

  handlePeerUpdated(ctx, { ...room.peers[1], channelId: null });
  assert.deepEqual(resets, ["peer-c"], "leaving voice channel must destroy peer session");

  handlePeerUpdated(ctx, { ...room.peers[1], channelId: "vc-1" });
  assert.deepEqual(resets, ["peer-c", "peer-c"], "rejoining voice channel must destroy any stale session");
});

test("rtc hardening: bidirectional audio transceiver, closed-session guards, per-peer replaceTrack isolation, and strict canPeerSignal", async () => {
  const { canPeerSignal } = await import("../server-worker/shared/roomPolicy.js");
  const room = {
    ownerId: "a",
    adminIds: [],
    channels: [{ id: "vc-1", kind: "voice", minRole: "everyone" }],
  };
  assert.equal(canPeerSignal(room, { clientId: "a", channelId: "vc-1" }, { clientId: "b", channelId: "vc-1" }), true);
  assert.equal(canPeerSignal(room, { clientId: "a", channelId: null }, { clientId: "b", channelId: "vc-1" }), false);
  assert.equal(canPeerSignal(room, { clientId: "a", channelId: "vc-1" }, { clientId: "b", channelId: null }), false);

  const peerSessionSrc = fs.readFileSync(path.join(rootDir, "src/lib/rtcPeerSession.ts"), "utf8");
  assert.ok(peerSessionSrc.includes('addTransceiver("audio", { direction: "sendrecv" })'), "must create sendrecv audio transceiver when mic is pending");
  assert.ok(peerSessionSrc.includes("session.closed = true"), "closePeerSession must mark session closed");

  const rtcSrc = fs.readFileSync(path.join(rootDir, "src/lib/rtcEngine.ts"), "utf8");
  assert.ok(rtcSrc.includes("attachMicTrackToPeers"), "must isolate per-peer replaceTrack failures");
  assert.ok(rtcSrc.includes("Promise.allSettled"), "must use Promise.allSettled for per-peer updates");
  assert.ok(rtcSrc.includes("this.watchdog.start()"), "must start VoiceHealthWatchdog in joinVoiceChannel");
  assert.ok(!rtcSrc.includes("preserveExisting || wasJoined"), "must not preserve stale peers across channel switches");
});

test("VoiceHealthWatchdog resumes paused audio and attaches missing audioNodes without resetting healthy peer", async () => {
  const liveTrack = makeTrack("audio", "rx-live-1");
  liveTrack.readyState = "live";
  liveTrack.muted = false;

  const session = {
    closed: false,
    voiceSender: null,
    screenAudioTrack: null,
    remoteCameraStream: null,
    audioNodes: null,
    voiceStreamId: null,
    pc: {
      connectionState: "connected",
      iceConnectionState: "connected",
      getReceivers: () => [{ track: liveTrack }],
    },
  };

  const watchdog = new VoiceHealthWatchdog({
    isVoiceJoined: () => true,
    peers: () => [["peer-b", session]],
    micTrack: () => null,
    peerVolume: () => 100,
    isDeafened: () => false,
    outputDeviceId: () => "default",
  });

  await watchdog.tick();
  await watchdog.tick();
  assert.equal(session.audioNodes, null, "should wait 3 consecutive ticks before rebuilding");
  await watchdog.tick();
  assert.ok(session.audioNodes, "watchdog must attach missing audioNodes after 3 ticks");

  let resumed = 0;
  session.audioNodes.audioCtx.state = "suspended";
  session.audioNodes.audioCtx.resume = async () => { resumed += 1; session.audioNodes.audioCtx.state = "running"; };
  session.audioNodes.audioEl.paused = true;
  session.audioNodes.audioEl.readyState = 4;
  session.audioNodes.audioEl.error = null;
  await watchdog.tick();
  assert.equal(resumed, 1, "watchdog must resume suspended AudioContext");
  watchdog.stop();
});
