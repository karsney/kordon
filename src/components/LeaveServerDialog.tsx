import { useI18n } from "../i18n";
import { ConfirmDialog } from "./ConfirmDialog";

export interface LeaveServerTarget {
  roomId: string;
  name: string;
  isLastMember: boolean;
}

interface LeaveServerDialogProps {
  target: LeaveServerTarget | null;
  onClose: () => void;
  onConfirm: (roomId: string) => void;
}

/** Confirmation dialog before leaving a server or permanently removing a solo server. */
export function LeaveServerDialog({
  target,
  onClose,
  onConfirm,
}: LeaveServerDialogProps) {
  const { t } = useI18n();

  return (
    <ConfirmDialog
      open={target !== null}
      title={t("modals.leaveServer.title")}
      description={t("modals.leaveServer.description", {
        name: target?.name ?? "",
      })}
      warningText={
        target?.isLastMember
          ? t("modals.leaveServer.lastMemberWarning")
          : undefined
      }
      confirmLabel={t("modals.leaveServer.confirm")}
      onClose={onClose}
      onConfirm={() => {
        if (target) onConfirm(target.roomId);
      }}
    />
  );
}
