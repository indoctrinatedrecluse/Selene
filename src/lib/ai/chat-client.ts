/**
 * Client-side transport for Selene chat streaming.
 *
 * Both engines speak the same NDJSON wire protocol (see `chat-protocol.ts`), so
 * the UI only needs this one reader. Every request goes through `apiFetch` so
 * app attestation and the license token are attached automatically.
 */

import { apiFetch } from "@/lib/api-client";
import {
  ChatEngineId,
  ChatOperatingMode,
  ChatRequestMessage,
  ChatStreamEvent,
  parseChatEvent,
} from "@/lib/ai/chat-protocol";
import type { AntigravityQuotaSnapshot } from "@/lib/ai/provider-diagnostics";

export interface StreamChatOptions {
  engine: ChatEngineId;
  messages: ChatRequestMessage[];
  workspace?: string;
  documentTitle?: string;
  documentContext?: string;
  preferredProvider?: string;
  modelOverride?: string;
  mode?: ChatOperatingMode;
  signal?: AbortSignal;
  onEvent: (event: ChatStreamEvent) => void;
}

export function getChatEndpoint(engine: ChatEngineId): string {
  return engine === "antigravity" ? "/api/antigravity/chat" : "/api/ai/chat";
}

export class ChatTransportError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "ChatTransportError";
    this.code = code;
  }
}

/**
 * Streams a chat completion, invoking `onEvent` for every decoded NDJSON line.
 * Resolves when the server closes the stream; rejects on transport failure.
 */
export async function streamChat(options: StreamChatOptions): Promise<void> {
  const { engine, messages, onEvent, signal } = options;

  let response: Response;
  try {
    response = await apiFetch(getChatEndpoint(engine), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/x-ndjson",
      },
      signal,
      body: JSON.stringify({
        engine,
        messages,
        workspace: options.workspace,
        documentTitle: options.documentTitle,
        documentContext: options.documentContext,
        preferredProvider: options.preferredProvider,
        modelOverride: options.modelOverride,
        mode: options.mode,
      }),
    });
  } catch (err) {
    if (isAbortError(err)) throw err;
    throw new ChatTransportError(
      `Could not reach the ${engine === "antigravity" ? "Antigravity" : "Delphic Oracle"} engine. Check your connection and try again.`
    );
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new ChatTransportError(detail.message, detail.code);
  }

  if (!response.body) {
    throw new ChatTransportError("The engine returned an empty response body.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        const event = parseChatEvent(line);
        if (event) onEvent(event);
        newlineIndex = buffer.indexOf("\n");
      }
    }

    buffer += decoder.decode();
    const trailing = parseChatEvent(buffer);
    if (trailing) onEvent(trailing);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Reader already released by an abort.
    }
  }
}

export interface AntigravityStatusSummary {
  available: boolean;
  command: string;
  models: string[];
  autoApprove: boolean;
  checkedAt: number;
  /** Optional diagnostic detail returned when the CLI probe fails. */
  reason?: string;
  /** Account quota windows from `agy usage`. */
  quota?: AntigravityQuotaSnapshot;
}

/** Reads the local ACP server availability used by the engine switcher badge. */
export async function fetchAntigravityStatus(
  options: { refresh?: boolean; signal?: AbortSignal } = {}
): Promise<AntigravityStatusSummary | null> {
  try {
    const response = await apiFetch(
      `/api/antigravity/status${options.refresh ? "?refresh=1" : ""}`,
      { signal: options.signal }
    );
    if (!response.ok) return null;
    const data = (await response.json()) as {
      success?: boolean;
      status?: AntigravityStatusSummary;
    };
    if (!data?.success || !data.status) return null;
    return data.status;
  } catch {
    return null;
  }
}

export interface SandboxCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

/** Runs a shell command inside the sandboxed Forge runner (`/api/terminal/exec`). */
export async function runSandboxCommand(
  command: string,
  signal?: AbortSignal
): Promise<SandboxCommandResult> {
  const response = await apiFetch("/api/terminal/exec", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({ command }),
  });
  if (!response.ok) {
    throw new ChatTransportError(
      `The sandbox rejected the command (HTTP ${response.status}).`
    );
  }
  const data = (await response.json()) as Partial<SandboxCommandResult>;
  return {
    stdout: String(data.stdout ?? ""),
    stderr: String(data.stderr ?? ""),
    exitCode: Number(data.exitCode ?? 0),
    durationMs: Number(data.durationMs ?? 0),
  };
}

export interface WebSearchHit {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchResponse {
  provider: string;
  results: WebSearchHit[];
}

/** Queries the grounded web-search bridge (`/api/ai/search`). */
export async function searchWeb(
  query: string,
  signal?: AbortSignal
): Promise<WebSearchResponse> {
  const response = await apiFetch("/api/ai/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({ query, limit: 6 }),
  });
  if (!response.ok) {
    throw new ChatTransportError(`Web search failed (HTTP ${response.status}).`);
  }
  const data = (await response.json()) as {
    provider?: string;
    results?: WebSearchHit[];
  };
  return {
    provider: data.provider || "unknown",
    results: Array.isArray(data.results) ? data.results : [],
  };
}

export interface PrivilegedToolExecution {
  ok: boolean;
  /** Compact human-readable result for the tool card. */
  summary: string;
  /** Structured payload handed back to the model on continuation. */
  output: Record<string, unknown>;
}

/**
 * Executes an approval-gated chat tool (`run_command`, `web_search`). The
 * decision to call this lives in the UI: guarded mode only reaches here after
 * the operator approves, autonomous modes call it immediately.
 */
export async function executePrivilegedTool(
  name: string,
  input: unknown,
  signal?: AbortSignal
): Promise<PrivilegedToolExecution> {
  const payload = (input ?? {}) as Record<string, unknown>;

  if (name === "run_command") {
    const command = typeof payload.command === "string" ? payload.command.trim() : "";
    if (!command) {
      return { ok: false, summary: "No command was provided.", output: { error: "empty command" } };
    }
    const result = await runSandboxCommand(command, signal);
    const text = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n");
    return {
      ok: result.exitCode === 0,
      summary: text
        ? `${result.exitCode === 0 ? "exit 0" : `exit ${result.exitCode}`} · ${result.durationMs} ms\n${text}`.slice(0, 4000)
        : `exit ${result.exitCode} · ${result.durationMs} ms`,
      output: result as unknown as Record<string, unknown>,
    };
  }

  if (name === "web_search") {
    const query = typeof payload.query === "string" ? payload.query.trim() : "";
    if (!query) {
      return { ok: false, summary: "No search query was provided.", output: { error: "empty query" } };
    }
    const search = await searchWeb(query, signal);
    return {
      ok: search.results.length > 0,
      summary: search.results.length
        ? search.results
            .map((hit, index) => `${index + 1}. ${hit.title} — ${hit.url}`)
            .join("\n")
        : `No results returned by ${search.provider}.`,
      output: search as unknown as Record<string, unknown>,
    };
  }

  return {
    ok: false,
    summary: `${name} cannot be executed by the client.`,
    output: { error: "unsupported tool" },
  };
}

export function isAbortError(err: unknown): boolean {
  return (
    !!err &&
    typeof err === "object" &&
    ((err as { name?: string }).name === "AbortError" ||
      (err as { code?: number }).code === 20)
  );
}

async function readErrorDetail(
  response: Response
): Promise<{ message: string; code?: string }> {
  const fallback = `The engine rejected the request (HTTP ${response.status}).`;
  try {
    const text = await response.text();
    if (!text) return { message: fallback };
    try {
      const parsed = JSON.parse(text) as { error?: string; message?: string; code?: string };
      return {
        message: parsed.error || parsed.message || fallback,
        code: parsed.code,
      };
    } catch {
      return { message: text.slice(0, 400) };
    }
  } catch {
    return { message: fallback };
  }
}
