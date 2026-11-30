import { useRef } from "react";
import { useI18n } from "../i18n";

interface ResizeHandleProps {
  onDelta: (dx: number) => void;
  onCommit: () => void;
  label?: string;
}

/** Draggable vertical 4px splitter for resizing adjacent panels smoothly. */
export function ResizeHandle({ onDelta, onCommit, label }: ResizeHandleProps) {
  const { t } = useI18n();
  const lastXRef = useRef<number | null>(null);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label ?? t("common.actions.resizePanel")}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        lastXRef.current = e.clientX;
      }}
      onPointerMove={(e) => {
        if (lastXRef.current === null) return;
        const dx = e.clientX - lastXRef.current;
        if (dx !== 0) {
          lastXRef.current = e.clientX;
          onDelta(dx);
        }
      }}
      onPointerUp={() => {
        if (lastXRef.current !== null) {
          lastXRef.current = null;
          onCommit();
        }
      }}
      className="group relative z-10 w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-kordon-red/70 active:bg-kordon-red"
    />
  );
}
