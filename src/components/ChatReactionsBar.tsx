import { useState } from "react";
import { useI18n } from "../i18n";
import type { PeerState, RoomMember } from "../types/protocol";
import { UserAvatar } from "./UserAvatar";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

interface ChatReactionsBarProps {
  reactions?: Record<string, string[]>;
  myClientId?: string;
  peers: PeerState[];
  members?: RoomMember[];
  onToggleReaction: (emoji: string) => void;
}

interface ResolvedReactor {
  nickname: string;
  avatarColor?: string;
  avatarUrl?: string;
}

function resolveReactor(
  clientId: string,
  peers: PeerState[],
  members: RoomMember[] | undefined,
  fallbackNickname: string
): ResolvedReactor {
  const actor =
    peers.find((p) => p.clientId === clientId) ??
    members?.find((m) => m.clientId === clientId);
  return {
    nickname: actor?.nickname || fallbackNickname,
    avatarColor: actor?.avatarColor,
    avatarUrl: actor?.avatarUrl,
  };
}

/** Renders interactive reaction pills and a reactor details popover below a chat message. */
export function ChatReactionsBar({
  reactions,
  myClientId,
  peers,
  members,
  onToggleReaction,
}: ChatReactionsBarProps) {
  const { t, plural } = useI18n();
  const [openTriggerEmoji, setOpenTriggerEmoji] = useState<string | null>(null);
  const [activeEmoji, setActiveEmoji] = useState<string | null>(null);

  if (!reactions) return null;
  const entries = Object.entries(reactions).filter(([, ids]) => ids.length > 0);
  if (entries.length === 0) return null;

  const fallbackName = t("chat.reactions.unknownMember");
  const youLabel = t("chat.reactions.you");
  const resolvedEmoji =
    (activeEmoji && entries.some(([e]) => e === activeEmoji) ? activeEmoji : entries[0]?.[0]) ??
    null;
  const activeIds =
    (resolvedEmoji ? entries.find(([e]) => e === resolvedEmoji)?.[1] : undefined) ?? [];
  const activeReactedByMe = Boolean(myClientId && activeIds.includes(myClientId));
  const sortedIds = myClientId
    ? [...activeIds].sort((a, b) => (a === myClientId ? -1 : b === myClientId ? 1 : 0))
    : activeIds;

  const handleToggleActive = (emoji: string, shouldClose: boolean) => {
    onToggleReaction(emoji);
    if (shouldClose) {
      setOpenTriggerEmoji(null);
      setActiveEmoji(null);
    }
  };

  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {entries.map(([emoji, clientIds]) => {
        const reactedByMe = Boolean(myClientId && clientIds.includes(myClientId));
        const names = clientIds
          .map((id) => resolveReactor(id, peers, members, fallbackName).nickname)
          .join(", ");
        const isOpen = openTriggerEmoji === emoji;

        return (
          <Popover
            key={emoji}
            open={isOpen}
            onOpenChange={(open) => {
              if (open) {
                setOpenTriggerEmoji(emoji);
                setActiveEmoji(emoji);
              } else if (openTriggerEmoji === emoji) {
                setOpenTriggerEmoji(null);
                setActiveEmoji(null);
              }
            }}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                data-reaction-pill={reactedByMe ? "selected" : "idle"}
                aria-pressed={reactedByMe}
                aria-expanded={isOpen}
                title={
                  names ||
                  plural(clientIds.length, "chat.reactions.countTitleOne", "chat.reactions.countTitleOther")
                }
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 transition-colors ${
                  reactedByMe
                    ? "border-kordon-red/40 bg-kordon-red/10 text-[#f2f3f5] hover:bg-kordon-red/20"
                    : "border-[#2f313e] bg-[#23242e] text-[#c5c7d0] hover:border-[#45485a] hover:text-white"
                }`}
              >
                <span className="kordon-emoji text-[16px] leading-none">{emoji}</span>
                <span
                  className={`text-[11px] font-semibold tabular-nums ${
                    reactedByMe ? "text-[#f4f4f6]" : ""
                  }`}
                >
                  {clientIds.length}
                </span>
              </button>
            </PopoverTrigger>

            {isOpen && resolvedEmoji && (
              <PopoverContent align="start" sideOffset={6} className="w-64 overflow-hidden p-0">
                <div
                  role="tablist"
                  className="flex items-center gap-1 overflow-x-auto border-b border-[#2c2e33] bg-[#141519] px-2 py-1.5"
                >
                  {entries.map(([tabEmoji, tabIds]) => {
                    const tabActive = tabEmoji === resolvedEmoji;
                    return (
                      <button
                        key={tabEmoji}
                        type="button"
                        role="tab"
                        aria-selected={tabActive}
                        data-reaction-tab={tabEmoji}
                        onClick={() => setActiveEmoji(tabEmoji)}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold transition-colors ${
                          tabActive
                            ? "border-[#3f4252] bg-[#262833] text-white"
                            : "border-transparent text-[#a3a6b2] hover:bg-[#1e2028] hover:text-[#e4e6ec]"
                        }`}
                      >
                        <span className="kordon-emoji text-[14px] leading-none">{tabEmoji}</span>
                        <span className="text-[11px] tabular-nums">{tabIds.length}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="max-h-52 space-y-0.5 overflow-y-auto p-1.5">
                  {sortedIds.map((id) => {
                    const actor = resolveReactor(id, peers, members, fallbackName);
                    if (id === myClientId) {
                      return (
                        <button
                          key={id}
                          type="button"
                          data-reaction-self-row="true"
                          onClick={() => handleToggleActive(resolvedEmoji, activeIds.length <= 1)}
                          className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-[#23242e]"
                        >
                          <UserAvatar
                            nickname={youLabel}
                            avatarColor={actor.avatarColor}
                            avatarUrl={actor.avatarUrl}
                            size="xs"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium text-[#f2f3f5]">
                              {youLabel}
                            </div>
                            <div className="truncate text-[11px] text-[#9498a6]">
                              {t("chat.reactions.clickToRemove")}
                            </div>
                          </div>
                        </button>
                      );
                    }

                    return (
                      <div
                        key={id}
                        className="flex items-center gap-2.5 rounded-md px-2 py-1.5"
                      >
                        <UserAvatar
                          nickname={actor.nickname}
                          avatarColor={actor.avatarColor}
                          avatarUrl={actor.avatarUrl}
                          size="xs"
                        />
                        <span className="min-w-0 flex-1 truncate text-sm text-[#e6e7ec]">
                          {actor.nickname}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {myClientId && !activeReactedByMe && (
                  <button
                    type="button"
                    data-reaction-add-btn="true"
                    onClick={() => handleToggleActive(resolvedEmoji, false)}
                    className="w-full border-t border-[#2c2e33] bg-[#141519] px-3 py-2 text-center text-xs font-medium text-[#d4d6de] transition-colors hover:bg-[#23242e] hover:text-white"
                  >
                    {t("chat.reactions.addReaction", { emoji: resolvedEmoji })}
                  </button>
                )}
              </PopoverContent>
            )}
          </Popover>
        );
      })}
    </div>
  );
}
