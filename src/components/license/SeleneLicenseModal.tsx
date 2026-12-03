"use client";

import React, { useState } from "react";
import {
  X,
  Key,
  Shield,
  Eye,
  EyeOff,
  Copy,
  Check,
  AlertCircle,
  Sparkles,
  Crown,
  Terminal,
  Clock,
  Trash2,
  ExternalLink,
  Laptop,
  Lock,
  Bot,
  Cpu,
  Globe,
  Server,
  Zap,
} from "lucide-react";
import { SeleneTitanLogo } from "@/components/brand/SeleneTitanLogo";
import type { LicenseStatus, LicenseTier } from "@/lib/licensing/license-service";
import type { AIKeyMetadata, AIProvider } from "@/lib/security/secure-vault";
import {
  PROVIDER_DESCRIPTORS,
  PROVIDER_ORDER,
} from "@/lib/ai/provider-registry";
import { VaultProviderCard } from "./VaultProviderCard";
import { SeleneLicenseBadge } from "./SeleneLicenseBadge";
import { apiFetch, setCachedLicenseToken } from "@/lib/api-client";

/** Draft values per provider; nothing leaves the browser until Save. */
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

interface SeleneLicenseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLicenseUpdated: (status: LicenseStatus) => void;
  status: LicenseStatus | null;
  forcedLock?: boolean;
}

export function SeleneLicenseModal({
  isOpen,
  onClose,
  onLicenseUpdated,
  status,
  forcedLock = false,
}: SeleneLicenseModalProps) {
  const [activeTab, setActiveTab] = useState<"license" | "ai-vault">("license");
  const [licenseKey, setLicenseKey] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [revealKey, setRevealKey] = useState(false);
  const [revealPassword, setRevealPassword] = useState(false);
  const [copiedHwid, setCopiedHwid] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeactivating, setIsDeactivating] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // AI Key Vault States
  const [aiKeys, setAiKeys] = useState<AIKeyMetadata[]>([]);
  const [providerDrafts, setProviderDrafts] =
    useState<Record<AIProvider, ProviderDraft>>(createEmptyDrafts);
  const [savingProvider, setSavingProvider] = useState<string | null>(null);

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

  // Auto-detect tier prefix as user types
  const trimmedKey = licenseKey.trim().toUpperCase();
  const detectedTier: LicenseTier = trimmedKey.startsWith("ADM-")
    ? "ADMIN"
    : trimmedKey.startsWith("DEV-")
    ? "DEV"
    : trimmedKey.startsWith("USER-")
    ? "USER"
    : "TRIAL";

  const isUserOrDev = detectedTier === "USER" || detectedTier === "DEV";

  const handleClose = () => {
    setFeedback(null);
    setLicenseKey("");
    setUsername("");
    setPassword("");
    setProviderDrafts(createEmptyDrafts());
    onClose();
  };

  if (!isOpen) return null;

  const loadAiKeys = async () => {
    try {
      const res = await apiFetch("/api/vault/keys");
      if (res.ok) {
        const data = await res.json();
        setAiKeys(data);
      }
    } catch {
      // Ignore
    }
  };

  const handleSaveAiKey = async (provider: AIProvider) => {
    const draft = providerDrafts[provider];
    // Local OpenAI-compatible endpoints are allowed without a key.
    const keyVal = draft.key.trim() || (provider === "custom" ? "local-bearer-token" : "");
    if (!keyVal) return;
    setSavingProvider(provider);
    setFeedback(null);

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
        setFeedback({ type: "success", message: data.message });
        if (data.keys) setAiKeys(data.keys);
        setProviderDrafts((current) => ({
          ...current,
          [provider]: { ...current[provider], key: "" },
        }));
        window.dispatchEvent(new Event("selene:vault-updated"));
      } else {
        setFeedback({ type: "error", message: data.message || "Failed to save key in vault." });
      }
    } catch (err: unknown) {
      console.warn("Vault encryption error:", err);
      setFeedback({ type: "error", message: "Failed to store key securely in the local vault. Please try again." });
    } finally {
      setSavingProvider(null);
    }
  };

  const handleDeleteAiKey = async (provider: AIProvider) => {
    if (!confirm(`Are you sure you want to remove the ${provider.toUpperCase()} API key from your secure vault?`)) {
      return;
    }
    setSavingProvider(provider);
    setFeedback(null);

    try {
      const res = await apiFetch("/api/vault/keys", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setFeedback({ type: "success", message: data.message });
        if (data.keys) setAiKeys(data.keys);
        window.dispatchEvent(new Event("selene:vault-updated"));
      }
    } catch (err: unknown) {
      console.warn("Vault deletion error:", err);
      setFeedback({ type: "error", message: "Failed to remove key from the vault. Please try again." });
    } finally {
      setSavingProvider(null);
    }
  };

  const handleCopyHwid = () => {
    if (status?.hwid) {
      navigator.clipboard.writeText(status.hwid);
      setCopiedHwid(true);
      setTimeout(() => setCopiedHwid(false), 2000);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setIsSubmitting(true);

    try {
      const res = await apiFetch("/api/license/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          licenseKey: trimmedKey,
          username: isUserOrDev ? username.trim() : undefined,
          password: isUserOrDev ? password : undefined,
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setFeedback({
          type: "error",
          message: data.message || "Failed to activate license. Please check your credentials.",
        });
      } else {
        setFeedback({
          type: "success",
          message: data.message || "License successfully activated!",
        });
        if (data.license) {
          if (data.license.licenseToken) {
            setCachedLicenseToken(data.license.licenseToken);
          }
          onLicenseUpdated(data.license);
        }
        if (!forcedLock) {
          setTimeout(() => {
            handleClose();
          }, 1500);
        }
      }
    } catch (err: unknown) {
      console.warn("Activation error:", err);
      setFeedback({
        type: "error",
        message: "Unable to reach the license validation service. Please verify your internet connection and try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeactivate = async () => {
    if (!confirm("Are you sure you want to remove this license? The seat will be released and your software will revert to 60-day trial mode.")) {
      return;
    }

    setFeedback(null);
    setIsDeactivating(true);

    try {
      const res = await apiFetch("/api/license/deactivate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });

      const data = await res.json();

      if (res.ok && data.success) {
        setFeedback({
          type: "success",
          message: data.message || "License removed. Reverted to 60-day trial.",
        });

        const statusRes = await apiFetch("/api/license/status");
        if (statusRes.ok) {
          const newStatus = await statusRes.json();
          if (newStatus.licenseToken) {
            setCachedLicenseToken(newStatus.licenseToken);
          }
          onLicenseUpdated(newStatus);
        }
      } else {
        setFeedback({
          type: "error",
          message: data.message || "Failed to remove license from registry.",
        });
      }
    } catch (err: unknown) {
      console.warn("Deactivation error:", err);
      setFeedback({
        type: "error",
        message: "Unable to reach the license authority. Please verify your internet connection and try again.",
      });
    } finally {
      setIsDeactivating(false);
    }
  };

  const isCurrentPaid = status && status.type !== "TRIAL";

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-in fade-in duration-200">
      <div
        className="relative flex max-h-[92vh] min-h-[380px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-indigo-500/30 bg-[#080C16] text-slate-200 shadow-[0_0_50px_rgba(30,58,138,0.35)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with Selene Moon Titan glow */}
        <div className="flex items-center justify-between px-6 py-4.5 bg-gradient-to-r from-slate-900 via-[#0B132B] to-slate-900 border-b border-indigo-500/20">
          <div className="flex items-center gap-3">
            <SeleneTitanLogo size="sm" glow={true} />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-white tracking-wide font-sans">
                  Selene Security, License & Vault
                </h2>
                <SeleneLicenseBadge status={status} />
              </div>
              <p className="text-xs text-sky-400/80 font-serif italic">
                Hardware-bound AES-256-GCM & Windows Registry persistence
              </p>
            </div>
          </div>
          {!forcedLock && (
            <button
              onClick={handleClose}
              type="button"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Navigation Tabs */}
        {!forcedLock && (
          <div className="flex flex-wrap items-center gap-2 overflow-x-auto border-b border-slate-800 bg-slate-950/70 px-4 pt-2.5 sm:px-6">
            <button
              type="button"
              onClick={() => setActiveTab("license")}
              className={`flex items-center gap-2 px-4 py-2 border-b-2 font-medium text-xs transition-colors cursor-pointer ${
                activeTab === "license"
                  ? "border-sky-400 text-sky-300 bg-sky-500/10"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Product License & Devices</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab("ai-vault");
                loadAiKeys();
              }}
              className={`flex items-center gap-2 px-4 py-2 border-b-2 font-medium text-xs transition-colors cursor-pointer ${
                activeTab === "ai-vault"
                  ? "border-indigo-400 text-indigo-300 bg-indigo-500/10"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Lock className="w-3.5 h-3.5 text-indigo-400" />
              <span>AI Security Vault</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-indigo-900/60 border border-indigo-500/30 text-indigo-300 font-mono">
                AES-256
              </span>
            </button>
          </div>
        )}

        {/* Modal Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
          {/* Feedback Banner */}
          {feedback && (
            <div
              className={`p-3 rounded-xl border flex items-start gap-2.5 text-xs animate-in slide-in-from-top-1 ${
                feedback.type === "success"
                  ? "bg-emerald-950/60 border-emerald-500/50 text-emerald-200"
                  : "bg-rose-950/60 border-rose-500/50 text-rose-200"
              }`}
            >
              {feedback.type === "success" ? (
                <Sparkles className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              )}
              <div className="leading-relaxed">{feedback.message}</div>
            </div>
          )}

          {/* TAB 1: PRODUCT LICENSE */}
          {(activeTab === "license" || forcedLock) && (
            <div className="space-y-5">
              {/* Current Status Card */}
              <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800/80 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Active License State
                  </span>
                  <span className="text-xs font-mono text-indigo-400">
                    Windows HKCU\Software\Selene
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
                    <div className="text-slate-400 text-[11px] mb-1">Tier / Edition</div>
                    <div className="font-semibold text-white flex items-center gap-1.5">
                      {status?.type === "ADMIN" && <Crown className="w-3.5 h-3.5 text-amber-400" />}
                      {status?.type === "DEV" && <Terminal className="w-3.5 h-3.5 text-purple-400" />}
                      {status?.type === "USER" && <Shield className="w-3.5 h-3.5 text-teal-400" />}
                      {status?.type === "TRIAL" && <Clock className="w-3.5 h-3.5 text-amber-400" />}
                      <span>{status?.type || "TRIAL"} EDITION</span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
                    <div className="text-slate-400 text-[11px] mb-1">Validity / Leeway</div>
                    <div className="font-semibold text-sky-300">
                      {status?.daysRemaining && status.daysRemaining > 3000
                        ? "Perpetual / Lifetime"
                        : `${status?.daysRemaining ?? 0} days remaining`}
                    </div>
                  </div>
                </div>

                {/* Hardware ID (HWID) Display */}
                <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-950/90 border border-indigo-500/20 text-xs">
                  <div className="flex items-center gap-2 overflow-hidden">
                    <Laptop className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    <span className="text-slate-400 shrink-0">Device HWID:</span>
                    <span className="font-mono text-indigo-200 truncate select-all">
                      {status?.hwid || "Computing..."}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyHwid}
                    title="Copy Hardware ID"
                    className="flex items-center gap-1 px-2 py-1 ml-2 rounded bg-indigo-950/70 border border-indigo-500/40 text-[11px] text-indigo-300 hover:text-white hover:bg-indigo-900 transition-colors shrink-0"
                  >
                    {copiedHwid ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedHwid ? "Copied" : "Copy"}</span>
                  </button>
                </div>

                {/* If Paid License is active, show masked key and remove button */}
                {isCurrentPaid && (
                  <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                    <div className="text-xs">
                      <span className="text-slate-400">Assigned Key: </span>
                      <span className="font-mono text-slate-300 font-semibold">{status?.maskedKey}</span>
                      <span className="ml-2 text-[10px] text-emerald-400 font-mono">
                        (AES-256 Protected)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleDeactivate}
                      disabled={isDeactivating}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-xs text-rose-300 hover:bg-rose-900/60 hover:border-rose-400 transition-all cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{isDeactivating ? "Reverting..." : "Remove License & Revert to Trial"}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Enter License Form */}
              <form onSubmit={handleActivate} className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                      <Key className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Enter License Key</span>
                    </label>
                    <span className="text-[11px] text-slate-400 font-mono">
                      ADM-xxxx, DEV-xxxx, or USER-xxxx
                    </span>
                  </div>

                  <div className="relative">
                    <input
                      type={revealKey ? "text" : "password"}
                      value={licenseKey}
                      onChange={(e) => setLicenseKey(e.target.value)}
                      placeholder="e.g. ADM-XXXX-XXXX-XXXX"
                      required
                      className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-slate-950 border border-slate-700/80 text-white font-mono text-sm placeholder:text-slate-600 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setRevealKey(!revealKey)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 transition-colors"
                      title={revealKey ? "Hide key digits" : "Reveal key digits"}
                    >
                      {revealKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  {/* Detected Tier Hint */}
                  {licenseKey.length >= 3 && (
                    <div className="mt-2 text-[11px]">
                      {detectedTier === "ADMIN" && (
                        <div className="flex items-center gap-1.5 text-amber-300 bg-amber-950/40 p-2 rounded-lg border border-amber-500/30">
                          <Crown className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                          <span>
                            <strong>Admin License detected:</strong> No username or password required. Your hardware HWID will be node-locked.
                          </span>
                        </div>
                      )}
                      {detectedTier === "DEV" && (
                        <div className="flex items-center gap-1.5 text-purple-300 bg-purple-950/40 p-2 rounded-lg border border-purple-500/30">
                          <Terminal className="w-3.5 h-3.5 shrink-0 text-purple-400" />
                          <span>
                            <strong>Developer License detected:</strong> Please provide your registered account username and password below.
                          </span>
                        </div>
                      )}
                      {detectedTier === "USER" && (
                        <div className="flex items-center gap-1.5 text-teal-300 bg-teal-950/40 p-2 rounded-lg border border-teal-500/30">
                          <Shield className="w-3.5 h-3.5 shrink-0 text-teal-400" />
                          <span>
                            <strong>Standard User License detected:</strong> Please enter your assigned username and password below.
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Username and Password for USER and DEV tiers */}
                {isUserOrDev && (
                  <div className="space-y-3 p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 animate-in fade-in duration-200">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">
                        Assigned Username
                      </label>
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="Enter account username"
                        required={isUserOrDev}
                        className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700/80 text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">
                        Account Password
                      </label>
                      <div className="relative">
                        <input
                          type={revealPassword ? "text" : "password"}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter activation password"
                          required={isUserOrDev}
                          className="w-full px-3 py-2 pr-10 rounded-lg bg-slate-900 border border-slate-700/80 text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
                        />
                        <button
                          type="button"
                          onClick={() => setRevealPassword(!revealPassword)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 transition-colors"
                          title={revealPassword ? "Hide password" : "Show password"}
                        >
                          {revealPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting || !licenseKey.trim()}
                  className="w-full py-2.5 px-4 rounded-xl font-medium text-sm text-white bg-gradient-to-r from-indigo-600 via-sky-600 to-indigo-600 hover:from-indigo-500 hover:to-sky-500 disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_0_20px_rgba(99,102,241,0.4)] transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span>{isSubmitting ? "Validating & Binding Device..." : "Activate & Bind License"}</span>
                </button>
              </form>
            </div>
          )}

          {/* TAB 2: AI SECURITY VAULT */}
          {activeTab === "ai-vault" && !forcedLock && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-gradient-to-r from-indigo-950/40 via-purple-950/30 to-slate-900 border border-indigo-500/30 text-xs space-y-1.5">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <Lock className="w-4 h-4 text-indigo-400" />
                  <span>Hardware-Bound AI Security Vault</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed font-sans">
                  API keys are encrypted using <strong>AES-256-GCM</strong> with 100,000 PBKDF2 rounds (SHA-512) keyed to this specific computer&apos;s Hardware ID and Windows user account. Persists permanently in <code>HKCU\Software\Selene\Vault</code> across uninstalls.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-[10.5px] text-slate-400">
                <span className="flex items-center gap-1.5">
                  <Shield className="h-3 w-3 shrink-0 text-emerald-400" />
                  Keys never leave this device. Test probes the provider straight from your machine.
                </span>
                <span className="font-mono text-slate-500">AES-256-GCM · PBKDF2 100k</span>
              </div>

              {PROVIDER_ORDER.map((provider) => {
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
                        setFeedback({
                          type: "success",
                          message: `${descriptor.shortLabel}: ${result.models?.length ?? 0} live models · ${balance}`,
                        });
                        // Refresh the chat selector's live model groups.
                        window.dispatchEvent(new Event("selene:vault-updated"));
                      } else {
                        setFeedback({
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
                            onChange={(event) =>
                              setDraftField("custom", "endpoint", event.target.value)
                            }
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
                            onChange={(event) =>
                              setDraftField("custom", "model", event.target.value)
                            }
                            placeholder={meta?.model || "llama3"}
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-white focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </VaultProviderCard>
                );
              })}
            </div>
          )}

          {/* Support / Contact info */}
          <div className="pt-3 border-t border-slate-800/80 text-center text-[11px] text-slate-400 space-y-1">
            <p>
              Need a license or seat extension? Contact copyright holder <strong>Abhishek Mitra</strong>.
            </p>
            <div className="flex items-center justify-center gap-3 text-sky-400">
              <a
                href="mailto:abmitra1999@gmail.com"
                className="hover:underline flex items-center gap-1"
              >
                abmitra1999@gmail.com
              </a>
              <span>•</span>
              <a
                href="https://portfolio-flutter-78bcf.web.app/"
                target="_blank"
                rel="noreferrer"
                className="hover:underline flex items-center gap-1"
              >
                <span>Portfolio Contact Form</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
