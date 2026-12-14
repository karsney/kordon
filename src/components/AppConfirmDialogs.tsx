import { useI18n } from "../i18n";
import type { ChannelInfo } from "../types/protocol";
import { ChannelPinPromptDialog, PinPromptDialog } from "./ChannelDialogs";
import { ConfirmDialog } from "./ConfirmDialog";
import { DeleteChannelDialog } from "./DeleteChannelDialog";
import { LeaveServerDialog, type LeaveServerTarget } from "./LeaveServerDialog";

export interface KickConfirmTarget {
  clientId: string;
  nickname: string;
}

interface AppConfirmDialogsProps {
  channelDeleteTarget: ChannelInfo | null;
  channelDeleteIsOwner?: boolean;
  channelDeleteError: string | null;
  channelDeleteSubmitting: boolean;
  onCancelDeleteChannel: () => void;
  onConfirmDeleteChannel: (pin?: string) => void;
  leaveTarget: LeaveServerTarget | null;
  onCloseLeave: () => void;
  onConfirmLeave: (roomId: string) => void;
  kickTarget: KickConfirmTarget | null;
  onCloseKick: () => void;
  onConfirmKick: (clientId: string) => void;
  deleteMessageId: string | null;
  onCloseDeleteMessage: () => void;
  onConfirmDeleteMessage: (messageId: string) => void;
  channelPinTarget: ChannelInfo | null;
  channelPinError: string | null;
  onCancelChannelPin: () => void;
  onSubmitChannelPin: (pin: string) => void;
  serverPinOpen: boolean;
  serverPinRoomLabel?: string;
  serverPinError: string | null;
  onCancelServerPin: () => void;
  onSubmitServerPin: (pin: string) => void;
}

/**
 * Centralized confirmation and PIN prompt dialogs triggered from the main application shell.
 */
export function AppConfirmDialogs({
  channelDeleteTarget,
  channelDeleteIsOwner = false,
  channelDeleteError,
  channelDeleteSubmitting,
  onCancelDeleteChannel,
  onConfirmDeleteChannel,
  leaveTarget,
  onCloseLeave,
  onConfirmLeave,
  kickTarget,
  onCloseKick,
  onConfirmKick,
  deleteMessageId,
  onCloseDeleteMessage,
  onConfirmDeleteMessage,
  channelPinTarget,
  channelPinError,
  onCancelChannelPin,
  onSubmitChannelPin,
  serverPinOpen,
  serverPinRoomLabel,
  serverPinError,
  onCancelServerPin,
  onSubmitServerPin,
}: AppConfirmDialogsProps) {
  const { t } = useI18n();

  return (
    <>
      <DeleteChannelDialog
        channel={channelDeleteTarget}
        isOwner={channelDeleteIsOwner}
        error={channelDeleteError}
        submitting={channelDeleteSubmitting}
        onCancel={onCancelDeleteChannel}
        onConfirm={onConfirmDeleteChannel}
      />

      <LeaveServerDialog
        target={leaveTarget}
        onClose={onCloseLeave}
        onConfirm={onConfirmLeave}
      />

      <ConfirmDialog
        open={kickTarget !== null}
        title={t("modals.kickMember.title")}
        description={
          kickTarget
            ? t("modals.kickMember.description", { nickname: kickTarget.nickname })
            : ""
        }
        confirmLabel={t("modals.kickMember.confirm")}
        onClose={onCloseKick}
        onConfirm={() => {
          if (kickTarget) onConfirmKick(kickTarget.clientId);
        }}
      />

      <ConfirmDialog
        open={deleteMessageId !== null}
        title={t("modals.deleteMessage.title")}
        description={t("modals.deleteMessage.description")}
        confirmLabel={t("modals.deleteMessage.confirm")}
        onClose={onCloseDeleteMessage}
        onConfirm={() => {
          if (deleteMessageId) onConfirmDeleteMessage(deleteMessageId);
        }}
      />

      <ChannelPinPromptDialog
        channel={channelPinTarget}
        errorMsg={channelPinError}
        onCancel={onCancelChannelPin}
        onSubmit={(_channelId, pin) => onSubmitChannelPin(pin)}
      />

      <PinPromptDialog
        open={serverPinOpen}
        roomLabel={serverPinRoomLabel}
        errorMsg={serverPinError}
        onCancel={onCancelServerPin}
        onSubmit={onSubmitServerPin}
      />
    </>
  );
}
