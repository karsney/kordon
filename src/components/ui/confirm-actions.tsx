import { useI18n } from "../../i18n";
import { cn } from "../../lib/utils";

interface ConfirmActionsProps {
  onCancel: () => void;
  onConfirm: () => void;
  cancelLabel?: string;
  confirmLabel: string;
  confirmDisabled?: boolean;
  className?: string;
}

/**
 * Satır içi onay eylemleri. Vazgeç ve onay düğmeleri aynı yükseklik,
 * hizalama ve minimum genişliği paylaşır; dar modalda taşmaz.
 */
export function ConfirmActions({
  onCancel,
  onConfirm,
  cancelLabel,
  confirmLabel,
  confirmDisabled = false,
  className,
}: ConfirmActionsProps) {
  const { t } = useI18n();
  return (
    <div className={cn("mx-auto grid w-full max-w-52 grid-cols-2 gap-2", className)}>
      <button
        type="button"
        onClick={onCancel}
        className="inline-flex min-h-9 items-center justify-center rounded-md bg-[#23242e] px-2 text-xs font-semibold text-[#f4f4f6] transition-colors hover:bg-[#2f313e]"
      >
        {cancelLabel ?? t("common.actions.cancel")}
      </button>
      <button
        type="button"
        onClick={onConfirm}
        disabled={confirmDisabled}
        className="inline-flex min-h-9 items-center justify-center rounded-md bg-kordon-red px-2 text-xs font-semibold text-white transition-colors hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
      >
        {confirmLabel}
      </button>
    </div>
  );
}
