/** Shared emoji/draft helpers for chat composers and message text rendering. */

export interface DraftSelection {
  start: number;
  end: number;
}

export interface EmojiInsertResult {
  next: string;
  caret: number;
}

const EMOJI_PICTOGRAPH = /\p{Extended_Pictographic}/u;
const EMOJI_MODIFIER = /\p{Emoji_Modifier}/u;
const REGIONAL_INDICATOR = /\p{Regional_Indicator}/u;
const WHITESPACE = /^\s$/u;

let segmenter: Intl.Segmenter | null = null;

function isEmojiCodePoint(char: string): boolean {
  if (!char) return false;
  const cp = char.codePointAt(0) ?? 0;
  return (
    EMOJI_PICTOGRAPH.test(char) ||
    EMOJI_MODIFIER.test(char) ||
    REGIONAL_INDICATOR.test(char) ||
    cp === 0xfe0f ||
    cp === 0x200d ||
    cp === 0x20e3
  );
}

/** True when a message body is only emoji and whitespace (never plain text). */
export function isEmojiOnlyMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  let hasEmoji = false;
  for (const char of trimmed) {
    if (WHITESPACE.test(char)) continue;
    if (!isEmojiCodePoint(char)) return false;
    hasEmoji = hasEmoji || EMOJI_PICTOGRAPH.test(char);
  }
  return hasEmoji;
}

/** Grapheme count keeps multi-codepoint emoji (ZWJ, skin tone) as one unit. */
export function countGraphemes(text: string): number {
  if (!text) return 0;
  try {
    segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
    let count = 0;
    for (const _ of segmenter.segment(text)) count += 1;
    return count;
  } catch {
    return Array.from(text).length;
  }
}

/**
 * Splits a token such as `@all🔥` into its mention head and trailing emoji so the
 * red mention styling never wraps (and tints) the emoji itself.
 */
export function splitTrailingEmoji(token: string): { head: string; emoji: string } {
  let end = token.length;
  while (end > 0) {
    let size = 1;
    const last = token.charAt(end - 1);
    // Step over a surrogate pair as one code point.
    if (end >= 2) {
      const prev = token.charCodeAt(end - 2);
      if (prev >= 0xd800 && prev <= 0xdbff && last >= "\udc00" && last <= "\udfff") size = 2;
    }
    const char = token.slice(end - size, end);
    if (!isEmojiCodePoint(char)) break;
    end -= size;
  }
  return { head: token.slice(0, end), emoji: token.slice(end) };
}

/**
 * Inserts an emoji at the caret/selection without dropping the surrounding draft.
 * Returns null when the insert would exceed the configured message length.
 */
export function insertEmojiIntoDraft(
  draft: string,
  emoji: string,
  selection: DraftSelection | null,
  maxLength: number
): EmojiInsertResult | null {
  const length = draft.length;
  let start = selection?.start ?? length;
  let end = selection?.end ?? length;
  start = Math.max(0, Math.min(start, length));
  end = Math.max(start, Math.min(end, length));
  if (!emoji) return null;
  if (length - (end - start) + emoji.length > maxLength) return null;
  const next = draft.slice(0, start) + emoji + draft.slice(end);
  return { next, caret: start + emoji.length };
}
