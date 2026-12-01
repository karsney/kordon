import { useEffect, useState } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import type { ChannelInfo } from "../types/protocol";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

interface DeleteChannelDialogProps {
  channel: ChannelInfo | null;
  error?: string | null;
  submitting?: boolean;
  onCancel: () => void;
  onConfirm: (pin?: string) => void;
}

/**
 * Shared confirmation for both text and voice channel deletion. Locked channels
 * additionally require their existing PIN; cancel is the focused safe default.
 */
export function DeleteChannelDialog({
  channel,
  error,
  submitting = false,
  onCancel,
  onConfirm,
}: DeleteChannelDialogProps) {
  const { t } = useI18n();
  const [pin, setPin] = useState("");
  const hasPin = Boolean(channel?.hasPin);
  const kindLabel =
    channel?.kind === "voice"
      ? t("modals.deleteChannel.voiceKind")
      : t("modals.deleteChannel.textKind");
  const channelLabel =
    channel?.kind === "text" ? `#${channel.name}` : (channel?.name ?? "");
  const [descBefore, descAfter = ""] = t("modals.deleteChannel.description", {
    kind: kindLabel,
    channel: "\u0000",
  }).split("\u0000");

  useEffect(() => {
    setPin("");
  }, [channel?.id]);

  return (
    <Dialog
      open={channel !== null}
      onOpenChange={(open) => {
        if (!open && !submitting) onCancel();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[16px]">
            <AlertTriangle className="h-[18px] w-[18px] shrink-0 text-[#f0b232]" />
            {t("modals.deleteChannel.title")}
          </DialogTitle>
          <DialogDescription asChild>
            <p className="text-[13px] leading-relaxed">
              {descBefore}
              <span className="font-semibold text-[#f2f3f5]">{channelLabel}</span>
              {descAfter}
            </p>
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!channel || submitting) return;
            if (hasPin && !pin.trim()) return;
            onConfirm(hasPin ? pin.trim() : undefined);
          }}
          className="flex flex-col gap-3"
        >
          {hasPin && (
            <div className="space-y-1.5">
              <label htmlFor="delete-channel-pin" className="block text-xs font-semibold text-[#b2b5be]">
                {t("modals.deleteChannel.currentPinLabel")}
              </label>
              <input
                id="delete-channel-pin"
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                maxLength={12}
                autoComplete="off"
                placeholder={t("modals.deleteChannel.pinPlaceholder")}
                className="h-10 w-full rounded-md border border-[#282934] bg-[#121217] px-3 text-sm tabular-nums text-[#f4f4f6] outline-none focus:border-kordon-red"
              />
              <p className="text-[11px] text-[#828694]">
                {t("modals.deleteChannel.pinHint")}
              </p>
            </div>
          )}

          {error && (
            <p role="alert" aria-live="polite" className="rounded-md border border-kordon-red/35 bg-kordon-red/10 px-3 py-2 text-xs text-[#f4f4f6]">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-white/[0.06] pt-3">
            <button
              type="button"
              onClick={onCancel}
              disabled={submitting}
              autoFocus
              className="h-9 rounded-md bg-[#2b2d31] px-3.5 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-[#35373e] disabled:opacity-50"
            >
              {t("common.actions.cancel")}
            </button>
            <button
              type="submit"
              disabled={submitting || (hasPin && !pin.trim())}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {submitting ? t("modals.deleteChannel.deleting") : t("modals.deleteChannel.title")}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
