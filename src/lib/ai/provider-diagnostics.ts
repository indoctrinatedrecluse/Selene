/**
 * Provider diagnostics — the single place that knows how to *talk about*
 * provider failures and account state.
 *
 * Everything here runs server-side only: it decrypts vault keys locally, calls
 * the provider's own REST endpoints from this machine, and never logs or
 * returns a key. Keys are never forwarded to any Selene service.
 */

import { AIProvider, getAIKeysMetadata, retrieveAIKeyConfig } from "@/lib/security/secure-vault";
import { CURATED_MODELS, PROVIDER_DESCRIPTORS, PROVIDER_ORDER } from "@/lib/ai/provider-registry";

export type ProviderIssueKind =
  | "missing-key"
  | "invalid-key"
  | "insufficient-credits"
  | "quota-exhausted"
  | "rate-limit"
  | "model-unavailable"
  | "context-length"
  | "network"
  | "provider-outage"
  | "engine-unavailable"
  | "aborted"
  | "unknown";

export interface ProviderIssue {
  kind: ProviderIssueKind;
  /** Short headline for the error card. */
  title: string;
  /** One or two sentences explaining what happened. */
  message: string;
  /** Actionable next step. */
  hint?: string;
  /** Seconds until the caller may retry, when the provider tells us. */
  retryAfterSeconds?: number;
  /** Deep link to the provider console for billing or key management. */
  docsUrl?: string;
}

export interface ProviderBalance {
  /** False when the provider has no public balance endpoint. */
  available: boolean;
  /** Compact chip label, e.g. "12.34 credits" or "not exposed". */
  label: string;
  /** Remaining USD when the provider reports it. */
  amount?: number;
  currency?: string;
  /** Extra context such as "used 4.20 of 20.00 total". */
  detail?: string;
  resetsAt?: string;
  source: string;
}

export interface ProviderProbeResult {
  ok: boolean;
  provider: AIProvider;
  latencyMs: number;
  models: string[];
  modelsTruncated?: boolean;
  /** Whether the requested model id was present in the live list. */
  modelSupported?: boolean | null;
  balance?: ProviderBalance;
  error?: ProviderIssue;
  endpoint?: string;
  checkedAt: number;
}

/** One quota window reported by `agy usage`. */
export interface AntigravityQuotaLimit {
  /** e.g. "Weekly Limit Remaining". */
  label: string;
  /** 0–100 when the CLI reports a percentage. */
  remainingPercent?: number;
  /** ISO timestamp when the window resets. */
  resetsAt?: string;
  /** True when the CLI reports the window as disabled. */
  disabled?: boolean;
  /** Verbatim remainder of the line, for debugging. */
  raw?: string;
}

export interface AntigravityQuotaSnapshot {
  limits: AntigravityQuotaLimit[];
  checkedAt: number;
  error?: string;
}

const PROBE_TIMEOUT_MS = 12_000;
const MODEL_CACHE_MS = 10 * 60_000;
const MAX_MODELS = 300;

export interface ProviderModelCacheEntry {
  models: string[];
  truncated?: boolean;
  checkedAt: number;
  endpoint?: string;
  balance?: ProviderBalance;
}

/** Per-process cache so the chat selector never re-probes on every render. */
const providerModelCache = new Map<AIProvider, ProviderModelCacheEntry>();

/** Removes anything that looks like a credential from an error string. */
export function redactSecrets(text: string): string {
  return text
    .replace(/([?&](?:key|api_key|apikey|token)=)[^&\s"']+/gi, "$1[redacted]")
    .replace(
      /\b(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,}|sk-or-v1-[A-Za-z0-9_-]+)/g,
      "[redacted]"
    );
}

/** Extracts a readable provider payload from a JSON or plain-text error body. */
function extractProviderMessage(bodyText: string): string {
  const text = (bodyText || "").trim();
  if (!text) return "";
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const inner = (parsed.error ?? parsed) as Record<string, unknown>;
    const candidates = [
      inner.message,
      inner.detail,
      (inner.error as Record<string, unknown> | undefined)?.message,
      parsed.message,
    ];
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
    }
  } catch {
    // Not JSON — fall through to the raw body.
  }
  return text.slice(0, 400);
}

function retryAfterSecondsFromHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds);
  const date = Date.parse(value);
  if (!Number.isNaN(date)) {
    const diff = Math.round((date - Date.now()) / 1000);
    return diff > 0 ? diff : undefined;
  }
  return undefined;
}

/** Chooses the quota window that is exhausted first and describes its reset. */
export function quotaResetHint(quota?: AntigravityQuotaSnapshot | null): string | null {
  if (!quota?.limits?.length) return null;
  const exhausted = quota.limits
    .filter((limit) => !limit.disabled && typeof limit.remainingPercent === "number")
    .sort((a, b) => (a.remainingPercent ?? 100) - (b.remainingPercent ?? 100))[0];
  if (!exhausted) return null;
  const percent = Math.max(0, Math.round(exhausted.remainingPercent ?? 0));
  if (!exhausted.resetsAt) {
    return `${exhausted.label} is at ${percent}%.`;
  }
  const reset = new Date(exhausted.resetsAt);
  if (Number.isNaN(reset.getTime())) return `${exhausted.label} is at ${percent}%.`;
  const hours = Math.max(0, Math.round((reset.getTime() - Date.now()) / 3_600_000));
  const when = hours >= 24 ? `${Math.round(hours / 24)} day(s)` : `${hours} hour(s)`;
  return `${exhausted.label}: ${percent}% left, resets in about ${when} (${reset.toISOString().slice(0, 16).replace("T", " ")} UTC).`;
}

/** Classifies an HTTP response from a provider into a friendly issue. */
export function classifyProviderHttpError(
  provider: AIProvider,
  status: number,
  bodyText: string,
  headers?: Headers
): ProviderIssue {
  const descriptor = PROVIDER_DESCRIPTORS[provider];
  const detail = redactSecrets(extractProviderMessage(bodyText));
  const lower = `${bodyText}`.toLowerCase();
  const retryAfter =
    retryAfterSecondsFromHeader(headers?.get("retry-after") ?? null) ??
    retryAfterSecondsFromHeader(headers?.get("x-ratelimit-reset") ?? null);
  const docsUrl = descriptor.consoleUrl;

  const creditsPattern =
    /insufficient (credits|balance)|credit balance is too low|not enough credits|no credits|payment required|billing (hard )?limit|prepay|prepayment|credits (are|were) depleted|balance is (zero|empty)/;
  const keyPattern =
    /api key not valid|invalid api key|incorrect api key|invalid_api_key|api key is invalid|api key expired/;
  const quotaPattern = /resource_exhausted|quota|rate limit|too many requests|usage limit/;
  const modelPattern =
    /model.*(not found|does not exist|unsupported|not supported)|invalid model|unknown model/;
  const contextPattern =
    /context length|maximum context|too many tokens|prompt is too long|context window/;

  if (status === 402 || creditsPattern.test(lower)) {
    // Google AI Studio prepay mode reports an empty wallet as 402/RESOURCE_EXHAUSTED.
    const geminiPrepay = provider === "gemini";
    return {
      kind: "insufficient-credits",
      title: `${descriptor.shortLabel} account is out of credits`,
      message:
        detail ||
        `The ${descriptor.shortLabel} account tied to this key has no remaining balance, so the request was not executed.`,
      hint: geminiPrepay
        ? "Top up the AI Studio project (prepaid credits) at https://ai.studio/projects, then re-run Test Connection. Keys stay on this machine."
        : "Top up the provider account, or switch provider in the vault / model selector. Keys stay on this machine.",
      retryAfterSeconds: retryAfter,
      docsUrl: geminiPrepay ? "https://ai.studio/projects" : docsUrl,
    };
  }

  // Some providers report a dead key as 400 instead of 401/403.
  if (keyPattern.test(lower)) {
    return {
      kind: "invalid-key",
      title: `${descriptor.shortLabel} rejected the API key`,
      message: detail || `The ${descriptor.shortLabel} key stored in the vault was refused.`,
      hint: "Open License & Vault → AI Security Vault, run Test Connection, and paste a fresh key if it fails.",
      docsUrl,
    };
  }

  if (status === 401 || status === 403) {
    if (status === 403 && quotaPattern.test(lower)) {
      return {
        kind: "quota-exhausted",
        title: `${descriptor.shortLabel} quota exhausted`,
        message:
          detail || "The provider refused the request because a quota or rate limit was exceeded.",
        hint: retryAfter
          ? `Retry in about ${Math.ceil(retryAfter / 60)} minute(s).`
          : "Wait for the quota window to reset, or switch provider.",
        retryAfterSeconds: retryAfter,
        docsUrl,
      };
    }
    return {
      kind: "invalid-key",
      title: `${descriptor.shortLabel} rejected the API key`,
      message:
        detail ||
        `The ${descriptor.shortLabel} key stored in the vault is not authorised for this request.`,
      hint: "Open License & Vault → AI Security Vault, run Test Connection, and paste a fresh key if it fails.",
      docsUrl,
    };
  }

  if (status === 429) {
    const exhausted = /insufficient_quota|billing|quota.*(exceed|exhaust)|daily limit/i.test(lower);
    return {
      kind: exhausted ? "quota-exhausted" : "rate-limit",
      title: exhausted
        ? `${descriptor.shortLabel} quota exhausted`
        : `${descriptor.shortLabel} is rate limiting`,
      message:
        detail ||
        (exhausted
          ? "This key has used up its quota window, so further calls fail until it resets."
          : "Too many requests were sent in a short window."),
      hint: retryAfter
        ? `Retry in about ${Math.max(1, Math.ceil(retryAfter / 60))} minute(s).`
        : "Pause briefly and retry, or switch provider.",
      retryAfterSeconds: retryAfter,
      docsUrl,
    };
  }

  if (modelPattern.test(lower) || status === 404) {
    return {
      kind: "model-unavailable",
      title: "That model is not available on this key",
      message: detail || `The ${descriptor.shortLabel} account cannot access the requested model.`,
      hint: "Pick another model (live models are labelled), or press Test Connection in the vault to refresh the list.",
      docsUrl,
    };
  }

  if (contextPattern.test(lower) || status === 413) {
    return {
      kind: "context-length",
      title: "Conversation is too long for this model",
      message: detail || "The prompt plus history exceeded the model's context window.",
      hint: "Start a new chat or trim the document excerpt before retrying.",
    };
  }

  if (status >= 500) {
    return {
      kind: "provider-outage",
      title: `${descriptor.shortLabel} is having trouble`,
      message: detail || `The provider returned HTTP ${status}.`,
      hint: "Retry in a moment; if it persists, switch engine or provider.",
      retryAfterSeconds: Math.max(retryAfter ?? 0, 20),
    };
  }

  return {
    kind: "unknown",
    title: `${descriptor.shortLabel} rejected the request`,
    message: detail || `The provider returned HTTP ${status}.`,
    hint: "Check the model id and key in the vault, then retry.",
    retryAfterSeconds: retryAfter,
    docsUrl,
  };
}

/** Classifies a thrown fetch/SDK error (timeout, DNS, TLS, abort). */
export function classifyProviderFailure(provider: AIProvider, err: unknown): ProviderIssue {
  const descriptor = PROVIDER_DESCRIPTORS[provider];
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const message = redactSecrets(raw);
  const lower = message.toLowerCase();

  if (/abort|cancel/.test(lower)) {
    return {
      kind: "aborted",
      title: "Request cancelled",
      message: "The turn was stopped before the provider finished responding.",
    };
  }

  if (/timeout|timed out|etimedout|und_err/.test(lower)) {
    return {
      kind: "network",
      title: `${descriptor.shortLabel} timed out`,
      message: message || "The provider did not answer within the request window.",
      hint: "Check connectivity, then retry. Very long documents may need a smaller excerpt.",
    };
  }

  if (/enotfound|econnrefused|econnreset|fetch failed|network|dns|socket|tls|certificate/.test(lower)) {
    return {
      kind: "network",
      title: `Cannot reach ${descriptor.shortLabel}`,
      message: message || "The request never reached the provider.",
      hint:
        provider === "custom"
          ? "Confirm the local endpoint is running (Ollama/LM Studio/vLLM) and that the base URL ends with /v1."
          : "Check the network, firewall or proxy, then retry.",
    };
  }

  return {
    kind: "unknown",
    title: `${descriptor.shortLabel} request failed`,
    message: message || "An unexpected error occurred while contacting the provider.",
    hint: "Run Test Connection in License & Vault to inspect the raw provider response.",
  };
}

/** Classifies whichever error shape a provider SDK throws (fetch error or HTTP). */
export function classifyProviderError(provider: AIProvider, err: unknown): ProviderIssue {
  const candidate = (err ?? {}) as {
    statusCode?: number;
    status?: number;
    responseBody?: string;
    body?: string;
    message?: string;
    cause?: { statusCode?: number; status?: number; responseBody?: string; body?: string };
  };
  const status = candidate.statusCode ?? candidate.status;
  if (typeof status === "number") {
    return classifyProviderHttpError(
      provider,
      status,
      candidate.responseBody ?? candidate.body ?? candidate.message ?? ""
    );
  }
  const causeStatus = candidate.cause?.statusCode ?? candidate.cause?.status;
  if (typeof causeStatus === "number") {
    return classifyProviderHttpError(
      provider,
      causeStatus,
      candidate.cause?.responseBody ?? candidate.cause?.body ?? candidate.message ?? ""
    );
  }
  return classifyProviderFailure(provider, err);
}

/** Classifies a failure string coming back from the Antigravity ACP bridge. */
export function classifyAntigravityFailure(
  message: string,
  quota?: AntigravityQuotaSnapshot | null
): ProviderIssue {
  const text = redactSecrets((message || "").replace(/^[\s⚠!:]+/, "").trim());
  const lower = text.toLowerCase();
  const resetHint = quotaResetHint(quota);

  if (
    /quota|usage limit|resource_exhausted|rate limit|too many requests|limit reached|exhausted|429/.test(
      lower
    )
  ) {
    return {
      kind: "quota-exhausted",
      title: "Antigravity quota is exhausted",
      message:
        text ||
        "The Antigravity account has no remaining quota for this window, so the CLI refused the prompt.",
      hint: resetHint
        ? `${resetHint} Switch to the Delphic Oracle engine (BYOK keys stay local) to keep working now.`
        : "Wait for the quota window to reset, or switch to the Delphic Oracle engine with a BYOK key.",
    };
  }

  if (/login|sign in|unauthor|auth|credential|token expired|reauth/.test(lower)) {
    return {
      kind: "invalid-key",
      title: "Antigravity needs a fresh login",
      message: text || "The Antigravity CLI is not authenticated on this machine.",
      hint: "Run `agy login` in a terminal, then press the refresh arrow beside the engine switch.",
    };
  }

  if (/enoent|not recognized|not found|no such file/.test(lower)) {
    return {
      kind: "engine-unavailable",
      title: "Antigravity CLI is not installed",
      message: text || "`agy` could not be found on this host.",
      hint: "Install the Antigravity CLI or set SELENE_AGY_COMMAND to its full path.",
    };
  }

  return {
    kind: "unknown",
    title: "Antigravity turn failed",
    message: text || "The ACP bridge returned an unexpected error.",
    hint: "Retry once; if it keeps failing, re-probe the engine from the chat header.",
  };
}

// ==========================================
// LIVE PROBES
// ==========================================

class ProviderHttpError extends Error {
  readonly status: number;
  readonly bodyText: string;
  readonly headers: Headers;

  constructor(status: number, bodyText: string, headers: Headers) {
    super(`HTTP ${status}`);
    this.name = "ProviderHttpError";
    this.status = status;
    this.bodyText = bodyText;
    this.headers = headers;
  }
}

function normalizeBase(url: string): string {
  return url.replace(/\/+$/, "");
}

function defaultBaseFor(provider: AIProvider): string {
  switch (provider) {
    case "gemini":
      return "https://generativelanguage.googleapis.com/v1beta";
    case "openai":
      return "https://api.openai.com/v1";
    case "anthropic":
      return "https://api.anthropic.com/v1";
    case "deepseek":
      return "https://api.deepseek.com";
    case "openrouter":
      return "https://openrouter.ai/api/v1";
    case "custom":
      return "http://localhost:11434/v1";
    default:
      return "";
  }
}

interface ResolvedProbeConfig {
  apiKey: string;
  endpoint: string;
  model?: string;
  /** True when the key came from the encrypted vault rather than the request. */
  fromVault: boolean;
}

async function resolveProbeConfig(
  provider: AIProvider,
  overrides: { apiKey?: string; endpoint?: string; model?: string } = {}
): Promise<ResolvedProbeConfig> {
  const draftKey = (overrides.apiKey || "").trim();
  const draftEndpoint = (overrides.endpoint || "").trim();
  const draftModel = (overrides.model || "").trim();

  if (draftKey || (draftEndpoint && provider === "custom")) {
    return {
      apiKey: draftKey,
      endpoint: normalizeBase(draftEndpoint || defaultBaseFor(provider)),
      model: draftModel || undefined,
      fromVault: false,
    };
  }

  const stored = await retrieveAIKeyConfig(provider);
  return {
    apiKey: stored?.apiKey || "",
    endpoint: normalizeBase(draftEndpoint || stored?.endpoint || defaultBaseFor(provider)),
    model: draftModel || stored?.model || undefined,
    fromVault: !!stored?.apiKey,
  };
}

async function requestJson(
  url: string,
  headers: Record<string, string>
): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    headers: { Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    cache: "no-store",
  });

  const text = await response.text();
  if (!response.ok) {
    throw new ProviderHttpError(response.status, text, response.headers);
  }
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { raw: text.slice(0, 400) };
  }
}

function authHeaders(provider: AIProvider, apiKey: string): Record<string, string> {
  if (provider === "anthropic") {
    return { "x-api-key": apiKey, "anthropic-version": "2023-06-01" };
  }
  if (provider === "custom" && !apiKey) {
    return {};
  }
  return { Authorization: `Bearer ${apiKey}` };
}

/** Lists the models a key can actually reach, using each provider's own API. */
async function requestModelList(
  provider: AIProvider,
  apiKey: string,
  endpoint: string
): Promise<{ models: string[]; truncated: boolean }> {
  let ids: string[] = [];

  if (provider === "gemini") {
    const payload = await requestJson(
      `${endpoint}/models?pageSize=200&key=${encodeURIComponent(apiKey)}`,
      {}
    );
    const entries = Array.isArray(payload.models) ? payload.models : [];
    ids = entries
      .map((entry) => {
        const model = entry as { name?: string; supportedGenerationMethods?: string[] };
        const methods = model.supportedGenerationMethods;
        if (Array.isArray(methods) && !methods.includes("generateContent")) return "";
        return String(model.name || "").replace(/^models\//, "");
      })
      .filter(Boolean);
  } else {
    const payload = await requestJson(`${endpoint}/models`, authHeaders(provider, apiKey));
    const entries = Array.isArray(payload.data)
      ? payload.data
      : Array.isArray(payload.models)
        ? payload.models
        : [];
    ids = entries
      .map((entry) => {
        if (typeof entry === "string") return entry;
        const model = entry as { id?: string; name?: string };
        return String(model.id || model.name || "");
      })
      .filter(Boolean);
  }

  const unique = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );
  return {
    models: unique.slice(0, MAX_MODELS),
    truncated: unique.length > MAX_MODELS,
  };
}

/** Reads the account balance / credits where the provider exposes one. */
export async function fetchProviderBalance(
  provider: AIProvider,
  apiKey: string,
  endpoint: string
): Promise<ProviderBalance> {
  const unsupported: ProviderBalance = {
    available: false,
    label: "not exposed",
    detail: PROVIDER_DESCRIPTORS[provider].balanceNote,
    source: "unsupported",
  };

  try {
    if (provider === "deepseek") {
      const payload = await requestJson(`${endpoint}/user/balance`, authHeaders(provider, apiKey));
      const infos = Array.isArray(payload.balance_infos)
        ? (payload.balance_infos as Array<Record<string, unknown>>)
        : [];
      const first = infos[0] || {};
      const total = Number(first.total_balance);
      const currency = String(first.currency || "CNY");
      const detail = [
        first.granted_balance !== undefined ? `granted ${first.granted_balance}` : "",
        first.topped_up_balance !== undefined ? `topped up ${first.topped_up_balance}` : "",
      ]
        .filter(Boolean)
        .join(" • ");
      return {
        available: payload.is_available !== false,
        label: Number.isFinite(total)
          ? `${currency === "USD" ? "$" : ""}${total.toFixed(2)} ${currency}`
          : "unknown balance",
        amount: Number.isFinite(total) && currency === "USD" ? total : undefined,
        currency,
        detail: detail || undefined,
        source: "api.deepseek.com/user/balance",
      };
    }

    if (provider === "openrouter") {
      const payload = await requestJson(`${endpoint}/credits`, authHeaders(provider, apiKey));
      const data = (payload.data || {}) as Record<string, unknown>;
      const totalCredits = Number(data.total_credits ?? 0);
      const totalUsage = Number(data.total_usage ?? 0);
      const remaining = totalCredits - (Number.isFinite(totalUsage) ? totalUsage : 0);
      if (!Number.isFinite(remaining) || (totalCredits === 0 && totalUsage === 0)) {
        return {
          available: true,
          label: "no credits",
          amount: 0,
          currency: "USD",
          detail: "OpenRouter reports a zero balance for this key.",
          source: "openrouter.ai/api/v1/credits",
        };
      }
      return {
        available: true,
        label: `${remaining.toFixed(2)} credits`,
        amount: remaining,
        currency: "USD",
        detail: `used $${totalUsage.toFixed(2)} of $${totalCredits.toFixed(2)}`,
        source: "openrouter.ai/api/v1/credits",
      };
    }
  } catch (err) {
    const issue =
      err instanceof ProviderHttpError
        ? classifyProviderHttpError(provider, err.status, err.bodyText, err.headers)
        : classifyProviderFailure(provider, err);
    return {
      available: false,
      label: "unavailable",
      detail: issue.message,
      source: "probe-failed",
    };
  }

  return unsupported;
}

export interface ProviderProbeOptions {
  apiKey?: string;
  endpoint?: string;
  model?: string;
}

/**
 * Model ids that providers silently alias to the endpoint they actually serve.
 * A live `/models` list never contains the alias, which used to make a working
 * saved model look "unsupported" in the vault card.
 */
const MODEL_ALIASES: Partial<Record<AIProvider, Record<string, string>>> = {
  deepseek: {
    "deepseek-chat": "deepseek-flash",
    "deepseek-reasoner": "deepseek-v4-pro",
  },
};

/** Reports whether a saved model id is reachable, following known aliases. */
export function resolveModelSupport(
  provider: AIProvider,
  model: string | undefined,
  liveModels: string[]
): boolean | null {
  if (!model) return null;
  if (liveModels.includes(model)) return true;
  const alias = MODEL_ALIASES[provider]?.[model];
  if (alias && liveModels.includes(alias)) return true;
  // Gemini serves `models/gemini-...` while the selector stores the bare id.
  if (provider === "gemini" && liveModels.includes(`models/${model}`)) return true;
  return false;
}

/** Probes a provider: lists live models, reads the balance, classifies errors. */
export async function probeProvider(
  provider: AIProvider,
  overrides: ProviderProbeOptions = {}
): Promise<ProviderProbeResult> {
  const started = Date.now();
  const config = await resolveProbeConfig(provider, overrides);
  const checkedAt = Date.now();

  if (!config.apiKey && provider !== "custom") {
    return {
      ok: false,
      provider,
      latencyMs: 0,
      models: [],
      error: {
        kind: "missing-key",
        title: `No ${PROVIDER_DESCRIPTORS[provider].shortLabel} key in the vault`,
        message: "This provider has no saved key, so it cannot be tested yet.",
        hint: "Paste a key above and press Save — it is encrypted with AES-256-GCM on this device.",
        docsUrl: PROVIDER_DESCRIPTORS[provider].consoleUrl,
      },
      endpoint: config.endpoint,
      checkedAt,
    };
  }

  try {
    const { models, truncated } = await requestModelList(provider, config.apiKey, config.endpoint);
    const balance = await fetchProviderBalance(provider, config.apiKey, config.endpoint);
    providerModelCache.set(provider, {
      models,
      truncated,
      checkedAt: Date.now(),
      endpoint: config.endpoint,
      balance,
    });
    return {
      ok: true,
      provider,
      latencyMs: Date.now() - started,
      models,
      modelsTruncated: truncated,
      modelSupported: resolveModelSupport(provider, config.model, models),
      balance,
      endpoint: config.endpoint,
      checkedAt: Date.now(),
    };
  } catch (err) {
    const error =
      err instanceof ProviderHttpError
        ? classifyProviderHttpError(provider, err.status, err.bodyText, err.headers)
        : classifyProviderFailure(provider, err);
    return {
      ok: false,
      provider,
      latencyMs: Date.now() - started,
      models: [],
      error,
      endpoint: config.endpoint,
      checkedAt: Date.now(),
    };
  }
}

export interface ProviderCatalogEntry {
  provider: AIProvider;
  configured: boolean;
  models: string[];
  /** Where the list came from: live probe, fresh cache, or the curated defaults. */
  source: "live" | "cache" | "curated";
  checkedAt?: number;
  truncated?: boolean;
  balance?: ProviderBalance;
  error?: ProviderIssue;
}

/**
 * Catalog of models per provider for the chat selector. Live probes are cached
 * for ten minutes; providers without a key fall back to the curated list so the
 * selector is never empty.
 */
export async function getProviderModelCatalog(
  options: { refresh?: boolean; providers?: AIProvider[] } = {}
): Promise<ProviderCatalogEntry[]> {
  const providers = options.providers?.length ? options.providers : PROVIDER_ORDER;
  const metadata = await getAIKeysMetadata();
  const configured = new Map<AIProvider, boolean>(
    metadata.map((entry) => [entry.provider, entry.configured])
  );
  const results: ProviderCatalogEntry[] = [];

  for (const provider of providers) {
    const isConfigured = configured.get(provider) ?? false;
    const cached = providerModelCache.get(provider);
    const fresh = !!cached && Date.now() - cached.checkedAt < MODEL_CACHE_MS;

    if (fresh && !options.refresh) {
      results.push({
        provider,
        configured: isConfigured,
        models: cached!.models,
        source: "cache",
        checkedAt: cached!.checkedAt,
        truncated: cached!.truncated,
        balance: cached!.balance,
      });
      continue;
    }

    if (!isConfigured) {
      results.push({
        provider,
        configured: false,
        models: CURATED_MODELS[provider],
        source: "curated",
      });
      continue;
    }

    const probe = await probeProvider(provider);
    results.push({
      provider,
      configured: true,
      models: probe.ok ? probe.models : CURATED_MODELS[provider],
      source: probe.ok ? "live" : "curated",
      checkedAt: probe.checkedAt,
      truncated: probe.modelsTruncated,
      balance: probe.balance,
      error: probe.error,
    });
  }

  return results;
}
