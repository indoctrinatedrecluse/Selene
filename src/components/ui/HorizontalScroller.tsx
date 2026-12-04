"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export interface HorizontalScrollerProps {
  children: React.ReactNode;
  /** Extra classes for the scrolling element itself. */
  className?: string;
  ariaLabel?: string;
  /** Render chevron affordances at both ends (hidden when nothing overflows). */
  showArrows?: boolean;
}

/**
 * A horizontal strip whose hidden content is always reachable:
 * - vertical wheel over the strip scrolls it sideways (down → right, up → left)
 * - trackpad horizontal gestures keep their native behaviour
 * - scrollbars are suppressed via `.scrollbar-none`
 * - arrows (optional) appear only while the strip actually overflows
 *
 * Used by the top application bar and other dense command rows so buttons are
 * never clipped out of the window when the app is resized or minimized.
 */
export function HorizontalScroller({
  children,
  className = "",
  ariaLabel,
  showArrows = false,
}: HorizontalScrollerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncScrollHints = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll > 2 && el.scrollLeft < maxScroll - 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    syncScrollHints();
    el.addEventListener("scroll", syncScrollHints, { passive: true });
    const observer = new ResizeObserver(syncScrollHints);
    observer.observe(el);
    window.addEventListener("resize", syncScrollHints);
    return () => {
      el.removeEventListener("scroll", syncScrollHints);
      observer.disconnect();
      window.removeEventListener("resize", syncScrollHints);
    };
  }, [syncScrollHints]);

  // A vertical wheel over the strip scrolls it horizontally so hidden controls
  // are never silently unreachable.
  const handleWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return; // native trackpad pan
    el.scrollLeft += event.deltaY;
  }, []);

  const nudge = useCallback((direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction * Math.max(el.clientWidth * 0.6, 160),
      behavior: "smooth",
    });
  }, []);

  const overflowing = canScrollLeft || canScrollRight;

  return (
    <div className="relative flex min-w-0 items-center">
      {showArrows && (
        <button
          type="button"
          onClick={() => nudge(-1)}
          aria-label="Scroll left"
          tabIndex={canScrollLeft ? 0 : -1}
          className={`flex shrink-0 items-center justify-center rounded p-1 text-slate-400 transition-opacity hover:bg-slate-800 hover:text-slate-200 ${
            canScrollLeft ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
      )}

      <div
        ref={scrollRef}
        onWheel={handleWheel}
        role={ariaLabel ? "toolbar" : undefined}
        aria-label={ariaLabel}
        tabIndex={overflowing ? 0 : -1}
        className={`scrollbar-none flex min-w-0 flex-1 items-center overflow-x-auto overflow-y-hidden overscroll-x-contain ${className}`}
      >
        {children}
      </div>

      {showArrows && (
        <button
          type="button"
          onClick={() => nudge(1)}
          aria-label="Scroll right"
          tabIndex={canScrollRight ? 0 : -1}
          className={`flex shrink-0 items-center justify-center rounded p-1 text-slate-400 transition-opacity hover:bg-slate-800 hover:text-slate-200 ${
            canScrollRight ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export default HorizontalScroller;
