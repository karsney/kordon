import { useEffect, useState, type ReactNode, type Ref } from "react";
import { Smile } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { useI18n } from "../i18n";
import { getFrequentEmojis, recordEmojiUse } from "../lib/emojiUsage";

const ALL_EMOJIS = [
  "😀", "😁", "😂", "🤣", "😅", "😊", "🥹", "😍",
  "😎", "🤩", "🥳", "😏", "🤔", "🤨", "😐", "😴",
  "🙄", "😮", "🤯", "😳", "🥺", "😭", "😡", "🤬",
  "🤮", "🤧", "🥶", "🥵", "🤡", "👻", "💀", "☠️",
  "👍", "👎", "👏", "🙌", "🤝", "🙏", "💪", "🫶",
  "🫡", "✌️", "🤞", "👌", "🤌", "👀", "🧠", "❤️",
  "💔", "💯", "🔥", "⚡", "💥", "✨", "💢", "🎉",
  "🏆", "🥇", "🎯", "🎮", "🕹️", "💣", "🛡️", "⚔️",
  "🚀", "🎧", "🎤", "🖥️", "✅", "❌", "☕", "🍕",
];

const EMOJI_BUTTON =
  "kordon-emoji flex h-9 w-9 items-center justify-center rounded-md text-[22px] leading-none transition-colors hover:bg-[#2f313e]";

interface EmojiPickerPopoverProps {
  disabled?: boolean;
  onSelect: (emoji: string) => void;
  trigger?: ReactNode;
  /** Composer pickers keep the menu open for consecutive emoji picks. */
  closeOnSelect?: boolean;
  /**
   * Composer pickers return focus to the text field after every pick, so the
   * focus-outside dismissal has to be suppressed or Radix closes the menu.
   */
  dismissOnFocusOutside?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  searchable?: boolean;
  contentRef?: Ref<HTMLDivElement>;
}

/** Emoji picker shared by chat composition and reactions. */
export function EmojiPickerPopover({
  disabled,
  onSelect,
  trigger,
  closeOnSelect = true,
  dismissOnFocusOutside = true,
  open,
  onOpenChange,
  searchable = false,
  contentRef,
}: EmojiPickerPopoverProps) {
  const { locale, t } = useI18n();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [, refreshUsage] = useState(0);
  const controlled = open !== undefined;
  const actualOpen = controlled ? open : uncontrolledOpen;
  const trimmedQuery = query.trim();
  const search = trimmedQuery.toLocaleLowerCase(locale);
  const asciiSearch = trimmedQuery.toLowerCase();
  const searchKeywords = t("chat.emoji.searchKeywords").split("|");
  const emojis = search ? ALL_EMOJIS.filter((emoji, index) => {
    const keywords = searchKeywords[index] ?? "";
    return (
      emoji.includes(search) ||
      keywords.includes(search) ||
      (asciiSearch !== search && keywords.includes(asciiSearch))
    );
  }) : ALL_EMOJIS;

  useEffect(() => {
    if (!actualOpen) setQuery("");
  }, [actualOpen]);

  const setOpen = (next: boolean) => {
    if (!controlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const handlePick = (em: string) => {
    recordEmojiUse(em);
    refreshUsage((value) => value + 1);
    onSelect(em);
    if (closeOnSelect) setOpen(false);
  };

  return (
    <Popover open={actualOpen} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {trigger ?? (
          <button
            type="button"
            disabled={disabled}
            className="rounded p-1 text-[#b5bac1] transition-colors hover:text-[#f2f3f5] disabled:opacity-40"
            aria-label={t("chat.emoji.addAria")}
          >
            <Smile className="h-5 w-5" />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        side="top"
        align="end"
        collisionPadding={8}
        onFocusOutside={(event) => {
          if (!dismissOnFocusOutside) event.preventDefault();
        }}
        className="max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto p-3"
      >
        {searchable && (
          <input
            aria-label={t("chat.emoji.searchPlaceholder")}
            placeholder={t("chat.emoji.searchPlaceholder")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="mb-2.5 w-full rounded border border-[#282934] bg-[#101014] px-2.5 py-1.5 text-sm text-[#f2f3f5]"
          />
        )}
        {!search && (
          <>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#828694]">
              {t("chat.emoji.frequent")}
            </div>
            <div className="mb-2.5 grid grid-cols-8 gap-1 border-b border-[#282934] pb-2.5">
              {getFrequentEmojis(8).map((em) => (
                <button
                  key={`r-${em}`}
                  type="button"
                  aria-label={em}
                  onClick={() => handlePick(em)}
                  className={EMOJI_BUTTON}
                >
                  {em}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#828694]">
          {t("chat.emoji.all")}
        </div>
        <div className="grid max-h-[min(15rem,calc(100vh-15rem))] grid-cols-8 gap-1 overflow-y-auto pr-1">
          {emojis.map((em) => (
            <button
              key={em}
              type="button"
              aria-label={em}
              onClick={() => handlePick(em)}
              className={EMOJI_BUTTON}
            >
              {em}
            </button>
          ))}
        </div>
        {emojis.length === 0 && <p className="py-2 text-sm text-[#828694]">{t("chat.emoji.notFound")}</p>}
      </PopoverContent>
    </Popover>
  );
}
