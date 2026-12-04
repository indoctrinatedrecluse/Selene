/**
 * Provider registry — client-safe metadata shared by the vault UI, the chat
 * model selector and the server-side diagnostics probe.
 *
 * This module must stay free of Node-only imports so client components can
 * import it directly. Secrets never live here; only public metadata, curated
 * model ids and approximate pricing used for local cost estimates.
 */

import type { AIProvider } from "@/lib/security/secure-vault";

export type { AIProvider };

/** Display order used by the vault and the model selector. */
export const PROVIDER_ORDER: AIProvider[] = [
  "gemini",
  "openai",
  "anthropic",
  "deepseek",
  "openrouter",
  "custom",
];

export interface ProviderDescriptor {
  id: AIProvider;
  label: string;
  shortLabel: string;
  /** Tailwind text colour used for chips and icons. */
  accent: string;
  subtitle: string;
  /** Placeholder shown in the vault key field. */
  keyPlaceholder: string;
  /** Where operators can mint or inspect this key. */
  consoleUrl?: string;
  /** Human explanation of why no balance endpoint exists. */
  balanceNote?: string;
}

export const PROVIDER_DESCRIPTORS: Record<AIProvider, ProviderDescriptor> = {
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    shortLabel: "Gemini",
    accent: "text-sky-400",
    subtitle: "Titan Pythia • multimodal & ultra-fast reasoning",
    keyPlaceholder: "AIzaSy...",
    consoleUrl: "https://aistudio.google.com/apikey",
    balanceNote:
      "Google does not expose a per-key balance API — usage is billed in Google Cloud Console.",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    shortLabel: "OpenAI",
    accent: "text-emerald-400",
    subtitle: "Olympian Scribe • frontier multimodal intelligence",
    keyPlaceholder: "sk-...",
    consoleUrl: "https://platform.openai.com/usage",
    balanceNote:
      "OpenAI exposes billing only to organisation admin keys, so credits are shown in the dashboard.",
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    shortLabel: "Claude",
    accent: "text-purple-400",
    subtitle: "Athena Synthesizer • architectural depth & code elegance",
    keyPlaceholder: "sk-ant-...",
    consoleUrl: "https://console.anthropic.com/settings/billing",
    balanceNote: "Anthropic does not publish a balance endpoint — check Console → Billing.",
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek R1 / V3",
    shortLabel: "DeepSeek",
    accent: "text-blue-400",
    subtitle: "Daedalus Reasoner • deep mathematical & logic proofs",
    keyPlaceholder: "sk-...",
    consoleUrl: "https://platform.deepseek.com/top_up",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter Nexus",
    shortLabel: "OpenRouter",
    accent: "text-cyan-400",
    subtitle: "Unified Gateway • 200+ frontier & open-weights models",
    keyPlaceholder: "sk-or-v1-...",
    consoleUrl: "https://openrouter.ai/settings/credits",
  },
  custom: {
    id: "custom",
    label: "Custom OpenAI-Compatible",
    shortLabel: "Custom",
    accent: "text-amber-400",
    subtitle: "Local / sovereign • Ollama, LM Studio, vLLM or a private mesh",
    keyPlaceholder: "API key (or leave empty if local)",
    balanceNote:
      "Self-hosted endpoints have no billing API — cost is treated as zero (local compute).",
  },
};

/**
 * Offline model lists used before any live probe succeeds. Live probes append
 * their results on top of these, clearly marked as dynamically queried.
 */
export const CURATED_MODELS: Record<AIProvider, string[]> = {
  gemini: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
  openai: ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "o4-mini"],
  anthropic: [
    "claude-3-5-sonnet-20241022",
    "claude-3-5-haiku-20241022",
    "claude-sonnet-4-20250514",
  ],
  deepseek: ["deepseek-chat", "deepseek-reasoner", "deepseek-flash", "deepseek-v4-pro"],
  openrouter: ["google/gemini-2.5-flash", "anthropic/claude-sonnet-4", "openai/gpt-4o"],
  custom: ["llama3", "qwen2.5-coder", "mistral"],
};

export interface ModelPricing {
  /** USD per 1M input (prompt) tokens. */
  input: number;
  /** USD per 1M output (completion) tokens. */
  output: number;
  /** Free/local models report cost zero. */
  free?: boolean;
}

/**
 * Approximate list prices in USD per million tokens. Values are deliberately
 * conservative and only used to render an "estimated" cost badge — never for
 * billing. Unknown models simply produce no estimate.
 */
const PRICING: Array<{ match: RegExp; pricing: ModelPricing }> = [
  { match: /^gemini-2\.5-flash/, pricing: { input: 0.3, output: 2.5 } },
  { match: /^gemini-2\.5-pro/, pricing: { input: 1.25, output: 10 } },
  { match: /^gemini-2\.0-flash/, pricing: { input: 0.1, output: 0.4 } },
  { match: /^gpt-4o-mini/, pricing: { input: 0.15, output: 0.6 } },
  { match: /^gpt-4o/, pricing: { input: 2.5, output: 10 } },
  { match: /^gpt-4\.1/, pricing: { input: 2, output: 8 } },
  { match: /^o4-mini/, pricing: { input: 1.1, output: 4.4 } },
  { match: /^claude-3-5-sonnet/, pricing: { input: 3, output: 15 } },
  { match: /^claude-3-5-haiku/, pricing: { input: 0.8, output: 4 } },
  { match: /^claude-sonnet-4/, pricing: { input: 3, output: 15 } },
  { match: /^claude-opus-4/, pricing: { input: 15, output: 75 } },
  { match: /^deepseek-chat/, pricing: { input: 0.27, output: 1.1 } },
  { match: /^deepseek-reasoner/, pricing: { input: 0.55, output: 2.19 } },
  // Newer DeepSeek V4 endpoints exposed by /models (verified live 2026-12).
  { match: /^deepseek-flash/, pricing: { input: 0.27, output: 1.1 } },
  { match: /^deepseek-v4-pro/, pricing: { input: 0.55, output: 2.19 } },
];

export function lookupPricing(
  provider: AIProvider,
  model: string | undefined
): ModelPricing | null {
  if (provider === "custom") return { input: 0, output: 0, free: true };
  if (!model) return null;
  // OpenRouter ids look like `vendor/model`; price the trailing segment.
  const candidate = provider === "openrouter" ? model.split("/").pop() || model : model;
  const hit = PRICING.find((entry) => entry.match.test(candidate.toLowerCase()));
  return hit ? hit.pricing : null;
}

/** Estimates USD spend for a single turn. Returns `null` when pricing is unknown. */
export function estimateUsageCost(
  provider: AIProvider,
  model: string | undefined,
  inputTokens: number | undefined,
  outputTokens: number | undefined
): number | null {
  const pricing = lookupPricing(provider, model);
  if (!pricing) return null;
  const input = (inputTokens ?? 0) / 1_000_000;
  const output = (outputTokens ?? 0) / 1_000_000;
  const total = input * pricing.input + output * pricing.output;
  return Number.isFinite(total) ? Number(total.toFixed(6)) : null;
}

/** Encodes a selector value: `gemini:gemini-2.5-flash`. */
export function formatModelSelection(
  provider: AIProvider | null | undefined,
  model: string
): string {
  if (!provider) return model;
  return `${provider}:${model}`;
}

export interface ModelSelection {
  provider?: AIProvider;
  model?: string;
}

/** Decodes `provider:model` while tolerating plain model ids and OpenRouter slashes. */
export function parseModelSelection(value: string | null | undefined): ModelSelection {
  const raw = (value || "").trim();
  if (!raw) return {};
  const separator = raw.indexOf(":");
  if (separator <= 0) return { model: raw };
  const prefix = raw.slice(0, separator) as AIProvider;
  if (!PROVIDER_ORDER.includes(prefix)) return { model: raw };
  const model = raw.slice(separator + 1).trim();
  return model ? { provider: prefix, model } : { provider: prefix };
}

export function formatTokenCount(tokens: number | undefined | null): string {
  if (tokens === undefined || tokens === null || !Number.isFinite(tokens)) return "—";
  if (tokens < 1000) return String(Math.round(tokens));
  if (tokens < 1_000_000) {
    const thousands = tokens / 1000;
    return `${thousands >= 100 ? Math.round(thousands) : Number(thousands.toFixed(1))}k`;
  }
  return `${Number((tokens / 1_000_000).toFixed(2))}M`;
}

export function formatUsd(
  amount: number | undefined | null,
  options: { compact?: boolean } = {}
): string {
  if (amount === undefined || amount === null || !Number.isFinite(amount)) return "—";
  if (amount === 0) return "$0";
  const abs = Math.abs(amount);
  if (abs < 0.01) return options.compact ? "< $0.01" : `$${amount.toFixed(4)}`;
  if (abs < 1) return `$${amount.toFixed(3)}`;
  return `$${amount.toFixed(2)}`;
}

/** Relative "resets in" label used by quota chips. */
export function formatResetAt(iso: string | undefined | null): string | null {
  if (!iso) return null;
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return null;
  const diffMs = target.getTime() - Date.now();
  if (diffMs <= 0) return "reset due";
  const minutes = Math.round(diffMs / 60000);
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in ${hours}h`;
  return `in ${Math.round(hours / 24)}d`;
}
