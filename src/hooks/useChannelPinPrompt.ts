import { useEffect, useRef, useState } from "react";
import type { ChannelInfo } from "../types/protocol";

export interface ChannelPinRequest {
  channel: ChannelInfo;
  /** Side-chat unlocks keep the voice stage; sidebar unlocks follow the main view. */
  selectView: boolean;
  onResolved?: (channelId: string) => void;
}

interface ChannelPinPromptOptions {
  channels: ChannelInfo[] | undefined;
  clearError: () => void;
  unlockChannel: (
    channelId: string,
    kind: "text" | "voice",
    pin: string,
    options?: { selectView?: boolean }
  ) => void;
}

/**
 * Single owner of the channel PIN prompt shared by the sidebar and the voice
 * side chat. It reuses the session's existing unlock request/error path and
 * closes itself when the requested channel becomes unlocked.
 */
export function useChannelPinPrompt({
  channels,
  clearError,
  unlockChannel,
}: ChannelPinPromptOptions) {
  const [request, setRequest] = useState<ChannelPinRequest | null>(null);
  const requestRef = useRef<ChannelPinRequest | null>(null);
  requestRef.current = request;

  useEffect(() => {
    const pending = requestRef.current;
    if (!pending) return;
    const channel = channels?.find((c) => c.id === pending.channel.id);
    if (!channel) {
      setRequest(null);
      return;
    }
    if (!channel.hasPin || channel.unlocked) {
      setRequest(null);
      pending.onResolved?.(channel.id);
    }
  }, [channels, request]);

  return {
    request,
    open: (channel: ChannelInfo, options: { selectView?: boolean; onResolved?: (id: string) => void } = {}) => {
      const resolved = options.onResolved;
      if (!channel.hasPin || channel.unlocked) {
        clearError();
        resolved?.(channel.id);
        return;
      }
      clearError();
      setRequest({
        channel,
        selectView: options.selectView !== false,
        onResolved: resolved,
      });
    },
    cancel: () => {
      setRequest(null);
      clearError();
    },
    submit: (pin: string) => {
      const pending = requestRef.current;
      if (!pending) return;
      unlockChannel(pending.channel.id, pending.channel.kind, pin, {
        selectView: pending.selectView,
      });
    },
  };
}
