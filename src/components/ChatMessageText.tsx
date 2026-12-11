import { Fragment, type ReactNode } from "react";
import { APP_CONFIG } from "../config/appConfig";
import type { ChannelInfo, PeerState, RoomMember } from "../types/protocol";
import { UserProfilePopover } from "./UserProfilePopover";
import { UserAvatar } from "./UserAvatar";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { countGraphemes, isEmojiOnlyMessage, splitTrailingEmoji } from "../lib/emojiText";
import { useI18n } from "../i18n";
import { resolveMentionTokenTargets, resolveProfileById, type ProfileTarget } from "../lib/profileTargets";
import { mentionName } from "../../server-worker/shared/chatIdentities.js";

const MENTION_CHIP =
  "inline cursor-pointer rounded bg-kordon-red/30 px-1 py-0.5 font-medium text-[#f4f4f6] transition-colors hover:bg-kordon-red hover:text-white";
const PLAIN_MENTION = "rounded bg-kordon-red/25 px-1 py-0.5 font-medium text-[#f4f4f6]";

const EMOJI_SEQUENCE =
  "\\p{Regional_Indicator}{2}|\\p{Extended_Pictographic}(?:\\p{Emoji_Modifier}|\\uFE0F|\\u200D\\p{Extended_Pictographic}(?:\\p{Emoji_Modifier})?)*";

const TOKEN_REGEX = new RegExp(
  `(https?:\\/\\/[^\\s]+|steam:\\/\\/[^\\s]+|@[^\\s@]+|${EMOJI_SEQUENCE})`,
  "giu"
);

const EMOJI_MATCH = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})/u;

interface ChatMessageTextProps {
  text: string;
  mentionIds?: Record<string, string>;
  editedAt?: number;
  peers: PeerState[];
  members?: RoomMember[];
  channels: ChannelInfo[];
  you: PeerState | null;
  peerVolumes: Record<string, number>;
  onChangePeerVolume: (peerId: string, pct: number) => void;
  onKickPeer: (peerId: string) => void;
  onDisconnectVoice?: (peerId: string) => void;
  onSendDirectMessage?: (peerId: string) => void;
  onOpenSettings: () => void;
  onOpenExternalUrl: (url: string) => void;
}

/** Message body with link/mention/emoji token rendering; keeps mention semantics intact. */
export function ChatMessageText({
  text,
  mentionIds,
  editedAt,
  peers,
  members = [],
  channels,
  you,
  peerVolumes,
  onChangePeerVolume,
  onKickPeer,
  onDisconnectVoice,
  onSendDirectMessage,
  onOpenSettings,
  onOpenExternalUrl,
}: ChatMessageTextProps) {
  const { locale, t } = useI18n();
  const emojiOnly = isEmojiOnlyMessage(text);
  const denseEmoji = emojiOnly && countGraphemes(text.trim()) <= 12;
  const canModerate = Boolean(you && (you.isOwner || you.role === "admin"));

  const renderMentionProfile = (target: ProfileTarget, trigger: ReactNode) => {
    const { peer, offline } = target;
    const voiceName =
      !offline && peer.channelId
        ? channels.find((c) => c.id === peer.channelId)?.name ?? null
        : null;
    const isSelf = peer.clientId === you?.clientId;
    const canManagePeer =
      !offline &&
      canModerate &&
      !isSelf &&
      (Boolean(you?.isOwner) || (!peer.isOwner && peer.role !== "admin"));
    return (
      <UserProfilePopover
        peer={peer}
        key={peer.clientId}
        isSelf={isSelf}
        isOwner={canManagePeer}
        offline={offline}
        voiceChannelName={voiceName}
        volumePct={peerVolumes[peer.clientId] ?? APP_CONFIG.audio.defaultPeerVolumePct}
        side="top"
        onChangeVolume={offline ? undefined : onChangePeerVolume}
        onKickPeer={offline ? undefined : onKickPeer}
        onDisconnectVoice={offline ? undefined : onDisconnectVoice}
        onSendDirectMessage={isSelf ? undefined : onSendDirectMessage}
        onEditProfile={onOpenSettings}
      >
        {trigger}
      </UserProfilePopover>
    );
  };

  const renderMentionChip = (label: string) => {
    const name = mentionName(label);
    const key = name.toLocaleLowerCase(locale);
    if (mentionIds && Object.hasOwn(mentionIds, key)) {
      const target = resolveProfileById(mentionIds[key], peers, members);
      if (!target) return <span className={PLAIN_MENTION}>{label}</span>;
      return renderMentionProfile(target, (
        <button type="button" className={MENTION_CHIP}>@{target.peer.nickname}{label.slice(name.length + 1)}</button>
      ));
    }
    const targets = resolveMentionTokenTargets(peers, members, label);
    const chip = <button type="button" className={MENTION_CHIP}>{label}</button>;
    if (targets.length === 0) return <span className={PLAIN_MENTION}>{label}</span>;
    if (targets.length === 1) return renderMentionProfile(targets[0], chip);

    return (
      <Popover>
        <PopoverTrigger asChild>{chip}</PopoverTrigger>
        <PopoverContent side="top" aria-label={t("chat.mentions.matchingProfiles")} className="max-h-64 overflow-y-auto p-1.5">
          {targets.map((target) => renderMentionProfile(target, (
            <button type="button" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-[#2b2d31] focus-visible:bg-[#2b2d31]">
              <UserAvatar nickname={target.peer.nickname} avatarColor={target.peer.avatarColor} avatarUrl={target.peer.avatarUrl} size="sm" />
              <span className="min-w-0 flex-1 truncate">{target.peer.nickname}</span>
              {target.peer.clientId === you?.clientId && <span className="text-xs text-[#b5bac1]">{t("chat.mentions.you")}</span>}
            </button>
          )))}
        </PopoverContent>
      </Popover>
    );
  };

  const renderMention = (part: string, key: number) => {
    // A mention immediately followed by emoji (`@all🔥`) must not tint the emoji.
    const { head, emoji } = splitTrailingEmoji(part);
    if (emoji && head.length > 1) {
      return (
        <Fragment key={key}>
          {renderMentionChip(head)}
          <span className="kordon-emoji">{emoji}</span>
        </Fragment>
      );
    }
    return <Fragment key={key}>{renderMentionChip(part)}</Fragment>;
  };

  const parts = text.split(TOKEN_REGEX);
  return (
    <div
      className={`break-words whitespace-pre-wrap ${
        denseEmoji ? "kordon-emoji-only" : "text-[14px]"
      } text-[#dbdee1]`}
    >
      {parts.map((part, idx) => {
        if (!part) return null;
        if (/^(https?:\/\/|steam:\/\/)/i.test(part)) {
          return (
            <a
              key={idx}
              href={part}
              className="text-[#00a8fc] hover:underline"
              onClick={(e) => {
                e.preventDefault();
                onOpenExternalUrl(part);
              }}
            >
              {part}
            </a>
          );
        }
        if (part.startsWith("@") && part.length > 1) {
          return renderMention(part, idx);
        }
        if (EMOJI_MATCH.test(part)) {
          return (
            <span key={idx} className="kordon-emoji">
              {part}
            </span>
          );
        }
        return <span key={idx}>{part}</span>;
      })}
      {editedAt && <span className="ml-1.5 text-[10px] text-[#80848e]">{t("chat.text.edited")}</span>}
    </div>
  );
}
