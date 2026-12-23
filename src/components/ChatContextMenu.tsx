import { useEffect, useRef, type ReactNode } from "react";
import { CheckSquare, ClipboardPaste, Copy, CornerUpRight, Download, Pencil, Plus, Scissors, Trash2 } from "lucide-react";
import { t, useI18n } from "../i18n";
import { recordEmojiUse } from "../lib/emojiUsage";
import { EmojiPickerPopover } from "./EmojiPickerPopover";

export interface ContextMenuItem {
  label: string;
  icon: ReactNode;
  danger?: boolean;
  onClick: () => void;
}

export interface MessageContextOpts {
  text?: string;
  selectedText?: string;
  imageUrl?: string;
  messageId: string;
  canEdit?: boolean;
  canDelete?: boolean;
  onCopyImage: (url: string) => void;
  onSaveImage: (url: string, filename: string) => void;
  onReply?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}

export function buildMessageContextItems(opts: MessageContextOpts): ContextMenuItem[] {
  const items: ContextMenuItem[] = [];
  if (opts.onReply) {
    items.push({ label: t("chat.contextMenu.reply"), icon: <CornerUpRight className="h-3.5 w-3.5" />, onClick: opts.onReply });
  }
  if (opts.selectedText) {
    const sel = opts.selectedText;
    items.push({
      label: t("chat.contextMenu.copySelectedText"),
      icon: <Copy className="h-3.5 w-3.5" />,
      onClick: () => void navigator.clipboard.writeText(sel),
    });
  }
  if (opts.text) {
    const txt = opts.text;
    items.push({
      label: t("chat.contextMenu.copyMessage"),
      icon: <Copy className="h-3.5 w-3.5" />,
      onClick: () => void navigator.clipboard.writeText(txt),
    });
  }
  if (opts.imageUrl) {
    const url = opts.imageUrl;
    items.push(
      {
        label: t("chat.contextMenu.copyImage"),
        icon: <Copy className="h-3.5 w-3.5" />,
        onClick: () => opts.onCopyImage(url),
      },
      {
        label: t("chat.contextMenu.saveImage"),
        icon: <Download className="h-3.5 w-3.5" />,
        onClick: () => opts.onSaveImage(url, `kordon-${opts.messageId.slice(0, 6)}.webp`),
      }
    );
  }
  if (opts.canEdit && opts.onEdit) {
    items.push({ label: t("chat.contextMenu.edit"), icon: <Pencil className="h-3.5 w-3.5" />, onClick: opts.onEdit });
  }
  if (opts.canDelete && opts.onDelete) {
    items.push({ label: t("chat.contextMenu.delete"), icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onClick: opts.onDelete });
  }
  return items;
}

export function buildInputContextItems(
  inputEl: HTMLInputElement | HTMLTextAreaElement,
  onChangeValue: (next: string) => void,
  onPasteImage?: (file: File) => void
): ContextMenuItem[] {
  const start = inputEl.selectionStart ?? inputEl.value.length;
  const end = inputEl.selectionEnd ?? inputEl.value.length;
  const selected = inputEl.value.slice(start, end);
  const items: ContextMenuItem[] = [];

  if (selected.length > 0) {
    items.push(
      {
        label: t("chat.contextMenu.cut"),
        icon: <Scissors className="h-3.5 w-3.5" />,
        onClick: () => {
          void navigator.clipboard.writeText(selected);
          const next = inputEl.value.slice(0, start) + inputEl.value.slice(end);
          onChangeValue(next);
          requestAnimationFrame(() => {
            inputEl.focus();
            inputEl.setSelectionRange(start, start);
          });
        },
      },
      {
        label: t("chat.contextMenu.copy"),
        icon: <Copy className="h-3.5 w-3.5" />,
        onClick: () => {
          void navigator.clipboard.writeText(selected);
          inputEl.focus();
        },
      }
    );
  }

  items.push({
    label: t("chat.contextMenu.paste"),
    icon: <ClipboardPaste className="h-3.5 w-3.5" />,
    onClick: () => {
      void (async () => {
        try {
          if (onPasteImage && navigator.clipboard.read) {
            const clipItems = await navigator.clipboard.read();
            for (const ci of clipItems) {
              const imgType = ci.types.find((t) => t.startsWith("image/"));
              if (imgType) {
                const blob = await ci.getType(imgType);
                onPasteImage(new File([blob], "pasted.png", { type: imgType }));
                return;
              }
            }
          }
          const pasted = await navigator.clipboard.readText();
          if (pasted) {
            const cur = inputEl.value;
            const next = cur.slice(0, start) + pasted + cur.slice(end);
            onChangeValue(next);
            const caret = start + pasted.length;
            requestAnimationFrame(() => {
              inputEl.focus();
              inputEl.setSelectionRange(caret, caret);
            });
          }
        } catch {
          inputEl.focus();
        }
      })();
    },
  });

  if (inputEl.value.length > 0) {
    items.push({
      label: t("chat.contextMenu.selectAll"),
      icon: <CheckSquare className="h-3.5 w-3.5" />,
      onClick: () => {
        inputEl.focus();
        inputEl.select();
      },
    });
  }

  return items;
}

interface ChatContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  quickReactEmojis?: string[];
  onReact?: (emoji: string) => void;
  onClose: () => void;
}

export function ChatContextMenu({
  x,
  y,
  items,
  quickReactEmojis,
  onReact,
  onClose,
}: ChatContextMenuProps) {
  const { t: translate } = useI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onOutside = (e: Event) => {
      if (e.target instanceof Node &&
          (menuRef.current?.contains(e.target) || pickerRef.current?.contains(e.target))) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !pickerRef.current) onClose();
    };
    let attached = false;
    const rafId = requestAnimationFrame(() => {
      attached = true;
      window.addEventListener("mousedown", onOutside);
      window.addEventListener("contextmenu", onOutside);
      window.addEventListener("scroll", onOutside, true);
      window.addEventListener("keydown", onKey);
    });
    return () => {
      cancelAnimationFrame(rafId);
      if (attached) {
        window.removeEventListener("mousedown", onOutside);
        window.removeEventListener("contextmenu", onOutside);
        window.removeEventListener("scroll", onOutside, true);
        window.removeEventListener("keydown", onKey);
      }
    };
  }, [onClose]);

  if (items.length === 0) return null;

  const menuWidth = onReact ? 280 : 216;
  const left = Math.min(x, window.innerWidth - menuWidth - 8);
  const top = Math.min(y, window.innerHeight - items.length * 36 - (onReact ? 56 : 16));

  return (
    <div
      ref={menuRef}
      style={{ left: Math.max(8, left), top: Math.max(8, top), width: menuWidth }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 max-w-[calc(100vw-16px)] rounded-lg border border-[#2c2e33] bg-[#18191c] p-1.5 shadow-2xl"
    >
      {quickReactEmojis && onReact && (
        <div className="mb-1.5 flex items-center justify-between gap-1 border-b border-[#2c2e33] px-1 pb-1.5">
          {quickReactEmojis.map((em) => (
            <button
              key={em}
              type="button"
              aria-label={em}
              onClick={() => {
                recordEmojiUse(em);
                onReact(em);
                onClose();
              }}
              className="flex h-8 w-8 items-center justify-center rounded-md text-lg transition-colors hover:bg-[#2f313e]"
            >
              {em}
            </button>
          ))}
          <EmojiPickerPopover
            searchable
            contentRef={pickerRef}
            onSelect={(emoji) => {
              onReact(emoji);
              onClose();
            }}
            trigger={
              <button
                type="button"
                aria-label={translate("chat.contextMenu.moreEmojiAria")}
                title={translate("chat.contextMenu.moreEmojiAria")}
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#b5bac1] hover:bg-[#2f313e] hover:text-white"
              >
                <Plus className="h-4 w-4" />
              </button>
            }
          />
        </div>
      )}
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          onClick={() => {
            item.onClick();
            onClose();
          }}
          className={`flex w-full items-center gap-2.5 rounded px-2.5 py-2 text-left text-xs font-medium transition-colors ${
            item.danger
              ? "text-kordon-red hover:bg-kordon-red hover:text-white"
              : "text-[#f2f3f5] hover:bg-kordon-red"
          }`}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
