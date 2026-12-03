"use client";

/**
 * Small layout helpers shared by the resizable panels.
 *
 * Extensions must stay usable at any window size: every drag is clamped to a
 * sane range and persisted, and panels observe their own width so labels can
 * collapse instead of overflowing.
 */

import { useEffect, useRef, useState } from "react";

export const CHAT_DOCK_LIMITS = { min: 340, max: 760 } as const;
export const CHAT_SIDEBAR_LIMITS = { min: 148, max: 320 } as const;
/** Minimum editor width that must survive to the left of the chat dock. */
const MIN_EDITOR_WIDTH = 420;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function readStoredNumber(key: string, fallback: number): number {
  if (typeof window === "undefined") return fallback;
  const raw = Number(window.localStorage.getItem(key));
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

export function storeNumber(key: string, value: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Storage unavailable — resizing still works for this session.
  }
}

/** Viewport-aware upper bound so the dock never squeezes the editor away. */
export function maxDockWidthForViewport(): number {
  if (typeof window === "undefined") return CHAT_DOCK_LIMITS.max;
  const available = window.innerWidth - MIN_EDITOR_WIDTH;
  return clamp(available, CHAT_DOCK_LIMITS.min, CHAT_DOCK_LIMITS.max);
}

/**
 * Observes an element's width so components can switch to a compact layout
 * before text or buttons spill out of the panel.
 */
export function useContainerWidth<T extends HTMLElement>(): {
  ref: React.RefObject<T | null>;
  width: number;
} {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setWidth(element.getBoundingClientRect().width);
    update();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { ref, width };
}
