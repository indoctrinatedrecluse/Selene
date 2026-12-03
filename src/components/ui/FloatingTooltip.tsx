"use client";

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

type TooltipSide = "top" | "bottom";

interface FloatingTooltipProps {
  /** Tooltip body. Plain text or inline JSX. */
  label: React.ReactNode;
  /** Optional keyboard chord rendered inside a keycap chip (e.g. "Ctrl+B"). */
  shortcut?: string;
  /** Preferred placement relative to the trigger. Defaults to "bottom". */
  side?: TooltipSide;
  /** Hover intent delay in milliseconds. */
  delay?: number;
  /** Disable the tooltip without removing the trigger. */
  disabled?: boolean;
  /** The trigger element. Wrapped in an inline-flex span so refs always work. */
  children: React.ReactElement;
  className?: string;
}

const VIEWPORT_MARGIN = 8;
const GAP = 8;

/**
 * Portal-rendered floating tooltip.
 *
 * Native `title` attributes cannot be themed and are clipped the moment a
 * trigger lives inside an `overflow-x: auto` toolbar, so every Editor Command
 * Button uses this component instead. The bubble is appended to `document.body`
 * with fixed positioning, which keeps it visible above scroll containers,
 * sticky bars and transformed parents.
 */
export function FloatingTooltip({
  label,
  shortcut,
  side = "bottom",
  delay = 220,
  disabled = false,
  children,
  className,
}: FloatingTooltipProps) {
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });

  // The bubble only mounts after hover intent, which never happens during SSR,
  // so a portal target check is enough to stay hydration-safe.
  const canPortal = typeof document !== "undefined";

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const position = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;

    const rect = anchor.getBoundingClientRect();
    const bubble = bubbleRef.current;
    const bubbleWidth = bubble?.offsetWidth ?? 0;
    const bubbleHeight = bubble?.offsetHeight ?? 0;

    const centeredLeft = rect.left + rect.width / 2 - bubbleWidth / 2;
    const maxLeft = window.innerWidth - bubbleWidth - VIEWPORT_MARGIN;
    const left = Math.min(Math.max(centeredLeft, VIEWPORT_MARGIN), Math.max(maxLeft, VIEWPORT_MARGIN));

    let top =
      side === "bottom" ? rect.bottom + GAP : rect.top - bubbleHeight - GAP;

    // Flip when there is not enough room on the preferred side.
    if (side === "bottom" && top + bubbleHeight > window.innerHeight - VIEWPORT_MARGIN) {
      top = rect.top - bubbleHeight - GAP;
    } else if (side === "top" && top < VIEWPORT_MARGIN) {
      top = rect.bottom + GAP;
    }

    setCoords({
      left,
      top: Math.min(Math.max(top, VIEWPORT_MARGIN), Math.max(window.innerHeight - bubbleHeight - VIEWPORT_MARGIN, VIEWPORT_MARGIN)),
    });
  }, [side]);

  const show = useCallback(() => {
    if (disabled) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setIsVisible(true);
    }, delay);
  }, [delay, disabled]);

  const hide = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setIsVisible(false);
  }, []);

  // Measure + place the bubble after it enters the DOM, then keep it anchored.
  useEffect(() => {
    if (!isVisible) return;
    position();

    const handle = () => position();
    window.addEventListener("scroll", handle, true);
    window.addEventListener("resize", handle);
    document.addEventListener("keydown", handle);
    return () => {
      window.removeEventListener("scroll", handle, true);
      window.removeEventListener("resize", handle);
      document.removeEventListener("keydown", handle);
    };
  }, [isVisible, position]);

  useEffect(() => {
    if (!isVisible) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [isVisible, hide]);

  return (
    <>
      <span
        ref={anchorRef}
        className={`inline-flex ${className ?? ""}`}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onPointerDown={hide}
      >
        {children}
      </span>

      {canPortal && isVisible && !disabled
        ? createPortal(
            <div
              ref={bubbleRef}
              role="tooltip"
              style={{ left: coords.left, top: coords.top }}
              className="selene-tooltip-in pointer-events-none fixed z-[9999] max-w-[280px] rounded-lg border border-sky-500/30 bg-slate-950/95 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-slate-100 shadow-xl shadow-sky-950/40 backdrop-blur-md"
            >
              <span className="align-middle">{label}</span>
              {shortcut ? (
                <kbd className="ml-2 inline-flex items-center rounded border border-slate-700 bg-slate-800/90 px-1.5 py-px font-mono text-[10px] text-slate-300">
                  {shortcut}
                </kbd>
              ) : null}
            </div>,
            document.body
          )
        : null}
    </>
  );
}

export default FloatingTooltip;
