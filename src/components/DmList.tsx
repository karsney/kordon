import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n";
import type { RoomSnapshot } from "../types/protocol";
import type { UnreadCount } from "../hooks/useUnreadTracker";
import { collectDmThreads, listDmCandidates } from "../lib/dmHelpers";
import { UserAvatar } from "./UserAvatar";
import { UnreadBadge } from "./UnreadBadge";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

interface DmListProps {
  room: RoomSnapshot;
  myClientId: string;
  openDmIds: string[];
  activeView: { kind: "text" | "voice"; channelId: string };
  unreadByChannel: Record<string, UnreadCount>;
  showBadges: boolean;
  standalone?: boolean;
  onSelectDm: (dmChannelId: string) => void;
  onStartDm: (targetClientId: string) => void;
}

export function DmList({
  room,
  myClientId,
  openDmIds,
  activeView,
  unreadByChannel,
  showBadges,
  standalone = false,
  onSelectDm,
  onStartDm,
}: DmListProps) {
  const { t } = useI18n();
  const [pickerOpen, setPickerOpen] = useState(false);

  const threads = useMemo(
    () => collectDmThreads(room, myClientId, openDmIds),
    [room, myClientId, openDmIds]
  );
  const candidates = useMemo(
    () => listDmCandidates(room, myClientId),
    [room, myClientId]
  );

  return (
    <div className={standalone ? "" : "mt-4"}>
      <div className="mb-1 flex items-center justify-between px-2 text-[11px] font-semibold uppercase tracking-wider text-[#80848e]">
        <span>{t("voice.dm.directMessages")}</span>
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="hover:text-[#f2f3f5]"
              aria-label={t("voice.dm.newDirectMessage")}
              title={t("voice.dm.newDirectMessage")}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent side="right" className="max-h-64 w-56 overflow-y-auto p-1.5">
            {candidates.length === 0 ? (
              <div className="px-2 py-1.5 text-xs text-[#80848e]">
                {t("voice.dm.noOtherMembers")}
              </div>
            ) : (
              candidates.map((member) => (
                <button
                  key={member.clientId}
                  type="button"
                  onClick={() => {
                    setPickerOpen(false);
                    onStartDm(member.clientId);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-[#f2f3f5] transition-colors hover:bg-[#2b2d31]"
                >
                  <UserAvatar
                    nickname={member.nickname}
                    avatarColor={member.avatarColor}
                    avatarUrl={member.avatarUrl}
                    size="xs"
                    presenceStatus={member.presenceStatus ?? "online"}
                    showStatus
                  />
                  <span className="min-w-0 flex-1 truncate">{member.nickname}</span>
                </button>
              ))
            )}
          </PopoverContent>
        </Popover>
      </div>

      {threads.length > 0 ? (
        <div className="flex flex-col gap-0.5">
          {threads.map((thread) => {
            const selected =
              activeView.kind === "text" && activeView.channelId === thread.channelId;
            const unread = unreadByChannel[thread.channelId];
            const hasUnread = Boolean(unread && unread.total > 0);
            return (
              <button
                key={thread.channelId}
                type="button"
                onClick={() => onSelectDm(thread.channelId)}
                className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                  selected
                    ? "bg-[#313338] font-medium text-[#f2f3f5]"
                    : hasUnread
                      ? "font-semibold text-[#f2f3f5] hover:bg-[#232428]"
                      : "text-[#80848e] hover:bg-[#232428] hover:text-[#dbdee1]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <UserAvatar
                    nickname={thread.nickname}
                    avatarColor={thread.avatarColor}
                    avatarUrl={thread.avatarUrl}
                    size="xs"
                    presenceStatus={thread.online ? thread.presenceStatus : "invisible"}
                    showStatus
                  />
                  <span className="truncate">{thread.nickname}</span>
                </div>
                {showBadges && (
                  <UnreadBadge count={unread?.mentions || unread?.total || 0} variant="mention" />
                )}
              </button>
            );
          })}
        </div>
      ) : standalone && (
        candidates.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            {candidates.map((member) => (
              <button
                key={member.clientId}
                type="button"
                onClick={() => onStartDm(member.clientId)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-[#80848e] transition-colors hover:bg-[#232428] hover:text-[#dbdee1]"
              >
                <UserAvatar
                  nickname={member.nickname}
                  avatarColor={member.avatarColor}
                  avatarUrl={member.avatarUrl}
                  size="xs"
                  presenceStatus={member.presenceStatus ?? "online"}
                  showStatus
                />
                <span className="truncate">{member.nickname}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="px-2 py-1.5 text-xs text-[#80848e]">
            {t("voice.dm.noOtherMembers")}
          </div>
        )
      )}
    </div>
  );
}
