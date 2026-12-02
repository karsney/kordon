import { useState } from "react";
import { UserCheck } from "lucide-react";
import { useI18n } from "../i18n";
import type { RejoinRequest } from "../types/protocol";
import { UserAvatar } from "./UserAvatar";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

interface RejoinRequestsPopoverProps {
  requests: RejoinRequest[];
  canManage: boolean;
  onRespond: (targetClientId: string, approve: boolean) => void;
}

/**
 * Compact moderator-only trigger pill and popover listing kicked users waiting
 * for owner or admin approval to rejoin the server.
 */
export function RejoinRequestsPopover({
  requests,
  canManage,
  onRespond,
}: RejoinRequestsPopoverProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  if (!canManage || requests.length === 0) return null;

  return (
    <div className="border-b border-[#282934] px-2.5 py-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center justify-between gap-2 rounded-md border border-[#2c2e33] bg-[#1a1b22] px-2.5 py-1.5 text-left text-xs font-medium text-[#f2f3f5] transition-colors hover:bg-[#23242e]"
          >
            <span className="flex min-w-0 items-center gap-2">
              <UserCheck className="h-3.5 w-3.5 shrink-0 text-[#b5bac1]" />
              <span className="truncate">{t("modals.rejoin.requestsLabel")}</span>
            </span>
            <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-kordon-red px-1.5 text-[10px] font-bold tabular-nums text-white">
              {requests.length}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="right"
          align="start"
          collisionPadding={8}
          className="w-72 p-2"
        >
          <div className="mb-2 flex items-center justify-between px-1 text-[11px] font-semibold uppercase tracking-wider text-[#80848e]">
            <span>{t("modals.rejoin.requestsLabel")}</span>
            <span className="tabular-nums">{requests.length}</span>
          </div>
          <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
            {requests.map((req) => (
              <div
                key={req.clientId}
                className="flex items-center justify-between gap-2 rounded-lg border border-[#282934] bg-[#121217] px-2.5 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <UserAvatar
                    nickname={req.nickname}
                    avatarColor={req.avatarColor}
                    avatarUrl={req.avatarUrl}
                    size="sm"
                  />
                  <span className="truncate text-xs font-semibold text-[#f2f3f5]">
                    {req.nickname}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onRespond(req.clientId, true)}
                    className="h-7 rounded-md bg-kordon-green/15 px-2.5 text-[11px] font-semibold text-kordon-green transition-colors hover:bg-kordon-green hover:text-[#111214]"
                  >
                    {t("modals.rejoin.approve")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRespond(req.clientId, false)}
                    className="h-7 rounded-md bg-[#2b2d31] px-2.5 text-[11px] font-semibold text-[#dbdee1] transition-colors hover:bg-kordon-red hover:text-white"
                  >
                    {t("modals.rejoin.reject")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
