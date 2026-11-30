import { useEffect, useMemo, useState } from "react";
import { Hash, Lock, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { ChannelInfo, ChatAttachment, ChatMessage, ChatReplyRef, PeerState, RoomMember } from "../types/protocol";
import { ChatPane } from "./chat/ChatPane";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

const isLockedChannel = (channel: ChannelInfo) => Boolean(channel.hasPin && !channel.unlocked);

interface VoiceSideChatProps {
  roomId: string;
  serverUrl: string;
  channel: ChannelInfo;
  channels: ChannelInfo[];
  messages: ChatMessage[];
  peers: PeerState[];
  members?: RoomMember[];
  you: PeerState | null;
  youNickname: string;
  peerVolumes: Record<string, number>;
  width: number;
  connected: boolean;
  typingNamesFor: (channelId: string) => string[];
  onSendMessage: (
    channelId: string,
    text: string,
    imageDataUrl?: string,
    attachment?: ChatAttachment,
    replyTo?: ChatReplyRef
  ) => void;
  onEditMessage: (messageId: string, text: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onReactMessage: (messageId: string, emoji: string) => void;
  onTyping: (channelId: string) => void;
  onChangePeerVolume: (peerId: string, pct: number) => void;
  onKickPeer: (peerId: string) => void;
  onDisconnectVoice?: (peerId: string) => void;
  onOpenSettings: () => void;
  onOpenExternalUrl: (url: string) => void;
  onError: (message: string) => void;
  /** Marks the drawer's displayed text channel as read while the window is focused. */
  onChannelRead?: (channelId: string) => void;
  onRequestChannelUnlock: (channel: ChannelInfo, onResolved?: (channelId: string) => void) => void;
  onClose: () => void;
}

/** Resizable voice-stage drawer that reuses the exact main-chat pane and actions. */
export function VoiceSideChat({
  roomId, serverUrl, channel, channels, messages, peers, members = [], you, youNickname,
  peerVolumes, width, connected, typingNamesFor, onSendMessage, onEditMessage, onDeleteMessage,
  onReactMessage, onTyping, onChangePeerVolume, onKickPeer, onDisconnectVoice, onOpenSettings, onOpenExternalUrl,
  onError, onChannelRead, onRequestChannelUnlock, onClose,
}: VoiceSideChatProps) {
  const { t } = useI18n();
  const textChannels = useMemo(
    () => channels.filter((c) => c.kind === "text").sort((a, b) => a.order - b.order),
    [channels]
  );
  const [selectedId, setSelectedId] = useState(channel.id);

  const selectedChannel = textChannels.find((c) => c.id === selectedId) ?? null;
  const fallbackChannel = textChannels.find((c) => !isLockedChannel(c)) ?? null;
  const activeChannel =
    selectedChannel && !isLockedChannel(selectedChannel) ? selectedChannel : fallbackChannel;

  useEffect(() => {
    if (selectedChannel && !isLockedChannel(selectedChannel)) return;
    if (fallbackChannel && fallbackChannel.id !== selectedId) setSelectedId(fallbackChannel.id);
  }, [selectedChannel, fallbackChannel, selectedId]);

  const selectChannel = (channelId: string) => {
    const next = textChannels.find((c) => c.id === channelId);
    if (!next) return;
    if (isLockedChannel(next)) {
      onRequestChannelUnlock(next, () => setSelectedId(next.id));
      return;
    }
    setSelectedId(next.id);
  };

  const headerChannel = activeChannel ?? selectedChannel ?? channel;

  return (
    <aside
      style={{ width }}
      className="flex h-full shrink-0 flex-col border-l border-[#282934] bg-[#121217]"
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[#282934] px-3.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Hash className="h-4 w-4 shrink-0 text-[#828694]" />
          {textChannels.length > 1 ? (
            <Select value={headerChannel.id} onValueChange={selectChannel}>
              <SelectTrigger className="h-8 min-w-0 flex-1 border-none bg-[#1d1e27] px-2 text-sm font-semibold text-[#f4f4f6] hover:bg-[#252732]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {textChannels.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    <span className="flex items-center gap-1.5">
                      {isLockedChannel(c) && <Lock className="h-3 w-3 shrink-0 text-[#f0b232]" />}
                      {c.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="flex min-w-0 items-center gap-1.5 truncate text-sm font-semibold text-[#f4f4f6]">
              {isLockedChannel(headerChannel) && <Lock className="h-3.5 w-3.5 shrink-0 text-[#f0b232]" />}
              {headerChannel.name}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 rounded p-1 text-[#828694] hover:bg-[#23242e] hover:text-white"
          aria-label={t("voice.sideChat.closeAria")}
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      {activeChannel ? (
        <ChatPane
          key={activeChannel.id}
          roomId={roomId}
          serverUrl={serverUrl}
          channel={activeChannel}
          messages={messages}
          peers={peers}
          members={members}
          channels={channels}
          you={you}
          youNickname={youNickname}
          peerVolumes={peerVolumes}
          typingNames={typingNamesFor(activeChannel.id)}
          connected={connected}
          compact
          onSendMessage={(text, imageDataUrl, attachment, replyTo) => {
            if (isLockedChannel(activeChannel)) return;
            onSendMessage(activeChannel.id, text, imageDataUrl, attachment, replyTo);
          }}
          onEditMessage={onEditMessage}
          onDeleteMessage={onDeleteMessage}
          onReactMessage={onReactMessage}
          onTyping={() => onTyping(activeChannel.id)}
          onChangePeerVolume={onChangePeerVolume}
          onKickPeer={onKickPeer}
          onDisconnectVoice={onDisconnectVoice}
          onOpenSettings={onOpenSettings}
          onOpenExternalUrl={onOpenExternalUrl}
          onError={onError}
          onChannelRead={onChannelRead}
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Lock className="h-6 w-6 text-[#f0b232]" />
          <p className="text-sm font-semibold text-[#f4f4f6]">
            {t("voice.sideChat.channelLocked", { channel: headerChannel.name })}
          </p>
          <p className="text-xs leading-relaxed text-[#828694]">
            {t("voice.sideChat.unlockHint")}
          </p>
          <button
            type="button"
            onClick={() =>
              onRequestChannelUnlock(headerChannel, () => setSelectedId(headerChannel.id))
            }
            className="h-9 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
          >
            {t("voice.sideChat.enterPin")}
          </button>
        </div>
      )}
    </aside>
  );
}
