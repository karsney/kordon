import { useState, type ReactNode } from "react";
import { Ban, Gamepad2, HeadphoneOff, MessageSquare, MicOff, PhoneOff, Settings, Volume2, X } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n } from "../i18n";
import type { PeerState } from "../types/protocol";
import { formatElapsedMinutes, formatGameActivityDetail } from "../hooks/useGameActivity";
import { RoleBadgeIcon } from "./RoleBadgeIcon";
import { PRESENCE_META, UserAvatar } from "./UserAvatar";
import { Dialog, DialogContent } from "./ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Slider } from "./ui/slider";

interface UserProfilePopoverProps {
  peer: PeerState;
  isSelf: boolean;
  isOwner: boolean;
  offline?: boolean;
  /** Overrides the offline status line, e.g. "Eski üye" for authors who left. */
  statusLabel?: string;
  voiceChannelName?: string | null;
  volumePct: number;
  side?: "left" | "right" | "top" | "bottom";
  onChangeVolume?: (peerId: string, pct: number) => void;
  onKickPeer?: (peerId: string) => void;
  onDisconnectVoice?: (peerId: string) => void;
  onSendDirectMessage?: (peerId: string) => void;
  onEditProfile?: () => void;
  children: ReactNode;
}

export function UserProfilePopover({
  peer,
  isSelf,
  isOwner,
  offline = false,
  statusLabel,
  voiceChannelName,
  volumePct,
  side = "right",
  onChangeVolume,
  onKickPeer,
  onDisconnectVoice,
  onSendDirectMessage,
  onEditProfile,
  children,
}: UserProfilePopoverProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [avatarLightbox, setAvatarLightbox] = useState(false);
  const bannerColor = peer.avatarColor || APP_CONFIG.avatars.colors[0];
  const canDisconnectVoice =
    isOwner && !offline && !isSelf && Boolean(peer.channelId) && Boolean(onDisconnectVoice);
  const canKick = isOwner && !isSelf && Boolean(onKickPeer);
  const hasManagement = canDisconnectVoice || canKick;

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>{children}</PopoverTrigger>
        <PopoverContent
          side={side}
          collisionPadding={8}
          className="max-h-[calc(100vh-1rem)] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto p-0"
        >
          <div className="h-14 w-full" style={{ backgroundColor: bannerColor }} />

          <div className="px-3.5 pb-3.5">
            <div className="-mt-7 mb-2 flex items-end justify-between">
              <button
                type="button"
                disabled={!peer.avatarUrl}
                onClick={() => {
                  if (!peer.avatarUrl) return;
                  setOpen(false);
                  setAvatarLightbox(true);
                }}
                title={peer.avatarUrl ? t("voice.profile.zoomAvatarTitle") : undefined}
                className={`rounded-full border-4 border-[#18191c] shadow-md ${
                  peer.avatarUrl ? "cursor-zoom-in transition-transform hover:scale-105" : "cursor-default"
                }`}
              >
                <UserAvatar
                  nickname={peer.nickname}
                  avatarColor={bannerColor}
                  avatarUrl={peer.avatarUrl}
                  size="xl"
                  presenceStatus={offline ? "invisible" : (peer.presenceStatus ?? "online")}
                  showStatus
                />
              </button>

              {!offline && (
                <div className="flex items-center gap-1.5 text-[#80848e]">
                  {peer.streaming && (
                    <span className="rounded bg-kordon-red px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {t("voice.stage.liveBadge")}
                    </span>
                  )}
                  {peer.muted && <MicOff className="h-3.5 w-3.5 text-kordon-red" />}
                  {peer.deafened && (
                    <HeadphoneOff className="h-3.5 w-3.5 text-kordon-red" />
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <span className="truncate text-base font-bold text-[#f2f3f5]">
                {peer.nickname}
              </span>
              {(peer.isOwner || peer.role === "owner") && <RoleBadgeIcon role="owner" />}
              {!peer.isOwner && peer.role === "admin" && <RoleBadgeIcon role="admin" />}
            </div>

            {!offline && voiceChannelName && (
              <div className="mt-1 inline-flex items-center gap-1 rounded bg-kordon-green/15 px-2 py-0.5 text-[11px] font-medium text-kordon-green">
                <Volume2 className="h-3 w-3" />
                <span>{voiceChannelName}</span>
              </div>
            )}

            {!offline && peer.activity && (
              <div className="mt-2 flex items-center gap-2 rounded-md border border-[#2c2e33] bg-[#232428] px-2.5 py-2 text-xs">
                <Gamepad2 className="h-4 w-4 shrink-0 text-kordon-green" />
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[#f2f3f5]">
                    {peer.activity.name}
                  </div>
                  <div className="truncate text-[11px] text-[#949ba4]">
                    {peer.activity.detail
                      ? `${formatGameActivityDetail(peer.activity.detail, t)} • ${formatElapsedMinutes(peer.activity.startedAt, undefined, t)}`
                      : t("voice.profile.playingElapsed", {
                          elapsed: formatElapsedMinutes(peer.activity.startedAt, undefined, t),
                        })}
                  </div>
                </div>
              </div>
            )}

            <div className="mt-1.5 text-[11px] text-[#80848e]">
              {offline || (!isSelf && peer.presenceStatus === "invisible")
                ? (statusLabel ?? t("common.presence.offline"))
                : t(PRESENCE_META[peer.presenceStatus ?? "online"].labelKey)}
            </div>

            {(isSelf || (!offline && Boolean(onChangeVolume)) || (!isSelf && Boolean(onSendDirectMessage)) || hasManagement) && (
              <div className="mt-3 border-t border-[#2c2e33] pt-3">
                {isSelf ? (
                  onEditProfile && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onEditProfile();
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#2b2d31] py-1.5 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-kordon-red"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      {t("voice.profile.editProfile")}
                    </button>
                  )
                ) : (
                  <>
                    {!isSelf && onSendDirectMessage && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onSendDirectMessage(peer.clientId);
                        }}
                        className="mb-2.5 flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-[#2b2d31] px-2.5 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-kordon-red"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        {t("voice.profile.sendMessage")}
                      </button>
                    )}

                    {!offline && onChangeVolume && (
                      <div>
                        <div className="mb-1.5 flex items-center justify-between text-xs font-semibold">
                          <span className="text-[#b5bac1]">{t("voice.profile.userVolume")}</span>
                          <span className="text-[#f2f3f5]">
                            {t("settings.voice.percentValue", { value: volumePct })}
                          </span>
                        </div>
                        <Slider
                          min={APP_CONFIG.audio.minPeerVolumePct}
                          max={APP_CONFIG.audio.maxPeerVolumePct}
                          step={5}
                          value={[volumePct]}
                          onValueChange={([v]) => onChangeVolume(peer.clientId, v)}
                        />
                      </div>
                    )}

                    {hasManagement && (
                      <div className={`${!offline && onChangeVolume ? "mt-3" : ""} flex items-stretch gap-1.5`}>
                        {canDisconnectVoice && onDisconnectVoice && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              onDisconnectVoice(peer.clientId);
                            }}
                            className="flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-md bg-[#f0b232]/15 px-1.5 text-[11px] font-semibold text-[#f0b232] transition-colors hover:bg-[#f0b232] hover:text-[#111214]"
                          >
                            <PhoneOff className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{t("voice.profile.disconnectVoice")}</span>
                          </button>
                        )}
                        {canKick && onKickPeer && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              onKickPeer(peer.clientId);
                            }}
                            className="flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-md bg-kordon-red/15 px-1.5 text-[11px] font-semibold text-kordon-red transition-colors hover:bg-kordon-red hover:text-white"
                          >
                            <Ban className="w-3.5 h-3.5 shrink-0 stroke-[2]" />
                            <span className="truncate">{t("voice.profile.kickFromServer")}</span>
                          </button>
                        )}
                      </div>
                    )}

                  </>
                )}
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>

      <Dialog open={avatarLightbox} onOpenChange={setAvatarLightbox}>
        <DialogContent hideClose className="max-w-[300px] border-[#2c2e33] bg-[#18191c] p-3">
          {peer.avatarUrl && (
            <div className="flex flex-col items-center gap-2.5">
              <div className="flex w-full items-center justify-between px-1">
                <span className="truncate text-sm font-semibold text-[#f2f3f5]">
                  {peer.nickname}
                </span>
                <button
                  type="button"
                  onClick={() => setAvatarLightbox(false)}
                  className="rounded-md p-1 text-[#80848e] transition-colors hover:bg-[#232428] hover:text-[#f2f3f5]"
                  aria-label={t("common.actions.close")}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <img
                src={peer.avatarUrl}
                alt={peer.nickname}
                className="h-64 w-64 rounded-xl bg-[#0e0f12] object-cover"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
