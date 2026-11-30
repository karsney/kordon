import { Bell, BellOff, Hash, Lock, Pencil, Plus, Shield, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import type { ChannelInfo } from "../types/protocol";
import type { UnreadCount } from "../hooks/useUnreadTracker";
import { UnreadBadge } from "./UnreadBadge";

interface TextChannelListProps {
  channels: ChannelInfo[];
  activeView: { kind: "text" | "voice"; channelId: string };
  unreadByChannel: Record<string, UnreadCount>;
  canManage: boolean;
  isOwner: boolean;
  showBadges: boolean;
  mutedChannelIds: Set<string>;
  onCreate: () => void;
  onSelect: (channelId: string) => void;
  onRequestUnlock: (channel: ChannelInfo) => void;
  onRename: (channel: ChannelInfo) => void;
  onDelete: (channelId: string) => void;
  onToggleMute: (channelId: string) => void;
}

/** Text channel rows with unread badges and a per-channel notification mute. */
export function TextChannelList({
  channels,
  activeView,
  unreadByChannel,
  canManage,
  isOwner,
  showBadges,
  mutedChannelIds,
  onCreate,
  onSelect,
  onRequestUnlock,
  onRename,
  onDelete,
  onToggleMute,
}: TextChannelListProps) {
  const { t } = useI18n();
  return (
    <div className="mb-4">
      <div className="mb-1 flex items-center justify-between px-2 text-[11px] font-semibold uppercase tracking-wider text-[#80848e]">
        <span>{t("voice.sidebar.textChannels")}</span>
        {canManage && (
          <button type="button" onClick={onCreate} className="hover:text-[#f2f3f5]" aria-label={t("voice.sidebar.addTextChannelAria")}>
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="flex flex-col gap-0.5">
        {channels.map((ch) => {
          const selected = activeView.kind === "text" && activeView.channelId === ch.id;
          const unread = unreadByChannel[ch.id];
          const hasUnread = Boolean(unread && unread.total > 0);
          const locked = Boolean(ch.hasPin && !ch.unlocked);
          const canEditCh = canManage && (ch.minRole !== "owner" || isOwner);
          const muted = mutedChannelIds.has(ch.id);
          return (
            <div
              key={ch.id}
              onClick={() => (locked ? onRequestUnlock(ch) : onSelect(ch.id))}
              className={`group flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm transition-colors ${
                selected
                  ? "bg-[#313338] font-medium text-[#f2f3f5]"
                  : hasUnread
                    ? "font-semibold text-[#f2f3f5] hover:bg-[#232428]"
                    : "text-[#80848e] hover:bg-[#232428] hover:text-[#dbdee1]"
              }`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                {locked ? (
                  <Lock className="h-3.5 w-3.5 shrink-0 text-[#f0b232]" />
                ) : (
                  <Hash className="h-4 w-4 shrink-0 text-[#80848e]" />
                )}
                <span className="truncate">{ch.name}</span>
                {ch.minRole && ch.minRole !== "everyone" && (
                  <Shield className="h-3 w-3 shrink-0 text-kordon-red" />
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {showBadges && (
                  <>
                    <UnreadBadge count={unread?.mentions ?? 0} variant="mention" />
                    <UnreadBadge
                      count={Math.max(0, (unread?.total ?? 0) - (unread?.mentions ?? 0))}
                      variant="muted"
                    />
                  </>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleMute(ch.id);
                  }}
                  className={`rounded p-0.5 hover:text-[#f2f3f5] ${
                    muted ? "text-[#80848e]" : "hidden text-[#80848e] group-hover:block"
                  }`}
                  aria-label={
                    muted
                      ? t("voice.sidebar.unmuteChannelAria", { channel: ch.name })
                      : t("voice.sidebar.muteChannelAria", { channel: ch.name })
                  }
                  aria-pressed={muted}
                >
                  {muted ? <BellOff className="h-3 w-3" /> : <Bell className="h-3 w-3" />}
                </button>
                {canEditCh && (
                  <button type="button" onClick={(e) => { e.stopPropagation(); onRename(ch); }} className="hidden rounded p-0.5 text-[#80848e] hover:text-[#f2f3f5] group-hover:block" aria-label={t("voice.sidebar.channelSettingsAria")}>
                    <Pencil className="h-3 w-3" />
                  </button>
                )}
                {canEditCh && channels.length > 1 && (
                  <button type="button" onClick={(e) => { e.stopPropagation(); onDelete(ch.id); }} className="hidden rounded p-0.5 text-[#80848e] hover:text-kordon-red group-hover:block" aria-label={t("voice.sidebar.deleteChannelAria", { channel: ch.name })}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
