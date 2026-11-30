import { useRef } from "react";

interface ResizeHandleProps {
  onDelta: (dx: number) => void;
  onCommit: () => void;
  label?: string;
}

/** Draggable vertical 4px splitter for resizing adjacent panels smoothly. */
export function ResizeHandle({ onDelta, onCommit, label = "Paneli yeniden boyutlandır" }: ResizeHandleProps) {
  const lastXRef = useRef<number | null>(null);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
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
