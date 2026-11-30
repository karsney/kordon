import { useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { useI18n } from "../i18n";
import type { PresenceStatus } from "../types/protocol";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { PRESENCE_META } from "./UserAvatar";

interface StatusPickerPopoverProps {
  currentStatus: PresenceStatus;
  onSelectStatus: (next: PresenceStatus) => void;
  children: ReactNode;
}

const ORDER: PresenceStatus[] = ["online", "idle", "dnd", "invisible"];

export function StatusPickerPopover({
  currentStatus,
  onSelectStatus,
  children,
}: StatusPickerPopoverProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <div
          onContextMenu={(e) => {
            e.preventDefault();
            setOpen(true);
          }}
        >
          {children}
        </div>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-56 p-1.5">
        <div className="mb-1 px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-[#80848e]">
          {t("common.presence.myStatus")}
        </div>
        <div className="flex flex-col gap-0.5">
          {ORDER.map((status) => {
            const meta = PRESENCE_META[status];
            const active = currentStatus === status;
            return (
              <button
                key={status}
                type="button"
                onClick={() => {
                  onSelectStatus(status);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left transition-colors ${
                  active
                    ? "bg-[#313338] text-[#f2f3f5]"
                    : "text-[#dbdee1] hover:bg-kordon-red hover:text-white"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${meta.dotClass}`}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold">
                      {t(meta.labelKey)}
                    </div>
                    {meta.hintKey && (
                      <div className="truncate text-[10px] opacity-75">
                        {t(meta.hintKey)}
                      </div>
                    )}
                  </div>
                </div>
                {active && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
