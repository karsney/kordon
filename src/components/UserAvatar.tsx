import { APP_CONFIG } from "../config/appConfig";
import { useI18n, type TranslationKey } from "../i18n";
import type { PresenceStatus } from "../types/protocol";

export const PRESENCE_META: Record<
  PresenceStatus,
  { labelKey: TranslationKey; dotClass: string; hintKey?: TranslationKey }
> = {
  online: { labelKey: "common.presence.online", dotClass: "bg-kordon-green" },
  idle: { labelKey: "common.presence.idle", dotClass: "bg-[#f0b232]" },
  dnd: {
    labelKey: "common.presence.dnd",
    dotClass: "bg-kordon-red",
    hintKey: "common.presence.dndHint",
  },
  invisible: {
    labelKey: "common.presence.invisible",
    dotClass: "bg-[#80848e]",
    hintKey: "common.presence.invisibleHint",
  },
};

type AvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

const SIZE_CLASSES: Record<AvatarSize, string> = {
  xs: "h-6 w-6 text-[11px]",
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-11 w-11 text-base",
  xl: "h-16 w-16 text-2xl",
};

const DOT_CLASSES: Record<AvatarSize, string> = {
  xs: "h-2 w-2 border-[1.5px] right-[-1px] bottom-[-1px]",
  sm: "h-2.5 w-2.5 border-2 right-[-1px] bottom-[-1px]",
  md: "h-3 w-3 border-2 right-[-1px] bottom-[-1px]",
  lg: "h-3 w-3 border-2 right-0 bottom-0",
  xl: "h-4 w-4 border-[3px] right-0.5 bottom-0.5",
};

interface UserAvatarProps {
  nickname: string;
  avatarColor?: string;
  avatarUrl?: string;
  size?: AvatarSize;
  speaking?: boolean;
  ringOffsetClass?: string;
  presenceStatus?: PresenceStatus;
  showStatus?: boolean;
  disconnected?: boolean;
  className?: string;
}

export function UserAvatar({
  nickname,
  avatarColor,
  avatarUrl,
  size = "sm",
  speaking = false,
  ringOffsetClass = "ring-offset-[#18191c]",
  presenceStatus = "online",
  showStatus = false,
  disconnected = false,
  className = "",
}: UserAvatarProps) {
  const { locale } = useI18n();
  const bg = avatarColor || APP_CONFIG.avatars.colors[0];
  const initial = nickname.trim()[0]?.toLocaleUpperCase(locale) || "K";
  const dotClass = disconnected
    ? "bg-[#80848e]"
    : PRESENCE_META[presenceStatus]?.dotClass || PRESENCE_META.online.dotClass;

  return (
    <div className={`relative shrink-0 ${className}`}>
      <div
        className={`flex items-center justify-center overflow-hidden rounded-full font-bold text-white transition-all duration-100 ${SIZE_CLASSES[size]} ${
          speaking ? `ring-2 ring-kordon-green ring-offset-1 ${ringOffsetClass}` : ""
        }`}
        style={{ backgroundColor: bg }}
      >
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={nickname}
            className="h-full w-full object-cover"
          />
        ) : (
          initial
        )}
      </div>

      {showStatus && (
        <span
          className={`absolute rounded-full border-[#18191c] ${DOT_CLASSES[size]} ${dotClass}`}
        />
      )}
    </div>
  );
}
