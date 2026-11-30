import { useState } from "react";
import { Download, X } from "lucide-react";
import { useI18n } from "../i18n";

interface UpdateBannerProps {
  update: {
    version: string;
    install: (onPct: (pct: number) => void) => Promise<void>;
  } | null;
  errorVisible: boolean;
  onDismiss: () => void;
}

/** Signed auto-update card; keeps download/progress UI out of the app shell. */
export function UpdateBanner({ update, errorVisible, onDismiss }: UpdateBannerProps) {
  const { t } = useI18n();
  const [updating, setUpdating] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  if (!update) return null;

  return (
    <div
      className={`fixed right-5 z-50 flex items-center gap-3 rounded-lg border border-kordon-red bg-[#232428] px-4 py-2.5 text-sm text-[#f2f3f5] shadow-2xl ${
        errorVisible ? "bottom-20" : "bottom-5"
      }`}
    >
      <Download className="h-4 w-4 shrink-0 text-kordon-red" />
      <span>{t("common.update.ready", { version: update.version })}</span>
      <button
        type="button"
        disabled={updating}
        onClick={() => {
          setUpdating(true);
          setPct(0);
          void update
            .install((progress) => setPct(progress))
            .catch(() => {
              setUpdating(false);
              setPct(null);
            });
        }}
        className="rounded-md bg-kordon-red px-2.5 py-1 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-50"
      >
        {updating
          ? pct !== null && pct < 100
            ? t("common.update.downloading", { pct })
            : t("common.update.installing")
          : t("common.update.action")}
      </button>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded p-0.5 text-[#80848e] hover:text-white"
        aria-label={t("common.update.dismissAria")}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
