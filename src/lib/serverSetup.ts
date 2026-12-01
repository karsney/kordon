import { normalizeServerUrl } from "./inviteCode";

export function buildCloudflareDeployUrl(repository: string) {
  const repo = repository
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");
  if (!/^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(repo) || /\/\.{1,2}$/.test(repo)) {
    return "";
  }
  const url = new URL("https://deploy.workers.cloudflare.com/");
  url.searchParams.set("url", `https://github.com/${repo}/tree/main/server-worker`);
  return url.href;
}

export function parseSetupServerUrl(raw: string) {
  const url = normalizeServerUrl(raw);
  if (!url) return "";
  const parsed = new URL(url);
  return /^wss?:$/.test(parsed.protocol) && !parsed.username && !parsed.password ? url : "";
}

type ProbeResult = "ready" | "unreachable" | "incompatible" | "cancelled";

export function probeSetupServer(
  url: string,
  { signal, timeoutMs }: { signal?: AbortSignal; timeoutMs: number },
): Promise<ProbeResult> {
  if (signal?.aborted) return Promise.resolve("cancelled");

  return new Promise((resolve) => {
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      resolve("unreachable");
      return;
    }

    let opened = false;
    const timer = setTimeout(() => finish("unreachable"), timeoutMs);
    function cancel() { finish("cancelled"); }
    function finish(result: ProbeResult) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      if (socket.readyState < WebSocket.CLOSING) socket.close();
      resolve(result);
    }

    signal?.addEventListener("abort", cancel, { once: true });
    socket.onopen = () => {
      opened = true;
      // A hello without a room or invite returns ROOM_NOT_FOUND before any room is created.
      socket.send(JSON.stringify({ type: "hello", clientId: "kordon-setup-probe", action: "join" }));
    };
    socket.onmessage = ({ data }) => {
      try {
        const message = JSON.parse(data);
        finish(message?.type === "error" && message.code === "ROOM_NOT_FOUND" ? "ready" : "incompatible");
      } catch {
        finish("incompatible");
      }
    };
    socket.onerror = () => finish("unreachable");
    socket.onclose = () => finish(opened ? "incompatible" : "unreachable");
  });
}
