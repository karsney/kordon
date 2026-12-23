import { useEffect, useState } from "react";
import { ChatContextMenu, buildInputContextItems, type ContextMenuItem } from "./ChatContextMenu";

const TEXT_INPUT_TYPES = new Set(["text", "search", "url", "email", "tel", "password"]);

function isEditableTarget(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
  if (target instanceof HTMLTextAreaElement) {
    return !target.disabled && !target.readOnly;
  }
  if (target instanceof HTMLInputElement) {
    const type = (target.type || "text").toLowerCase();
    return TEXT_INPUT_TYPES.has(type) && !target.disabled && !target.readOnly;
  }
  return false;
}

function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  if (descriptor?.set) descriptor.set.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Global right-click menu (Cut, Copy, Paste, Select All) for inputs without a custom menu. */
export function GlobalInputContextMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null);

  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      if (!isEditableTarget(e.target)) return;
      e.preventDefault();
      const el = e.target;
      const items = buildInputContextItems(el, (next) => setNativeInputValue(el, next));
      setMenu({ x: e.clientX, y: e.clientY, items });
    };

    document.addEventListener("contextmenu", handleContextMenu);
    return () => document.removeEventListener("contextmenu", handleContextMenu);
  }, []);

  if (!menu) return null;
  return <ChatContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />;
}
