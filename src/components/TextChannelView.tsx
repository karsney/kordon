import { Hash, Users } from "lucide-react";
import { useI18n } from "../i18n";
import type { ChannelInfo, ChatAttachment, ChatMessage, ChatReplyRef, PeerState, PresenceStatus, RoomMember } from "../types/protocol";
import { UserAvatar } from "./UserAvatar";
import { ChatPane } from "./chat/ChatPane";

export interface DmHeaderPeer {
  nickname: string;
  avatarColor?: string;
  avatarUrl?: string;
  presenceStatus: PresenceStatus;
  online: boolean;
}

interface TextChannelViewProps {
  roomId: string;
  serverUrl: string;
  channel: ChannelInfo;
  dmPeer?: DmHeaderPeer | null;
  messages: ChatMessage[];
  peers: PeerState[];
  members?: RoomMember[];
  channels: ChannelInfo[];
  you: PeerState | null;
  youNickname: string;
  peerVolumes: Record<string, number>;
  typingNames: string[];
  showMembers: boolean;
  connected: boolean;
  onSendMessage: (text: string, imageDataUrl?: string, attachment?: ChatAttachment, replyTo?: ChatReplyRef) => void;
  onEditMessage: (messageId: string, text: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onReactMessage: (messageId: string, emoji: string) => void;
  onTyping: () => void;
  onToggleMembers: () => void;
  onChangePeerVolume: (peerId: string, pct: number) => void;
  onKickPeer: (peerId: string) => void;
  onDisconnectVoice?: (peerId: string) => void;
  onSendDirectMessage?: (peerId: string) => void;
  onOpenSettings: () => void;
  onOpenExternalUrl: (url: string) => void;
  onError: (msg: string) => void;
}

/** Main text channel: header plus the shared chat pane used by the voice side drawer too. */
export function TextChannelView({
  roomId, serverUrl, channel, dmPeer, messages, peers, members = [], channels, you,
  youNickname, peerVolumes, typingNames, showMembers, connected, onSendMessage,
  onEditMessage, onDeleteMessage, onReactMessage, onTyping, onToggleMembers, onChangePeerVolume,
  onKickPeer, onDisconnectVoice, onSendDirectMessage, onOpenSettings, onOpenExternalUrl, onError,
}: TextChannelViewProps) {
  const { t } = useI18n();
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[#1a1b22]">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#282934] px-4">
        <div className="flex min-w-0 items-center gap-2">
          {dmPeer ? (
            <>
              <UserAvatar nickname={dmPeer.nickname} avatarColor={dmPeer.avatarColor} avatarUrl={dmPeer.avatarUrl} size="xs" presenceStatus={dmPeer.online ? dmPeer.presenceStatus : "invisible"} showStatus />
              <span className="truncate font-semibold text-[#f2f3f5]">{dmPeer.nickname}</span>
              <span className="shrink-0 rounded bg-[#232428] px-2 py-0.5 text-[11px] font-medium text-[#b5bac1]">{t("voice.dm.directMessageBadge")}</span>
            </>
          ) : (
            <>
              <Hash className="h-5 w-5 shrink-0 text-[#80848e]" />
              <span className="truncate font-semibold text-[#f2f3f5]">{channel.name}</span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleMembers}
          className={`shrink-0 rounded-md p-1.5 transition-colors ${
            showMembers
              ? "bg-[#2b2d31] text-[#f2f3f5]"
              : "text-[#80848e] hover:bg-[#232428] hover:text-[#f2f3f5]"
          }`}
          aria-label={t("voice.sidebar.memberListAria")}
        >
          <Users className="h-5 w-5" />
        </button>
      </header>

      <ChatPane
        roomId={roomId}
        serverUrl={serverUrl}
        channel={channel}
        messages={messages}
        peers={peers}
        members={members}
        channels={channels}
        you={you}
        youNickname={youNickname}
        peerVolumes={peerVolumes}
        typingNames={typingNames}
        connected={connected}
        onSendMessage={onSendMessage}
        onEditMessage={onEditMessage}
        onDeleteMessage={onDeleteMessage}
        onReactMessage={onReactMessage}
        onTyping={onTyping}
        onChangePeerVolume={onChangePeerVolume}
        onKickPeer={onKickPeer}
        onDisconnectVoice={onDisconnectVoice}
        onSendDirectMessage={onSendDirectMessage}
        onOpenSettings={onOpenSettings}
        onOpenExternalUrl={onOpenExternalUrl}
        onError={onError}
      />
    </div>
  );
}
