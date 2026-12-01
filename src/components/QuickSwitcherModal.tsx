import { useEffect, useState } from "react";
import { Command } from "cmdk";
import { Cloud, Hash, Lock, Mic, MicOff, Search, Settings, Volume2 } from "lucide-react";
import { getCurrentLocale, useI18n } from "../i18n";
import type { ChannelInfo, SavedRoomRef } from "../types/protocol";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

interface QuickSwitcherModalProps {
  open: boolean;
  canOpen: boolean;
  savedRooms: SavedRoomRef[];
  activeRoomId: string | null;
  channels: ChannelInfo[];
  activeView: { kind: "text" | "voice"; channelId: string };
  isMuted: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectRoom: (room: SavedRoomRef) => void;
  onSelectTextChannel: (channelId: string) => void;
  onSelectVoiceChannel: (channelId: string) => void;
  onRequestChannelUnlock: (channel: ChannelInfo) => void;
  onOpenSettings: () => void;
  onToggleMute: () => void;
  onOpenServerGuide: () => void;
}

const ITEM_CLASS =
  "flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-sm text-[#dbdee1] outline-none select-none data-[selected=true]:bg-[#23242e] data-[selected=true]:text-[#f4f4f6]";
const GROUP_CLASS =
  "mb-1.5 last:mb-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-[#828694]";

/** Global Ctrl+K quick switcher for servers, channels, and common actions. */
export function QuickSwitcherModal({
  open, canOpen, savedRooms, activeRoomId, channels, activeView, isMuted,
  onOpenChange, onSelectRoom, onSelectTextChannel, onSelectVoiceChannel,
  onRequestChannelUnlock, onOpenSettings, onToggleMute, onOpenServerGuide,
}: QuickSwitcherModalProps) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const locale = getCurrentLocale();

  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return;
      if (open) { e.preventDefault(); e.stopPropagation(); onOpenChange(false); return; }
      if (!canOpen || document.querySelector('[role="dialog"]')) return;
      e.preventDefault(); e.stopPropagation(); onOpenChange(true);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, canOpen, onOpenChange]);

  const filterItem = (value: string, queryText: string, keywords?: string[]) => {
    const q = queryText.trim().toLocaleLowerCase(locale);
    if (!q) return 1;
    const target = (keywords?.length ? keywords : [value]).join(" ").toLocaleLowerCase(locale);
    if (target.includes(q)) return target.startsWith(q) ? 1 : 0.8;
    return q.split(/\s+/).every((part) => target.includes(part)) ? 0.6 : 0;
  };

  const runAndClose = (fn: () => void) => { onOpenChange(false); fn(); };

  const sortedChannels = [...channels].sort((a, b) => a.order - b.order);
  const quickActions = [
    { id: "action:settings", label: t("modals.quickSwitcher.actions.openSettings"), keywords: t("modals.quickSwitcher.keywords.settings"), icon: <Settings className="h-4 w-4 shrink-0 text-[#828694]" />, run: onOpenSettings },
    { id: "action:toggle-mic", label: isMuted ? t("modals.quickSwitcher.actions.unmuteMic") : t("modals.quickSwitcher.actions.muteMic"), keywords: t("modals.quickSwitcher.keywords.mic"), icon: isMuted ? <MicOff className="h-4 w-4 shrink-0 text-kordon-red" /> : <Mic className="h-4 w-4 shrink-0 text-[#828694]" />, run: onToggleMute },
    { id: "action:host-server", label: t("modals.quickSwitcher.actions.hostServer"), keywords: t("modals.quickSwitcher.keywords.hostServer"), icon: <Cloud className="h-4 w-4 shrink-0 text-[#828694]" />, run: onOpenServerGuide },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        className="w-[480px] max-w-[92vw] overflow-hidden border-[#282934] bg-[#141416] p-0 shadow-2xl"
      >
        <DialogTitle className="sr-only">{t("modals.quickSwitcher.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("modals.quickSwitcher.inputPlaceholder")}</DialogDescription>

        <Command label={t("modals.quickSwitcher.title")} filter={filterItem} loop vimBindings={false}>
          <div className="flex items-center gap-2.5 border-b border-white/[0.08] px-3.5 py-3">
            <Search className="h-4 w-4 shrink-0 text-[#828694]" />
            <Command.Input
              value={search}
              onValueChange={setSearch}
              placeholder={t("modals.quickSwitcher.inputPlaceholder")}
              autoFocus
              className="min-w-0 flex-1 bg-transparent text-sm text-[#f4f4f6] placeholder-[#828694] outline-none"
            />
            <span className="shrink-0 rounded border border-white/[0.08] bg-[#18181b] px-1.5 py-0.5 text-[10px] font-medium text-[#828694]">
              {t("modals.quickSwitcher.shortcutHint")}
            </span>
          </div>

          <Command.List className="h-[320px] overflow-y-auto p-2">
            <Command.Empty className="flex h-full items-center justify-center text-sm text-[#828694]">
              {t("modals.quickSwitcher.empty")}
            </Command.Empty>

            {savedRooms.length > 0 && (
              <Command.Group heading={t("modals.quickSwitcher.groups.servers")} className={GROUP_CLASS}>
                {savedRooms.map((room) => (
                  <Command.Item
                    key={room.roomId}
                    value={`server:${room.roomId}`}
                    keywords={[room.name]}
                    onSelect={() => runAndClose(() => onSelectRoom(room))}
                    className={ITEM_CLASS}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#23242e] text-[10px] font-bold text-[#f4f4f6]">
                        {room.iconUrl ? (
                          <img src={room.iconUrl} alt={room.name} className="h-full w-full object-cover" />
                        ) : (
                          room.name.slice(0, 2).toLocaleUpperCase(locale)
                        )}
                      </div>
                      <span className="truncate font-medium">{room.name}</span>
                    </div>
                    {room.roomId === activeRoomId && (
                      <span className="shrink-0 rounded bg-kordon-green/15 px-1.5 py-0.5 text-[10px] font-semibold text-kordon-green">
                        {t("modals.quickSwitcher.activeBadge")}
                      </span>
                    )}
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {sortedChannels.length > 0 && (
              <Command.Group heading={t("modals.quickSwitcher.groups.channels")} className={GROUP_CLASS}>
                {sortedChannels.map((ch) => {
                  const locked = Boolean(ch.hasPin && !ch.unlocked);
                  const kindLabel = ch.kind === "text"
                    ? t("modals.quickSwitcher.channelKinds.text")
                    : t("modals.quickSwitcher.channelKinds.voice");
                  return (
                    <Command.Item
                      key={ch.id}
                      value={`channel:${ch.id}`}
                      keywords={[ch.name, ch.kind === "text" ? `#${ch.name}` : ch.name, kindLabel]}
                      onSelect={() =>
                        runAndClose(() =>
                          locked ? onRequestChannelUnlock(ch)
                            : ch.kind === "text" ? onSelectTextChannel(ch.id) : onSelectVoiceChannel(ch.id)
                        )
                      }
                      className={ITEM_CLASS}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {locked ? <Lock className="h-4 w-4 shrink-0 text-[#f0b232]" />
                          : ch.kind === "text" ? <Hash className="h-4 w-4 shrink-0 text-[#828694]" />
                          : <Volume2 className="h-4 w-4 shrink-0 text-[#828694]" />}
                        <span className="truncate">{ch.name}</span>
                      </div>
                      <span className="shrink-0 text-[11px] text-[#828694]">
                        {activeView.channelId === ch.id ? t("modals.quickSwitcher.activeBadge") : kindLabel}
                      </span>
                    </Command.Item>
                  );
                })}
              </Command.Group>
            )}

            <Command.Group heading={t("modals.quickSwitcher.groups.actions")} className={GROUP_CLASS}>
              {quickActions.map((act) => (
                <Command.Item
                  key={act.id}
                  value={act.id}
                  keywords={[act.label, act.keywords]}
                  onSelect={() => runAndClose(act.run)}
                  className={ITEM_CLASS}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {act.icon}
                    <span className="truncate">{act.label}</span>
                  </div>
                </Command.Item>
              ))}
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
