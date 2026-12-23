import * as React from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { cn } from "../../lib/utils";

export const Slider = React.forwardRef<
  React.ComponentRef<typeof SliderPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>
>(({ className, onWheel, onPointerDown, ...props }, ref) => {
  const handleWheel = (e: React.WheelEvent<HTMLSpanElement>) => {
    onWheel?.(e);
    if (e.defaultPrevented || props.disabled || !props.onValueChange) return;
    if (e.deltaY === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const min = Number(props.min ?? 0);
    const max = Number(props.max ?? 100);
    const step = Number(props.step ?? 1) || 1;
    const current = props.value?.[0] ?? props.defaultValue?.[0] ?? min;
    const rawNext = current + (e.deltaY < 0 ? step : -step);
    const clamped = Math.max(min, Math.min(max, Math.round(rawNext * 1000) / 1000));
    if (clamped === current) return;
    props.onValueChange([clamped]);
    props.onValueCommit?.([clamped]);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    onPointerDown?.(e);
    const thumb = e.currentTarget.querySelector<HTMLElement>('[role="slider"]');
    if (thumb && document.activeElement !== thumb) {
      thumb.focus({ preventScroll: true });
    }
  };

  return (
    <SliderPrimitive.Root
      ref={ref}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      className={cn(
        "relative flex w-full touch-none select-none items-center py-1 data-[disabled]:opacity-45",
        className
      )}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-[#3a3c42]">
        <SliderPrimitive.Range className="absolute h-full bg-kordon-red" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb className="block h-3.5 w-3.5 rounded-full border border-[#111214] bg-[#f2f3f5] shadow transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 data-[disabled]:hover:scale-100" />
    </SliderPrimitive.Root>
  );
});
Slider.displayName = "Slider";
