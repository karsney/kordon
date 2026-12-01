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
 * Satır içi onay eylemleri. Soldan hizalı başlık ve açıklamayla uyumlu
 * olacak şekilde sağa yaslı, eşit yükseklikte vazgeç ve onay düğmeleri sunar.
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
    <div
      className={cn(
        "flex flex-wrap items-center justify-end gap-2 border-t border-white/[0.06] pt-3",
        className
      )}
    >
      <button
        type="button"
        onClick={onCancel}
        autoFocus
        className="inline-flex h-9 items-center justify-center rounded-md bg-[#2b2d31] px-3.5 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-[#35373e]"
      >
        {cancelLabel ?? t("common.actions.cancel")}
      </button>
      <button
        type="button"
        onClick={onConfirm}
        disabled={confirmDisabled}
        className="inline-flex h-9 items-center justify-center rounded-md bg-kordon-red px-4 text-xs font-semibold text-white transition-colors hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
      >
        {confirmLabel}
      </button>
    </div>
  );
}
