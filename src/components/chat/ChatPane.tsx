import { useEffect, useRef, useState } from "react";
import type { ChannelInfo, ChatAttachment, ChatMessage, ChatReplyRef, PeerState, RoomMember } from "../../types/protocol";
import { ChatMessageList } from "./ChatMessageList";
import { ChatComposer } from "./ChatComposer";
import { resolveReplyNickname } from "../../lib/profileTargets";

export interface ChatPaneProps {
  roomId: string;
  serverUrl: string;
  channel: ChannelInfo;
  messages: ChatMessage[];
  peers: PeerState[];
  members?: RoomMember[];
  channels: ChannelInfo[];
  you: PeerState | null;
  youNickname: string;
  peerVolumes: Record<string, number>;
  typingNames: string[];
  connected: boolean;
  compact?: boolean;
  onSendMessage: (text: string, imageDataUrl?: string, attachment?: ChatAttachment, replyTo?: ChatReplyRef) => void;
  onEditMessage: (messageId: string, text: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onReactMessage: (messageId: string, emoji: string) => void;
  onTyping: () => void;
  onChangePeerVolume: (peerId: string, pct: number) => void;
  onKickPeer: (peerId: string) => void;
  onDisconnectVoice?: (peerId: string) => void;
  onSendDirectMessage?: (peerId: string) => void;
  onOpenSettings: () => void;
  onOpenExternalUrl: (url: string) => void;
  onError: (message: string) => void;
  /** Called when this channel is actually visible and the window is focused. */
  onChannelRead?: (channelId: string) => void;
}

/** One chat experience shared by the main text view and the voice side drawer. */
export function ChatPane(props: ChatPaneProps) {
  const { channel, compact = false, onSendMessage } = props;
  const [replyTo, setReplyTo] = useState<ChatReplyRef | null>(null);
  const onChannelReadRef = useRef(props.onChannelRead);
  onChannelReadRef.current = props.onChannelRead;
  const latestMessageId =
    props.messages.length > 0 ? props.messages[props.messages.length - 1].id : "";

  useEffect(() => {
    setReplyTo(null);
  }, [channel.id]);

  useEffect(() => {
    const markRead = () => {
      if (typeof document === "undefined") return;
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      onChannelReadRef.current?.(channel.id);
    };
    markRead();
    window.addEventListener("focus", markRead);
    document.addEventListener("visibilitychange", markRead);
    return () => {
      window.removeEventListener("focus", markRead);
      document.removeEventListener("visibilitychange", markRead);
    };
  }, [channel.id, latestMessageId]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ChatMessageList
        channel={channel}
        messages={props.messages}
        peers={props.peers}
        members={props.members}
        channels={props.channels}
        you={props.you}
        youNickname={props.youNickname}
        peerVolumes={props.peerVolumes}
        connected={props.connected}
        compact={compact}
        onReply={(m) => setReplyTo({ id: m.id, clientId: m.clientId, nickname: m.nickname, text: m.text.slice(0, 120) })}
        onEditMessage={props.onEditMessage}
        onDeleteMessage={props.onDeleteMessage}
        onReactMessage={props.onReactMessage}
        onChangePeerVolume={props.onChangePeerVolume}
        onKickPeer={props.onKickPeer}
        onDisconnectVoice={props.onDisconnectVoice}
        onSendDirectMessage={props.onSendDirectMessage}
        onOpenSettings={props.onOpenSettings}
        onOpenExternalUrl={props.onOpenExternalUrl}
      />
      <ChatComposer
        roomId={props.roomId}
        serverUrl={props.serverUrl}
        channel={channel}
        peers={props.peers}
        members={props.members}
        connected={props.connected}
        compact={compact}
        replyTo={replyTo}
        replyNickname={replyTo ? resolveReplyNickname(replyTo, undefined, props.peers, props.members) : undefined}
        typingNames={props.typingNames}
        onCancelReply={() => setReplyTo(null)}
        onSend={onSendMessage}
        onTyping={props.onTyping}
        onError={props.onError}
      />
    </div>
  );
}
