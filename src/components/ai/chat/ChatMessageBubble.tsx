"use client";

import React, { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileInput,
  KeyRound,
  Loader2,
  Brain,
  ShieldQuestion,
  Terminal,
  Globe,
  Wrench,
  TriangleAlert,
  Zap,
  X,
} from "lucide-react";
import type { ChatMessage, ChatToolCall } from "@/lib/ai/chat-history";
import { formatTokenCount, formatUsd } from "@/lib/ai/provider-registry";
import { MarkdownLite } from "./MarkdownLite";

interface ChatMessageBubbleProps {
  message: ChatMessage;
  isStreaming?: boolean;
  onInsert?: (markdown: string) => void;
  /** Resolve a pending approval-gated tool call. */
  onToolDecision?: (callId: string, decision: "approve" | "deny") => void;
  /** Tool call currently being executed after approval. */
  decidingCallId?: string | null;
  /** Opens the License & Vault modal from an error card. */
  onOpenVault?: () => void;
}

const TOOL_LABELS: Record<string, string> = {
  insert_markdown: "Inserted Markdown into document",
  insert_mermaid: "Inserted Mermaid diagram into document",
  run_command: "Run sandbox command",
  web_search: "Search the web",
};

function toolSummary(call: ChatToolCall): string {
  const input = (call.input ?? {}) as { summary?: string; caption?: string; purpose?: string; query?: string };
  return (
    call.permissionSummary ||
    input.summary ||
    input.caption ||
    input.purpose ||
    input.query ||
    call.name
  );
}

function toolDetail(call: ChatToolCall): string {
  const input = (call.input ?? {}) as { command?: string; query?: string };
  return input.command || input.query || JSON.stringify(call.input, null, 2);
}

function ToolCallCard({
  call,
  onDecision,
  deciding,
}: {
  call: ChatToolCall;
  onDecision?: (callId: string, decision: "approve" | "deny") => void;
  deciding?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const label = TOOL_LABELS[call.name] || call.name;
  const pending = !!call.requiresApproval && call.approval === "pending";
  const denied = call.approval === "denied";
  const auto = call.approval === "auto";

  return (
    <div
      className={`mt-1 overflow-hidden rounded-md border ${
        pending
          ? "border-amber-500/40 bg-amber-500/5"
          : denied
            ? "border-rose-500/30 bg-rose-500/5"
            : "border-slate-700/60 bg-slate-900/60"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11px] text-slate-300 hover:bg-slate-800/60"
      >
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />
        )}
        {call.name === "run_command" ? (
          <Terminal className="h-3 w-3 shrink-0 text-amber-400" />
        ) : call.name === "web_search" ? (
          <Globe className="h-3 w-3 shrink-0 text-sky-400" />
        ) : (
          <Wrench className="h-3 w-3 shrink-0 text-indigo-400" />
        )}
        <span className="truncate font-medium">{label}</span>
        <span className="ml-auto shrink-0 font-mono text-[10px] uppercase tracking-wide text-slate-500">
          {pending ? (
            <span className="text-amber-300">approval</span>
          ) : denied ? (
            <span className="text-rose-400">denied</span>
          ) : auto ? (
            <Zap className="h-3 w-3 text-emerald-400" />
          ) : call.status === "running" ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : call.status === "error" ? (
            <span className="text-rose-400">failed</span>
          ) : (
            <Check className="h-3 w-3 text-emerald-400" />
          )}
        </span>
      </button>

      {open && (
        <div className="border-t border-slate-800 px-2 py-1.5">
          <p className="mb-1 text-[11px] text-slate-400">{toolSummary(call)}</p>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-[#05080f] p-1.5 font-mono text-[10.5px] leading-relaxed text-slate-400">
            {toolDetail(call)}
          </pre>
          {call.output != null && (
            <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-[#05080f] p-1.5 font-mono text-[10.5px] leading-relaxed text-emerald-300/80">
              {typeof call.output === "string" ? call.output : JSON.stringify(call.output, null, 2)}
            </pre>
          )}
        </div>
      )}

      {pending && (
        <div className="flex items-center gap-1.5 border-t border-amber-500/30 bg-amber-500/5 px-2 py-1.5">
          <ShieldQuestion className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          <span className="min-w-0 flex-1 text-[10.5px] leading-snug text-amber-200/90">
            Guarded mode needs your approval before this runs.
          </span>
          <button
            type="button"
            onClick={() => onDecision?.(call.id, "approve")}
            disabled={!onDecision || deciding}
            className="flex items-center gap-1 rounded bg-emerald-600 px-1.5 py-0.5 text-[10.5px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            {deciding ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            <span>Approve</span>
          </button>
          <button
            type="button"
            onClick={() => onDecision?.(call.id, "deny")}
            disabled={!onDecision || deciding}
            className="flex items-center gap-1 rounded border border-slate-600 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
          >
            <X className="h-3 w-3" />
            <span>Deny</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function ChatMessageBubble({
  message,
  isStreaming = false,
  onInsert,
  onToolDecision,
  decidingCallId = null,
  onOpenVault,
}: ChatMessageBubbleProps) {
  const [copied, setCopied] = useState(false);
  const [reasoningOpen, setReasoningOpen] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard.writeText(message.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md border border-sky-500/30 bg-sky-500/10 px-3 py-2">
          <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-sky-50">
            {message.content}
          </p>
        </div>
      </div>
    );
  }

  const hasReasoning = !!message.reasoning?.trim();
  const empty = !message.content.trim();
  const toolCalls = message.toolCalls ?? [];

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500">
        <span className="font-semibold uppercase tracking-wide text-slate-400">Selene</span>
        {message.provider && (
          <span className="rounded-full border border-slate-700/70 bg-slate-800/60 px-1.5 py-px font-mono text-[10px] text-slate-400">
            {message.provider}
          </span>
        )}
      </div>

      {hasReasoning && (
        <div className="overflow-hidden rounded-md border border-violet-500/25 bg-violet-500/5">
          <button
            type="button"
            onClick={() => setReasoningOpen((value) => !value)}
            className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11px] text-violet-300 hover:bg-violet-500/10"
          >
            {reasoningOpen ? (
              <ChevronDown className="h-3 w-3 shrink-0" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0" />
            )}
            <Brain className="h-3 w-3 shrink-0" />
            <span className="font-medium">Reasoning</span>
            <span className="ml-auto font-mono text-[10px] text-violet-400/70">
              {reasoningOpen ? "hide" : `${message.reasoning!.length} chars`}
            </span>
          </button>
          {reasoningOpen && (
            <p className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words border-t border-violet-500/20 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-violet-200/80">
              {message.reasoning}
            </p>
          )}
        </div>
      )}

      {toolCalls.map((call) => (
        <ToolCallCard
          key={call.id}
          call={call}
          onDecision={onToolDecision}
          deciding={decidingCallId === call.id}
        />
      ))}

      {message.content && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2">
          <MarkdownLite text={message.content} />
        </div>
      )}

      {empty && isStreaming && (
        <div className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-[11.5px] text-slate-400">
          <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
          <span>Selene is thinking…</span>
        </div>
      )}

      {message.error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
          <div className="flex items-start gap-1.5">
            <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold text-rose-100">
                {message.errorTitle || "Engine error"}
              </p>
              <p className="break-words">{message.error}</p>
              {message.errorHint && (
                <p className="break-words text-[11px] text-rose-200/80">{message.errorHint}</p>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[10.5px]">
                {onOpenVault && (
                  <button
                    type="button"
                    onClick={onOpenVault}
                    className="flex items-center gap-1 rounded border border-rose-400/40 px-1.5 py-0.5 text-rose-100 hover:bg-rose-500/20"
                  >
                    <KeyRound className="h-3 w-3" />
                    <span>Open keys</span>
                  </button>
                )}
                {message.errorDocsUrl && (
                  <a
                    href={message.errorDocsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded border border-rose-400/30 px-1.5 py-0.5 text-rose-200/90 hover:bg-rose-500/20"
                  >
                    provider console ↗
                  </a>
                )}
                {message.errorCode && (
                  <span className="font-mono text-[9.5px] text-rose-300/60">
                    {message.errorCode}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {message.usage && (message.usage.totalTokens || message.usage.inputTokens) && (
        <div className="flex flex-wrap items-center gap-1.5 pl-0.5 font-mono text-[9.5px] text-slate-500">
          <span
            className="rounded border border-slate-800 bg-slate-900/60 px-1.5 py-0.5 text-sky-300/80"
            title={`${message.usage.inputTokens ?? 0} in / ${message.usage.outputTokens ?? 0} out`}
          >
            {formatTokenCount(
              message.usage.totalTokens ??
                (message.usage.inputTokens ?? 0) + (message.usage.outputTokens ?? 0)
            )}{" "}
            tok
          </span>
          {message.usage.costUsd !== undefined && message.usage.costUsd > 0 && (
            <span className="rounded border border-slate-800 bg-slate-900/60 px-1.5 py-0.5 text-emerald-300/80">
              ~{formatUsd(message.usage.costUsd, { compact: true })}
            </span>
          )}
          {message.usage.estimated && (
            <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-amber-300/80">
              estimated
            </span>
          )}
        </div>
      )}

      {message.content && (
        <div className="flex items-center gap-2 pl-0.5 text-[10.5px] text-slate-500">
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-slate-800 hover:text-slate-300"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
          {onInsert && (
            <button
              type="button"
              onClick={() => onInsert(message.content)}
              className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-slate-800 hover:text-slate-300"
            >
              <FileInput className="h-3 w-3" />
              <span>Insert into document</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

