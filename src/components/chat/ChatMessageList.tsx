import { useEffect, useRef, useState, type ReactNode } from "react";
import { Copy, CornerUpRight, Hash, MessageSquare, Pencil, Smile, Trash2 } from "lucide-react";
import { APP_CONFIG } from "../../config/appConfig";
import { useI18n } from "../../i18n";
import type { ChannelInfo, ChatMessage, PeerState, RoomMember } from "../../types/protocol";
import { isDmChannelId } from "../../lib/dmHelpers";
import { copyImageToClipboard, triggerDownload } from "../../lib/fileAttachment";
import { isBroadcastMention, messageMentionsMember } from "../../lib/mentions";
import { resolveMessageAuthor, resolveReplyNickname, type ProfileTarget } from "../../lib/profileTargets";
import { UserAvatar } from "../UserAvatar";
import { UserProfilePopover } from "../UserProfilePopover";
import { buildMessageContextItems, ChatContextMenu, type ContextMenuItem } from "../ChatContextMenu";
import { ImageLightboxDialog, MessageAttachments } from "../ChatAttachmentPreview";
import { ReplyQuoteBadge } from "../ChatReplyParts";
import { ChatReactionsBar } from "../ChatReactionsBar";
import { ChatMessageText } from "../ChatMessageText";
import { EmojiPickerPopover } from "../EmojiPickerPopover";
import { useReactionPickerAnchor } from "../../hooks/useReactionPickerAnchor";
import { getFrequentEmojis } from "../../lib/emojiUsage";

interface ChatAuthorProfileProps {
  target: ProfileTarget;
  you: PeerState | null;
  channels: ChannelInfo[];
  canModerate: boolean;
  peerVolumes: Record<string, number>;
  side: "top" | "right";
  onChangePeerVolume: (peerId: string, pct: number) => void;
  onKickPeer: (peerId: string) => void;
  onDisconnectVoice?: (peerId: string) => void;
  onSendDirectMessage?: (peerId: string) => void;
  onOpenSettings: () => void;
  children: ReactNode;
}

/** Same shared profile card for a message avatar, its author name, and mention chips. */
function ChatAuthorProfile({
  target, you, channels, canModerate, peerVolumes, side,
  onChangePeerVolume, onKickPeer, onDisconnectVoice, onSendDirectMessage, onOpenSettings, children,
}: ChatAuthorProfileProps) {
  const { t } = useI18n();
  const { peer, offline } = target;
  const isSelf = Boolean(you && peer.clientId === you.clientId);
  const canManage =
    !offline && canModerate && !isSelf &&
    (Boolean(you?.isOwner) || (!peer.isOwner && peer.role !== "admin"));
  const voiceChannelName =
    !offline && peer.channelId
      ? channels.find((c) => c.id === peer.channelId)?.name ?? null
      : null;

  return (
    <UserProfilePopover
      peer={peer}
      isSelf={isSelf}
      isOwner={canManage}
      offline={offline}
      statusLabel={target.legacy ? t("common.presence.formerMember") : undefined}
      voiceChannelName={voiceChannelName}
      volumePct={peerVolumes[peer.clientId] ?? APP_CONFIG.audio.defaultPeerVolumePct}
      side={side}
      onChangeVolume={offline ? undefined : onChangePeerVolume}
      onKickPeer={offline ? undefined : onKickPeer}
      onDisconnectVoice={offline ? undefined : onDisconnectVoice}
      onSendDirectMessage={isSelf ? undefined : onSendDirectMessage}
      onEditProfile={onOpenSettings}
    >
      {children}
    </UserProfilePopover>
  );
}

interface ChatMessageListProps {
  channel: ChannelInfo;
  messages: ChatMessage[];
  peers: PeerState[];
  members?: RoomMember[];
  channels: ChannelInfo[];
  you: PeerState | null;
  youNickname: string;
  peerVolumes: Record<string, number>;
  connected: boolean;
  compact?: boolean;
  onReply: (message: ChatMessage) => void;
  onEditMessage: (messageId: string, text: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onReactMessage: (messageId: string, emoji: string) => void;
  onChangePeerVolume: (peerId: string, pct: number) => void;
  onKickPeer: (peerId: string) => void;
  onDisconnectVoice?: (peerId: string) => void;
  onSendDirectMessage?: (peerId: string) => void;
  onOpenSettings: () => void;
  onOpenExternalUrl: (url: string) => void;
}

/** Shared message timeline: main chat and the voice side chat render this exact list. */
export function ChatMessageList({
  channel, messages, peers, members = [], channels, you, youNickname, peerVolumes,
  connected, compact = false, onReply, onEditMessage, onDeleteMessage, onReactMessage,
  onChangePeerVolume, onKickPeer, onDisconnectVoice, onSendDirectMessage, onOpenSettings, onOpenExternalUrl,
}: ChatMessageListProps) {
  const { dateLocale, t } = useI18n();
  const isDm = isDmChannelId(channel.id);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number; y: number; items: ContextMenuItem[]; reactMessageId?: string;
  } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const prevChannelIdRef = useRef(channel.id);
  const channelMessages = messages.filter((m) => m.channelId === channel.id);
  const latestMessage = channelMessages[channelMessages.length - 1] ?? null;
  const latestMessageId = latestMessage?.id ?? "";
  const contextReactionId = connected && contextMenu?.reactMessageId &&
    channelMessages.some((message) => message.id === contextMenu.reactMessageId)
    ? contextMenu.reactMessageId
    : undefined;
  const canModerate = Boolean(you && (you.isOwner || you.role === "admin"));

  const { openId: reactionPickerId, setOpenId: setReactionPickerId } = useReactionPickerAnchor({
    messages,
    channelId: channel.id,
    editingId,
    listRef,
  });

  useEffect(() => {
    setEditingId(null);
    setContextMenu(null);
  }, [channel.id]);

  useEffect(() => {
    const channelChanged = prevChannelIdRef.current !== channel.id;
    prevChannelIdRef.current = channel.id;
    const isOwnLatest = Boolean(latestMessage && you && latestMessage.clientId === you.clientId);
    if (!channelChanged && !isOwnLatest && !isNearBottomRef.current) return;
    isNearBottomRef.current = true;
    const raf = window.requestAnimationFrame(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestMessageId, channel.id]);

  const handleListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleTimeString(dateLocale, { hour: "2-digit", minute: "2-digit" });

  return (
    <>
      <div
        ref={listRef}
        onScroll={handleListScroll}
        className={compact
          ? "min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3 select-text"
          : "flex-1 overflow-y-auto px-4 py-4 select-text"}
      >
        {channelMessages.length === 0 ? (
          compact ? (
            <div className="pt-8 text-center text-sm text-[#828694]">
              {t("chat.list.emptyCompact", { channel: channel.name })}
            </div>
          ) : (
            <div className="flex h-full items-end pb-4">
              <div>
                <div className="mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-[#2b2d31]">
                  {isDm ? <MessageSquare className="h-7 w-7 text-[#f2f3f5]" /> : <Hash className="h-7 w-7 text-[#f2f3f5]" />}
                </div>
                <h2 className="text-2xl font-bold text-[#f2f3f5]">{isDm ? `@${channel.name}` : `#${channel.name}`}</h2>
                {isDm && <p className="mt-1 text-sm text-[#80848e]">{t("voice.dm.emptyHint")}</p>}
              </div>
            </div>
          )
        ) : (
          <div className="flex flex-col">
            {channelMessages.map((m, idx) => {
              const prev = channelMessages[idx - 1];
              const grouped =
                prev && prev.clientId === m.clientId &&
                m.createdAt - prev.createdAt < APP_CONFIG.chat.groupingWindowMs;
              const mentionsMe =
                messageMentionsMember(m.text, youNickname, you?.clientId, m.mentionIds) || isBroadcastMention(m.text);
              const canEdit = m.clientId === you?.clientId && Boolean(m.text);
              const canDelete = m.clientId === you?.clientId || (!isDm && Boolean(you?.isOwner));
              const author = resolveMessageAuthor(m, peers, members);
              const startReply = () => onReply(m);
              const openMessageMenu = (e: React.MouseEvent) => {
                if (editingId === m.id) return;
                const items = buildMessageContextItems({
                  text: m.text,
                  selectedText: window.getSelection()?.toString().trim() || undefined,
                  imageUrl: m.imageDataUrl,
                  messageId: m.id,
                  canEdit,
                  canDelete,
                  onCopyImage: (u) => void copyImageToClipboard(u),
                  onSaveImage: (u, f) => void triggerDownload(u, f),
                  onReply: startReply,
                  onEdit: () => { setEditingId(m.id); setEditingText(m.text); },
                  onDelete: () => onDeleteMessage(m.id),
                });
                if (items.length === 0) return;
                e.preventDefault(); e.stopPropagation();
                setContextMenu({ x: e.clientX, y: e.clientY, items, reactMessageId: m.id });
              };

              return (
                <div
                  id={`msg-${m.id}`}
                  key={m.id}
                  onContextMenu={openMessageMenu}
                  className={`group relative flex rounded px-2 py-0.5 ${
                    compact ? "gap-2.5" : "gap-3.5"
                  } ${
                    mentionsMe
                      ? "border-l-2 border-[#f0b232] bg-[#f0b232]/10"
                      : "hover:bg-[#232428]/60"
                  } ${idx === 0 ? "" : grouped && !m.replyTo ? "mt-0.5" : "mt-3"}`}
                >
                  {editingId !== m.id && (
                    <div
                      className={`absolute top-0.5 items-center gap-0.5 rounded border border-[#282934] bg-[#121217] px-1 py-0.5 shadow ${
                        compact ? "right-1" : "right-2"
                      } ${
                        reactionPickerId === m.id ? "flex" : "hidden group-hover:flex group-focus-within:flex"
                      }`}
                    >
                      <EmojiPickerPopover
                        disabled={!connected}
                        searchable
                        open={reactionPickerId === m.id}
                        onOpenChange={(open) => setReactionPickerId(open ? m.id : null)}
                        onSelect={(em) => onReactMessage(m.id, em)}
                        trigger={
                          <button
                            type="button"
                            disabled={!connected}
                            data-reaction-anchor="true"
                            className="rounded p-1 text-[#b5bac1] hover:bg-[#2b2d31] hover:text-white"
                            aria-label={t("chat.list.addReactionAria")}
                          >
                            <Smile className="h-3.5 w-3.5" />
                          </button>
                        }
                      />
                      <button type="button" onClick={startReply} className="rounded p-1 text-[#b5bac1] hover:bg-[#2b2d31] hover:text-white" aria-label={t("chat.list.replyAria")}>
                        <CornerUpRight className="h-3.5 w-3.5" />
                      </button>
                      {m.text && (
                        <button type="button" onClick={() => void navigator.clipboard.writeText(m.text)} className="rounded p-1 text-[#b5bac1] hover:bg-[#2b2d31] hover:text-white" aria-label={t("chat.list.copyAria")}>
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {canEdit && (
                        <button type="button" onClick={() => { setEditingId(m.id); setEditingText(m.text); }} className="rounded p-1 text-[#b5bac1] hover:bg-[#2b2d31] hover:text-white" aria-label={t("chat.list.editAria")}>
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button type="button" onClick={() => onDeleteMessage(m.id)} className="rounded p-1 text-[#b5bac1] hover:bg-kordon-red/20 hover:text-kordon-red" aria-label={t("chat.list.deleteAria")}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                  {grouped && !m.replyTo ? (
                    <div className={`${compact ? "w-8" : "w-10"} shrink-0 select-none overflow-hidden whitespace-nowrap pt-0.5 text-right text-[9.5px] leading-5 tabular-nums text-[#80848e] opacity-0 group-hover:opacity-100`}>
                      {formatTime(m.createdAt)}
                    </div>
                  ) : (
                    <ChatAuthorProfile
                      target={author}
                      you={you}
                      channels={channels}
                      canModerate={canModerate}
                      peerVolumes={peerVolumes}
                      side="right"
                      onChangePeerVolume={onChangePeerVolume}
                      onKickPeer={onKickPeer}
                      onDisconnectVoice={onDisconnectVoice}
                      onSendDirectMessage={onSendDirectMessage}
                      onOpenSettings={onOpenSettings}
                    >
                      <button
                        type="button"
                        aria-label={t("chat.list.openProfileAria", { name: author.peer.nickname })}
                        className="mt-0.5 shrink-0 cursor-pointer rounded-full transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-kordon-red focus-visible:ring-offset-2 focus-visible:ring-offset-[#1a1b22] focus-visible:outline-none"
                      >
                        <UserAvatar
                          nickname={author.peer.nickname}
                          avatarColor={m.avatarColor}
                          avatarUrl={author.peer.avatarUrl}
                          size={compact ? "sm" : "md"}
                        />
                      </button>
                    </ChatAuthorProfile>
                  )}

                  <div className="min-w-0 flex-1">
                    {m.replyTo && (
                      <ReplyQuoteBadge
                        replyTo={m.replyTo}
                         nickname={resolveReplyNickname(m.replyTo, messages.find((parent) => parent.id === m.replyTo?.id && parent.channelId === m.channelId), peers, members)}
                        onJump={(id) => document.getElementById(`msg-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
                      />
                    )}
                    {(!grouped || m.replyTo) && (
                      <div className="flex min-w-0 items-baseline gap-2">
                        <ChatAuthorProfile
                          target={author}
                          you={you}
                          channels={channels}
                          canModerate={canModerate}
                          peerVolumes={peerVolumes}
                          side="top"
                          onChangePeerVolume={onChangePeerVolume}
                          onKickPeer={onKickPeer}
                          onDisconnectVoice={onDisconnectVoice}
                          onSendDirectMessage={onSendDirectMessage}
                          onOpenSettings={onOpenSettings}
                        >
                          <button
                            type="button"
                            className={`min-w-0 max-w-full truncate text-left transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-kordon-red focus-visible:ring-offset-2 focus-visible:ring-offset-[#1a1b22] focus-visible:outline-none ${
                              compact ? "text-[13px] font-semibold text-[#f4f4f6]" : "font-semibold text-[#f2f3f5]"
                            }`}
                          >
                             {author.peer.nickname}
                          </button>
                        </ChatAuthorProfile>
                        <span className="text-[11px] text-[#80848e]">{formatTime(m.createdAt)}</span>
                      </div>
                    )}
                    {editingId === m.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const trimmed = editingText.trim();
                          if (trimmed && trimmed !== m.text) onEditMessage(m.id, trimmed);
                          setEditingId(null);
                        }}
                        className="mt-1 flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Escape") setEditingId(null); }}
                          maxLength={APP_CONFIG.chat.maxMessageLength}
                          autoFocus
                          className="h-8 min-w-0 flex-1 rounded border border-kordon-red bg-[#18191c] px-2.5 text-sm text-[#f2f3f5] outline-none"
                        />
                        <button type="submit" className="rounded bg-kordon-red px-2.5 py-1 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25">
                          {t("common.actions.save")}
                        </button>
                        <button type="button" onClick={() => setEditingId(null)} className="rounded px-2 py-1 text-xs text-[#b5bac1] hover:text-white">
                          {t("common.actions.cancel")}
                        </button>
                      </form>
                    ) : (
                      m.text && (
                        <ChatMessageText
                          mentionIds={m.mentionIds}
                          text={m.text}
                          editedAt={m.editedAt}
                          peers={peers}
                          members={members}
                          channels={channels}
                          you={you}
                          peerVolumes={peerVolumes}
                          onChangePeerVolume={onChangePeerVolume}
                          onKickPeer={onKickPeer}
                          onDisconnectVoice={onDisconnectVoice}
                          onSendDirectMessage={onSendDirectMessage}
                          onOpenSettings={onOpenSettings}
                          onOpenExternalUrl={onOpenExternalUrl}
                        />
                      )
                    )}
                    <MessageAttachments messageId={m.id} imageDataUrl={m.imageDataUrl} attachment={m.attachment} onZoomImage={setLightboxImage} />
                    <ChatReactionsBar reactions={m.reactions} myClientId={you?.clientId} peers={peers} members={members} onToggleReaction={(em) => onReactMessage(m.id, em)} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ImageLightboxDialog imageUrl={lightboxImage} onClose={() => setLightboxImage(null)} />
      {contextMenu && (
        <ChatContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          quickReactEmojis={contextReactionId ? getFrequentEmojis(6) : undefined}
          onReact={contextReactionId ? (emoji) => onReactMessage(contextReactionId, emoji) : undefined}
          onClose={() => setContextMenu(null)}
        />
      )}
    </>
  );
}
