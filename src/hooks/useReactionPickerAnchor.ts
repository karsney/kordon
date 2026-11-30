import { useEffect, useState, type RefObject } from "react";
import type { ChatMessage } from "../types/protocol";

interface UseReactionPickerAnchorOptions {
  messages: ChatMessage[];
  channelId: string;
  /** Message currently being inline-edited; replaces its body and toolbar. */
  editingId: string | null;
  /** Scroll container that owns the anchored message rows. */
  listRef: RefObject<HTMLDivElement | null>;
}

/**
 * Owns "which message has its emoji picker open" and dismisses it whenever the
 * anchor stops being valid: channel switch, message deletion, inline edit, or a
 * scroll/resize that pushes the row completely out of the message list.
 */
export function useReactionPickerAnchor({
  messages,
  channelId,
  editingId,
  listRef,
}: UseReactionPickerAnchorOptions) {
  const [openId, setOpenId] = useState<string | null>(null);

  // A different channel never shares anchors with the previous view.
  useEffect(() => {
    setOpenId(null);
  }, [channelId]);

  useEffect(() => {
    if (openId && !messages.some((m) => m.id === openId && m.channelId === channelId)) {
      setOpenId(null);
    }
  }, [messages, openId, channelId]);

  useEffect(() => {
    if (editingId && editingId === openId) setOpenId(null);
  }, [editingId, openId]);

  useEffect(() => {
    if (!openId) return;
    const list = listRef.current;
    if (!list) return;

    const dismissIfDetached = () => {
      const trigger = document
        .getElementById(`msg-${openId}`)
        ?.querySelector<HTMLElement>("[data-reaction-anchor]");
      if (!trigger) {
        setOpenId(null);
        return;
      }
      const listRect = list.getBoundingClientRect();
      const triggerRect = trigger.getBoundingClientRect();
      if (triggerRect.bottom <= listRect.top || triggerRect.top >= listRect.bottom) {
        setOpenId(null);
      }
    };

    list.addEventListener("scroll", dismissIfDetached, { passive: true });
    let resizeFrame = 0;
    const handleResize = () => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(dismissIfDetached);
    };
    window.addEventListener("resize", handleResize);
    return () => {
      list.removeEventListener("scroll", dismissIfDetached);
      window.removeEventListener("resize", handleResize);
      cancelAnimationFrame(resizeFrame);
    };
  }, [openId, listRef]);

  return { openId, setOpenId };
}
