import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  AudioWaveform, Check, ChevronRight, Copy, HeadphoneOff, Headphones,
  Lock, LogOut, Mic, MicOff, MonitorOff, MonitorUp, Pencil, PhoneOff, Plus,
  Settings, Shield, Signal, SlidersHorizontal, Trash2, Video, VideoOff, Volume2,
} from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n } from "../i18n";
import { formatShareableInvite } from "../lib/inviteCode";
import type {
  AppSettings, ChannelAccessLevel, ChannelInfo, PeerState, PresenceStatus, RejoinRequest, RoomSnapshot, UserProfile,
} from "../types/protocol";
import type { SignalingStatus } from "../lib/signalingClient";
import type { UnreadCount } from "../hooks/useUnreadTracker";
import { ChannelMemberItem, VOICE_MEMBER_DRAG_TYPE } from "./ChannelMemberItem";
import { PRESENCE_META, UserAvatar } from "./UserAvatar";
import { RejoinRequestsPopover } from "./RejoinRequestsPopover";
import { StatusPickerPopover } from "./StatusPickerPopover";
import { CreateChannelDialog, RenameChannelDialog } from "./ChannelDialogs";
import { ServerIconModal } from "./ServerIconModal";
import { ServerSettingsModal } from "./ServerSettingsModal";
import { VoiceTimerBadge } from "./VoiceTimerBadge";
import { VoiceMusicSidebarItem } from "./VoiceMusicSidebarItem";
import type { VoiceMusicController } from "../hooks/useVoiceMusic";
import { TextChannelList } from "./TextChannelList";
import { DmList } from "./DmList";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const SERVER_MENU_ITEM_CLASS =
  "flex h-9 w-full items-center justify-between gap-2 rounded-md px-2.5 text-sm transition-colors";
const SERVER_MENU_ACTION_CLASS =
  `${SERVER_MENU_ITEM_CLASS} text-[#f2f3f5] hover:bg-kordon-red`;

interface ChannelSidebarProps {
  room: RoomSnapshot;
  activeServerUrl: string;
  width?: number;
  you: PeerState | null;
  profile: UserProfile;
  status: SignalingStatus;
  pingMs: number | null;
  voicePingMs: number | null;
  activeView: { kind: "text" | "voice"; channelId: string };
  speakingIds: Record<string, boolean>;
  settings: AppSettings;
  peerVolumes: Record<string, number>;
  localStreaming: boolean;
  localCameraOn: boolean;
  activeCameraPeerIds: string[];
  unreadByChannel: Record<string, UnreadCount>;
  mutedChannelIds: Set<string>;
  rejoinRequests: RejoinRequest[];
  onRespondRejoinRequest: (targetClientId: string, approve: boolean) => void;
  onSelectTextChannel: (channelId: string) => void;
  onSelectVoiceChannel: (channelId: string) => void;
  onLeaveVoice: () => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onToggleNoiseSuppression: () => void;
  onToggleCamera: () => void;
  onOpenShareModal: () => void;
  onStopStream: () => void;
  onOpenSettings: () => void;
  onChangePresenceStatus: (status: PresenceStatus) => void;
  onCreateChannel: (name: string, kind: "text" | "voice", minRole?: ChannelAccessLevel, pin?: string | null) => void;
  onUpdateChannel: (channelId: string, name: string, minRole?: ChannelAccessLevel, pin?: string | null) => void;
  onDeleteChannel: (channelId: string) => void;
  onUpdateRoomName: (name: string) => void;
  onUpdateRoomIcon: (iconUrl: string | null) => void;
  onUpdateRoomPin: (pin: string | null) => void;
  onSetMemberRole: (targetClientId: string, role: "admin" | "member") => void;
  onTransferOwnership: (targetClientId: string) => void;
  onRequestChannelUnlock: (channel: ChannelInfo) => void;
  onMovePeer: (targetPeerId: string, targetChannelId: string) => void;
  onRotateInvite: () => void;
  onLeaveServer: (roomId: string) => void;
  onKickPeer: (targetPeerId: string) => void;
  onDisconnectVoice: (targetPeerId: string) => void;
  onChangePeerVolume: (peerId: string, volumePct: number) => void;
  onToggleChannelMute: (channelId: string) => void;
  dmModeActive?: boolean; openDmIds: string[]; onOpenDm: (targetClientId: string) => void; onSelectDm: (dmChannelId: string) => void;
  musicController?: VoiceMusicController; onOpenMusicPanel?: (channelId: string) => void;
  onError: (msg: string) => void;
}

export function ChannelSidebar({
  room, activeServerUrl, width, you, profile, status, pingMs, voicePingMs, activeView, speakingIds,
  settings, peerVolumes, localStreaming, localCameraOn, activeCameraPeerIds, unreadByChannel, mutedChannelIds, rejoinRequests, onRespondRejoinRequest, onSelectTextChannel,
  onSelectVoiceChannel, onLeaveVoice, onToggleMute, onToggleDeafen,
  onToggleNoiseSuppression, onToggleCamera, onOpenShareModal, onStopStream, onOpenSettings,
  onChangePresenceStatus, onCreateChannel, onUpdateChannel, onDeleteChannel,
  onUpdateRoomName, onUpdateRoomIcon, onUpdateRoomPin, onSetMemberRole, onTransferOwnership, onRequestChannelUnlock, onMovePeer,
  onRotateInvite, onLeaveServer, onKickPeer, onDisconnectVoice, onChangePeerVolume,
  onToggleChannelMute, dmModeActive = false, openDmIds, onOpenDm, onSelectDm, musicController, onOpenMusicPanel, onError,
}: ChannelSidebarProps) {
  const { t } = useI18n();
  const [serverMenuOpen, setServerMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [createKind, setCreateKind] = useState<"text" | "voice" | null>(null);
  const [renameTarget, setRenameTarget] = useState<ChannelInfo | null>(null);
  const [iconModalOpen, setIconModalOpen] = useState(false);
  const [serverSettingsOpen, setServerSettingsOpen] = useState(false);
  const draggedMember = useRef<{ peerId: string; roomId: string; from: string } | null>(null);
  const [dragOverChannelId, setDragOverChannelId] = useState<string | null>(null);
  const isOwner = Boolean(you && you.clientId === room.ownerId);
  const canManage = isOwner || you?.role === "admin";
  const canMove = (member: PeerState) =>
    canManage && (isOwner || member.clientId === profile.clientId || (!member.isOwner && member.role !== "admin"));
  const stopMemberDrag = () => {
    draggedMember.current = null;
    setDragOverChannelId(null);
  };
  const textChannels = room.channels.filter((c) => c.kind === "text").sort((a, b) => a.order - b.order);
  const voiceChannels = room.channels.filter((c) => c.kind === "voice").sort((a, b) => a.order - b.order);

  const activeVoiceChannel: ChannelInfo | null = you?.channelId
    ? voiceChannels.find((c) => c.id === you.channelId) ?? null
    : null;
  const activePing = voicePingMs ?? pingMs;
  const connTone =
    status !== "connected"
      ? { color: "text-[#f0b232]", label: t("voice.sidebar.reconnecting") }
      : activePing === null || activePing < 130
        ? { color: "text-kordon-green", label: t("voice.sidebar.voiceConnected") }
        : activePing < 250
          ? { color: "text-[#f0b232]", label: t("voice.sidebar.voiceConnected") }
          : { color: "text-kordon-red", label: t("voice.sidebar.highLatency") };

  const copyInvite = async () => {
    try {
      const shareText = formatShareableInvite(activeServerUrl, APP_CONFIG.server.defaultUrl, room.inviteCode);
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      toast.success(t("voice.sidebar.inviteCopied"));
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onError(t("voice.sidebar.copyInviteError"));
    }
  };

  return (
    <aside
      style={{ width: width ?? 256 }}
      className="flex h-full shrink-0 flex-col border-r border-[#282934] bg-[#121217]"
    >
      {dmModeActive ? (
        <>
          <div className="flex h-12 shrink-0 items-center border-b border-[#282934] px-4">
            <span className="truncate font-semibold text-[#f2f3f5]">{t("voice.dm.directMessages")}</span>
          </div>
          <div className="flex-1 overflow-y-auto px-2 py-3">
            <DmList room={room} myClientId={profile.clientId} openDmIds={openDmIds} activeView={activeView} unreadByChannel={unreadByChannel} showBadges={settings.showUnreadBadges !== false} standalone onSelectDm={onSelectDm} onStartDm={onOpenDm} />
          </div>
        </>
      ) : (
        <>
      <Popover open={serverMenuOpen} onOpenChange={setServerMenuOpen}>
        <PopoverTrigger asChild>
          <button type="button" className="flex h-12 w-full shrink-0 items-center justify-between border-b border-[#282934] px-4 text-left transition-colors hover:bg-[#1e1f28]">
            <span className="truncate font-semibold text-[#f2f3f5]">{room.name}</span>
            <ChevronRight className={`h-4 w-4 shrink-0 text-[#b5bac1] transition-transform duration-150 ${serverMenuOpen ? "rotate-90" : ""}`} />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-56 p-1.5">
          <button type="button" onClick={() => void copyInvite()} className={SERVER_MENU_ACTION_CLASS}>
            <span aria-live="polite" className="truncate">{copied ? t("voice.sidebar.inviteCopied") : t("voice.sidebar.copyInvite")}</span>
            {copied ? <Check className="h-3.5 w-3.5 shrink-0" /> : <Copy className="h-3.5 w-3.5 shrink-0" />}
          </button>
          {canManage && (
            <>
              <button type="button" onClick={() => setCreateKind("text")} className={SERVER_MENU_ACTION_CLASS}>
                <span>{t("voice.sidebar.addTextChannel")}</span><Plus className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={() => setCreateKind("voice")} className={SERVER_MENU_ACTION_CLASS}>
                <span>{t("voice.sidebar.addVoiceChannel")}</span><Plus className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {isOwner && (
            <button type="button" onClick={() => setServerSettingsOpen(true)} className={SERVER_MENU_ACTION_CLASS}>
              <span>{t("voice.sidebar.serverSettings")}</span><Settings className="h-3.5 w-3.5" />
            </button>
          )}

          <div className="my-1 h-px bg-[#2c2e33]" />
          <button
            type="button"
            onClick={() => {
              setServerMenuOpen(false);
              onLeaveServer(room.roomId);
            }}
            className={`${SERVER_MENU_ITEM_CLASS} text-kordon-red hover:bg-kordon-red hover:text-white`}
          >
            <span>{t("voice.sidebar.leaveServer")}</span>
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </PopoverContent>
      </Popover>

      <RejoinRequestsPopover
        requests={rejoinRequests}
        canManage={canManage}
        onRespond={onRespondRejoinRequest}
      />

      <div className="flex-1 overflow-y-auto px-2 py-3">
        <TextChannelList
          channels={textChannels}
          activeView={activeView}
          unreadByChannel={unreadByChannel}
          canManage={canManage}
          isOwner={isOwner}
          showBadges={settings.showUnreadBadges !== false}
          mutedChannelIds={mutedChannelIds}
          onCreate={() => setCreateKind("text")}
          onSelect={onSelectTextChannel}
          onRequestUnlock={onRequestChannelUnlock}
          onRename={setRenameTarget}
          onDelete={onDeleteChannel}
          onToggleMute={onToggleChannelMute}
        />

        <div>
          <div className="mb-1 flex items-center justify-between px-2 text-[11px] font-semibold uppercase tracking-wider text-[#80848e]">
            <span>{t("voice.sidebar.voiceChannels")}</span>
            {canManage && (
              <button type="button" onClick={() => setCreateKind("voice")} className="hover:text-[#f2f3f5]" aria-label={t("voice.sidebar.addVoiceChannel")}>
                <Plus className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-col gap-0.5">
            {voiceChannels.map((ch) => {
              const members = room.peers.filter((p) => p.channelId === ch.id);
              const selected = activeView.kind === "voice" && activeView.channelId === ch.id;
              const joined = you?.channelId === ch.id;
              const locked = Boolean(ch.hasPin && !ch.unlocked);
              const canEditCh = canManage && (ch.minRole !== "owner" || isOwner);
              const isDropTarget = dragOverChannelId === ch.id;
              return (
                <div key={ch.id} className="flex flex-col">
                  <div
                    onDragOver={(e) => {
                      const source = draggedMember.current;
                      if (!canManage || source?.roomId !== room.roomId || source.from === ch.id ||
                          !e.dataTransfer.types.includes(VOICE_MEMBER_DRAG_TYPE)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      setDragOverChannelId(ch.id);
                    }}
                    onDragLeave={(e) => {
                      if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
                      setDragOverChannelId((current) => current === ch.id ? null : current);
                    }}
                    onDrop={(e) => {
                      const source = draggedMember.current;
                      if (source?.roomId !== room.roomId || !e.dataTransfer.types.includes(VOICE_MEMBER_DRAG_TYPE)) return;
                      e.preventDefault();
                      stopMemberDrag();
                      if (source.from === ch.id || e.dataTransfer.getData(VOICE_MEMBER_DRAG_TYPE) !== source.peerId) return;
                      const member = room.peers.find((peer) => peer.clientId === source.peerId);
                      if (member?.channelId === source.from && canMove(member)) onMovePeer(member.clientId, ch.id);
                    }}
                    onClick={() => (locked ? onRequestChannelUnlock(ch) : onSelectVoiceChannel(ch.id))}
                    className={`group flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm transition-colors ${
                      isDropTarget
                        ? "bg-kordon-red/25 ring-1 ring-kordon-red text-white"
                        : selected || joined
                          ? "bg-[#313338] font-medium text-[#f2f3f5]"
                          : "text-[#80848e] hover:bg-[#232428] hover:text-[#dbdee1]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {locked ? (
                        <Lock className="h-3.5 w-3.5 shrink-0 text-[#f0b232]" />
                      ) : (
                        <Volume2 className="h-4 w-4 shrink-0 text-[#80848e]" />
                      )}
                      <span className="truncate">{ch.name}</span>
                      {ch.minRole && ch.minRole !== "everyone" && (
                        <Shield className="h-3 w-3 shrink-0 text-kordon-red" />
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <VoiceTimerBadge startedAt={ch.voiceStartedAt} />
                      {canEditCh && (
                        <button type="button" onClick={(e) => { e.stopPropagation(); setRenameTarget(ch); }} className="hidden rounded p-0.5 text-[#80848e] hover:text-[#f2f3f5] group-hover:block" aria-label={t("voice.sidebar.channelSettingsAria")}>
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                      {canEditCh && voiceChannels.length > 1 && (
                        <button type="button" onClick={(e) => { e.stopPropagation(); onDeleteChannel(ch.id); }} className="hidden rounded p-0.5 text-[#80848e] hover:text-kordon-red group-hover:block" aria-label={t("voice.sidebar.deleteChannelAria", { channel: ch.name })}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {(members.length > 0 || room.voiceMusic?.[ch.id]?.current) && (
                    <div className="mt-0.5 mb-1 flex flex-col gap-0.5 pl-4">
                      {members.map((member) => (
                        <ChannelMemberItem
                          key={member.clientId}
                          member={member}
                          isSelf={member.clientId === profile.clientId}
                          isOwner={canManage && (isOwner || (!member.isOwner && member.role !== "admin"))}
                          canDrag={canMove(member) && voiceChannels.length > 1}
                          cameraOn={member.clientId === profile.clientId ? localCameraOn : activeCameraPeerIds.includes(member.clientId)}
                          voiceChannelName={ch.name}
                          speaking={Boolean(speakingIds[member.clientId])}
                          volumePct={peerVolumes[member.clientId] ?? APP_CONFIG.audio.defaultPeerVolumePct}
                          onChangeVolume={onChangePeerVolume} onKickPeer={onKickPeer} onDisconnectVoice={onDisconnectVoice} onSendDirectMessage={onOpenDm} onEditProfile={onOpenSettings}
                          onDragStart={(peerId) => { draggedMember.current = { peerId, roomId: room.roomId, from: ch.id }; }}
                          onDragEnd={stopMemberDrag}
                        />
                      ))}
                      {room.voiceMusic?.[ch.id]?.current && onOpenMusicPanel && (
                        <VoiceMusicSidebarItem music={room.voiceMusic[ch.id]} isInChannel={joined} deafened={Boolean(you?.deafened)} controller={musicController} onOpenPanel={() => onOpenMusicPanel(ch.id)} />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
        </>
      )}

      {activeVoiceChannel && (
        <div className="border-t border-[#2c2e33] bg-[#151619] px-3 py-2">
          <div className="mb-2 flex items-center justify-between">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => onSelectVoiceChannel(activeVoiceChannel.id)}
                  className="flex min-w-0 items-center gap-1.5 text-left"
                >
                  <Signal className={`h-4 w-4 shrink-0 ${connTone.color}`} />
                  <div className="min-w-0">
                    <div className={`text-xs font-semibold ${connTone.color}`}>
                      {connTone.label}
                    </div>
                    <div className="truncate text-[11px] text-[#80848e]">
                      {activeVoiceChannel.name}
                    </div>
                  </div>
                </button>
              </TooltipTrigger>
              <TooltipContent>
                {voicePingMs !== null
                  ? pingMs !== null
                    ? t("voice.sidebar.voicePingWithServer", { voiceMs: voicePingMs, serverMs: pingMs })
                    : t("voice.sidebar.voicePing", { voiceMs: voicePingMs })
                  : pingMs !== null
                    ? t("voice.sidebar.serverPing", { serverMs: pingMs })
                    : t(`common.status.${status}`)}
              </TooltipContent>
            </Tooltip>

            <div className="flex items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onToggleNoiseSuppression}
                    className={`rounded-md p-1.5 transition-colors ${
                      settings.noiseSuppression
                        ? "text-kordon-green hover:bg-kordon-green/15"
                        : "text-[#80848e] hover:bg-[#232428] hover:text-[#f2f3f5]"
                    }`}
                    aria-label={t("voice.sidebar.noiseSuppressionAria")}
                  >
                    <AudioWaveform className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {t("voice.sidebar.noiseSuppressionStatus", {
                    state: settings.noiseSuppression ? t("voice.sidebar.stateOn") : t("voice.sidebar.stateOff"),
                  })}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onLeaveVoice}
                    className="rounded-md p-1.5 text-[#b5bac1] hover:bg-kordon-red/15 hover:text-kordon-red"
                    aria-label={t("voice.stage.leaveVoice")}
                  >
                    <PhoneOff className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>{t("voice.stage.leaveVoice")}</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            {localStreaming ? (
              <>
                <button type="button" onClick={onOpenShareModal} className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-[#2b2d31] px-2 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-kordon-red">
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                  {t("voice.sidebar.streamSettings")}
                </button>
                <div className="flex gap-1.5">
                  <button type="button" onClick={onStopStream} title={t("voice.stage.stopStream")} className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-kordon-red/25 px-2 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-kordon-red">
                    <MonitorOff className="h-3.5 w-3.5 shrink-0" />
                    {t("voice.stage.stopStream")}
                  </button>
                  <button type="button" onClick={onToggleCamera} title={localCameraOn ? t("voice.sidebar.cameraOff") : t("voice.sidebar.camera")} className={`flex h-8 w-9 shrink-0 items-center justify-center rounded-md transition-colors ${localCameraOn ? "bg-kordon-green text-[#111214]" : "bg-[#2b2d31] text-[#f2f3f5] hover:bg-[#313338]"}`} aria-label={t("voice.stage.cameraAria")}>
                    {localCameraOn ? <Video className="h-3.5 w-3.5" /> : <VideoOff className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </>
            ) : (
              <div className="flex gap-1.5">
                <button type="button" onClick={onOpenShareModal} className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-[#2b2d31] px-2 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-[#313338]">
                  <MonitorUp className="h-3.5 w-3.5 shrink-0" />
                  {t("voice.stage.shareScreen")}
                </button>
                <button type="button" onClick={onToggleCamera} title={localCameraOn ? t("voice.sidebar.cameraOff") : t("voice.sidebar.camera")} className={`flex h-8 w-9 shrink-0 items-center justify-center rounded-md transition-colors ${localCameraOn ? "bg-kordon-green text-[#111214]" : "bg-[#2b2d31] text-[#f2f3f5] hover:bg-[#313338]"}`} aria-label={t("voice.stage.cameraAria")}>
                  {localCameraOn ? <Video className="h-3.5 w-3.5" /> : <VideoOff className="h-3.5 w-3.5" />}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex h-[52px] shrink-0 items-center justify-between border-t border-[#2c2e33] bg-[#131417] px-2.5">
        <StatusPickerPopover
          currentStatus={profile.presenceStatus ?? "online"}
          onSelectStatus={onChangePresenceStatus}
        >
          <button
            type="button"
            className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md py-1 pr-2 pl-0.5 text-left transition-colors hover:bg-[#232428]"
          >
            <UserAvatar
              nickname={profile.nickname}
              avatarColor={profile.avatarColor}
              avatarUrl={profile.avatarUrl}
              size="sm"
              speaking={Boolean(speakingIds[profile.clientId])}
              ringOffsetClass="ring-offset-[#131417]"
              presenceStatus={profile.presenceStatus ?? "online"}
              showStatus
              disconnected={status !== "connected"}
            />
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-[#f2f3f5]">
                {profile.nickname}
              </div>
              <div
                className={`truncate text-[11px] ${
                  activePing !== null && activePing >= 250
                    ? "font-medium text-kordon-red"
                    : activePing !== null && activePing >= 130
                      ? "font-medium text-[#f0b232]"
                      : "text-[#80848e]"
                }`}
              >
                {activePing !== null
                  ? `${activePing} ms`
                  : t(PRESENCE_META[profile.presenceStatus ?? "online"].labelKey)}
              </div>
            </div>
          </button>
        </StatusPickerPopover>

        <div className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={t("voice.sidebar.toggleMicTooltip")}
                className={`rounded-md p-1.5 transition-colors ${
                  you?.muted
                    ? "bg-kordon-red/15 text-kordon-red"
                    : "text-[#b5bac1] hover:bg-[#232428] hover:text-[#f2f3f5]"
                }`}
              >
                {you?.muted ? (
                  <MicOff className="h-4 w-4" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent>{t("voice.sidebar.toggleMicTooltip")}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onToggleDeafen}
                aria-label={t("voice.sidebar.deafenTooltip")}
                className={`rounded-md p-1.5 transition-colors ${
                  you?.deafened
                    ? "bg-kordon-red/15 text-kordon-red"
                    : "text-[#b5bac1] hover:bg-[#232428] hover:text-[#f2f3f5]"
                }`}
              >
                {you?.deafened ? (
                  <HeadphoneOff className="h-4 w-4" />
                ) : (
                  <Headphones className="h-4 w-4" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent>{t("voice.sidebar.deafenTooltip")}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" onClick={onOpenSettings} aria-label={t("voice.sidebar.userSettingsTooltip")} className="rounded-md p-1.5 text-[#b5bac1] transition-colors hover:bg-[#232428] hover:text-[#f2f3f5]">
                <Settings className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t("voice.sidebar.userSettingsTooltip")}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <CreateChannelDialog kind={createKind} isOwner={isOwner} onClose={() => setCreateKind(null)} onCreate={onCreateChannel} />
      <RenameChannelDialog channel={renameTarget} isOwner={isOwner} onClose={() => setRenameTarget(null)} onUpdate={onUpdateChannel} />
      <ServerIconModal open={iconModalOpen} roomName={room.name} currentIconUrl={room.iconUrl} onClose={() => setIconModalOpen(false)} onSaveIcon={onUpdateRoomIcon} onError={onError} />
      <ServerSettingsModal open={serverSettingsOpen} room={room} activeServerUrl={activeServerUrl} you={you} onClose={() => setServerSettingsOpen(false)} onUpdateName={onUpdateRoomName} onOpenIconModal={() => setIconModalOpen(true)} onUpdatePin={onUpdateRoomPin} onRotateInvite={onRotateInvite} onSetMemberRole={onSetMemberRole} onTransferOwnership={onTransferOwnership} />
    </aside>
  );
}
