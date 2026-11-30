import { APP_CONFIG } from "../config/appConfig";
import { t } from "../i18n";

export async function compressClipboardImage(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(
    1,
    APP_CONFIG.chat.maxImageDimension / Math.max(bitmap.width, bitmap.height)
  );
  const targetWidth = Math.max(1, Math.round(bitmap.width * scale));
  const targetHeight = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error(t("errors.canvasContextFailed"));
  }

  ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
  bitmap.close();

  const qualities = [0.78, 0.62, 0.48, 0.35];
  for (const q of qualities) {
    const dataUrl = canvas.toDataURL("image/webp", q);
    const approxBytes = Math.ceil((dataUrl.length * 3) / 4);
    if (
      approxBytes <= APP_CONFIG.chat.targetMaxImageBytes ||
      q === qualities[qualities.length - 1]
    ) {
      return dataUrl;
    }
  }

  return canvas.toDataURL("image/webp", 0.35);
}
