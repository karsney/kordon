import { useEffect, useMemo, useRef, useState } from "react";
import { PlusCircle, SendHorizontal } from "lucide-react";
import { APP_CONFIG } from "../../config/appConfig";
import { useI18n } from "../../i18n";
import type { ChannelInfo, ChatAttachment, ChatReplyRef, PeerState, RoomMember } from "../../types/protocol";
import { compressClipboardImage } from "../../lib/imageCompressor";
import { uploadRoomAttachment } from "../../lib/fileAttachment";
import { insertEmojiIntoDraft } from "../../lib/emojiText";
import { isDmChannelId } from "../../lib/dmHelpers";
import { buildInputContextItems, ChatContextMenu, type ContextMenuItem } from "../ChatContextMenu";
import { PendingAttachmentBar } from "../ChatAttachmentPreview";
import { ReplyComposerBar } from "../ChatReplyParts";
import { EmojiPickerPopover } from "../EmojiPickerPopover";
import { MentionSuggestions, type MentionCandidate } from "../MentionSuggestions";

interface ChatComposerProps {
  roomId: string;
  serverUrl: string;
  channel: ChannelInfo;
  peers: PeerState[];
  members?: RoomMember[];
  connected: boolean;
  compact?: boolean;
  replyTo: ChatReplyRef | null;
  replyNickname?: string;
  typingNames: string[];
  onCancelReply: () => void;
  onSend: (text: string, imageDataUrl?: string, attachment?: ChatAttachment, replyTo?: ChatReplyRef) => void;
  onTyping: () => void;
  onError: (message: string) => void;
}

/** Shared composer: attachments, mention autocomplete, persistent emoji picker and replies. */
export function ChatComposer({
  roomId, serverUrl, channel, peers, members = [], connected, compact = false,
  replyTo, replyNickname, typingNames, onCancelReply, onSend, onTyping, onError,
}: ChatComposerProps) {
  const { locale, t } = useI18n();
  const [text, setText] = useState("");
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [pendingAttachment, setPendingAttachment] = useState<ChatAttachment | null>(null);
  const [uploading, setUploading] = useState(false);
  const [composerPickerOpen, setComposerPickerOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const lastTypingSentRef = useRef(0);

  useEffect(() => {
    if (replyTo) inputRef.current?.focus();
  }, [replyTo]);

  useEffect(() => {
    setComposerPickerOpen(false);
    setContextMenu(null);
  }, [channel.id]);

  const mentionMatch = useMemo(() => {
    const m = /(?:^|\s)@([^\s@]*)$/.exec(text);
    return m ? m[1].toLocaleLowerCase(locale) : null;
  }, [text, locale]);

  const mentionCandidates = useMemo(() => {
    if (mentionMatch === null) return [];
    const list: MentionCandidate[] = [];
    const memberById = new Map(members.map((m) => [m.clientId, m]));
    if ("all".includes(mentionMatch) || "herkes".includes(mentionMatch)) {
      list.push({ id: "__all__", label: "all", color: "#f0b232" });
    }
    const seen = new Set<string>();
    for (const p of peers) {
      seen.add(p.clientId);
      if (p.nickname.toLocaleLowerCase(locale).includes(mentionMatch)) {
        list.push({
          id: p.clientId,
          label: p.nickname,
          color: p.avatarColor || memberById.get(p.clientId)?.avatarColor || APP_CONFIG.avatars.colors[0],
          avatarUrl: p.avatarUrl ?? memberById.get(p.clientId)?.avatarUrl,
        });
      }
    }
    for (const mb of members) {
      if (seen.has(mb.clientId)) continue;
      seen.add(mb.clientId);
      if (mb.nickname.toLocaleLowerCase(locale).includes(mentionMatch)) {
        list.push({
          id: mb.clientId,
          label: mb.nickname,
          color: mb.avatarColor || APP_CONFIG.avatars.colors[0],
          avatarUrl: mb.avatarUrl,
          offline: true,
        });
      }
    }
    return list.slice(0, 6);
  }, [mentionMatch, peers, members, locale]);

  const handlePickedFile = async (file: File) => {
    if (file.type.startsWith("image/")) {
      try {
        setPendingImage(await compressClipboardImage(file));
        setPendingAttachment(null);
      } catch {
        // ignore unsupported image
      }
      return;
    }
    setUploading(true);
    try {
      setPendingAttachment(await uploadRoomAttachment(serverUrl, roomId, file, channel.id));
      setPendingImage(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : t("errors.uploadFailed"));
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) void handlePickedFile(file);
        break;
      }
    }
  };

  const applyMention = (label: string) => {
    setText((prev) => prev.replace(/@([^\s@]*)$/, `@${label} `));
    inputRef.current?.focus();
  };

  const handleChangeText = (value: string) => {
    setText(value);
    if (connected && value.trim()) {
      const now = Date.now();
      if (now - lastTypingSentRef.current > 2200) {
        lastTypingSentRef.current = now;
        onTyping();
      }
    }
  };

  const rememberComposerSelection = () => {
    const input = inputRef.current;
    if (!input) return;
    composerSelectionRef.current = {
      start: input.selectionStart ?? input.value.length,
      end: input.selectionEnd ?? input.value.length,
    };
  };

  const insertComposerEmoji = (emoji: string) => {
    const result = insertEmojiIntoDraft(
      text,
      emoji,
      composerSelectionRef.current,
      APP_CONFIG.chat.maxMessageLength
    );
    if (!result) return;
    handleChangeText(result.next);
    composerSelectionRef.current = { start: result.caret, end: result.caret };
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(result.caret, result.caret);
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (mentionCandidates.length > 0 && e.key === "Tab") {
      e.preventDefault();
      applyMention(mentionCandidates[0].label);
    } else if (e.key === "Escape" && replyTo) {
      onCancelReply();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!connected || uploading) return;
    const trimmed = text.trim();
    if (!trimmed && !pendingImage && !pendingAttachment) return;
    onSend(trimmed, pendingImage || undefined, pendingAttachment || undefined, replyTo || undefined);
    setText("");
    setPendingImage(null);
    setPendingAttachment(null);
    onCancelReply();
    composerSelectionRef.current = null;
    setComposerPickerOpen(false);
    lastTypingSentRef.current = 0;
  };

  const typingText =
    typingNames.length === 1 ? t("chat.composer.typingOne", { name: typingNames[0] })
      : typingNames.length === 2 ? t("chat.composer.typingTwo", { name1: typingNames[0], name2: typingNames[1] })
      : typingNames.length > 2 ? t("chat.composer.typingMany", { count: typingNames.length }) : "";

  return (
    <div className={compact ? "relative px-3 pb-2.5" : "relative px-4 pb-3"}>
      <MentionSuggestions candidates={mentionCandidates} onPick={applyMention} />
      <ReplyComposerBar target={replyTo} nickname={replyNickname} onCancel={onCancelReply} />
      <PendingAttachmentBar
        pendingImage={pendingImage}
        pendingAttachment={pendingAttachment}
        onClear={() => { setPendingImage(null); setPendingAttachment(null); }}
      />

      <form
        onSubmit={handleSubmit}
        className={`flex items-center gap-2 rounded-xl border border-[#2f313e] bg-[#23242e] focus-within:border-kordon-red/60 ${
          compact ? "min-h-[46px] px-2.5 py-2" : "min-h-[50px] px-3.5 py-2.5"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/mp4,video/webm,.pdf,.txt,.zip,.doc,.docx,.xls,.xlsx,.csv,.json,.md"
          className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void handlePickedFile(f); e.target.value = ""; }}
        />
        <button type="button" onClick={() => fileInputRef.current?.click()} disabled={!connected || uploading} className="rounded p-1 text-[#b5bac1] hover:text-[#f2f3f5] disabled:opacity-40" aria-label={t("chat.composer.attachFileAria")}>
          <PlusCircle className={compact ? "h-[18px] w-[18px]" : "h-5 w-5"} />
        </button>
        <input
          ref={inputRef}
          type="text"
          value={text}
          onChange={(e) => { handleChangeText(e.target.value); rememberComposerSelection(); }}
          onKeyDown={handleKeyDown}
          onKeyUp={rememberComposerSelection}
          onClick={rememberComposerSelection}
          onSelect={rememberComposerSelection}
          onPaste={handlePaste}
          onContextMenu={(e) => {
            if (!inputRef.current || !connected) return;
            e.preventDefault(); e.stopPropagation();
            setContextMenu({ x: e.clientX, y: e.clientY, items: buildInputContextItems(inputRef.current, handleChangeText, (f) => void handlePickedFile(f)) });
          }}
          disabled={!connected}
          maxLength={APP_CONFIG.chat.maxMessageLength}
          placeholder={uploading ? t("chat.composer.uploadingPlaceholder") : compact ? t("chat.composer.compactPlaceholder") : isDmChannelId(channel.id) ? t("chat.composer.dmPlaceholder", { peer: channel.name }) : t("chat.composer.channelPlaceholder", { channel: channel.name })}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-[#f4f4f6] placeholder-[#828694] outline-none sm:text-[15px]"
        />
        <EmojiPickerPopover
          disabled={!connected}
          open={composerPickerOpen}
          onOpenChange={setComposerPickerOpen}
          closeOnSelect={false}
          dismissOnFocusOutside={false}
          onSelect={insertComposerEmoji}
        />
        <button type="submit" disabled={!connected || uploading || (!text.trim() && !pendingImage && !pendingAttachment)} className="rounded p-1 text-[#b5bac1] hover:text-[#f2f3f5] disabled:opacity-30" aria-label={t("chat.composer.sendAria")}>
          <SendHorizontal className={compact ? "h-[18px] w-[18px]" : "h-5 w-5"} />
        </button>
      </form>

      <div className="mt-1 h-4 px-1 text-[11px] font-medium text-[#b5bac1]">{typingText}</div>

      {contextMenu && (
        <ChatContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
