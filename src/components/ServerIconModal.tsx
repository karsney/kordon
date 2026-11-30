import { useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import { validateAvatarFile } from "../lib/avatarCompressor";
import { AvatarCropModal } from "./AvatarCropModal";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";

interface ServerIconModalProps {
  open: boolean;
  roomName: string;
  currentIconUrl?: string;
  onClose: () => void;
  onSaveIcon: (iconUrl: string | null) => void;
  onError: (msg: string) => void;
}

/** Modal allowing the room owner to upload, crop, or remove the server icon. */
export function ServerIconModal({
  open,
  roomName,
  currentIconUrl,
  onClose,
  onSaveIcon,
  onError,
}: ServerIconModalProps) {
  const { locale, t } = useI18n();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [cropSrc, setCropSrc] = useState<string | null>(null);

  const handleFileChange = (file: File | undefined) => {
    if (!file) return;
    try {
      validateAvatarFile(file);
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") setCropSrc(reader.result);
      };
      reader.readAsDataURL(file);
    } catch (err) {
      onError(err instanceof Error ? err.message : t("modals.serverIcon.selectFailed"));
    }
  };

  const initials = roomName.trim().slice(0, 2).toLocaleUpperCase(locale) || "KR";

  return (
    <>
      <Dialog open={open && cropSrc === null} onOpenChange={(v) => { if (!v) onClose(); }}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>{t("modals.serverIcon.title")}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col items-center gap-4 pt-1">
            <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-[22px] border border-[#2c2e33] bg-[#202127] text-2xl font-bold text-[#f4f4f6]">
              {currentIconUrl ? (
                <img src={currentIconUrl} alt={roomName} className="h-full w-full object-cover" />
              ) : (
                initials
              )}
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                handleFileChange(e.target.files?.[0]);
                e.target.value = "";
              }}
            />

            <div className="flex w-full flex-col gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex h-9 w-full items-center justify-center gap-2 rounded-md bg-kordon-red text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
              >
                <ImagePlus className="h-4 w-4" />
                {t("modals.serverIcon.upload")}
              </button>
              {currentIconUrl && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveIcon(null);
                    onClose();
                  }}
                  className="flex h-9 w-full items-center justify-center gap-2 rounded-md bg-[#232428] text-xs font-medium text-kordon-red hover:bg-kordon-red hover:text-white"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("modals.serverIcon.remove")}
                </button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AvatarCropModal
        imageSrc={cropSrc}
        onCancel={() => setCropSrc(null)}
        onApply={(dataUrl) => {
          setCropSrc(null);
          onSaveIcon(dataUrl);
          onClose();
        }}
        onError={onError}
      />
    </>
  );
}
