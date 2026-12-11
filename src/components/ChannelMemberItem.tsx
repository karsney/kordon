import { HeadphoneOff, MicOff, Video } from "lucide-react";
import { useI18n } from "../i18n";
import type { PeerState } from "../types/protocol";
import { RoleBadgeIcon } from "./RoleBadgeIcon";
import { UserProfilePopover } from "./UserProfilePopover";
import { UserAvatar } from "./UserAvatar";

export const VOICE_MEMBER_DRAG_TYPE = "application/x-kordon-voice-member";

interface ChannelMemberItemProps {
  member: PeerState;
  isSelf: boolean;
  isOwner: boolean;
  canDrag?: boolean;
  cameraOn?: boolean;
  voiceChannelName: string;
  speaking: boolean;
  volumePct: number;
  onChangeVolume: (peerId: string, pct: number) => void;
  onKickPeer: (peerId: string) => void;
  onDisconnectVoice?: (peerId: string) => void;
  onSendDirectMessage?: (peerId: string) => void;
  onEditProfile: () => void;
  onDragStart?: (peerId: string) => void;
  onDragEnd?: () => void;
}

export function ChannelMemberItem({
  member,
  isSelf,
  isOwner,
  canDrag = false,
  cameraOn = false,
  voiceChannelName,
  speaking,
  volumePct,
  onChangeVolume,
  onKickPeer,
  onDisconnectVoice,
  onSendDirectMessage,
  onEditProfile,
  onDragStart,
  onDragEnd,
}: ChannelMemberItemProps) {
  const { t } = useI18n();
  return (
    <UserProfilePopover
      peer={member}
      isSelf={isSelf}
      isOwner={isOwner}
      voiceChannelName={voiceChannelName}
      volumePct={volumePct}
      side="right"
      onChangeVolume={onChangeVolume}
      onKickPeer={onKickPeer}
      onDisconnectVoice={onDisconnectVoice}
      onSendDirectMessage={onSendDirectMessage}
      onEditProfile={onEditProfile}
    >
      <button
        type="button"
        draggable={canDrag}
        onDragStart={(e) => {
          if (!canDrag) {
            e.preventDefault();
            return;
          }
          e.dataTransfer.setData(VOICE_MEMBER_DRAG_TYPE, member.clientId);
          e.dataTransfer.effectAllowed = "move";
          onDragStart?.(member.clientId);
        }}
        onDragEnd={onDragEnd}
        className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[13px] transition-colors hover:bg-[#23242e] ${
          isSelf ? "text-[#f4f4f6]" : "text-[#b2b5be] hover:text-[#f4f4f6]"
        } ${canDrag ? "cursor-grab select-none active:cursor-grabbing" : ""}`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <UserAvatar
            nickname={member.nickname}
            avatarColor={member.avatarColor}
            avatarUrl={member.avatarUrl}
            size="xs"
            speaking={speaking}
            className="pointer-events-none"
          />
          <span className="truncate">{member.nickname}</span>
          {(member.isOwner || member.role === "owner") && <RoleBadgeIcon role="owner" />}
          {!member.isOwner && member.role === "admin" && <RoleBadgeIcon role="admin" />}
        </div>

        <div className="flex shrink-0 items-center gap-1 text-[#828694]">
          {cameraOn && <Video className="h-3.5 w-3.5 shrink-0 text-kordon-green" />}
          {member.streaming && (
            <span className="rounded bg-kordon-red px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-white">
              {t("voice.stage.liveBadge")}
            </span>
          )}
          {member.muted && <MicOff className="h-3.5 w-3.5" />}
          {member.deafened && <HeadphoneOff className="h-3.5 w-3.5" />}
        </div>
      </button>
    </UserProfilePopover>
  );
}
