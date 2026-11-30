import { CornerUpRight, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { ChatReplyRef } from "../types/protocol";

interface ReplyQuoteBadgeProps {
  replyTo: ChatReplyRef;
  nickname: string;
  onJump?: (messageId: string) => void;
}

/** Compact parent-message reference displayed above a reply message. */
export function ReplyQuoteBadge({ replyTo, nickname, onJump }: ReplyQuoteBadgeProps) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={() => onJump?.(replyTo.id)}
      className="mb-1 flex max-w-full items-center gap-1.5 text-left text-xs text-[#9a9aa6] hover:text-[#f2f3f5]"
    >
      <CornerUpRight className="h-3 w-3 shrink-0 text-[#80848e]" />
      <span className="shrink-0 font-semibold text-[#f4f4f6]">@{nickname}</span>
      <span className="truncate opacity-85">{replyTo.text || t("chat.reply.attachmentOrImage")}</span>
    </button>
  );
}

interface ReplyComposerBarProps {
  target: ChatReplyRef | null;
  nickname?: string;
  onCancel: () => void;
}

/** Banner above chat input showing which message is currently being replied to. */
export function ReplyComposerBar({ target, nickname, onCancel }: ReplyComposerBarProps) {
  const { t } = useI18n();
  if (!target) return null;
  return (
    <div className="mb-1.5 flex items-center justify-between rounded-md border border-[#2c2e33] bg-[#202127] px-3 py-1.5 text-xs">
      <div className="flex min-w-0 items-center gap-1.5 text-[#b5bac1]">
        <CornerUpRight className="h-3.5 w-3.5 shrink-0 text-kordon-red" />
        <span className="shrink-0 font-semibold text-[#f2f3f5]">@{nickname ?? target.nickname}</span>
        <span className="truncate text-[#80848e]">
          {target.text || t("chat.reply.replyingAttachmentOrImage")}
        </span>
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="ml-2 shrink-0 rounded p-0.5 text-[#80848e] hover:bg-[#2b2d31] hover:text-white"
        aria-label={t("chat.reply.cancelReplyAria")}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
