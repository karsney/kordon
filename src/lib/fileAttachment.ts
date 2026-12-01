import { toast } from "sonner";
import { APP_CONFIG } from "../config/appConfig";
import { resolveHttpUploadError, t } from "../i18n";
import type { ChatAttachment } from "../types/protocol";

export interface RoomMediaAuth {
  serverUrl: string;
  roomId: string;
  clientId: string;
  mediaToken: string;
}

const roomAuthByScope = new Map<string, RoomMediaAuth>();

export function serverHttpBase(wsUrl: string): string {
  return wsUrl
    .replace(/^wss:\/\//i, "https://")
    .replace(/^ws:\/\//i, "http://")
    .replace(/\/ws\/?$/i, "");
}

function originOf(httpUrl: string): string {
  try {
    return new URL(httpUrl).origin;
  } catch {
    return httpUrl.replace(/\/+$/, "");
  }
}

function authScopeKey(serverUrl: string, roomId: string): string {
  return `${originOf(serverHttpBase(serverUrl))}|${roomId}`;
}

export function setRoomMediaAuth(auth: RoomMediaAuth): void {
  if (!auth.serverUrl || !auth.roomId || !auth.clientId || !auth.mediaToken) return;
  const base = originOf(serverHttpBase(auth.serverUrl));
  roomAuthByScope.set(`${base}|${auth.roomId}`, {
    ...auth,
    serverUrl: base,
  });
}

export function clearRoomMediaAuth(serverUrl?: string, roomId?: string): void {
  if (!serverUrl && !roomId) {
    roomAuthByScope.clear();
    return;
  }
  if (serverUrl && roomId) {
    roomAuthByScope.delete(authScopeKey(serverUrl, roomId));
  }
}

export function getRoomMediaAuth(serverUrl: string, roomId: string): RoomMediaAuth | null {
  return roomAuthByScope.get(authScopeKey(serverUrl, roomId)) ?? null;
}

function findAuthForAttachmentUrl(
  url: string,
  serverUrl?: string,
  roomId?: string
): { parsed: URL; auth: RoomMediaAuth } | null {
  if (!url || url.startsWith("data:") || url.startsWith("blob:")) return null;

  const isRelative = url.startsWith("/");
  if (isRelative) {
    const pathOnly = url.split(/[?#]/, 1)[0];
    const match = /^\/api\/rooms\/([^/]+)\/attachments\/([^/]+)$/.exec(pathOnly);
    if (!match) return null;
    const parsedRoomId = decodeURIComponent(match[1]);
    if (roomId && parsedRoomId !== roomId) return null;
    const auth = serverUrl
      ? getRoomMediaAuth(serverUrl, parsedRoomId)
      : Array.from(roomAuthByScope.values()).find((entry) => entry.roomId === parsedRoomId) ?? null;
    if (!auth) return null;
    return { parsed: new URL(url, auth.serverUrl), auth };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const match = /^\/api\/rooms\/([^/]+)\/attachments\/([^/]+)$/.exec(parsed.pathname);
  if (!match) return null;
  const parsedRoomId = decodeURIComponent(match[1]);
  if (roomId && parsedRoomId !== roomId) return null;
  if (serverUrl && originOf(serverHttpBase(serverUrl)) !== parsed.origin) return null;
  const auth = getRoomMediaAuth(serverUrl ?? parsed.origin, parsedRoomId);
  if (!auth) return null;
  return { parsed, auth };
}

export function withMediaAuthUrl(
  url: string,
  serverUrl?: string,
  roomId?: string
): string {
  const resolved = findAuthForAttachmentUrl(url, serverUrl, roomId);
  if (!resolved) return url;
  resolved.parsed.searchParams.set("cid", resolved.auth.clientId);
  resolved.parsed.searchParams.set("token", resolved.auth.mediaToken);
  return resolved.parsed.toString();
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function uploadRoomAttachment(
  serverUrl: string,
  roomId: string,
  file: File,
  channelId?: string,
  auth?: { clientId?: string; mediaToken?: string }
): Promise<ChatAttachment> {
  if (file.size > APP_CONFIG.chat.maxAttachmentBytes) {
    throw new Error(
      t("errors.uploadSizeLimit", {
        limit: formatBytes(APP_CONFIG.chat.maxAttachmentBytes),
        size: formatBytes(file.size),
      })
    );
  }
  const base = serverHttpBase(serverUrl);
  const uploadUrl = new URL(`${base}/api/rooms/${encodeURIComponent(roomId)}/upload`);
  uploadUrl.searchParams.set("name", file.name);
  if (channelId) uploadUrl.searchParams.set("channelId", channelId);

  const storedAuth = getRoomMediaAuth(serverUrl, roomId);
  const clientId = auth?.clientId || storedAuth?.clientId;
  const mediaToken = auth?.mediaToken || storedAuth?.mediaToken;
  const headers: Record<string, string> = {
    "Content-Type": file.type || "application/octet-stream",
  };
  if (clientId) headers["X-Kordon-Client-Id"] = clientId;
  if (mediaToken) headers["X-Kordon-Media-Token"] = mediaToken;

  const res = await fetch(uploadUrl.toString(), {
    method: "POST",
    headers,
    body: await file.arrayBuffer(),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(resolveHttpUploadError(res.status, errText));
  }
  const json = (await res.json()) as { attachment: ChatAttachment };
  return {
    ...json.attachment,
    url: json.attachment.url.startsWith("http")
      ? json.attachment.url
      : `${base}${json.attachment.url}`,
  };
}

export async function copyImageToClipboard(url: string): Promise<boolean> {
  try {
    const img = new Image();
    if (!url.startsWith("data:")) img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(t("errors.imageLoadFailed")));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png")
    );
    if (!pngBlob) return false;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
    return true;
  } catch {
    return false;
  }
}

export function saveAttachmentUrl(href: string, filename: string): void {
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function triggerDownload(
  url: string,
  filename: string,
  serverUrl?: string,
  roomId?: string
): Promise<boolean> {
  const resolvedUrl = withMediaAuthUrl(url, serverUrl, roomId);
  if (resolvedUrl.startsWith("data:")) {
    saveAttachmentUrl(resolvedUrl, filename);
    return true;
  }
  try {
    const res = await fetch(resolvedUrl);
    if (!res.ok) {
      toast.error(t("chat.attachmentUnavailable"));
      return false;
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    saveAttachmentUrl(objUrl, filename);
    window.setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
    return true;
  } catch {
    toast.error(t("chat.attachmentUnavailable"));
    return false;
  }
}
