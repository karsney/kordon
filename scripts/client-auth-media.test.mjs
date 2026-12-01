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
      'export * from "./src/lib/signalingClient.ts";',
      'export * from "./src/lib/fileAttachment.ts";',
      'export { helloIdentity } from "./src/lib/sessionHelpers.ts";',
      'export { setActiveLocale } from "./src/i18n/runtime.ts";',
      'export { toast } from "sonner";',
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

globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {},
};

const {
  SignalingClient,
  buildSignalingWsUrl,
  clearRoomMediaAuth,
  connectRoomSignaling,
  fetchIceServers,
  getRoomMediaAuth,
  helloIdentity,
  setActiveLocale,
  setRoomMediaAuth,
  toast,
  triggerDownload,
  uploadRoomAttachment,
  withMediaAuthUrl,
} = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

test("buildSignalingWsUrl appends hibernation routing query params", () => {
  assert.equal(
    buildSignalingWsUrl("wss://example.invalid/ws", { action: "create" }),
    "wss://example.invalid/ws?create=1"
  );
  assert.equal(
    buildSignalingWsUrl("wss://example.invalid/ws", {
      action: "join",
      roomId: "room-42",
      inviteCode: "KRD-1234",
    }),
    "wss://example.invalid/ws?roomId=room-42"
  );
  assert.equal(
    buildSignalingWsUrl("wss://example.invalid/ws", {
      action: "join",
      inviteCode: "KRD-1234",
    }),
    "wss://example.invalid/ws?inviteCode=KRD-1234"
  );
});

test("helloIdentity includes optional clientSecret when present and prefers scoped serverSecret", () => {
  const withSecret = helloIdentity({
    clientId: "c1",
    clientSecret: "sec-123",
    nickname: "Ada",
    avatarColor: "#b91c1c",
  });
  assert.equal(withSecret.clientSecret, "sec-123");

  const withScopedSecret = helloIdentity(
    {
      clientId: "c1",
      clientSecret: "sec-123",
      nickname: "Ada",
      avatarColor: "#b91c1c",
    },
    "sec-scoped-456"
  );
  assert.equal(withScopedSecret.clientSecret, "sec-scoped-456");

  const withoutSecret = helloIdentity({
    clientId: "c2",
    nickname: "Deniz",
    avatarColor: "#23a55a",
  });
  assert.equal("clientSecret" in withoutSecret, false);
});

test("withMediaAuthUrl scopes cid and token strictly to matching authenticated room attachments", () => {
  clearRoomMediaAuth();
  setRoomMediaAuth({
    serverUrl: "wss://server-a.invalid/ws",
    roomId: "room-1",
    clientId: "cid-1",
    mediaToken: "tok-1",
  });

  assert.equal(
    withMediaAuthUrl("https://server-a.invalid/api/rooms/room-1/attachments/att9"),
    "https://server-a.invalid/api/rooms/room-1/attachments/att9?cid=cid-1&token=tok-1"
  );
  assert.equal(
    withMediaAuthUrl("/api/rooms/room-1/attachments/att9"),
    "https://server-a.invalid/api/rooms/room-1/attachments/att9?cid=cid-1&token=tok-1"
  );
  // Different server origin must never receive credentials
  assert.equal(
    withMediaAuthUrl("https://evil.invalid/api/rooms/room-1/attachments/att9"),
    "https://evil.invalid/api/rooms/room-1/attachments/att9"
  );
  // Different room must never receive credentials
  assert.equal(
    withMediaAuthUrl("https://server-a.invalid/api/rooms/room-other/attachments/att9"),
    "https://server-a.invalid/api/rooms/room-other/attachments/att9"
  );
  // Data URLs and non-attachment URLs stay untouched
  assert.equal(withMediaAuthUrl("data:image/webp;base64,AAAA"), "data:image/webp;base64,AAAA");
  assert.equal(
    withMediaAuthUrl("https://server-a.invalid/other/path"),
    "https://server-a.invalid/other/path"
  );
});

test("fetchIceServers sends auth params when provided and falls back cleanly", async () => {
  const originalFetch = globalThis.fetch;
  const seenUrls = [];
  globalThis.fetch = async (url) => {
    seenUrls.push(String(url));
    const parsed = new URL(String(url));
    if (parsed.searchParams.get("token") === "tok-ok") {
      return new Response(
        JSON.stringify({
          authenticated: true,
          iceServers: [
            { urls: "stun:stun.cloudflare.com:3478" },
            { urls: "turn:turn.example.invalid:3478", username: "u", credential: "c" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        authenticated: false,
        iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    const preAuth = await fetchIceServers("wss://server-a.invalid/ws");
    assert.equal(seenUrls[0], "https://server-a.invalid/api/ice-servers");
    assert.equal(preAuth.length, 1);

    const upgraded = await fetchIceServers("wss://server-a.invalid/ws", {
      roomId: "room-1",
      clientId: "cid-1",
      mediaToken: "tok-ok",
    });
    assert.equal(
      seenUrls[1],
      "https://server-a.invalid/api/ice-servers?roomId=room-1&cid=cid-1&token=tok-ok"
    );
    assert.equal(upgraded.some((s) => String(s.urls).startsWith("turn:")), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("SignalingClient upgrades ICE on room-snapshot with mediaToken and clears auth on disconnect", async () => {
  clearRoomMediaAuth();
  const originalWebSocket = globalThis.WebSocket;
  const originalFetch = globalThis.fetch;

  let lastWs = null;
  class FakeWebSocket {
    static OPEN = 1;
    readyState = 1;
    sent = [];
    constructor(url) {
      this.url = url;
      lastWs = this;
    }
    send(data) {
      this.sent.push(data);
    }
    close() {
      this.readyState = 3;
    }
  }

  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async (url) => {
    const parsed = new URL(String(url));
    const hasToken = parsed.searchParams.get("token") === "media-tok-1";
    return new Response(
      JSON.stringify({
        authenticated: hasToken,
        iceServers: hasToken
          ? [{ urls: "turn:turn.example.invalid:3478", username: "u", credential: "p" }]
          : [{ urls: "stun:stun.cloudflare.com:3478" }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    const identityCalls = [];
    const media = {
      setIdentity: (clientId, iceServers) => {
        identityCalls.push({ clientId, iceServers });
      },
    };
    const client = new SignalingClient();
    connectRoomSignaling(
      client,
      {
        serverUrl: "wss://server-a.invalid/ws",
        hello: {
          type: "hello",
          clientId: "cid-1",
          clientSecret: "sec-1",
          nickname: "Ada",
          action: "join",
          inviteCode: "KRD-9999",
        },
        onMessage: () => {},
        onStatus: () => {},
      },
      media
    );

    assert.equal(lastWs.url, "wss://server-a.invalid/ws?inviteCode=KRD-9999");
    assert.equal(identityCalls.length, 1);

    lastWs.onmessage({
      data: JSON.stringify({
        type: "room-snapshot",
        snapshot: {
          roomId: "room-99",
          name: "Room 99",
          inviteCode: "KRD-9999",
          ownerId: "cid-1",
          channels: [],
          peers: [],
          messages: [],
        },
        you: {
          clientId: "cid-1",
          nickname: "Ada",
          channelId: null,
          muted: false,
          deafened: false,
          streaming: false,
          isOwner: true,
        },
        mediaToken: "media-tok-1",
      }),
    });

    assert.equal(getRoomMediaAuth("wss://server-a.invalid/ws", "room-99")?.mediaToken, "media-tok-1");
    assert.equal(identityCalls.length, 2);
    const upgradedServers = await identityCalls[1].iceServers;
    assert.equal(upgradedServers.some((s) => String(s.urls).startsWith("turn:")), true);

    client.disconnect();
    assert.equal(getRoomMediaAuth("wss://server-a.invalid/ws", "room-99"), null);
  } finally {
    globalThis.WebSocket = originalWebSocket;
    globalThis.fetch = originalFetch;
    clearRoomMediaAuth();
  }
});

test("SignalingClient.disconnectSoon flushes outbound leave-room before closing without interfering with immediate reconnect", async () => {
  clearRoomMediaAuth();
  const originalWebSocket = globalThis.WebSocket;
  const sockets = [];
  class FakeWebSocket {
    static OPEN = 1;
    readyState = 1;
    sent = [];
    closed = false;
    constructor(url) {
      this.url = url;
      sockets.push(this);
    }
    send(data) {
      this.sent.push(data);
    }
    close() {
      this.closed = true;
      this.readyState = 3;
    }
  }
  globalThis.WebSocket = FakeWebSocket;

  try {
    const statuses = [];
    const client = new SignalingClient();
    client.connect({
      serverUrl: "wss://server-a.invalid/ws",
      hello: {
        type: "hello",
        clientId: "cid-1",
        nickname: "Ada",
        action: "join",
        inviteCode: "KRD-1111",
      },
      onMessage: () => {},
      onStatus: (s) => statuses.push(s),
    });

    const firstWs = sockets[0];
    firstWs.onmessage({
      data: JSON.stringify({
        type: "room-snapshot",
        snapshot: {
          roomId: "room-1",
          name: "Room 1",
          inviteCode: "KRD-1111",
          ownerId: "cid-1",
          channels: [],
          peers: [],
          messages: [],
        },
        you: {
          clientId: "cid-1",
          nickname: "Ada",
          channelId: null,
          muted: false,
          deafened: false,
          streaming: false,
          isOwner: true,
        },
      }),
    });

    client.send({ type: "leave-room" });
    assert.equal(firstWs.sent.length, 1);
    assert.deepEqual(JSON.parse(firstWs.sent[0]), { type: "leave-room" });

    client.disconnectSoon(30);
    assert.equal(firstWs.closed, false);
    assert.equal(statuses[statuses.length - 1], "disconnected");

    // Reconnecting immediately must open a second socket that stays open when the first socket closes.
    client.connect({
      serverUrl: "wss://server-b.invalid/ws",
      hello: {
        type: "hello",
        clientId: "cid-1",
        nickname: "Ada",
        action: "join",
        inviteCode: "KRD-2222",
      },
      onMessage: () => {},
      onStatus: (s) => statuses.push(s),
    });
    const secondWs = sockets[1];
    assert.equal(secondWs.closed, false);

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(firstWs.closed, true);
    assert.equal(secondWs.closed, false);

    client.disconnect();
  } finally {
    globalThis.WebSocket = originalWebSocket;
    clearRoomMediaAuth();
  }
});

test("uploadRoomAttachment sends auth headers and channelId, and triggerDownload toasts on non-ok response", async () => {
  clearRoomMediaAuth();
  setActiveLocale("en");
  setRoomMediaAuth({
    serverUrl: "wss://server-a.invalid/ws",
    roomId: "room-1",
    clientId: "cid-1",
    mediaToken: "tok-1",
  });

  const originalFetch = globalThis.fetch;
  const originalToastError = toast.error;
  const originalDoc = globalThis.document;
  const originalOpen = globalThis.open;

  const toastErrors = [];
  toast.error = (msg) => {
    toastErrors.push(msg);
  };
  let openedUrl = null;
  globalThis.open = (u) => {
    openedUrl = u;
  };
  let createdAnchor = false;
  globalThis.document = {
    createElement: () => {
      createdAnchor = true;
      return { click() {}, remove() {} };
    },
    body: { appendChild() {} },
  };

  let lastUploadReq = null;
  globalThis.fetch = async (url, init) => {
    const str = String(url);
    if (str.includes("/upload")) {
      lastUploadReq = { url: str, headers: init?.headers };
      return new Response(
        JSON.stringify({
          attachment: {
            id: "att-1",
            name: "notes.txt",
            mime: "text/plain",
            size: 5,
            url: "/api/rooms/room-1/attachments/att-1",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ code: "ATTACHMENT_NOT_FOUND" }), { status: 404 });
  };

  try {
    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    const uploaded = await uploadRoomAttachment("wss://server-a.invalid/ws", "room-1", file, "txt-secret");
    assert.equal(
      lastUploadReq.url,
      "https://server-a.invalid/api/rooms/room-1/upload?name=notes.txt&channelId=txt-secret"
    );
    assert.equal(lastUploadReq.headers["X-Kordon-Client-Id"], "cid-1");
    assert.equal(lastUploadReq.headers["X-Kordon-Media-Token"], "tok-1");
    assert.equal(uploaded.url, "https://server-a.invalid/api/rooms/room-1/attachments/att-1");

    const ok = await triggerDownload(uploaded.url, "notes.txt");
    assert.equal(ok, false);
    assert.equal(createdAnchor, false);
    assert.equal(openedUrl, null);
    assert.deepEqual(toastErrors, ["This file is no longer available or could not be downloaded."]);
  } finally {
    globalThis.fetch = originalFetch;
    toast.error = originalToastError;
    globalThis.document = originalDoc;
    globalThis.open = originalOpen;
    clearRoomMediaAuth();
  }
});
