import { AlertCircle, X } from "lucide-react";
import { useI18n } from "../i18n";

interface ErrorToastBannerProps {
  message: string | null;
  bottomOffset?: number;
  onRetryMicrophone: () => void;
  onDismiss: () => void;
}

/** Floating bottom-right error notification toast with optional microphone retry. */
export function ErrorToastBanner({
  message,
  bottomOffset = 20,
  onRetryMicrophone,
  onDismiss,
}: ErrorToastBannerProps) {
  const { t } = useI18n();
  if (!message) return null;

  return (
    <div style={{ bottom: bottomOffset }} className="fixed right-5 z-50 flex items-center gap-3 rounded-lg border border-kordon-red bg-[#232428] px-4 py-2.5 text-sm text-[#f2f3f5] shadow-2xl">
      <AlertCircle className="h-4 w-4 shrink-0 text-kordon-red" />
      <span>{message}</span>
      {message.includes(t("errors.microphonePrefix")) && (
        <button
          type="button"
          onClick={onRetryMicrophone}
          className="rounded-md bg-kordon-red px-2.5 py-1 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
        >
          {t("common.actions.retry")}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        className="rounded p-0.5 text-[#80848e] hover:text-white"
        aria-label={t("common.actions.close")}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
