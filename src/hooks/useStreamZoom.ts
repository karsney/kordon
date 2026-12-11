import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject, type WheelEvent } from "react";

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

interface PanOffset {
  x: number;
  y: number;
}

function clampPan(pan: PanOffset, zoom: number, rect: DOMRect | null): PanOffset {
  if (zoom <= MIN_ZOOM || !rect) return { x: 0, y: 0 };
  const maxX = ((zoom - 1) * rect.width) / 2;
  const maxY = ((zoom - 1) * rect.height) / 2;
  return {
    x: Math.max(-maxX, Math.min(maxX, pan.x)),
    y: Math.max(-maxY, Math.min(maxY, pan.y)),
  };
}

/** Smooth 1x-4x zoom toward pointer plus clamped drag-to-pan for stream tiles. */
export function useStreamZoom(
  containerRef: RefObject<HTMLDivElement | null>,
  stream: MediaStream
) {
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [pan, setPan] = useState<PanOffset>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originPan: PanOffset;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const resetZoom = useCallback(() => {
    zoomRef.current = MIN_ZOOM;
    panRef.current = { x: 0, y: 0 };
    setZoom(MIN_ZOOM);
    setPan({ x: 0, y: 0 });
    setIsDragging(false);
    dragStateRef.current = null;
  }, []);

  useEffect(() => {
    resetZoom();
  }, [stream, resetZoom]);

  const zoomBy = useCallback(
    (delta: number, clientX?: number, clientY?: number) => {
      const prevZoom = zoomRef.current;
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round((prevZoom + delta) * 100) / 100));
      if (nextZoom === prevZoom) return;
      const rect = containerRef.current?.getBoundingClientRect() ?? null;
      if (nextZoom <= MIN_ZOOM) {
        resetZoom();
        return;
      }
      let nextPan = panRef.current;
      if (rect && clientX !== undefined && clientY !== undefined) {
        const cx = clientX - rect.left - rect.width / 2;
        const cy = clientY - rect.top - rect.height / 2;
        const ratio = nextZoom / prevZoom;
        nextPan = {
          x: cx - (cx - panRef.current.x) * ratio,
          y: cy - (cy - panRef.current.y) * ratio,
        };
      }
      const clamped = clampPan(nextPan, nextZoom, rect);
      zoomRef.current = nextZoom;
      panRef.current = clamped;
      setZoom(nextZoom);
      setPan(clamped);
    },
    [containerRef, resetZoom]
  );

  const handleWheel = useCallback(
    (e: WheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP, e.clientX, e.clientY);
    },
    [zoomBy]
  );

  const handlePointerDown = useCallback((e: PointerEvent<HTMLDivElement>) => {
    if (zoomRef.current <= MIN_ZOOM || e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest("button,[role='slider']")) return;
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originPan: panRef.current,
      moved: false,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setIsDragging(true);
  }, []);

  const handlePointerMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true;
      }
      const rect = containerRef.current?.getBoundingClientRect() ?? null;
      const clamped = clampPan({ x: drag.originPan.x + dx, y: drag.originPan.y + dy }, zoomRef.current, rect);
      panRef.current = clamped;
      setPan(clamped);
    },
    [containerRef]
  );

  const finishDrag = useCallback((e: PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.moved) suppressClickRef.current = true;
    dragStateRef.current = null;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // ignore if capture was already released
    }
  }, []);

  const consumeDragClick = useCallback(() => {
    if (!suppressClickRef.current) return false;
    suppressClickRef.current = false;
    return true;
  }, []);

  return {
    zoom,
    pan,
    isDragging,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    zoomStep: ZOOM_STEP,
    zoomBy,
    resetZoom,
    handleWheel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp: finishDrag,
    handlePointerCancel: finishDrag,
    consumeDragClick,
  };
}
