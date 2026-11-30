import { useEffect, useState, type ReactNode, type Ref } from "react";
import { Smile } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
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

const EMOJI_SEARCH_NAMES = [
  "gülümse happy", "sırıt grin", "kahkaha laugh tears", "kahkaha rofl", "ter sweat", "gülümse smile", "duygulu tears", "aşk kalp love",
  "gözlük cool", "yıldız star", "parti party", "sırıt smirk", "düşün thinking", "kaş şüphe skeptical", "ifadesiz neutral", "uyku sleep",
  "göz devir roll eyes", "şaşkın surprise", "patlayan zihin mind blown", "utanç blush", "yalvar plead", "ağla cry", "kızgın sinir öfke angry", "küfür öfke swear rage",
  "kusma vomit", "hapşır sneeze", "soğuk cold", "sıcak hot", "palyaço clown", "hayalet ghost", "kafatası skull", "kafatası kemik skull bones",
  "beğen onay thumbs up", "beğenme thumbs down", "alkış clap", "eller kutlama raised hands", "tokalaş handshake", "dua teşekkür pray", "kas güçlü muscle", "kalp eller heart hands",
  "selam salute", "barış zafer peace victory", "şans fingers crossed", "tamam ok", "parmaklar fingers", "gözler eyes", "beyin brain", "kalp kırmızı heart",
  "kırık kalp broken heart", "yüz hundred", "ateş fire", "şimşek lightning", "patlama explosion", "parıltı sparkles", "öfke anger", "konfeti kutlama party",
  "kupa trophy", "madalya gold medal", "hedef dart target", "oyun kumanda game", "joystick oyun", "bomba bomb", "kalkan shield", "kılıç sword",
  "roket rocket", "kulaklık headphone", "mikrofon microphone", "bilgisayar computer", "onay tik check", "çarpı hayır cross", "kahve coffee", "pizza",
];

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
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [, refreshUsage] = useState(0);
  const controlled = open !== undefined;
  const actualOpen = controlled ? open : uncontrolledOpen;
  const search = query.trim().toLocaleLowerCase("tr");
  const emojis = search ? ALL_EMOJIS.filter((emoji, index) =>
    emoji.includes(search) || EMOJI_SEARCH_NAMES[index].includes(search)
  ) : ALL_EMOJIS;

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
            aria-label="Emoji Ekle"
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
            aria-label="Emoji ara"
            placeholder="Emoji ara"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="mb-2.5 w-full rounded border border-[#282934] bg-[#101014] px-2.5 py-1.5 text-sm text-[#f2f3f5]"
          />
        )}
        {!search && (
          <>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#828694]">
              En Sık Kullanılanlar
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
          Tüm Emojiler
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
        {emojis.length === 0 && <p className="py-2 text-sm text-[#828694]">Emoji bulunamadı.</p>}
      </PopoverContent>
    </Popover>
  );
}
