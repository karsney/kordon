import type { ReactNode } from "react";
import { useI18n } from "../i18n";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "./ui/dialog";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  warningText?: string;
  children?: ReactNode;
  cancelLabel?: string;
  confirmLabel: string;
  confirmTone?: "danger" | "primary";
  confirmDisabled?: boolean;
  cancelDisabled?: boolean;
  autoFocusCancel?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** Shared confirmation modal for destructive and high-impact actions. */
export function ConfirmDialog({
  open, title, description, warningText, children, cancelLabel, confirmLabel,
  confirmTone = "danger", confirmDisabled = false, cancelDisabled = false,
  autoFocusCancel = true, onConfirm, onClose,
}: ConfirmDialogProps) {
  const { t } = useI18n();
  const confirmClass =
    confirmTone === "primary"
      ? "bg-kordon-green text-[#111214]"
      : "bg-kordon-red text-white";

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen && !cancelDisabled) onClose(); }}>
      <DialogContent className="w-[min(92vw,420px)] max-w-[420px]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!confirmDisabled) onConfirm();
          }}
          className="flex flex-col gap-3"
        >
          <DialogHeader className="mb-0">
            <DialogTitle className="text-[16px]">{title}</DialogTitle>
            <DialogDescription className="text-[13px] leading-relaxed">
              {description}
            </DialogDescription>
          </DialogHeader>

          {warningText && (
            <div className="rounded-lg border border-[#6f2b33] bg-[#261619] px-3 py-2.5 text-xs leading-relaxed text-[#f2b8b5]">
              {warningText}
            </div>
          )}

          {children}

          <DialogFooter>
            <button
              type="button"
              onClick={onClose}
              disabled={cancelDisabled}
              autoFocus={autoFocusCancel}
              className="h-9 rounded-md bg-[#2b2d31] px-3.5 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-[#35373e] disabled:opacity-50"
            >
              {cancelLabel ?? t("common.actions.cancel")}
            </button>
            <button
              type="submit"
              disabled={confirmDisabled}
              className={`inline-flex h-9 items-center justify-center rounded-md px-4 text-xs font-semibold transition-colors hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45 ${confirmClass}`}
            >
              {confirmLabel}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
