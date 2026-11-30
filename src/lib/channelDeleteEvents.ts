import type { ServerErrorInput } from "../i18n/serverErrors";

export interface ChannelDeleteErrorDetail {
  message: string;
  serverError?: ServerErrorInput;
  /** Requested channel id echoed by the server, when available. */
  channelId?: string;
  /** Client-generated correlation id echoed by the server, when available. */
  requestId?: string;
}

type ChannelDeleteErrorListener = (detail: ChannelDeleteErrorDetail) => void;

const listeners = new Set<ChannelDeleteErrorListener>();

/** Routes server-side channel-delete failures to the matching confirmation dialog. */
export function emitChannelDeleteError(detail: string | ChannelDeleteErrorDetail): void {
  const normalized = typeof detail === "string" ? { message: detail } : detail;
  for (const listener of listeners) listener(normalized);
}

export function subscribeChannelDeleteError(listener: ChannelDeleteErrorListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
