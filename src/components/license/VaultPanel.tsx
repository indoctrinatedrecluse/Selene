"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  CheckCircle2,
  Cpu,
  Globe,
  KeyRound,
  Lock,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Zap,
} from "lucide-react";
import type { AIKeyMetadata, AIProvider } from "@/lib/security/secure-vault";
import { PROVIDER_DESCRIPTORS, PROVIDER_ORDER } from "@/lib/ai/provider-registry";
import { VaultProviderCard } from "./VaultProviderCard";
import { apiFetch } from "@/lib/api-client";

/** Draft values per provider; nothing leaves the device until Save. */
interface ProviderDraft {
  key: string;
  endpoint: string;
  model: string;
}

const EMPTY_DRAFT: ProviderDraft = { key: "", endpoint: "", model: "" };

const PROVIDER_ICONS: Record<AIProvider, React.ReactNode> = {
  gemini: <Bot className="h-4 w-4 text-sky-400" />,
  openai: <Cpu className="h-4 w-4 text-emerald-400" />,
  anthropic: <Shield className="h-4 w-4 text-purple-400" />,
  deepseek: <Zap className="h-4 w-4 text-blue-400" />,
  openrouter: <Globe className="h-4 w-4 text-cyan-400" />,
  custom: <Server className="h-4 w-4 text-amber-400" />,
};

function createEmptyDrafts(): Record<AIProvider, ProviderDraft> {
  return {
    gemini: { ...EMPTY_DRAFT },
    openai: { ...EMPTY_DRAFT },
    anthropic: { ...EMPTY_DRAFT },
    deepseek: { ...EMPTY_DRAFT },
    openrouter: { ...EMPTY_DRAFT },
    custom: { ...EMPTY_DRAFT },
  };
}

export interface VaultPanelProps {
  /** Called with a human summary after every save/delete/probe. */
  onFeedback?: (feedback: { type: "success" | "error"; message: string } | null) => void;
  /** Optional footer slot (e.g. "manage license" button). */
  footer?: React.ReactNode;
}

/**
 * Unified BYOK API-key vault: store, mask, reveal, copy and probe provider keys.
 * Every key is AES-256-GCM encrypted with a machine-bound key before it is
 * written to the registry (Windows) or the per-user Selene data directory.
 */
export function VaultPanel({ onFeedback, footer }: VaultPanelProps) {
  const [aiKeys, setAiKeys] = useState<AIKeyMetadata[]>([]);
  const [providerDrafts, setProviderDrafts] =
    useState<Record<AIProvider, ProviderDraft>>(createEmptyDrafts);
  const [savingProvider, setSavingProvider] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [onlyConfigured, setOnlyConfigured] = useState(false);

  const notify = useCallback(
    (value: { type: "success" | "error"; message: string } | null) => {
      onFeedback?.(value);
    },
    [onFeedback]
  );

  const loadAiKeys = useCallback(async (): Promise<AIKeyMetadata[] | null> => {
    try {
      const res = await apiFetch("/api/vault/keys", { cache: "no-store" });
      const data = await res.json();
      return Array.isArray(data.keys) ? (data.keys as AIKeyMetadata[]) : null;
    } catch {
      // Vault unavailable (offline) — cards fall back to "Not configured".
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const apply = (keys: AIKeyMetadata[] | null) => {
      if (cancelled) return;
      if (keys) setAiKeys(keys);
      setLoading(false);
    };
    loadAiKeys().then(apply);
    const handler = () => {
      loadAiKeys().then(apply);
    };
    window.addEventListener("selene:vault-updated", handler);
    return () => {
      cancelled = true;
      window.removeEventListener("selene:vault-updated", handler);
    };
  }, [loadAiKeys]);

  const setDraftField = (
    provider: AIProvider,
    field: keyof ProviderDraft,
    value: string
  ) => {
    setProviderDrafts((current) => ({
      ...current,
      [provider]: { ...current[provider], [field]: value },
    }));
  };

  const handleSaveAiKey = async (provider: AIProvider) => {
    const draft = providerDrafts[provider];
    const keyVal = draft.key.trim();
    if (!keyVal && provider !== "custom") {
      notify({ type: "error", message: "Paste an API key before saving." });
      return;
    }
    setSavingProvider(provider);
    notify(null);
    try {
      const res = await apiFetch("/api/vault/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          apiKey: keyVal,
          endpoint: draft.endpoint.trim() || undefined,
          model: draft.model.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        notify({ type: "success", message: data.message });
        if (data.keys) setAiKeys(data.keys);
        setProviderDrafts((current) => ({
          ...current,
          [provider]: { ...current[provider], key: "" },
        }));
        window.dispatchEvent(new Event("selene:vault-updated"));
      } else {
        notify({
          type: "error",
          message:
            data.message ||
            (res.status === 403
              ? "Hosted deployments refuse key writes — run Selene on your own machine."
              : "Failed to save key in vault."),
        });
      }
    } catch (err: unknown) {
      console.warn("Vault encryption error:", err);
      notify({
        type: "error",
        message: "Failed to store the key securely in the local vault. Please try again.",
      });
    } finally {
      setSavingProvider(null);
    }
  };

  const handleDeleteAiKey = async (provider: AIProvider) => {
    if (
      !confirm(
        `Are you sure you want to remove the ${provider.toUpperCase()} API key from your secure vault?`
      )
    ) {
      return;
    }
    setSavingProvider(provider);
    notify(null);
    try {
      const res = await apiFetch("/api/vault/keys", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        notify({ type: "success", message: data.message });
        if (data.keys) setAiKeys(data.keys);
        window.dispatchEvent(new Event("selene:vault-updated"));
      } else {
        notify({ type: "error", message: data.message || "Failed to remove key." });
      }
    } catch (err: unknown) {
      console.warn("Vault deletion error:", err);
      notify({ type: "error", message: "Failed to remove key from the vault. Please try again." });
    } finally {
      setSavingProvider(null);
    }
  };

  const configuredCount = aiKeys.filter((entry) => entry.configured).length;

  const visibleProviders = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return PROVIDER_ORDER.filter((provider) => {
      const meta = aiKeys.find((entry) => entry.provider === provider);
      if (onlyConfigured && !meta?.configured) return false;
      if (!needle) return true;
      const descriptor = PROVIDER_DESCRIPTORS[provider];
      return (
        descriptor.label.toLowerCase().includes(needle) ||
        descriptor.shortLabel.toLowerCase().includes(needle) ||
        provider.includes(needle)
      );
    });
  }, [aiKeys, onlyConfigured, query]);

  return (
    <div className="space-y-3.5">
      <div className="rounded-xl border border-indigo-500/30 bg-gradient-to-r from-indigo-950/40 via-purple-950/30 to-slate-900 p-3.5 text-xs space-y-1.5">
        <div className="flex items-center gap-2 font-semibold text-white">
          <Lock className="h-4 w-4 text-indigo-400" />
          <span>Hardware-Bound AI Key Vault</span>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-400 font-sans">
          Keys are sealed with <strong>AES-256-GCM</strong> (100,000 PBKDF2 rounds, SHA-512)
          bound to this computer&apos;s hardware ID and user account, then stored in{" "}
          <code className="text-slate-300">HKCU\Software\Selene\Vault</code> on Windows (a
          per-user file elsewhere). They survive reboots, updates, uninstall and reinstall,
          and are never uploaded anywhere.
        </p>
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] font-mono">
          <span
            className={`flex items-center gap-1 rounded-full border px-2 py-0.5 ${
              configuredCount > 0
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-slate-700 bg-slate-900 text-slate-400"
            }`}
          >
            <CheckCircle2 className="h-3 w-3" />
            {configuredCount}/{PROVIDER_ORDER.length} providers configured
          </span>
          <span className="flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-400">
            <ShieldCheck className="h-3 w-3 text-emerald-400" />
            Keys never leave this machine
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-[180px]">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a provider (Gemini, DeepSeek, OpenAI...)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-7 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => setOnlyConfigured((current) => !current)}
          className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
            onlyConfigured
              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
              : "border-slate-700 bg-slate-950 text-slate-300 hover:text-white"
          }`}
        >
          <KeyRound className="h-3.5 w-3.5" />
          <span>Configured only</span>
        </button>
      </div>

      {loading && aiKeys.length === 0 ? (
        <p className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px] text-slate-400">
          Reading the local key vault...
        </p>
      ) : visibleProviders.length === 0 ? (
        <p className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px] text-slate-400">
          No providers match this filter.
        </p>
      ) : (
        visibleProviders.map((provider) => {
          const descriptor = PROVIDER_DESCRIPTORS[provider];
          const meta = aiKeys.find((entry) => entry.provider === provider);
          const draft = providerDrafts[provider];
          return (
            <VaultProviderCard
              key={provider}
              provider={provider}
              descriptor={descriptor}
              icon={PROVIDER_ICONS[provider]}
              meta={meta}
              value={draft.key}
              onValueChange={(value) => setDraftField(provider, "key", value)}
              onSave={() => void handleSaveAiKey(provider)}
              onDelete={() => void handleDeleteAiKey(provider)}
              saving={savingProvider === provider}
              allowEmptyKey={provider === "custom"}
              probeDraft={{ endpoint: draft.endpoint, model: draft.model }}
              onProbe={(result) => {
                if (result.ok) {
                  const balance = result.balance?.available
                    ? `balance ${result.balance.label}`
                    : result.balance?.label || "balance unavailable";
                  notify({
                    type: "success",
                    message: `${descriptor.shortLabel}: ${result.models?.length ?? 0} live models · ${balance}`,
                  });
                  window.dispatchEvent(new Event("selene:vault-updated"));
                } else {
                  notify({
                    type: "error",
                    message:
                      result.error?.message ||
                      result.message ||
                      `${descriptor.shortLabel} connection test failed.`,
                  });
                }
              }}
            >
              {provider === "custom" && (
                <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                  <div className="min-w-0">
                    <label className="mb-1 block text-[10px] text-slate-400">
                      Base URL endpoint
                    </label>
                    <input
                      type="text"
                      value={draft.endpoint}
                      onChange={(event) => setDraftField("custom", "endpoint", event.target.value)}
                      placeholder={meta?.endpoint || "http://localhost:11434/v1"}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="mb-1 block text-[10px] text-slate-400">
                      Default model id
                    </label>
                    <input
                      type="text"
                      value={draft.model}
                      onChange={(event) => setDraftField("custom", "model", event.target.value)}
                      placeholder={meta?.model || "llama3"}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </VaultProviderCard>
          );
        })
      )}

      {footer}
    </div>
  );
}

export default VaultPanel;

