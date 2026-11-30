import { getCurrentLocale } from "../i18n/runtime.ts";
import { splitTrailingEmoji } from "./emojiText.ts";

const MENTION_TOKEN = /(?:^|[\s([{])@([^\s@]+)/gu;
const TRAILING_PUNCTUATION = /[.,!?;:…'"”’»)\]}]+$/u;

const normalizeName = (value: string) =>
  value.trim().toLocaleLowerCase(getCurrentLocale());

const cleanToken = (value: string): string => {
  const { head } = splitTrailingEmoji(value);
  return normalizeName(head.replace(TRAILING_PUNCTUATION, ""));
};

/**
 * Mention names found in a message body. The tokenizer mirrors the chat renderer:
 * a mention starts with `@` at the beginning of the text or after whitespace and
 * ends at whitespace/`@`, with trailing punctuation and emoji removed.
 */
export function extractMentionNames(text: string): string[] {
  if (!text) return [];
  const names: string[] = [];
  MENTION_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MENTION_TOKEN.exec(text)) !== null) {
    const name = cleanToken(match[1] ?? "");
    if (name) names.push(name);
  }
  return names;
}

/** True when the message contains an exact `@nickname` token (never a name prefix). */
export function isPersonalMention(text: string, nickname: string): boolean {
  const target = normalizeName(nickname);
  if (!target) return false;
  return extractMentionNames(text).includes(target);
}

export function messageMentionsMember(
  text: string,
  nickname: string,
  clientId: string | undefined,
  mentionIds: Record<string, string> | undefined
): boolean {
  const target = normalizeName(nickname);
  return extractMentionNames(text).some((name) => {
    if (mentionIds && Object.hasOwn(mentionIds, name)) return mentionIds[name] === clientId;
    return name === target;
  });
}

/** True when the message contains the `@all` / `@herkes` broadcast token. */
export function isBroadcastMention(text: string): boolean {
  return extractMentionNames(text).some((name) => name === "all" || name === "herkes");
}
