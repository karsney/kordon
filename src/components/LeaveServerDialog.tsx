import { LogOut } from "lucide-react";
import { useI18n } from "../i18n";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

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
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-[16px]">
            {t("modals.leaveServer.title")}
          </DialogTitle>
          <DialogDescription asChild>
            <p className="text-[13px] leading-relaxed">
              {target?.isLastMember
                ? t("modals.leaveServer.lastMemberWarning")
                : t("modals.leaveServer.description", {
                    name: target?.name ?? "",
                  })}
            </p>
          </DialogDescription>
        </DialogHeader>

        <div className="flex justify-end gap-2 border-t border-white/[0.06] pt-3">
          <button
            type="button"
            onClick={onClose}
            autoFocus
            className="h-9 rounded-md bg-[#2b2d31] px-3.5 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-[#35373e]"
          >
            {t("common.actions.cancel")}
          </button>
          <button
            type="button"
            onClick={() => {
              if (target) onConfirm(target.roomId);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
          >
            <LogOut className="h-3.5 w-3.5" />
            {t("modals.leaveServer.confirm")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
