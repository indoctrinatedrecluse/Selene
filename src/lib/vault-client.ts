/**
 * Client helpers for the encrypted AI key vault.
 *
 * Every call goes through `apiFetch` and therefore hits the *local* Selene
 * backend; keys are decrypted on this machine and never leave it. Read-only
 * helpers (catalog/balance) are safe on hosted deployments, while `reveal` is
 * refused there by the API route itself.
 */

import { apiFetch } from "@/lib/api-client";
import type { AIProvider } from "@/lib/ai/provider-registry";
import type {
  ProviderBalance,
  ProviderIssue,
  ProviderProbeResult,
} from "@/lib/ai/provider-diagnostics";

export interface VaultModelCatalogEntry {
  provider: AIProvider;
  configured: boolean;
  models: string[];
  /** `live` = queried just now, `cache` = probed <10 min ago, `curated` = fallback. */
  source: "live" | "cache" | "curated";
  checkedAt?: number;
  truncated?: boolean;
  balance?: ProviderBalance;
  error?: ProviderIssue;
}

export interface VaultProbeResponse {
  success: boolean;
  message?: string;
  /** Present when the vault route ran the probe. */
  ok?: boolean;
  provider?: AIProvider;
  latencyMs?: number;
  models?: string[];
  modelsTruncated?: boolean;
  modelSupported?: boolean | null;
  balance?: ProviderBalance;
  error?: ProviderIssue;
  endpoint?: string;
  checkedAt?: number;
}

export interface VaultRevealResponse {
  ok: boolean;
  apiKey?: string;
  endpoint?: string;
  model?: string;
  message?: string;
  /** HTTP status so callers can distinguish "not stored" (404) from "blocked" (403). */
  status?: number;
}

/** Reads the per-provider model catalog used by the chat selector. */
export async function fetchVaultModelCatalog(
  options: { refresh?: boolean; provider?: AIProvider } = {}
): Promise<VaultModelCatalogEntry[]> {
  const params = new URLSearchParams();
  if (options.refresh) params.set("refresh", "1");
  if (options.provider) params.set("provider", options.provider);
  const query = params.toString();
  try {
    const response = await apiFetch(`/api/vault/models${query ? `?${query}` : ""}`, {
      cache: "no-store",
    });
    if (!response.ok) return [];
    const data = (await response.json()) as {
      success?: boolean;
      providers?: VaultModelCatalogEntry[];
    };
    return data.success && Array.isArray(data.providers) ? data.providers : [];
  } catch {
    return [];
  }
}

/**
 * Tests a provider connection. Pass a draft key to validate it *before* saving,
 * or omit it to test the key that is already in the vault.
 */
export async function testProviderConnection(
  provider: AIProvider,
  draft: { apiKey?: string; endpoint?: string; model?: string } = {}
): Promise<VaultProbeResponse> {
  try {
    const response = await apiFetch("/api/vault/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, ...draft }),
    });
    const data = (await response.json()) as VaultProbeResponse & { details?: string };
    if (!response.ok) {
      return {
        success: false,
        message: data.message || data.details || `Probe failed (HTTP ${response.status}).`,
        error: data.error,
      };
    }
    return data;
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : "The connection test could not run.",
    };
  }
}

/** Reveals the stored (decrypted) key for one provider, on explicit request. */
export async function revealProviderKey(provider: AIProvider): Promise<VaultRevealResponse> {
  try {
    const response = await apiFetch("/api/vault/reveal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider }),
      cache: "no-store",
    });
    const data = (await response.json()) as {
      success?: boolean;
      apiKey?: string;
      endpoint?: string;
      model?: string;
      message?: string;
    };
    if (!response.ok || !data.success || !data.apiKey) {
      return {
        ok: false,
        message: data.message || `Could not reveal the key (HTTP ${response.status}).`,
        status: response.status,
      };
    }
    return {
      ok: true,
      apiKey: data.apiKey,
      endpoint: data.endpoint,
      model: data.model,
      status: response.status,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "The reveal request failed.",
    };
  }
}

/** Convenience alias so UI code can share the probe result type. */
export type VaultProbeResult = ProviderProbeResult;
