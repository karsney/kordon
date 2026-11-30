import { useI18n } from "../i18n";
import { cn } from "../lib/utils";

type UnreadBadgeVariant = "mention" | "muted";

interface UnreadBadgeProps {
  count: number;
  variant?: UnreadBadgeVariant;
  /** The trigger already announces the count (for example a server icon button). */
  decorative?: boolean;
  className?: string;
}

/**
 * Shared numeric unread badge for channel rows and server icons. The visible number
 * is capped, while the accessible description keeps the real count.
 */
export function UnreadBadge({
  count,
  variant = "mention",
  decorative = false,
  className,
}: UnreadBadgeProps) {
  const { plural } = useI18n();
  if (!Number.isFinite(count) || count <= 0) return null;
  const visible = count > 99 ? "99+" : String(count);
  const description =
    variant === "mention"
      ? plural(count, "common.unread.mentionOne", "common.unread.mentionOther")
      : plural(count, "common.unread.messageOne", "common.unread.messageOther");

  return (
    <span
      className={cn(
        "inline-flex min-w-[16px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] leading-none font-bold tabular-nums",
        variant === "mention"
          ? "bg-kordon-red text-white ring-2 ring-[#121217]"
          : "bg-[#3f4147] text-[#dbdee1]",
        className
      )}
      title={decorative ? undefined : description}
      aria-hidden={decorative || undefined}
    >
      <span aria-hidden="true">{visible}</span>
      {!decorative && (
        <span className="sr-only">
          {" "}
          {description}
        </span>
      )}
    </span>
  );
}
