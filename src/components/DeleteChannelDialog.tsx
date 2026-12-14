import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import type { ChannelInfo } from "../types/protocol";
import { ConfirmDialog } from "./ConfirmDialog";

interface DeleteChannelDialogProps {
  channel: ChannelInfo | null;
  isOwner?: boolean;
  error?: string | null;
  submitting?: boolean;
  onCancel: () => void;
  onConfirm: (pin?: string) => void;
}

/**
 * Shared confirmation for both text and voice channel deletion. Locked channels
 * require their existing PIN for admins while the server owner can delete directly;
 * cancel is the focused safe default.
 */
export function DeleteChannelDialog({
  channel,
  isOwner = false,
  error,
  submitting = false,
  onCancel,
  onConfirm,
}: DeleteChannelDialogProps) {
  const { t } = useI18n();
  const [pin, setPin] = useState("");
  const requiresPin = Boolean(channel?.hasPin && !isOwner);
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
    <ConfirmDialog
      open={channel !== null}
      title={t("modals.deleteChannel.title")}
      description={
        <>
          {descBefore}
          <span className="font-semibold text-[#f2f3f5]">{channelLabel}</span>
          {descAfter}
        </>
      }
      confirmLabel={submitting ? t("modals.deleteChannel.deleting") : t("modals.deleteChannel.title")}
      confirmDisabled={submitting || (requiresPin && !pin.trim())}
      cancelDisabled={submitting}
      onClose={() => {
        if (!submitting) onCancel();
      }}
      onConfirm={() => {
        if (!channel || submitting) return;
        if (requiresPin && !pin.trim()) return;
        onConfirm(requiresPin ? pin.trim() : undefined);
      }}
    >
      {requiresPin && (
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
    </ConfirmDialog>
  );
}
