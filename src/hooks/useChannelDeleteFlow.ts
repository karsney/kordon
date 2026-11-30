import { useEffect, useRef, useState } from "react";
import type { ChannelInfo, ClientToServerMessage } from "../types/protocol";
import { subscribeChannelDeleteError } from "../lib/channelDeleteEvents";

let requestSeq = 0;

/**
 * Owns the delete confirmation state for one room. Success is confirmed by the
 * server's `channels-updated` state (the channel disappears); failures arrive
 * as `CHANNEL_DELETE_*` errors and stay inside the matching dialog only.
 */
export function useChannelDeleteFlow(
  channels: ChannelInfo[] | undefined,
  send: (message: ClientToServerMessage) => void
) {
  const [targetId, setTargetId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const sendingRef = useRef(false);
  const targetRef = useRef<string | null>(null);
  const requestRef = useRef<string | null>(null);
  targetRef.current = targetId;

  const reset = () => {
    sendingRef.current = false;
    requestRef.current = null;
    setSubmitting(false);
  };

  useEffect(
    () =>
      subscribeChannelDeleteError((detail) => {
        if (!sendingRef.current) return;
        if (detail.channelId && detail.channelId !== targetRef.current) return;
        if (detail.requestId && detail.requestId !== requestRef.current) return;
        setError(detail.message);
        reset();
      }),
    []
  );

  useEffect(() => {
    if (targetId && channels && !channels.some((c) => c.id === targetId)) {
      setTargetId(null);
      setError(null);
      reset();
    }
  }, [channels, targetId]);

  const target = targetId ? channels?.find((c) => c.id === targetId) ?? null : null;

  return {
    target,
    error,
    submitting,
    requestDelete: (channelId: string) => {
      setError(null);
      reset();
      setTargetId(channelId);
    },
    cancel: () => {
      setTargetId(null);
      setError(null);
      reset();
    },
    confirm: (pin?: string) => {
      if (!target || sendingRef.current) return;
      const requestId = `channel-delete-${Date.now().toString(36)}-${(requestSeq += 1).toString(36)}`;
      sendingRef.current = true;
      requestRef.current = requestId;
      setError(null);
      setSubmitting(true);
      send({
        type: "channel-delete",
        channelId: target.id,
        requestId,
        ...(target.hasPin ? { pin: (pin ?? "").trim() } : {}),
      });
    },
  };
}
