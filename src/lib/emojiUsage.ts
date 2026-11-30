const USAGE_KEY = "kordon.emojiUsage.v2";
const LEGACY_KEY = "kordon.recentEmojis.v1";
const DEFAULT_EMOJIS = ["👍", "😂", "🔥", "❤️", "👀", "💀", "🫡", "🎉"];
const MAX_TRACKED_EMOJIS = 96;

type EmojiUse = [emoji: string, count: number];
let usage: EmojiUse[] | undefined;

function loadUsage(): EmojiUse[] {
  if (usage) return usage;
  try {
    const saved = localStorage.getItem(USAGE_KEY);
    if (saved) {
      const parsed: unknown = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        return (usage = parsed.filter((entry): entry is EmojiUse =>
          Array.isArray(entry) && typeof entry[0] === "string" && entry[0].length > 0 &&
          Number.isSafeInteger(entry[1]) && entry[1] > 0
        ).slice(0, MAX_TRACKED_EMOJIS));
      }
    }
    const legacy: unknown = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? "[]");
    if (Array.isArray(legacy)) {
      return (usage = [...new Set(legacy.filter((value): value is string =>
        typeof value === "string" && value.length > 0
      ))].slice(0, 8).map((emoji) => [emoji, 1]));
    }
  } catch {
    // Temporary storage failures still allow personalization in this session.
  }
  return (usage = []);
}

export function getFrequentEmojis(limit: number): string[] {
  const ranked = [...loadUsage()].sort((a, b) => b[1] - a[1]).map(([emoji]) => emoji);
  return [...new Set([...ranked, ...DEFAULT_EMOJIS])].slice(0, limit);
}

export function recordEmojiUse(emoji: string): void {
  const previous = loadUsage();
  const count = previous.find(([value]) => value === emoji)?.[1] ?? 0;
  const updated: EmojiUse[] = [[emoji, count + 1], ...previous.filter(([value]) => value !== emoji)];
  usage = updated.slice(0, MAX_TRACKED_EMOJIS);
  try {
    localStorage.setItem(USAGE_KEY, JSON.stringify(usage));
  } catch {
    // Continue using the in-memory history.
  }
}
