import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";
import { createKordonDevServer } from "../server-dev/dev-server.mjs";

const { outputFiles } = await build({
  stdin: {
    contents: 'export * from "./src/lib/serverSetup"; export * from "./src/lib/inviteCode";',
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "esm",
  write: false,
});
const { buildCloudflareDeployUrl, buildInviteLink, formatShareableInvite, parseInviteInput, parseSetupServerUrl, probeSetupServer } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

test("Cloudflare deployment points to the standalone Worker folder of the public repository", () => {
  const url = new URL(buildCloudflareDeployUrl("example-org/kordon"));
  assert.equal(url.origin, "https://deploy.workers.cloudflare.com");
  assert.equal(url.searchParams.get("url"), "https://github.com/example-org/kordon/tree/main/server-worker");
  const fullRepoUrl = new URL(buildCloudflareDeployUrl("https://github.com/karsney/kordon"));
  assert.equal(fullRepoUrl.searchParams.get("url"), "https://github.com/karsney/kordon/tree/main/server-worker");
  assert.equal(buildCloudflareDeployUrl(""), "");
  assert.equal(buildCloudflareDeployUrl("https://example.org/redirect"), "");
});

async function listen(server, t) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `ws://127.0.0.1:${server.address().port}/ws`;
}

test("accepts Worker addresses and rejects unsupported schemes or embedded credentials", () => {
  assert.equal(parseSetupServerUrl(" https://room.example.org "), "wss://room.example.org/ws");
  assert.equal(parseSetupServerUrl("room.example.org/team/ws"), "wss://room.example.org/team/ws");
  assert.equal(parseSetupServerUrl("ftp://room.example.org"), "");
  assert.equal(parseSetupServerUrl("https://user:pass@room.example.org"), "");
});

test("a server behind a custom WebSocket path can be reached by a copied invitation", () => {
  const url = "wss://room.example.org/team/ws";
  assert.deepEqual(parseInviteInput(buildInviteLink(url, "KRD-XA91")), {
    inviteCode: "KRD-XA91",
    serverUrl: url,
  });
  assert.equal(buildInviteLink("wss://room.example.org/ws", "KRD-XA91"), "kordon://room.example.org/KRD-XA91");
});

test("short codes work with and without the dash, and private invites carry their server", () => {
  const code = "KRD-XA91";
  const defaultUrl = "wss://room.example.org/ws";
  const customUrl = "wss://friends.example.org/team/ws";
  assert.deepEqual(parseInviteInput(" krdxa91 "), { inviteCode: code });
  assert.deepEqual(parseInviteInput(code), { inviteCode: code });
  assert.equal(formatShareableInvite(defaultUrl, defaultUrl, code), code);
  assert.deepEqual(parseInviteInput(formatShareableInvite(customUrl, defaultUrl, code)), {
    inviteCode: code,
    serverUrl: customUrl,
  });
});

test("recognizes an existing Kordon server without creating an account or room", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "kordon-setup-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "rooms.json");
  const url = await listen(createKordonDevServer({ dataFile: file }), t);
  assert.equal(await probeSetupServer(url, { timeoutMs: 1500 }), "ready");
  await assert.rejects(readFile(file), { code: "ENOENT" });
});

test("refuses a reachable web server that does not accept the Kordon connection", async (t) => {
  const url = await listen(createServer((_, response) => response.end("Other app")), t);
  assert.equal(await probeSetupServer(url, { timeoutMs: 1500 }), "unreachable");
});

test("a cancelled connection never reports a ready server", async () => {
  const signal = AbortSignal.abort();
  assert.equal(await probeSetupServer("wss://room.example.org/ws", { signal, timeoutMs: 1500 }), "cancelled");
});
