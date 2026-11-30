import { useCallback, useEffect, useState } from "react";

interface TypingEntry {
  channelId: string;
  clientId: string;
  nickname: string;
  expiresAt: number;
}

const TYPING_TTL_MS = 3500;

export function useTypingIndicators() {
  const [entries, setEntries] = useState<TypingEntry[]>([]);

  useEffect(() => {
    if (entries.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setEntries((prev) => {
        const next = prev.filter((e) => e.expiresAt > now);
        return next.length === prev.length ? prev : next;
      });
    }, 600);
    return () => window.clearInterval(timer);
  }, [entries.length]);

  const markTyping = useCallback(
    (channelId: string, clientId: string, nickname: string) => {
      const expiresAt = Date.now() + TYPING_TTL_MS;
      setEntries((prev) => [
        ...prev.filter(
          (e) => !(e.channelId === channelId && e.clientId === clientId)
        ),
        { channelId, clientId, nickname, expiresAt },
      ]);
    },
    []
  );

  const clearPeerTyping = useCallback((clientId: string) => {
    setEntries((prev) => prev.filter((e) => e.clientId !== clientId));
  }, []);

  const clearAllTyping = useCallback(() => setEntries([]), []);

  const getTypingNames = useCallback(
    (channelId: string, currentNickname?: (clientId: string) => string | undefined) => {
      const now = Date.now();
      return entries
        .filter((e) => e.channelId === channelId && e.expiresAt > now)
        .map((e) => currentNickname?.(e.clientId) ?? e.nickname);
    },
    [entries]
  );

  return { markTyping, clearPeerTyping, clearAllTyping, getTypingNames };
}
