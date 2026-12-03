"use client";

import React, { useState } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  PlugZap,
  Save,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import type { AIKeyMetadata, AIProvider } from "@/lib/security/secure-vault";
import type { ProviderDescriptor } from "@/lib/ai/provider-registry";
import {
  revealProviderKey,
  testProviderConnection,
  type VaultProbeResponse,
} from "@/lib/vault-client";

export interface VaultProviderCardProps {
  provider: AIProvider;
  descriptor: ProviderDescriptor;
  icon: React.ReactNode;
  meta?: AIKeyMetadata;
  /** Draft key typed in the field (not yet saved). */
  value: string;
  onValueChange: (value: string) => void;
  onSave: () => void;
  onDelete: () => void;
  /** True while the save/delete request is in flight. */
  saving?: boolean;
  /** Allow saving without a key (local OpenAI-compatible endpoints). */
  allowEmptyKey?: boolean;
  /** Extra fields rendered above the key row (endpoint, model id). */
  children?: React.ReactNode;
  /** Extra probe payload for custom endpoints. */
  probeDraft?: { endpoint?: string; model?: string };
  /** Notifies the parent when a probe finishes so caches can be refreshed. */
  onProbe?: (result: VaultProbeResponse) => void;
}

export function VaultProviderCard({
  provider,
  descriptor,
  icon,
  meta,
  value,
  onValueChange,
  onSave,
  onDelete,
  saving = false,
  allowEmptyKey = false,
  children,
  probeDraft,
  onProbe,
}: VaultProviderCardProps) {
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showDraft, setShowDraft] = useState(false);
  const [testing, setTesting] = useState(false);
  const [probe, setProbe] = useState<VaultProbeResponse | null>(null);

  const configured = !!meta?.configured;
  const realKeyVisible = !!revealedKey;
  const canSave = allowEmptyKey || !!value.trim();
  const liveModels = probe?.models ?? [];
  const probeOk = probe?.ok === true;

  const handleReveal = async () => {
    if (realKeyVisible) {
      setRevealedKey(null);
      setRevealError(null);
      return;
    }
    setRevealing(true);
    setRevealError(null);
    const result = await revealProviderKey(provider);
    setRevealing(false);
    if (!result.ok || !result.apiKey) {
      setRevealError(result.message || "Could not decrypt the key on this device.");
      return;
    }
    setRevealedKey(result.apiKey);
  };

  const handleCopy = async () => {
    const target = revealedKey;
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked — the key stays visible for manual copy.
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setProbe(null);
    const draftKey = value.trim();
    const result = await testProviderConnection(provider, {
      apiKey: draftKey || undefined,
      endpoint: probeDraft?.endpoint?.trim() || undefined,
      model: probeDraft?.model?.trim() || undefined,
    });
    setTesting(false);
    setProbe(result);
    onProbe?.(result);
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <span className="mt-0.5 shrink-0">{icon}</span>
          <div className="min-w-0">
            <span className="block truncate text-xs font-semibold text-white">
              {descriptor.label}
            </span>
            <p className="truncate text-[10px] text-slate-400">{descriptor.subtitle}</p>
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          {configured ? (
            <>
              <span className="flex max-w-[190px] items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                <span className="truncate">{realKeyVisible ? revealedKey : meta?.masked}</span>
              </span>
              <button
                type="button"
                onClick={() => void handleReveal()}
                disabled={revealing}
                title={realKeyVisible ? "Hide stored key" : "Reveal stored key"}
                className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950/80 px-1.5 py-1 text-[10px] font-medium text-slate-300 transition-colors hover:border-indigo-500/50 hover:text-white disabled:opacity-50"
              >
                {revealing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : realKeyVisible ? (
                  <EyeOff className="h-3 w-3" />
                ) : (
                  <Eye className="h-3 w-3" />
                )}
                <span>{realKeyVisible ? "Hide" : "Reveal"}</span>
              </button>
              {realKeyVisible && (
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  title="Copy key to clipboard"
                  className="rounded-md border border-slate-700 bg-slate-950/80 p-1 text-slate-300 hover:border-indigo-500/50 hover:text-white"
                >
                  {copied ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              )}
            </>
          ) : (
            <span className="font-mono text-[10px] text-slate-500">Not configured</span>
          )}
        </div>
      </div>

      {revealError && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10.5px] leading-snug text-amber-200">
          {revealError}
        </p>
      )}

      {realKeyVisible && (
        <p className="break-all rounded-lg border border-indigo-500/30 bg-indigo-500/5 px-2 py-1.5 font-mono text-[10.5px] leading-snug text-indigo-200">
          {revealedKey}
        </p>
      )}

      {children}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-[190px]">
          <KeyRound className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type={showDraft ? "text" : "password"}
            value={value}
            onChange={(event) => onValueChange(event.target.value)}
            placeholder={configured ? "Enter new key to update..." : descriptor.keyPlaceholder}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-7 pr-8 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setShowDraft((current) => !current)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
            title={showDraft ? "Hide typed key" : "Reveal typed key"}
          >
            {showDraft ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        </div>

        <button
          type="button"
          onClick={onSave}
          disabled={!canSave || saving}
          className="flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-500 disabled:opacity-40"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          <span>Save</span>
        </button>

        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={testing || (!configured && !value.trim())}
          title="Probe the endpoint, list live models and read the balance"
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/50 hover:text-white disabled:opacity-40"
        >
          {testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <PlugZap className="h-3.5 w-3.5" />
          )}
          <span>Test</span>
        </button>

        {configured && (
          <button
            type="button"
            onClick={onDelete}
            className="shrink-0 rounded-lg border border-rose-500/30 bg-rose-950/40 p-1.5 text-rose-300 transition-colors hover:bg-rose-900"
            title={`Delete ${descriptor.shortLabel} key`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {probe && (
        <div
          className={`rounded-lg border px-2 py-1.5 text-[10.5px] leading-snug ${
            probeOk
              ? "border-emerald-500/40 bg-emerald-500/5 text-emerald-200"
              : "border-rose-500/40 bg-rose-500/5 text-rose-200"
          }`}
        >
          <div className="flex items-start gap-1.5">
            {probeOk ? (
              <Check className="mt-px h-3 w-3 shrink-0 text-emerald-400" />
            ) : (
              <TriangleAlert className="mt-px h-3 w-3 shrink-0" />
            )}
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium">
                {probeOk
                  ? probe.error?.title || "Connection OK"
                  : probe.error?.title || "Connection failed"}
              </p>
              <p className="break-words opacity-90">
                {probe.error?.message || probe.message || "No detail returned."}
              </p>
              {probe.error?.hint && <p className="opacity-80">{probe.error.hint}</p>}
              {probeOk && (
                <p className="font-mono text-[10px] opacity-80">
                  {typeof probe.latencyMs === "number" ? `${probe.latencyMs} ms` : "—"} ·{" "}
                  {probe.models?.length ?? 0} models
                  {probe.modelSupported === false ? " · saved model not in list" : ""}
                </p>
              )}
              {probe.balance && (
                <p className="font-mono text-[10px] opacity-80">
                  {probe.balance.available ? `balance ${probe.balance.label}` : probe.balance.label}
                  {probe.balance.detail ? ` · ${probe.balance.detail}` : ""}
                </p>
              )}
              {probe.error?.docsUrl && (
                <a
                  href={probe.error.docsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block font-mono text-[10px] text-sky-300 hover:underline"
                >
                  provider console ↗
                </a>
              )}
            </div>
          </div>

          {probeOk && liveModels.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {liveModels.slice(0, 8).map((model) => (
                <span
                  key={model}
                  className="max-w-[190px] truncate rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200"
                  title={model}
                >
                  {model} <span className="opacity-60">· live</span>
                </span>
              ))}
              {liveModels.length > 8 && (
                <span className="font-mono text-[10px] text-slate-400">
                  +{liveModels.length - 8} more
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
