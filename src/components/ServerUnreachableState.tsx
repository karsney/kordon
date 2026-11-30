import { LogOut, RefreshCw, ServerOff } from "lucide-react";
import { useI18n } from "../i18n";

interface ServerUnreachableStateProps {
  serverName?: string;
  onRetry: () => void;
  onLeaveServer: () => void;
}

/** Calm fallback view shown when the active server fails to connect repeatedly. */
export function ServerUnreachableState({
  serverName,
  onRetry,
  onLeaveServer,
}: ServerUnreachableStateProps) {
  const { t } = useI18n();

  return (
    <div className="flex flex-1 items-center justify-center bg-[#1e1f22] p-6">
      <div className="w-full max-w-md rounded-xl border border-[#2c2e33] bg-[#232428] p-6 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[#32343d] bg-[#1a1b20] text-[#b5bac1]">
          <ServerOff className="h-5 w-5" />
        </div>
        <h2 className="text-base font-semibold text-[#f2f3f5]">
          {t("common.serverUnreachable.title")}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-[#949ba4]">
          {serverName
            ? t("common.serverUnreachable.descriptionWithName", { name: serverName })
            : t("common.serverUnreachable.description")}
        </p>
        <div className="mt-6 flex items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white transition-colors hover:ring-1 hover:ring-inset hover:ring-white/25"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t("common.actions.retry")}
          </button>
          <button
            type="button"
            onClick={onLeaveServer}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#2b2d31] px-4 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-[#35373c]"
          >
            <LogOut className="h-3.5 w-3.5" />
            {t("common.serverUnreachable.leaveServer")}
          </button>
        </div>
      </div>
    </div>
  );
}
