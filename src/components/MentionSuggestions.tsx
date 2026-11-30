import { Users } from "lucide-react";
import { useI18n } from "../i18n";
import { UserAvatar } from "./UserAvatar";

export interface MentionCandidate {
  id: string;
  label: string;
  color: string;
  avatarUrl?: string;
  offline?: boolean;
}

interface MentionSuggestionsProps {
  candidates: MentionCandidate[];
  onPick: (label: string) => void;
}

/** Autocomplete list above the composer; `@all` gets a dedicated broadcast icon. */
export function MentionSuggestions({ candidates, onPick }: MentionSuggestionsProps) {
  const { t } = useI18n();
  if (candidates.length === 0) return null;

  return (
    <div className="mb-2 overflow-hidden rounded-lg border border-[#2c2e33] bg-[#232428] shadow-xl">
      {candidates.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => onPick(c.label)}
          className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-[#f2f3f5] hover:bg-kordon-red"
        >
          {c.id === "__all__" ? (
            <span
              aria-hidden="true"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#f0b232]/15 text-[#f0b232] ring-1 ring-inset ring-[#f0b232]/35"
            >
              <Users className="h-3.5 w-3.5" />
            </span>
          ) : (
            <UserAvatar
              nickname={c.label}
              avatarColor={c.color}
              avatarUrl={c.avatarUrl}
              size="xs"
              disconnected={c.offline}
            />
          )}
          <span className="font-medium">@{c.label}</span>
          {c.offline && <span className="ml-auto text-[11px] text-[#80848e]">{t("chat.mentions.offline")}</span>}
        </button>
      ))}
    </div>
  );
}
