import { useI18n } from "../i18n";
import type { PeerState } from "../types/protocol";

interface ChatReactionsBarProps {
  reactions?: Record<string, string[]>;
  myClientId?: string;
  peers: PeerState[];
  onToggleReaction: (emoji: string) => void;
}

/** Renders interactive reaction pills below a chat message. */
export function ChatReactionsBar({
  reactions,
  myClientId,
  peers,
  onToggleReaction,
}: ChatReactionsBarProps) {
  const { plural } = useI18n();
  if (!reactions) return null;
  const entries = Object.entries(reactions).filter(([, ids]) => ids.length > 0);
  if (entries.length === 0) return null;

  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {entries.map(([emoji, clientIds]) => {
        const reactedByMe = Boolean(myClientId && clientIds.includes(myClientId));
        const names = clientIds
          .map((id) => peers.find((p) => p.clientId === id)?.nickname)
          .filter(Boolean)
          .join(", ");

        return (
          <button
            key={emoji}
            type="button"
            data-reaction-pill={reactedByMe ? "selected" : "idle"}
            aria-pressed={reactedByMe}
            onClick={() => onToggleReaction(emoji)}
            title={names || plural(clientIds.length, "chat.reactions.countTitleOne", "chat.reactions.countTitleOther")}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 transition-colors ${
              reactedByMe
                ? "border-kordon-red/40 bg-kordon-red/10 text-[#f2f3f5] hover:bg-kordon-red/20"
                : "border-[#2f313e] bg-[#23242e] text-[#c5c7d0] hover:border-[#45485a] hover:text-white"
            }`}
          >
            <span className="kordon-emoji text-[16px] leading-none">{emoji}</span>
            <span
              className={`text-[11px] font-semibold tabular-nums ${
                reactedByMe ? "text-[#f4f4f6]" : ""
              }`}
            >
              {clientIds.length}
            </span>
          </button>
        );
      })}
    </div>
  );
}
