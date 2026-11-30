import { APP_CONFIG } from "../config/appConfig";
import { resolveHttpUploadError, t } from "../i18n";
import type { ChatAttachment } from "../types/protocol";

export function serverHttpBase(wsUrl: string): string {
  return wsUrl
    .replace(/^wss:\/\//i, "https://")
    .replace(/^ws:\/\//i, "http://")
    .replace(/\/ws\/?$/i, "");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function uploadRoomAttachment(
  serverUrl: string,
  roomId: string,
  file: File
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
  const res = await fetch(
    `${base}/api/rooms/${encodeURIComponent(roomId)}/upload?name=${encodeURIComponent(file.name)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": file.type || "application/octet-stream",
      },
      body: await file.arrayBuffer(),
    }
  );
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

export async function triggerDownload(url: string, filename: string): Promise<void> {
  if (url.startsWith("data:")) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
