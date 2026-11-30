import { useEffect, useRef, useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useI18n } from "../i18n";
import { cropAvatarFromImage } from "../lib/avatarCompressor";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";
import { Slider } from "./ui/slider";

interface AvatarCropModalProps {
  imageSrc: string | null;
  onCancel: () => void;
  onApply: (dataUrl: string) => void;
  onError: (msg: string) => void;
}

const STAGE = 280;
const CUTOUT = 220;

export function AvatarCropModal({
  imageSrc,
  onCancel,
  onApply,
  onError,
}: AvatarCropModalProps) {
  const { t } = useI18n();
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [natural, setNatural] = useState({ w: CUTOUT, h: CUTOUT });
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  useEffect(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, [imageSrc]);

  const clampOffset = (x: number, y: number, z: number, dims = natural) => {
    const base = Math.max(CUTOUT / dims.w, CUTOUT / dims.h);
    const drawW = dims.w * base * z;
    const drawH = dims.h * base * z;
    const maxX = Math.max(0, (drawW - CUTOUT) / 2);
    const maxY = Math.max(0, (drawH - CUTOUT) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };

  const baseScale = Math.max(CUTOUT / natural.w, CUTOUT / natural.h);
  const drawW = natural.w * baseScale * zoom;
  const drawH = natural.h * baseScale * zoom;

  const handleConfirm = () => {
    const img = imgRef.current;
    if (!img) return;
    try {
      const dataUrl = cropAvatarFromImage(img, offset.x, offset.y, zoom, CUTOUT);
      onApply(dataUrl);
    } catch (err) {
      onError(err instanceof Error ? err.message : t("modals.avatarCrop.cropFailed"));
      onCancel();
    }
  };

  return (
    <Dialog open={imageSrc !== null} onOpenChange={(v) => !v && onCancel()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("modals.avatarCrop.title")}</DialogTitle>
        </DialogHeader>

        {imageSrc && (
          <div className="flex flex-col items-center gap-4">
            <div
              onWheel={(e) => {
                e.preventDefault();
                const nextZ = Math.max(1, Math.min(3, +(zoom - e.deltaY * 0.0015).toFixed(2)));
                setZoom(nextZ);
                setOffset((o) => clampOffset(o.x, o.y, nextZ));
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                dragRef.current = { startX: e.clientX, startY: e.clientY, origX: offset.x, origY: offset.y };
              }}
              onPointerMove={(e) => {
                if (!dragRef.current) return;
                const nx = dragRef.current.origX + (e.clientX - dragRef.current.startX);
                const ny = dragRef.current.origY + (e.clientY - dragRef.current.startY);
                setOffset(clampOffset(nx, ny, zoom));
              }}
              onPointerUp={() => {
                dragRef.current = null;
              }}
              style={{ width: STAGE, height: STAGE }}
              className="relative cursor-grab touch-none overflow-hidden rounded-xl border border-[#2c2e33] bg-[#0e0f12] active:cursor-grabbing"
            >
              <img
                ref={imgRef}
                src={imageSrc}
                alt={t("modals.avatarCrop.previewAlt")}
                draggable={false}
                onLoad={(e) => {
                  const im = e.currentTarget;
                  const dims = { w: im.naturalWidth || CUTOUT, h: im.naturalHeight || CUTOUT };
                  setNatural(dims);
                  setOffset(clampOffset(0, 0, 1, dims));
                }}
                style={{
                  width: drawW,
                  height: drawH,
                  maxWidth: "none",
                  transform: `translate(${(STAGE - drawW) / 2 + offset.x}px, ${(STAGE - drawH) / 2 + offset.y}px)`,
                }}
                className="pointer-events-none select-none"
              />

              <div
                style={{
                  width: CUTOUT,
                  height: CUTOUT,
                  left: (STAGE - CUTOUT) / 2,
                  top: (STAGE - CUTOUT) / 2,
                }}
                className="pointer-events-none absolute rounded-full ring-2 ring-kordon-red shadow-[0_0_0_9999px_rgba(14,15,18,0.72)]"
              />
            </div>

            <div className="flex w-full items-center gap-3 px-2">
              <ZoomOut className="h-4 w-4 shrink-0 text-[#80848e]" />
              <Slider
                min={1}
                max={3}
                step={0.05}
                value={[zoom]}
                onValueChange={([v]) => {
                  setZoom(v);
                  setOffset((o) => clampOffset(o.x, o.y, v));
                }}
              />
              <ZoomIn className="h-4 w-4 shrink-0 text-[#80848e]" />
            </div>

            <div className="flex w-full items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setOffset({ x: 0, y: 0 });
                }}
                className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-[#b5bac1] hover:bg-[#232428] hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t("modals.avatarCrop.reset")}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onCancel}
                  className="h-8 rounded-md px-3 text-xs font-medium text-[#b5bac1] hover:bg-[#232428] hover:text-white"
                >
                  {t("common.actions.cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  className="h-8 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
                >
                  {t("modals.avatarCrop.apply")}
                </button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
