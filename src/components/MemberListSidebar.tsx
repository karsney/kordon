import { Gamepad2, HeadphoneOff, MicOff, Users } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import type { ChannelInfo, PeerState, RoomMember } from "../types/protocol";
import { formatElapsedMinutes, formatGameActivityDetail } from "../hooks/useGameActivity";
import { useI18n } from "../i18n";
import { RoleBadgeIcon } from "./RoleBadgeIcon";
import { UserProfilePopover } from "./UserProfilePopover";
import { UserAvatar } from "./UserAvatar";

interface MemberListSidebarProps {
  peers: PeerState[];
  width?: number;
  members?: RoomMember[];
  channels: ChannelInfo[];
  you: PeerState | null;
  peerVolumes: Record<string, number>;
  onChangePeerVolume: (peerId: string, pct: number) => void;
  onKickPeer: (peerId: string) => void;
  onDisconnectVoice?: (peerId: string) => void;
  onSendDirectMessage?: (peerId: string) => void;
  onOpenSettings: () => void;
}

export function MemberListSidebar({
  peers,
  width,
  members = [],
  channels,
  you,
  peerVolumes,
  onChangePeerVolume,
  onKickPeer,
  onDisconnectVoice,
  onSendDirectMessage,
  onOpenSettings,
}: MemberListSidebarProps) {
  const { locale, t } = useI18n();
  const canModerate = Boolean(you && (you.isOwner || you.role === "admin"));
  const roleRank = (p: { isOwner: boolean; role?: string }) =>
    p.isOwner || p.role === "owner" ? 3 : p.role === "admin" ? 2 : 1;
  const sortPeers = <T extends { isOwner: boolean; role?: string; nickname: string }>(arr: T[]) =>
    [...arr].sort((a, b) =>
      roleRank(a) !== roleRank(b) ? roleRank(b) - roleRank(a) : a.nickname.localeCompare(b.nickname, locale)
    );

  const onlinePeers = sortPeers(
    peers.filter((p) => p.presenceStatus !== "invisible")
  );
  const onlineIds = new Set(onlinePeers.map((p) => p.clientId));
  const invisiblePeers = peers.filter(
    (p) => p.presenceStatus === "invisible"
  );

  const offlineMembers: PeerState[] = sortPeers([
    ...invisiblePeers.map((p) => ({ ...p, channelId: null, streaming: false })),
    ...members
      .filter((m) => !onlineIds.has(m.clientId) && !invisiblePeers.some((p) => p.clientId === m.clientId))
      .map((m) => ({
        clientId: m.clientId,
        nickname: m.nickname,
        avatarColor: m.avatarColor,
        avatarUrl: m.avatarUrl,
        channelId: null,
        muted: false,
        deafened: false,
        streaming: false,
        isOwner: m.isOwner,
        role: m.role,
        presenceStatus: "invisible" as const,
      })),
  ]);

  const channelNameOf = (cid: string | null) =>
    cid ? channels.find((c) => c.id === cid)?.name ?? null : null;

  const renderPeerRow = (peer: PeerState, offline: boolean) => {
    const isSelf = peer.clientId === you?.clientId;
    const voiceName = channelNameOf(peer.channelId);
    const vol = peerVolumes[peer.clientId] ?? APP_CONFIG.audio.defaultPeerVolumePct;
    const canKickMember = Boolean(you) && !isSelf && canModerate && roleRank(you!) > roleRank(peer);

    return (
      <UserProfilePopover
        key={peer.clientId}
        peer={peer}
        isSelf={isSelf}
        isOwner={canKickMember}
        voiceChannelName={offline ? null : voiceName}
        volumePct={vol}
        side="left"
        offline={offline}
        onChangeVolume={offline ? undefined : onChangePeerVolume}
        onKickPeer={canKickMember ? onKickPeer : undefined}
        onDisconnectVoice={offline ? undefined : onDisconnectVoice}
        onSendDirectMessage={isSelf ? undefined : onSendDirectMessage}
        onEditProfile={onOpenSettings}
      >
        <button
          type="button"
          className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors hover:bg-[#232428] ${
            offline ? "text-[#80848e] opacity-65 hover:opacity-100" : isSelf ? "text-[#f2f3f5]" : "text-[#dbdee1]"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <UserAvatar
              nickname={peer.nickname}
              avatarColor={peer.avatarColor}
              avatarUrl={peer.avatarUrl}
              size="sm"
              presenceStatus={offline ? "invisible" : (peer.presenceStatus ?? "online")}
              showStatus
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1">
                <span className="truncate text-[13px] font-medium">{peer.nickname}</span>
                {(peer.isOwner || peer.role === "owner") && <RoleBadgeIcon role="owner" />}
                {!peer.isOwner && peer.role === "admin" && <RoleBadgeIcon role="admin" />}
              </div>
              {!offline && peer.activity ? (
                <div className="flex items-center gap-1 truncate text-[11px] text-[#949ba4]">
                  <Gamepad2 className="h-3 w-3 shrink-0 text-kordon-green" />
                  <span className="truncate">
                    {peer.activity.detail
                      ? `${peer.activity.name} • ${formatGameActivityDetail(peer.activity.detail, t)}`
                      : `${peer.activity.name} • ${formatElapsedMinutes(peer.activity.startedAt, undefined, t)}`}
                  </span>
                </div>
              ) : (
                !offline && voiceName && (
                  <div className="truncate text-[11px] text-kordon-green">{voiceName}</div>
                )
              )}
            </div>
          </div>

          {!offline && (
            <div className="flex shrink-0 items-center gap-1 text-[#80848e]">
              {peer.streaming && (
                <span className="rounded bg-kordon-red px-1 py-0.5 text-[9px] font-bold text-white">
                  {t("voice.stage.liveBadge")}
                </span>
              )}
              {peer.muted && <MicOff className="h-3.5 w-3.5" />}
              {peer.deafened && <HeadphoneOff className="h-3.5 w-3.5" />}
            </div>
          )}
        </button>
      </UserProfilePopover>
    );
  };

  return (
    <aside
      style={{ width: width ?? 236 }}
      className="flex h-full shrink-0 flex-col border-l border-[#282934] bg-[#121217]"
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[#282934] px-3.5 text-xs font-bold uppercase tracking-wider text-[#80848e]">
        <Users className="h-4 w-4" />
        <span>{t("voice.sidebar.membersHeader", { count: onlinePeers.length + offlineMembers.length })}</span>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-2 py-2.5">
        <div>
          <div className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-[#80848e]">
            {t("voice.sidebar.onlineCount", { count: onlinePeers.length })}
          </div>
          <div className="space-y-0.5">
            {onlinePeers.map((p) => renderPeerRow(p, false))}
          </div>
        </div>

        {offlineMembers.length > 0 && (
          <div>
            <div className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-[#80848e]">
              {t("voice.sidebar.offlineCount", { count: offlineMembers.length })}
            </div>
            <div className="space-y-0.5">
              {offlineMembers.map((p) => renderPeerRow(p, true))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
