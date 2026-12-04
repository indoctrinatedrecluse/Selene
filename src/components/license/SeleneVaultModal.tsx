"use client";

import React, { useState } from "react";
import { CheckCircle2, KeyRound, ShieldCheck, TriangleAlert, X, ExternalLink } from "lucide-react";
import { VaultPanel } from "./VaultPanel";

export interface SeleneVaultModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Opens the license/device tab of the full authority modal. */
  onOpenLicense?: () => void;
}

/**
 * Unified, theme-consistent BYOK key vault reachable from the top bar.
 * Wraps {@link VaultPanel} so the exact same save/reveal/test behaviour is
 * available from a dedicated surface instead of hidden licensing tabs.
 */
export function SeleneVaultModal({ isOpen, onClose, onOpenLicense }: SeleneVaultModalProps) {
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(
    null
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Selene API Key Vault"
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-indigo-500/30 bg-slate-950 shadow-2xl shadow-indigo-950/50"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-gradient-to-r from-slate-950 via-indigo-950/40 to-slate-950 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/40 bg-indigo-500/15">
              <KeyRound className="h-4 w-4 text-indigo-300" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-white">API Key Vault</h2>
              <p className="truncate font-mono text-[10px] text-slate-400">
                BYOK • AES-256-GCM • machine-bound • offline-first
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              onClose();
            }}
            aria-label="Close vault"
            className="shrink-0 rounded-lg border border-slate-700 p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {feedback && (
          <div
            className={`flex shrink-0 items-start gap-2 border-b px-4 py-2 text-[11px] ${
              feedback.type === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : "border-rose-500/30 bg-rose-500/10 text-rose-200"
            }`}
          >
            {feedback.type === "success" ? (
              <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0" />
            ) : (
              <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
            )}
            <span className="min-w-0 flex-1">{feedback.message}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="shrink-0 opacity-70 hover:opacity-100"
              aria-label="Dismiss message"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
          <VaultPanel
            onFeedback={setFeedback}
            footer={
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  Chat and diagnostics read these keys from your own device.
                </span>
                {onOpenLicense && (
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      onOpenLicense();
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:border-sky-500/50 hover:text-white"
                  >
                    <ExternalLink className="h-3 w-3" />
                    License &amp; device
                  </button>
                )}
              </div>
            }
          />
        </div>
      </div>
    </div>
  );
}

export default SeleneVaultModal;
