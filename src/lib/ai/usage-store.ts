/**
 * Session-level token & cost accounting for the chat dock.
 *
 * Totals are per transcript and stored in localStorage so reopening a chat keeps
 * showing what it has cost so far. Values are best-effort: BYOK providers report
 * exact token counts, ACP engines report an estimate flagged as such.
 */

import type { ChatMessageUsage } from "@/lib/ai/chat-history";
import { formatTokenCount, formatUsd } from "@/lib/ai/provider-registry";

export const CHAT_USAGE_STORAGE_KEY = "selene.chat.usage.v1";

export interface SessionUsageTotals {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  turns: number;
  /** Turns whose token counts were estimated rather than reported. */
  estimatedTurns: number;
  updatedAt: number;
}

type UsageMap = Record<string, SessionUsageTotals>;

function readMap(): UsageMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CHAT_USAGE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as UsageMap;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeMap(map: UsageMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CHAT_USAGE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Storage full or unavailable — telemetry is non-critical.
  }
}

export function readSessionUsage(sessionId: string | null | undefined): SessionUsageTotals | null {
  if (!sessionId) return null;
  return readMap()[sessionId] ?? null;
}

export function recordSessionUsage(
  sessionId: string | null | undefined,
  usage: ChatMessageUsage
): SessionUsageTotals | null {
  if (!sessionId) return null;
  const map = readMap();
  const previous: SessionUsageTotals =
    map[sessionId] ??
    {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      turns: 0,
      estimatedTurns: 0,
      updatedAt: 0,
    };

  const inputTokens = Math.max(0, usage.inputTokens ?? 0);
  const outputTokens = Math.max(0, usage.outputTokens ?? 0);
  const totalTokens =
    usage.totalTokens ?? (inputTokens + outputTokens > 0 ? inputTokens + outputTokens : 0);
  const next: SessionUsageTotals = {
    inputTokens: previous.inputTokens + inputTokens,
    outputTokens: previous.outputTokens + outputTokens,
    totalTokens: previous.totalTokens + totalTokens,
    costUsd: Number((previous.costUsd + (usage.costUsd ?? 0)).toFixed(6)),
    turns: previous.turns + 1,
    estimatedTurns: previous.estimatedTurns + (usage.estimated ? 1 : 0),
    updatedAt: Date.now(),
  };

  map[sessionId] = next;
  writeMap(map);
  return next;
}

export function clearSessionUsage(sessionId: string | null | undefined): void {
  if (!sessionId) return;
  const map = readMap();
  delete map[sessionId];
  writeMap(map);
}

/** Compact summary for the composer footer, e.g. `12.4k tok · ~$0.0042`. */
export function formatSessionUsage(totals: SessionUsageTotals | null): string | null {
  if (!totals || totals.turns === 0) return null;
  const tokens = formatTokenCount(totals.totalTokens);
  if (totals.costUsd > 0) return `${tokens} tok · ~${formatUsd(totals.costUsd, { compact: true })}`;
  return `${tokens} tok`;
}
