import { useRef, useState, type DragEvent } from "react";
import { BellOff, Cloud, LogOut, MessageSquare, Music, Plus, Settings } from "lucide-react";
import { useI18n } from "../i18n";
import type { SavedRoomRef, ServerNotificationPreference } from "../types/protocol";
import { parseInviteInput } from "../lib/inviteCode";
import { serverNotificationMode } from "../lib/notificationPolicy";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { UnreadBadge } from "./UnreadBadge";

interface ServerRailProps {
  rooms: SavedRoomRef[];
  activeRoomId: string | null;
  pendingRoomId?: string;
  mentionCounts?: Record<string, number>;
  showBadges?: boolean;
  dmModeActive?: boolean;
  dmUnreadCount?: number;
  onSelectDmHome?: () => void;
  musicHomeActive?: boolean;
  musicPlaying?: boolean;
  onSelectMusicHome?: () => void;
  serverNotifications?: Record<string, ServerNotificationPreference>;
  hasServerUrl: boolean;
  onSelectRoom: (room: SavedRoomRef) => void;
  onMoveRoom: (roomId: string, targetId: string, side: "before" | "after") => void;
  onSetServerNotifications: (roomId: string, preference: ServerNotificationPreference) => void;
  onCreateRoom: (name: string) => void;
  onJoinByCode: (inviteCode: string, pin?: string) => void;
  onOpenServerGuide: () => void;
  onOpenSettings?: () => void;
  onLeaveServer?: (roomId: string) => void;
}

const NOTIFICATION_MODES = [
  { value: "all", labelKey: "modals.addServer.notificationsAll" },
  { value: "mentions", labelKey: "modals.addServer.notificationsMentions" },
  { value: "off", labelKey: "modals.addServer.notificationsOff" },
] as const;

const SERVER_DRAG_TYPE = "application/x-kordon-server";

function setServerDragImage(event: DragEvent<HTMLButtonElement>) {
  const button = event.currentTarget;
  const { left, top } = button.getBoundingClientRect();
  const { backgroundColor, color } = getComputedStyle(button);
  const preview = button.cloneNode(true) as HTMLButtonElement;
  Object.assign(preview.style, {
    position: "fixed",
    top: "0",
    left: "0",
    zIndex: "-1",
    pointerEvents: "none",
    borderRadius: "16px",
    clipPath: "inset(0 round 16px)",
    boxShadow: "none",
    outline: "none",
    animation: "none",
    transition: "none",
    backgroundColor,
    color,
  });
  preview.setAttribute("aria-hidden", "true");
  preview.tabIndex = -1;
  // Keep the preview in the viewport until Chromium snapshots it.
  document.body.append(preview);
  event.dataTransfer.setDragImage(preview, Math.round(event.clientX - left), Math.round(event.clientY - top));
  requestAnimationFrame(() => preview.remove());
}

function dropSide(event: DragEvent<HTMLDivElement>) {
  const { top, height } = event.currentTarget.getBoundingClientRect();
  return event.clientY < top + height / 2 ? "before" : "after";
}

export function ServerRail({
  rooms,
  activeRoomId,
  pendingRoomId,
  mentionCounts = {},
  showBadges = true,
  dmModeActive = false,
  dmUnreadCount = 0,
  onSelectDmHome,
  musicHomeActive = false,
  musicPlaying = false,
  onSelectMusicHome,
  serverNotifications,
  hasServerUrl,
  onSelectRoom,
  onMoveRoom,
  onSetServerNotifications,
  onCreateRoom,
  onJoinByCode,
  onOpenServerGuide,
  onOpenSettings,
  onLeaveServer,
}: ServerRailProps) {
  const { locale, plural, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [addTab, setAddTab] = useState<"create" | "join">("create");
  const [menuRoomId, setMenuRoomId] = useState<string | null>(null);
  const [roomName, setRoomName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [pin, setPin] = useState("");
  const dragRoomId = useRef<string | null>(null);
  const [draggingRoomId, setDraggingRoomId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ roomId: string; side: "before" | "after" } | null>(null);
  const parsedInvite = parseInviteInput(inviteCode);

  const clearDrag = () => {
    dragRoomId.current = null;
    setDraggingRoomId(null);
    setDropTarget(null);
  };

  const initials = (name: string) => {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toLocaleUpperCase(locale);
    }
    return name.slice(0, 2).toLocaleUpperCase(locale) || "KR";
  };

  return (
    <nav
      className="flex h-full w-[72px] shrink-0 flex-col items-center gap-2 border-r border-[#23242e] bg-[#09090c] py-3"
      aria-label={t("modals.addServer.railAria")}
    >
      <div className="-mt-1 flex flex-1 flex-col items-center overflow-y-auto px-2">
        {(onSelectDmHome || onSelectMusicHome) && (
          <>
            {onSelectDmHome && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="relative flex w-full shrink-0 items-center justify-center py-1">
                    <span className={`absolute left-[-8px] w-1 rounded-r-full bg-white transition-all ${dmModeActive && !musicHomeActive ? "h-9" : "h-0"}`} />
                    <button type="button" onClick={onSelectDmHome} aria-current={dmModeActive && !musicHomeActive ? "true" : undefined} aria-label={t("voice.dm.directMessages")} className={`flex h-12 w-12 items-center justify-center transition-[background-color,border-radius,color] duration-150 ${dmModeActive && !musicHomeActive ? "rounded-[16px] bg-kordon-red text-white" : "rounded-[24px] bg-[#2b2d31] text-[#dbdee1] hover:rounded-[16px] hover:bg-kordon-red hover:text-white"}`}>
                      <MessageSquare className="h-5 w-5" />
                    </button>
                    {showBadges && dmUnreadCount > 0 && <div className="pointer-events-none absolute -top-1 -right-1 z-10"><UnreadBadge count={dmUnreadCount} decorative /></div>}
                  </div>
                </TooltipTrigger>
                <TooltipContent side="right">{t("voice.dm.directMessages")}</TooltipContent>
              </Tooltip>
            )}
            {onSelectMusicHome && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="relative flex w-full shrink-0 items-center justify-center py-1">
                    <span className={`absolute left-[-8px] w-1 rounded-r-full bg-white transition-all ${musicHomeActive ? "h-9" : "h-0"}`} />
                    <button type="button" onClick={onSelectMusicHome} aria-current={musicHomeActive ? "true" : undefined} aria-label={t("voice.music.botLabel")} className={`flex h-12 w-12 items-center justify-center transition-[background-color,border-radius,color] duration-150 ${musicHomeActive ? "rounded-[16px] bg-kordon-red text-white" : "rounded-[24px] bg-[#2b2d31] text-[#dbdee1] hover:rounded-[16px] hover:bg-kordon-red hover:text-white"} ${musicPlaying && !musicHomeActive ? "ring-2 ring-inset ring-white/40" : ""}`}>
                      <Music className="h-5 w-5 -translate-x-[0.5px]" />
                    </button>
                  </div>
                </TooltipTrigger>
                <TooltipContent side="right">{t("voice.music.botLabel")}</TooltipContent>
              </Tooltip>
            )}
            <div className="my-1 h-[2px] w-8 shrink-0 rounded-full bg-[#23242e]" />
          </>
        )}
        {rooms.map((room, index) => {
          const active = !dmModeActive && !musicHomeActive && room.roomId === activeRoomId;
          const pending = room.roomId === pendingRoomId && !active;
          const dragging = room.roomId === draggingRoomId;
          const mentionCount = mentionCounts[room.roomId] ?? 0;
          const mode = serverNotificationMode(serverNotifications?.[room.roomId]);
          const notificationsOff = mode === "off";
          const menuOpen = menuRoomId === room.roomId;
          return (
            <Tooltip key={room.roomId}>
              <TooltipTrigger asChild>
                <div
                  className="relative flex w-full shrink-0 items-center justify-center py-1"
                  onDragOver={(event) => {
                    if (!dragRoomId.current || !event.dataTransfer.types.includes(SERVER_DRAG_TYPE)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    const side = dropSide(event);
                    if (room.roomId === dragRoomId.current) {
                      setDropTarget(null);
                      return;
                    }
                    setDropTarget((current) => current?.roomId === room.roomId && current.side === side
                      ? current : { roomId: room.roomId, side });
                  }}
                  onDragLeave={(event) => {
                    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
                    setDropTarget((current) => current?.roomId === room.roomId ? null : current);
                  }}
                  onDrop={(event) => {
                    const source = event.dataTransfer.getData(SERVER_DRAG_TYPE);
                    if (!source || source !== dragRoomId.current) return;
                    event.preventDefault();
                    clearDrag();
                    onMoveRoom(source, room.roomId, dropSide(event));
                  }}
                >
                  {dropTarget?.roomId === room.roomId && (
                    <span aria-hidden="true" className={`pointer-events-none absolute inset-x-1 z-20 h-0.5 rounded bg-white ${dropTarget.side === "before" ? "top-0" : "bottom-0"}`} />
                  )}
                  <span
                    className={`absolute left-[-8px] w-1 rounded-r-full bg-white transition-all ${
                      active ? "h-9" : "h-0"
                    }`}
                  />
                  <Popover open={menuOpen} onOpenChange={(next) => {
                    setMenuRoomId((current) => next ? room.roomId : current === room.roomId ? null : current);
                  }}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        draggable={rooms.length > 1}
                        onDragStart={(event) => {
                          dragRoomId.current = room.roomId;
                          setMenuRoomId(null);
                          event.dataTransfer.setData(SERVER_DRAG_TYPE, room.roomId);
                          event.dataTransfer.effectAllowed = "move";
                          setServerDragImage(event);
                          setDraggingRoomId(room.roomId);
                        }}
                        onDragEnd={clearDrag}
                        onClick={(event) => {
                          event.preventDefault();
                          setMenuRoomId(null);
                          onSelectRoom(room);
                        }}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          setMenuRoomId(room.roomId);
                        }}
                        onKeyDown={(event) => {
                          if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
                            const up = event.key === "ArrowUp";
                            const adjacent = rooms[index + (up ? -1 : 1)];
                            event.preventDefault();
                            if (adjacent) {
                              const button = event.currentTarget;
                              onMoveRoom(room.roomId, adjacent.roomId, up ? "before" : "after");
                              requestAnimationFrame(() => button.focus());
                            }
                          }
                          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                            event.preventDefault();
                            setMenuRoomId(room.roomId);
                          }
                        }}
                        aria-current={active ? "true" : undefined}
                        aria-busy={pending || undefined}
                        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                        aria-label={`${room.name}${notificationsOff ? t("modals.addServer.mutedSuffix") : ""}${mentionCount > 0 ? plural(mentionCount, "modals.addServer.unreadMentionsSuffixOne", "modals.addServer.unreadMentionsSuffixOther") : ""}`}
                        className={`flex h-12 w-12 items-center justify-center overflow-hidden text-sm font-bold transition-[background-color,border-radius,color] duration-150 ${
                          dragging ? "opacity-0" : ""
                        } ${
                          active
                            ? "rounded-[16px] bg-kordon-red text-white"
                            : "rounded-[24px] bg-[#2b2d31] text-[#dbdee1] hover:rounded-[16px] hover:bg-kordon-red hover:text-white"
                        } ${pending && !dragging ? "ring-2 ring-inset ring-white/60 motion-safe:animate-pulse" : ""}`}
                      >
                        {room.iconUrl ? (
                          <img src={room.iconUrl} alt={room.name} draggable={false} className="h-full w-full object-cover" />
                        ) : (
                          initials(room.name)
                        )}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent side="right" aria-label={t("modals.addServer.notificationsMenuAria", { room: room.name })}>
                      <div className="px-2 py-1">
                        <label htmlFor={`server-notifications-${room.roomId}`} className="mb-1 block text-xs font-medium text-[#a5a8b0]">
                          {t("modals.addServer.notificationsTitle")}
                        </label>
                        <Select value={mode} onValueChange={(value) => {
                          const nextMode = NOTIFICATION_MODES.find((option) => option.value === value)?.value;
                          if (nextMode) onSetServerNotifications(room.roomId, { mode: nextMode });
                        }}>
                          <SelectTrigger id={`server-notifications-${room.roomId}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {NOTIFICATION_MODES.map(({ value, labelKey }) => (
                              <SelectItem key={value} value={value}>{t(labelKey)}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      {onLeaveServer && (
                        <>
                          <div className="my-1.5 h-px bg-[#2c2e33]" />
                          <button
                            type="button"
                            onClick={() => {
                              setMenuRoomId(null);
                              onLeaveServer(room.roomId);
                            }}
                            className="flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-xs font-medium text-kordon-red transition-colors hover:bg-kordon-red hover:text-white"
                          >
                            <span>{t("voice.sidebar.leaveServer")}</span>
                            <LogOut className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </PopoverContent>
                  </Popover>
                  {notificationsOff && (
                    <BellOff aria-hidden="true" className="pointer-events-none absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full bg-[#18191c] p-0.5 text-[#b5bac1]" />
                  )}
                  {showBadges && (
                    <div className="pointer-events-none absolute -top-1 -right-1 z-10">
                      <UnreadBadge count={mentionCount} decorative />
                    </div>
                  )}
                </div>
              </TooltipTrigger>
              {!menuOpen && !draggingRoomId && <TooltipContent side="right">
                {mentionCount > 0
                  ? plural(mentionCount, "modals.addServer.tooltipWithUnreadOne", "modals.addServer.tooltipWithUnreadOther", { room: room.name })
                  : room.name}
              </TooltipContent>}
            </Tooltip>
          );
        })}

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="mt-1 flex h-12 w-12 shrink-0 items-center justify-center rounded-[24px] bg-[#2b2d31] text-kordon-green transition-all duration-150 hover:rounded-[16px] hover:bg-kordon-green hover:text-white"
              aria-label={t("modals.addServer.addServer")}
            >
              <Plus className="h-5 w-5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">{t("modals.addServer.addServer")}</TooltipContent>
        </Tooltip>
      </div>

      {onOpenSettings && (
        <div className="mt-auto shrink-0 border-t border-[#23242e] pt-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onOpenSettings}
                aria-label={t("voice.sidebar.userSettingsTooltip")}
                className="flex h-12 w-12 items-center justify-center rounded-[24px] bg-[#18191c] text-[#b5bac1] transition-all duration-150 hover:rounded-[16px] hover:bg-[#2b2d31] hover:text-white"
              >
                <Settings className="h-5 w-5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{t("voice.sidebar.userSettingsTooltip")}</TooltipContent>
          </Tooltip>
        </div>
      )}

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setAddTab("create");
        }}
      >
        <DialogContent className="w-[min(92vw,520px)] max-w-[520px]">
          <DialogHeader>
            <DialogTitle>{t("modals.addServer.addServer")}</DialogTitle>
          </DialogHeader>

          <Tabs
            value={addTab}
            onValueChange={(value) => setAddTab(value as "create" | "join")}
            className="w-full"
          >
            <TabsList className="mb-4 grid w-full grid-cols-2">
              <TabsTrigger value="create">{t("common.actions.create")}</TabsTrigger>
              <TabsTrigger value="join">{t("common.welcome.joinWithInviteTitle")}</TabsTrigger>
            </TabsList>

            <TabsContent value="create">
              <div className="flex h-[284px] flex-col justify-between gap-3">
                {!hasServerUrl ? (
                  <div className="flex flex-col gap-3 text-xs text-[#b5bac1]">
                    <p className="leading-relaxed">
                      {t("modals.addServer.setupRequiredDesc")}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenServerGuide();
                      }}
                      className="h-10 rounded-md bg-kordon-red text-sm font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
                    >
                      {t("common.welcome.setupServerTitle")}
                    </button>
                  </div>
                ) : (
                  <>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!roomName.trim()) return;
                        onCreateRoom(roomName.trim());
                        setRoomName("");
                        setOpen(false);
                      }}
                      className="flex flex-col gap-4"
                    >
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                          {t("common.welcome.serverNameLabel")}
                        </label>
                        <input
                          type="text"
                          value={roomName}
                          onChange={(e) => setRoomName(e.target.value)}
                          placeholder={t("common.welcome.serverNamePlaceholder")}
                          maxLength={32}
                          autoFocus
                          required
                          className="h-10 w-full rounded-md border border-[#2c2e33] bg-[#18191c] px-3 text-sm text-[#f2f3f5] outline-none focus:border-kordon-red"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={!roomName.trim()}
                        className="h-10 rounded-md bg-kordon-red text-sm font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
                      >
                        {t("common.actions.create")}
                      </button>
                    </form>
                    <div className="border-t border-[#2c2e33] pt-3">
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onOpenServerGuide();
                        }}
                        className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-[#2c2e33] px-3 py-2 text-xs font-medium text-[#b5bac1] transition-colors hover:border-kordon-red/60 hover:text-white"
                      >
                        <Cloud className="h-3.5 w-3.5 text-kordon-red" />
                        {t("common.welcome.setupServerTitle")}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </TabsContent>

            <TabsContent value="join">
              <div className="flex h-[284px] flex-col justify-between gap-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!parsedInvite) return;
                    onJoinByCode(inviteCode, pin);
                    setInviteCode("");
                    setPin("");
                    setOpen(false);
                  }}
                  className="flex flex-col gap-3"
                >
                  <div>
                    <label htmlFor="server-rail-invite" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                      {t("common.welcome.inviteCodeLabel")}
                    </label>
                    <input
                      id="server-rail-invite"
                      type="text"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder={t("common.welcome.inviteLinkPlaceholder")}
                      spellCheck={false}
                      maxLength={180}
                      required
                      className="h-10 w-full rounded-md border border-[#2c2e33] bg-[#111214] px-3 text-xs text-[#f2f3f5] outline-none focus:border-kordon-red"
                    />
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[#80848e]">
                      {t("common.welcome.inviteHintFirstJoin")}
                    </p>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                      {t("common.welcome.serverPinLabel")}
                    </label>
                    <input
                      type="password"
                      value={pin}
                      onChange={(e) => setPin(e.target.value)}
                      placeholder={t("common.welcome.serverPinPlaceholder")}
                      maxLength={12}
                      className="h-9 w-full rounded-md border border-[#2c2e33] bg-[#18191c] px-3 text-xs tabular-nums text-[#f2f3f5] outline-none focus:border-kordon-red"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!parsedInvite}
                    className="h-10 rounded-md bg-kordon-green text-sm font-semibold text-[#111214] hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
                  >
                    {t("common.actions.join")}
                  </button>
                </form>

                <div className="border-t border-[#2c2e33] pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenServerGuide();
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-[#2c2e33] px-3 py-2 text-xs font-medium text-[#b5bac1] transition-colors hover:border-kordon-red/60 hover:text-white"
                  >
                    <Cloud className="h-3.5 w-3.5 text-kordon-red" />
                    {t("common.welcome.setupServerTitle")}
                  </button>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </nav>
  );
}
