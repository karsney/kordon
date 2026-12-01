import { useState } from "react";
import { Check, Copy, Download, FileText, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { ChatAttachment } from "../types/protocol";
import { copyImageToClipboard, formatBytes, triggerDownload, withMediaAuthUrl } from "../lib/fileAttachment";
import { Dialog, DialogContent } from "./ui/dialog";

interface MessageAttachmentsProps {
  messageId: string;
  imageDataUrl?: string;
  attachment?: ChatAttachment;
  onZoomImage: (url: string) => void;
}

export function MessageAttachments({
  messageId,
  imageDataUrl,
  attachment,
  onZoomImage,
}: MessageAttachmentsProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent, url: string) => {
    e.stopPropagation();
    if (await copyImageToClipboard(url)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <>
      {imageDataUrl && (
        <div className="group/img relative mt-1.5 inline-block">
          <img
            src={imageDataUrl}
            alt={t("chat.attachments.imageAlt")}
            onClick={() => onZoomImage(imageDataUrl)}
            className="max-h-72 max-w-md cursor-zoom-in rounded-lg border border-[#2c2e33] bg-black object-contain"
          />
          <div className="absolute right-2 bottom-2 flex items-center gap-1.5 opacity-0 transition-opacity group-hover/img:opacity-100">
            <button
              type="button"
              onClick={(e) => void handleCopy(e, imageDataUrl)}
              className="flex items-center gap-1 rounded bg-black/80 px-2 py-1 text-[11px] font-medium text-white hover:bg-kordon-red"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? t("common.actions.copied") : t("common.actions.copy")}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void triggerDownload(
                  imageDataUrl,
                  `kordon-${messageId.slice(0, 6)}.webp`
                );
              }}
              className="flex items-center gap-1 rounded bg-black/80 px-2 py-1 text-[11px] font-medium text-white hover:bg-kordon-red"
            >
              <Download className="h-3.5 w-3.5" />
              {t("common.actions.saveFile")}
            </button>
          </div>
        </div>
      )}

      {attachment &&
        (attachment.mime.startsWith("video/") ? (
          <div className="mt-1.5 flex flex-col items-start gap-1">
            <video
              controls
              src={withMediaAuthUrl(attachment.url)}
              className="max-h-72 max-w-md rounded-lg border border-[#2c2e33] bg-black"
            />
            <button
              type="button"
              onClick={() =>
                void triggerDownload(attachment.url, attachment.name)
              }
              className="flex items-center gap-1 text-xs text-[#00a8fc] hover:underline"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{attachment.name}</span>
              <span className="text-[#80848e]">· {formatBytes(attachment.size)}</span>
            </button>
          </div>
        ) : (
          <div className="mt-1.5 flex max-w-sm items-center justify-between gap-3 rounded-lg border border-[#2c2e33] bg-[#232428] px-3 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <FileText className="h-5 w-5 shrink-0 text-kordon-red" />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-[#f2f3f5]">
                  {attachment.name}
                </div>
                <div className="text-[11px] text-[#80848e]">
                  {formatBytes(attachment.size)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                void triggerDownload(attachment.url, attachment.name)
              }
              className="flex shrink-0 items-center gap-1 rounded bg-[#2b2d31] px-2.5 py-1 text-xs font-medium text-[#f2f3f5] hover:bg-kordon-red"
            >
              <Download className="h-3.5 w-3.5" />
              {t("common.actions.download")}
            </button>
          </div>
        ))}
    </>
  );
}

interface PendingAttachmentBarProps {
  pendingImage: string | null;
  pendingAttachment: ChatAttachment | null;
  onClear: () => void;
}

export function PendingAttachmentBar({
  pendingImage,
  pendingAttachment,
  onClear,
}: PendingAttachmentBarProps) {
  const { t } = useI18n();
  if (!pendingImage && !pendingAttachment) return null;
  return (
    <div className="mb-2 flex items-center justify-between rounded-lg border border-[#2c2e33] bg-[#232428] p-2">
      {pendingImage ? (
        <img src={pendingImage} alt={t("chat.attachments.pendingAlt")} className="h-16 rounded object-contain" />
      ) : (
        <div className="flex items-center gap-2 text-sm text-[#f2f3f5]">
          <FileText className="h-4 w-4 text-kordon-red" />
          <span className="truncate">{pendingAttachment?.name}</span>
          <span className="text-xs text-[#80848e]">
            · {formatBytes(pendingAttachment?.size || 0)}
          </span>
        </div>
      )}
      <button
        type="button"
        onClick={onClear}
        aria-label={t("common.actions.close")}
        className="rounded-md p-1 text-[#b5bac1] hover:bg-[#313338] hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export function ImageLightboxDialog({
  imageUrl,
  onClose,
}: {
  imageUrl: string | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  return (
    <Dialog open={imageUrl !== null} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-4xl border-none bg-transparent p-0 shadow-none">
        {imageUrl && (
          <div className="flex flex-col items-end gap-2">
            <img
              src={imageUrl}
              alt={t("chat.attachments.fullSizeAlt")}
              className="max-h-[82vh] w-full rounded-lg object-contain"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void copyImageToClipboard(imageUrl).then((ok) => {
                    if (ok) {
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1500);
                    }
                  });
                }}
                className="flex items-center gap-1.5 rounded-md bg-[#2b2d31] px-3 py-1.5 text-xs font-semibold text-white hover:bg-kordon-red"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? t("common.actions.copied") : t("chat.attachments.copyImage")}
              </button>
              <button
                type="button"
                onClick={() => void triggerDownload(imageUrl, t("chat.attachments.defaultDownloadName"))}
                className="flex items-center gap-1.5 rounded-md bg-kordon-red px-3 py-1.5 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
              >
                <Download className="h-3.5 w-3.5" />
                {t("common.actions.saveFile")}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
