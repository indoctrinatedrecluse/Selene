"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Bot,
  Gauge,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  X,
  Zap,
} from "lucide-react";
import {
  CHAT_TIMEOUT_MS,
  ChatEngineId,
  ChatOperatingMode,
  ChatRequestMessage,
  ChatStreamEvent,
  ChatUsage,
  autonomousModeFor,
  chatModeLabel,
  describePrivilegedTool,
  isAutonomousMode,
  isPrivilegedChatTool,
  normalizeChatMode,
} from "@/lib/ai/chat-protocol";
import {
  CURATED_MODELS,
  PROVIDER_DESCRIPTORS,
  PROVIDER_ORDER,
  formatModelSelection,
  formatResetAt,
  formatTokenCount,
  formatUsd,
  parseModelSelection,
} from "@/lib/ai/provider-registry";
import {
  formatSessionUsage,
  readSessionUsage,
  recordSessionUsage,
  type SessionUsageTotals,
} from "@/lib/ai/usage-store";
import { fetchVaultModelCatalog, type VaultModelCatalogEntry } from "@/lib/vault-client";
import { useContainerWidth } from "@/lib/ui/resize";
import {
  AntigravityStatusSummary,
  executePrivilegedTool,
  fetchAntigravityStatus,
  isAbortError,
  streamChat,
} from "@/lib/ai/chat-client";
import {
  ChatMessage,
  ChatToolCall,
  GENERAL_WORKSPACE,
  appendChatMessage,
  archiveChatSession,
  createChatMessage,
  createChatSession,
  deleteChatSession,
  getActiveSession,
  loadChatStore,
  patchChatToolCall,
  restoreChatSession,
} from "@/lib/ai/chat-history";
import { ChatHistorySidebar } from "./chat/ChatHistorySidebar";
import { ChatMessageBubble } from "./chat/ChatMessageBubble";
import { useChatStore } from "./chat/useChatStore";

export interface SeleneChatPanelProps {
  /** Document folder the conversation is attached to. */
  workspace?: string;
  documentTitle?: string;
  /** Lazy reader for the active document excerpt sent as grounding context. */
  getDocumentContext?: () => string;
  onInsertMarkdown?: (markdown: string, placement: "cursor" | "append") => void;
  onInsertMermaid?: (diagram: string) => void;
  onOpenLicenseVault?: () => void;
  onClose?: () => void;
  className?: string;
}

interface EngineMeta {
  provider: string;
  model: string;
  transport?: string;
}

/** Internal continuation controls used by the tool-approval loop. */
interface SendOptions {
  /** Transient messages that continue a turn without a new user bubble. */
  continuation?: ChatRequestMessage[];
  /** Guards against unbounded auto-tool loops (max 2 continuations). */
  toolRound?: number;
}

const ENGINE_STORAGE_KEY = "selene.chat.engine";
const MODE_STORAGE_KEY = "selene.chat.mode";
const SIDEBAR_WIDTH_KEY = "selene.chat.sidebar-width";

const SUGGESTIONS = [
  "Outline a technical deep-dive for this document",
  "Tighten the last section and cut filler",
  "Insert a Mermaid flowchart of this architecture",
  "List the risks and open questions I am missing",
];

function readStoredEngine(): ChatEngineId {
  if (typeof window === "undefined") return "oracle";
  return window.localStorage.getItem(ENGINE_STORAGE_KEY) === "antigravity" ? "antigravity" : "oracle";
}

/** Modes are persisted per engine so Turbo never leaks into the BYOK tab. */
function readStoredMode(engine: ChatEngineId): ChatOperatingMode {
  if (typeof window === "undefined") return "default";
  const raw = window.localStorage.getItem(`${MODE_STORAGE_KEY}.${engine}`);
  return normalizeChatMode(engine, raw);
}

function readStoredSidebarWidth(): number {
  if (typeof window === "undefined") return 190;
  const raw = Number(window.localStorage.getItem(SIDEBAR_WIDTH_KEY));
  if (!Number.isFinite(raw) || raw <= 0) return 190;
  return Math.min(Math.max(raw, 140), 340);
}

export function SeleneChatPanel({
  workspace = GENERAL_WORKSPACE,
  documentTitle,
  getDocumentContext,
  onInsertMarkdown,
  onInsertMermaid,
  onOpenLicenseVault,
  onClose,
  className = "",
}: SeleneChatPanelProps) {
  const { store, folders } = useChatStore();
  const [activeWorkspace, setActiveWorkspace] = useState(workspace);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [engine, setEngine] = useState<ChatEngineId>(() => readStoredEngine());
  const [mode, setMode] = useState<ChatOperatingMode>(() => readStoredMode(readStoredEngine()));
  const [decidingCallId, setDecidingCallId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [liveMessage, setLiveMessage] = useState<ChatMessage | null>(null);
  const [meta, setMeta] = useState<EngineMeta | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(() => readStoredSidebarWidth());
  const [agyStatus, setAgyStatus] = useState<AntigravityStatusSummary | null>(null);
  const [agyLoading, setAgyLoading] = useState(false);
  const [modelOverride, setModelOverride] = useState("");
  const [catalog, setCatalog] = useState<VaultModelCatalogEntry[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [lastUsage, setLastUsage] = useState<ChatUsage | null>(null);
  const [sessionUsage, setSessionUsage] = useState<SessionUsageTotals | null>(null);
  const { ref: panelRef, width: panelWidth } = useContainerWidth<HTMLDivElement>();
  /** Below this width the header collapses labels so buttons still fit. */
  const compact = panelWidth > 0 && panelWidth < 430;

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const liveRef = useRef<ChatMessage | null>(null);
  const sendRef = useRef<((rawText?: string, options?: SendOptions) => Promise<void>) | null>(null);
  const modeRef = useRef<ChatOperatingMode>(mode);
  modeRef.current = mode;
  const streamingRef = useRef(false);

  const sessions = useMemo(
    () =>
      store.sessions
        .filter(
          (session) =>
            (session.workspace || GENERAL_WORKSPACE) === activeWorkspace &&
            session.archived === showArchived
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [store, activeWorkspace, showArchived]
  );

  const activeSession = useMemo(
    () => (sessionId ? store.sessions.find((session) => session.id === sessionId) ?? null : null),
    [store, sessionId]
  );

  const displayMessages = useMemo(() => {
    const base = activeSession?.messages ?? [];
    return liveMessage ? [...base, liveMessage] : base;
  }, [activeSession, liveMessage]);

  // Follow the workspace prop (document folder) when the editor switches docs.
  useEffect(() => {
    setActiveWorkspace(workspace || GENERAL_WORKSPACE);
  }, [workspace]);

  // Adopt whichever session the store marks active for this workspace.
  const activeIdForWorkspace = store.activeByWorkspace[activeWorkspace];
  useEffect(() => {
    const next = getActiveSession(activeWorkspace);
    setSessionId(next ? next.id : null);
  }, [activeWorkspace, activeIdForWorkspace]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(ENGINE_STORAGE_KEY, engine);
    window.localStorage.setItem(`${MODE_STORAGE_KEY}.${engine}`, mode);
  }, [engine, mode]);

  const handleEngineChange = useCallback(
    (next: ChatEngineId) => {
      if (next === engine) return;
      setEngine(next);
      // Each engine keeps its own mode so Turbo/YOLO never bleed across tabs.
      setMode(readStoredMode(next));
    },
    [engine]
  );

  const toggleAutonomy = useCallback(() => {
    setMode((current) =>
      current === "default" ? autonomousModeFor(engine) : "default"
    );
  }, [engine]);

  const refreshAntigravity = useCallback(async (force = false) => {
    setAgyLoading(true);
    const status = await fetchAntigravityStatus({ refresh: force });
    setAgyStatus(status);
    setAgyLoading(false);
  }, []);

  useEffect(() => {
    if (engine === "antigravity" && agyStatus === null && !agyLoading) {
      void refreshAntigravity();
    }
  }, [engine, agyStatus, agyLoading, refreshAntigravity]);

  const refreshCatalog = useCallback(async (force = false) => {
    setCatalogLoading(true);
    const entries = await fetchVaultModelCatalog({ refresh: force });
    setCatalog(entries);
    setCatalogLoading(false);
  }, []);

  // Load the live model catalog once, then again whenever vault keys change.
  useEffect(() => {
    void refreshCatalog();
    const onVaultUpdated = () => void refreshCatalog(true);
    window.addEventListener("selene:vault-updated", onVaultUpdated);
    return () => window.removeEventListener("selene:vault-updated", onVaultUpdated);
  }, [refreshCatalog]);

  // Restore the running token/cost total for the active transcript.
  useEffect(() => {
    setSessionUsage(readSessionUsage(sessionId));
  }, [sessionId, store]);

  const oracleGroups = useMemo(
    () =>
      PROVIDER_ORDER.map((provider) => {
        const entry = catalog.find((item) => item.provider === provider);
        const curated = CURATED_MODELS[provider];
        const live = (entry?.models ?? []).filter((model) => !curated.includes(model));
        return {
          provider,
          descriptor: PROVIDER_DESCRIPTORS[provider],
          curated,
          live,
          configured: entry?.configured ?? false,
          source: entry?.source,
        };
      }),
    [catalog]
  );

  /** Tightest active Antigravity quota window, for the header chip. */
  const quotaChip = useMemo(() => {
    const limits = (agyStatus?.quota?.limits ?? []).filter(
      (limit) => !limit.disabled && typeof limit.remainingPercent === "number"
    );
    if (limits.length === 0) return null;
    const tightest = [...limits].sort(
      (a, b) => (a.remainingPercent ?? 100) - (b.remainingPercent ?? 100)
    )[0];
    const percent = Math.round(tightest.remainingPercent ?? 0);
    return {
      percent,
      label: tightest.label,
      reset: formatResetAt(tightest.resetsAt),
      tone: percent <= 0 ? "rose" : percent < 25 ? "amber" : "emerald",
    } as const;
  }, [agyStatus]);

  const usageSummary = formatSessionUsage(sessionUsage);
  const configuredProviderCount = catalog.filter((entry) => entry.configured).length;

  const stickRef = useRef(true);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !stickRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [displayMessages]);

  const startResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = sidebarWidth;
      const handleMove = (moveEvent: PointerEvent) => {
        const next = Math.min(Math.max(startWidth + (moveEvent.clientX - startX), 140), 340);
        setSidebarWidth(next);
      };
      const handleUp = () => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        setSidebarWidth((width) => {
          window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width));
          return width;
        });
      };
      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
    },
    [sidebarWidth]
  );
  const handleNewChat = useCallback(() => {
    if (streaming) return;
    const session = createChatSession(activeWorkspace);
    setSessionId(session.id);
    setShowArchived(false);
    setNotices([]);
    setMeta(null);
    textareaRef.current?.focus();
  }, [activeWorkspace, streaming]);

  const handleSelectSession = useCallback(
    (id: string) => {
      if (streaming) return;
      setSessionId(id);
      setLiveMessage(null);
      setNotices([]);
    },
    [streaming]
  );

  const handleSelectWorkspace = useCallback(
    (nextWorkspace: string) => {
      if (streaming) return;
      setActiveWorkspace(nextWorkspace);
      setShowArchived(false);
      setLiveMessage(null);
      setNotices([]);
    },
    [streaming]
  );

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const applyToolMutation = useCallback(
    (call: ChatToolCall) => {
      const input = (call.input ?? {}) as Record<string, unknown>;
      if (call.name === "insert_markdown" && typeof input.markdown === "string") {
        onInsertMarkdown?.(input.markdown, input.placement === "append" ? "append" : "cursor");
      } else if (call.name === "insert_mermaid" && typeof input.diagram === "string") {
        onInsertMermaid?.(input.diagram);
      }
    },
    [onInsertMarkdown, onInsertMermaid]
  );

  const handleArchive = useCallback((id: string) => {
    archiveChatSession(id);
  }, []);

  const handleRestore = useCallback((id: string) => {
    restoreChatSession(id);
  }, []);

  const handleDelete = useCallback(
    (id: string) => {
      deleteChatSession(id);
      if (sessionId === id) setSessionId(null);
    },
    [sessionId]
  );


  const handleSend = useCallback(
    async (rawText?: string, options: SendOptions = {}) => {
      const continuation = options.continuation ?? null;
      const text = (rawText ?? input).trim();
      if (streamingRef.current) return;
      if (!continuation && !text) return;

      if (!continuation) setInput("");
      setNotices([]);
      setMeta(null);

      const freshStore = loadChatStore();
      let targetSession = sessionId
        ? freshStore.sessions.find((session) => session.id === sessionId) ?? null
        : getActiveSession(activeWorkspace);

      if (targetSession?.archived) restoreChatSession(targetSession.id);
      if (!targetSession) targetSession = createChatSession(activeWorkspace);

      const targetId = targetSession.id;
      if (targetId !== sessionId) setSessionId(targetId);

      const history: ChatMessage[] = [...targetSession.messages];
      if (continuation) {
        // Tool results continue the turn without polluting the transcript with
        // a synthetic user bubble.
        history.push(createChatMessage("user", continuation.map((m) => m.content).join("\n\n")));
      } else {
        const userMessage = createChatMessage("user", text);
        appendChatMessage(targetId, userMessage);
        history.push(userMessage);
      }

      const assistant = createChatMessage("assistant", "", {
        provider: engine === "antigravity" ? "Antigravity" : "Delphic Oracle",
        toolCalls: [],
      });
      liveRef.current = assistant;
      setLiveMessage(assistant);
      streamingRef.current = true;
      setStreaming(true);
      stickRef.current = true;

      const controller = new AbortController();
      abortRef.current = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS + 10_000);

      const update = (mutate: (draft: ChatMessage) => void) => {
        const current = liveRef.current;
        if (!current) return;
        const draft: ChatMessage = {
          ...current,
          toolCalls: current.toolCalls ? current.toolCalls.map((call) => ({ ...call })) : [],
        };
        mutate(draft);
        liveRef.current = draft;
        setLiveMessage(draft);
      };

      const handleEvent = (event: ChatStreamEvent) => {
        switch (event.type) {
          case "meta":
            setMeta({ provider: event.provider, model: event.model, transport: event.transport });
            update((draft) => {
              draft.provider = `${event.provider} · ${event.model}`;
            });
            break;
          case "text":
            update((draft) => {
              draft.content += event.delta;
            });
            break;
          case "reasoning":
            update((draft) => {
              draft.reasoning = (draft.reasoning ?? "") + event.delta;
            });
            break;
          case "tool-call": {
            const privileged = isPrivilegedChatTool(event.name);
            const requiresApproval = privileged && (event.requiresApproval ?? !isAutonomousMode(mode));
            const call: ChatToolCall = {
              id: event.id,
              name: event.name,
              input: event.input,
              status: privileged ? "running" : "success",
              requiresApproval,
              approval: requiresApproval ? "pending" : privileged ? "auto" : "not-required",
              permissionSummary: privileged
                ? describePrivilegedTool(event.name, event.input).summary
                : undefined,
            };
            update((draft) => {
              draft.toolCalls = [...(draft.toolCalls ?? []), call];
            });
            // Document inserts apply eagerly; host actions wait for the approval loop.
            if (!privileged) applyToolMutation(call);
            break;
          }
          case "permission-request":
            setNotices((prev) => [...prev.slice(-3), event.summary]);
            break;
          case "tool-result":
            update((draft) => {
              draft.toolCalls = (draft.toolCalls ?? []).map((call) =>
                call.id === event.id ? { ...call, status: "success", output: event.output } : call
              );
            });
            break;
          case "notice":
            setNotices((prev) => [...prev.slice(-3), event.message]);
            break;
          case "usage": {
            const usage: ChatUsage = {
              provider: event.provider,
              model: event.model,
              inputTokens: event.inputTokens,
              outputTokens: event.outputTokens,
              totalTokens: event.totalTokens,
              costUsd: event.costUsd,
              estimated: event.estimated,
            };
            setLastUsage(usage);
            update((draft) => {
              draft.usage = usage;
            });
            break;
          }
          case "error":
            update((draft) => {
              draft.error = event.message;
              draft.errorCode = event.code;
              draft.errorTitle = event.title;
              draft.errorHint = event.hint;
              draft.errorDocsUrl = event.docsUrl;
            });
            break;
          case "done":
          default:
            break;
        }
      };

      try {
        await streamChat({
          engine,
          messages: history.slice(-24).map((message) => ({
            role: message.role,
            content: message.content,
          })),
          workspace: activeWorkspace,
          documentTitle,
          documentContext: getDocumentContext ? getDocumentContext().slice(0, 4000) : undefined,
          preferredProvider: parseModelSelection(modelOverride).provider,
          modelOverride: modelOverride || undefined,
          mode,
          signal: controller.signal,
          onEvent: handleEvent,
        });
      } catch (err) {
        if (isAbortError(err)) {
          update((draft) => {
            draft.error = draft.content.trim()
              ? "Stopped before the reply finished."
              : "Generation was stopped.";
          });
        } else {
          update((draft) => {
            draft.error = err instanceof Error ? err.message : "The chat request failed.";
          });
        }
      } finally {
        window.clearTimeout(timeoutId);
        abortRef.current = null;
        const final = liveRef.current;
        liveRef.current = null;

        // Persist the finished turn before any tool continuation starts so the
        // next request reads a coherent transcript from the store.
        const streamTurnCleanup = () => {
          setLiveMessage(null);
          streamingRef.current = false;
          setStreaming(false);
          if (!final) return;
          const meaningful =
            !!final.content.trim() ||
            !!final.reasoning?.trim() ||
            (final.toolCalls?.length ?? 0) > 0 ||
            !!final.error;
          appendChatMessage(
            targetId,
            meaningful ? final : { ...final, error: final.error ?? "The engine returned no content." }
          );
          if (final?.usage) setSessionUsage(recordSessionUsage(targetId, final.usage));
        };
        streamTurnCleanup();

        const autoRound = options.toolRound ?? 0;
        const autoCalls = isAutonomousMode(mode)
          ? (final?.toolCalls ?? []).filter(
              (call) =>
                isPrivilegedChatTool(call.name) &&
                call.approval === "auto" &&
                call.output == null
            )
          : [];

        if (final && autoCalls.length > 0 && autoRound < 2) {
          void (async () => {
            const continuations: ChatRequestMessage[] = [];
            for (const call of autoCalls) {
              try {
                const result = await executePrivilegedTool(call.name, call.input);
                patchChatToolCall(targetId, final.id, call.id, {
                  status: result.ok ? "success" : "error",
                  output: result.summary,
                });
                continuations.push({
                  role: "user",
                  content: `[tool-result ${call.name}] ${JSON.stringify(result.output).slice(0, 3000)}\n\nContinue the answer using this result.`,
                });
              } catch (err) {
                patchChatToolCall(targetId, final.id, call.id, {
                  status: "error",
                  output: err instanceof Error ? err.message : "Execution failed.",
                });
              }
            }
            if (continuations.length > 0) {
              await sendRef.current?.(undefined, {
                continuation: continuations,
                toolRound: autoRound + 1,
              });
            }
          })();
        }

        if (engine === "antigravity") void refreshAntigravity(true);
      }
    },
    [
      input,
      sessionId,
      activeWorkspace,
      engine,
      mode,
      documentTitle,
      getDocumentContext,
      applyToolMutation,
      refreshAntigravity,
      modelOverride,
    ]
  );

  useEffect(() => {
    sendRef.current = handleSend;
  }, [handleSend]);

  /**
   * Resolves an approval card. Approving executes the host action, patches the
   * persisted tool call and continues the turn with the real output; denying
   * records the refusal so the model sees it in the transcript.
   */
  const handleToolDecision = useCallback(
    async (callId: string, decision: "approve" | "deny") => {
      if (decidingCallId) return;
      const targetSessionId =
        sessionId ?? getActiveSession(activeWorkspace)?.id ?? null;
      if (!targetSessionId) return;

      const snapshot = loadChatStore();
      const targetSession = snapshot.sessions.find((item) => item.id === targetSessionId);
      const owner = targetSession?.messages.find((message) =>
        message.toolCalls?.some((call) => call.id === callId)
      );
      const call = owner?.toolCalls?.find((item) => item.id === callId);
      if (!owner || !call) return;

      if (decision === "deny") {
        patchChatToolCall(targetSessionId, owner.id, callId, {
          approval: "denied",
          status: "error",
          output: "Denied by the operator.",
        });
        setNotices((prev) => [
          ...prev.slice(-3),
          `Denied ${call.name}. Selene will continue without that result.`,
        ]);
        return;
      }

      setDecidingCallId(callId);
      patchChatToolCall(targetSessionId, owner.id, callId, {
        approval: "approved",
        status: "running",
      });

      try {
        const result = await executePrivilegedTool(call.name, call.input);
        patchChatToolCall(targetSessionId, owner.id, callId, {
          status: result.ok ? "success" : "error",
          output: result.summary,
        });
        await handleSend(undefined, {
          continuation: [
            {
              role: "user",
              content: `[tool-result ${call.name}] ${JSON.stringify(result.output).slice(0, 3000)}\n\nContinue the answer using this result.`,
            },
          ],
          toolRound: 1,
        });
      } catch (err) {
        patchChatToolCall(targetSessionId, owner.id, callId, {
          status: "error",
          output: err instanceof Error ? err.message : "Execution failed.",
        });
      } finally {
        setDecidingCallId(null);
      }
    },
    [activeWorkspace, decidingCallId, handleSend, sessionId]
  );

  const engineLabel = engine === "antigravity" ? "Antigravity" : "Delphic Oracle";
  const modeLabel = chatModeLabel(engine, mode);
  const autonomous = isAutonomousMode(mode);
  const canSend = input.trim().length > 0 && !streaming;
  const showEmptyState = displayMessages.length === 0 && !streaming;

  return (
    <div ref={panelRef} className={`flex h-full min-h-0 w-full overflow-hidden ${className}`}>
      {sidebarOpen && (
        <div className="relative hidden shrink-0 lg:block" style={{ width: sidebarWidth }}>
          <ChatHistorySidebar
            folders={folders}
            workspace={activeWorkspace}
            sessions={sessions}
            activeSessionId={sessionId}
            showArchived={showArchived}
            onToggleArchived={() => setShowArchived((value) => !value)}
            onSelectWorkspace={handleSelectWorkspace}
            onSelectSession={handleSelectSession}
            onNewChat={handleNewChat}
            onArchiveSession={handleArchive}
            onRestoreSession={handleRestore}
            onDeleteSession={handleDelete}
          />
          <div
            onPointerDown={startResize}
            title="Drag to resize chat history"
            className="absolute right-0 top-0 z-10 h-full w-1 cursor-col-resize bg-transparent transition-colors hover:bg-sky-500/50"
          />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col bg-[#070a13]">
        {/* Header */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-800 px-2 py-1.5">
          <button
            type="button"
            onClick={() => setSidebarOpen((value) => !value)}
            title={sidebarOpen ? "Hide chat history" : "Show chat history"}
            className="hidden rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 lg:flex"
          >
            {sidebarOpen ? (
              <PanelLeftClose className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            )}
          </button>

          <div className="flex min-w-0 items-center gap-1.5">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-gradient-to-tr from-sky-500 to-indigo-600">
              <Bot className="h-3.5 w-3.5 text-white" />
            </div>
            <span className="truncate text-[12px] font-semibold text-slate-100">Selene Chat</span>
            <span className="hidden shrink-0 rounded-full border border-slate-700/70 bg-slate-800/60 px-1.5 py-px font-mono text-[9.5px] text-slate-400 sm:inline">
              {activeWorkspace === GENERAL_WORKSPACE ? "general" : activeWorkspace}
            </span>
          </div>

          <div className="ml-auto flex items-center gap-1">
            <div className="flex items-center rounded-md border border-slate-700/70 bg-slate-900/80 p-0.5">
              <button
                type="button"
                onClick={() => handleEngineChange("oracle")}
                className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                  engine === "oracle"
                    ? "bg-sky-500/20 text-sky-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Sparkles className="h-3 w-3" />
                {!compact && <span>Oracle</span>}
              </button>
              <button
                type="button"
                onClick={() => handleEngineChange("antigravity")}
                title={
                  agyStatus
                    ? `agy ACP ${agyStatus.available ? "online" : "offline"} · ${agyStatus.models.length} models`
                    : "Probe local Antigravity ACP server"
                }
                className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                  engine === "antigravity"
                    ? "bg-indigo-500/20 text-indigo-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Plug className="h-3 w-3" />
                {!compact && <span>Antigravity</span>}
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    engine !== "antigravity"
                      ? "bg-slate-600"
                      : agyLoading
                        ? "animate-pulse bg-amber-400"
                        : agyStatus?.available
                          ? "bg-emerald-400"
                          : agyStatus
                            ? "bg-rose-400"
                            : "bg-slate-600"
                  }`}
                />
              </button>
            </div>

            <button
              type="button"
              onClick={toggleAutonomy}
              title={
                autonomous
                  ? `${modeLabel} mode: edits, commands and web access run without prompts. Click for Guarded.`
                  : "Guarded mode: document edits are instant, commands and web search need your approval. Click for autonomy."
              }
              className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors ${
                autonomous
                  ? "border-amber-500/60 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                  : "border-slate-700/70 bg-slate-900/80 text-slate-300 hover:text-slate-100"
              }`}
            >
              {autonomous ? <Zap className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />}
              {!compact && <span>{modeLabel}</span>}
            </button>

            <div className="flex min-w-0 items-center gap-1">
              <select
                value={modelOverride}
                onChange={(event) => setModelOverride(event.target.value)}
                title={
                  engine === "antigravity"
                    ? "Antigravity model (from `agy models`)"
                    : "BYOK model — live entries were queried from the provider just now"
                }
                className={`min-w-0 rounded border border-slate-700/70 bg-slate-900/80 px-1 py-0.5 font-mono text-[10px] text-slate-300 focus:outline-none focus:ring-1 focus:ring-sky-500/50 ${
                  compact ? "max-w-[104px]" : "max-w-[150px]"
                }`}
              >
                <option value="">
                  {engine === "antigravity" ? "auto model" : "auto · provider cascade"}
                </option>
                {engine === "antigravity"
                  ? (agyStatus?.models ?? []).map((model) => (
                      <option key={model} value={model}>
                        {model}
                      </option>
                    ))
                  : oracleGroups.map((group) => (
                      <optgroup
                        key={group.provider}
                        label={`${group.descriptor.shortLabel}${group.configured ? "" : " · no key"}`}
                      >
                        {group.curated.map((model) => (
                          <option
                            key={`${group.provider}-${model}`}
                            value={formatModelSelection(group.provider, model)}
                          >
                            {model} · curated
                          </option>
                        ))}
                        {group.live.map((model) => (
                          <option
                            key={`${group.provider}-live-${model}`}
                            value={formatModelSelection(group.provider, model)}
                          >
                            {model} · live
                          </option>
                        ))}
                      </optgroup>
                    ))}
              </select>
              <button
                type="button"
                onClick={() =>
                  engine === "antigravity"
                    ? void refreshAntigravity(true)
                    : void refreshCatalog(true)
                }
                title={
                  engine === "antigravity"
                    ? "Re-probe the Antigravity CLI (models + quota)"
                    : "Re-query live models and balances from the vault"
                }
                className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                <RefreshCw
                  className={`h-3 w-3 ${
                    (engine === "antigravity" ? agyLoading : catalogLoading) ? "animate-spin" : ""
                  }`}
                />
              </button>
            </div>

            {onOpenLicenseVault && (
              <button
                type="button"
                onClick={onOpenLicenseVault}
                className="hidden rounded border border-slate-700/70 px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-slate-200 sm:block"
              >
                Keys
              </button>
            )}

            {onClose && (
              <button
                type="button"
                onClick={onClose}
                title="Close chat"
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {meta && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-800/60 bg-slate-900/40 px-2.5 py-0.5 font-mono text-[9.5px] text-slate-500">
            <span className="text-slate-400">{engineLabel}</span>
            <span>·</span>
            <span className="max-w-[110px] truncate">{meta.provider}</span>
            <span>·</span>
            <span className="truncate">{meta.model}</span>
            {meta.transport && !compact && (
              <>
                <span>·</span>
                <span>{meta.transport}</span>
              </>
            )}
            <span>·</span>
            <span className={autonomous ? "text-amber-300/90" : "text-emerald-300/80"}>
              {modeLabel}
            </span>
            {lastUsage && (lastUsage.totalTokens || lastUsage.inputTokens) && (
              <>
                <span>·</span>
                <span
                  className="text-sky-300/90"
                  title={`${lastUsage.inputTokens ?? 0} in / ${lastUsage.outputTokens ?? 0} out${
                    lastUsage.estimated ? " (estimated)" : ""
                  }`}
                >
                  {formatTokenCount(
                    lastUsage.totalTokens ??
                      (lastUsage.inputTokens ?? 0) + (lastUsage.outputTokens ?? 0)
                  )}{" "}
                  tok
                  {lastUsage.costUsd !== undefined && lastUsage.costUsd > 0
                    ? ` · ~${formatUsd(lastUsage.costUsd, { compact: true })}`
                    : ""}
                  {lastUsage.estimated ? " est." : ""}
                </span>
              </>
            )}
            {quotaChip && (
              <>
                <span>·</span>
                <span
                  className={
                    quotaChip.tone === "rose"
                      ? "text-rose-300"
                      : quotaChip.tone === "amber"
                        ? "text-amber-300"
                        : "text-emerald-300/80"
                  }
                  title={`${quotaChip.label}${quotaChip.reset ? ` · resets ${quotaChip.reset}` : ""}`}
                >
                  <Gauge className="mr-0.5 inline h-2.5 w-2.5" />
                  {quotaChip.percent}%{quotaChip.reset ? ` · ${quotaChip.reset}` : ""}
                </span>
              </>
            )}
          </div>
        )}

        {/* Transcript */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2.5 py-3"
        >
          {showEmptyState && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
              <div className="mb-1.5 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                <span className="text-[12px] font-semibold text-slate-100">
                  Ask {engineLabel} anything
                </span>
              </div>
              <p className="mb-2 text-[11.5px] leading-relaxed text-slate-400">
                Grounded in{" "}
                <span className="text-slate-300">
                  {documentTitle ? `“${documentTitle}”` : "your workspace"}
                </span>
                . Ask for prose, refactors, diagrams or a critique — Selene can insert the result
                straight into the canvas.
              </p>
              <p className="mb-2 flex items-start gap-1.5 rounded-lg border border-slate-800 bg-slate-950/60 px-2 py-1.5 text-[10.5px] leading-snug text-slate-400">
                {autonomous ? (
                  <Zap className="mt-px h-3 w-3 shrink-0 text-amber-300" />
                ) : (
                  <ShieldCheck className="mt-px h-3 w-3 shrink-0 text-emerald-400" />
                )}
                <span>
                  <span className="font-semibold text-slate-200">{modeLabel} mode</span> —{" "}
                  {autonomous
                    ? "document edits, sandbox commands and web search run on their own, without asking."
                    : "document edits apply instantly; sandbox commands and web search wait for your approval."}
                </span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => void handleSend(suggestion)}
                    className="rounded-full border border-slate-700/70 bg-slate-800/50 px-2 py-1 text-left text-[10.5px] text-slate-300 transition-colors hover:border-sky-500/40 hover:text-sky-200"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}

          {displayMessages.map((message, index) => (
            <ChatMessageBubble
              key={`${message.id}-${index}`}
              message={message}
              isStreaming={streaming && message.id === liveMessage?.id}
              decidingCallId={decidingCallId}
              onToolDecision={(callId, decision) => void handleToolDecision(callId, decision)}
              onOpenVault={onOpenLicenseVault}
              onInsert={
                onInsertMarkdown
                  ? (markdown) => onInsertMarkdown(markdown, "append")
                  : undefined
              }
            />
          ))}
        </div>

        {/* Notices */}
        {notices.length > 0 && (
          <div className="shrink-0 space-y-0.5 border-t border-slate-800 bg-slate-900/40 px-2.5 py-1">
            {notices.map((notice, index) => (
              <p key={`${notice}-${index}`} className="text-[10px] leading-snug text-amber-300/90">
                {notice}
              </p>
            ))}
          </div>
        )}


        {/* Composer */}
        <div className="shrink-0 border-t border-slate-800 bg-[#080b16] px-2 py-2">
          <div className="flex items-end gap-1.5 rounded-xl border border-slate-700/70 bg-slate-900/80 px-2 py-1.5 focus-within:border-sky-500/50">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void handleSend();
                }
              }}
              rows={2}
              placeholder={
                engine === "antigravity"
                  ? "Ask Antigravity…  (Enter to send, Shift+Enter for newline)"
                  : "Ask the Delphic Oracle…  (Enter to send, Shift+Enter for newline)"
              }
              className="max-h-40 min-h-[38px] flex-1 resize-none bg-transparent text-[12.5px] leading-relaxed text-slate-200 placeholder:text-slate-500 focus:outline-none"
            />
            {streaming ? (
              <button
                type="button"
                onClick={handleStop}
                title="Stop generating"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
              >
                <Square className="h-3 w-3" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={!canSend}
                title="Send message"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-600 text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
              >
                {streaming ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowUp className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 px-0.5 font-mono text-[9.5px] text-slate-600">
            <span className="truncate">
              {engine === "antigravity"
                ? agyStatus?.available
                  ? `agy acp · ${agyStatus.models.length} models${
                      quotaChip
                        ? ` · quota ${quotaChip.percent}%${quotaChip.reset ? ` (resets ${quotaChip.reset})` : ""}`
                        : ""
                    }`
                  : agyStatus
                    ? "agy acp unavailable — run `agy login`, then refresh"
                    : "probing agy acp…"
                : `${configuredProviderCount} vault ${
                    configuredProviderCount === 1 ? "key" : "keys"
                  } · ${modeLabel.toLowerCase()} mode`}
            </span>
            <span className="shrink-0 whitespace-nowrap pl-2">
              {streaming
                ? "streaming…"
                : usageSummary
                  ? usageSummary
                  : activeSession
                    ? `${activeSession.messages.length} msgs`
                    : "new chat"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}


