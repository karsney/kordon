const ALLOWED_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const AVATAR_SIZE_PX = 256;
const MAX_DATA_URL_LEN = 46_000;

export function validateAvatarFile(file: File): void {
  if (!ALLOWED_MIMES.has(file.type)) {
    throw new Error("Sadece PNG, JPG veya WebP görsel seçebilirsiniz.");
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error("Görsel dosyası en fazla 5 MB olabilir.");
  }
}

/** Exports the user-positioned circular crop region as a crisp 256x256 WebP avatar. */
export function cropAvatarFromImage(
  img: HTMLImageElement,
  offsetX: number,
  offsetY: number,
  zoom: number,
  cutoutSize: number
): string {
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIZE_PX;
  canvas.height = AVATAR_SIZE_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Görsel işlenemedi.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const baseScale = Math.max(
    cutoutSize / (img.naturalWidth || 1),
    cutoutSize / (img.naturalHeight || 1)
  );
  const drawW = img.naturalWidth * baseScale * zoom;
  const drawH = img.naturalHeight * baseScale * zoom;
  const imgX = (cutoutSize - drawW) / 2 + offsetX;
  const imgY = (cutoutSize - drawH) / 2 + offsetY;
  const ratio = AVATAR_SIZE_PX / cutoutSize;

  ctx.drawImage(
    img,
    imgX * ratio,
    imgY * ratio,
    drawW * ratio,
    drawH * ratio
  );

  for (const quality of [0.88, 0.78, 0.66, 0.54]) {
    const dataUrl = canvas.toDataURL("image/webp", quality);
    if (dataUrl.startsWith("data:image/webp;base64,") && dataUrl.length <= MAX_DATA_URL_LEN) {
      return dataUrl;
    }
  }
  throw new Error("Görsel boyut sınırına sıkıştırılamadı, farklı bir görsel deneyin.");
}
