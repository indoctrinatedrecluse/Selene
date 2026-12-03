/**
 * Antigravity (agy) ACP bridge.
 *
 * Selene talks to the Antigravity CLI over its Agent Client Protocol stdio
 * server: `agy acp`. Verified protocol flow (agy 1.5.23):
 *
 *   1. client  -> `initialize`  { protocolVersion: 1, clientCapabilities }
 *   2. server  -> result        { agentInfo, agentCapabilities, authMethods }
 *   3. client  -> `session/new` { cwd, mcpServers: [] }
 *   4. server  -> result        { sessionId, models, modes, configOptions }
 *   5. client  -> `session/prompt` { sessionId, prompt: [{ type: "text", text }] }
 *   6. server  -> `session/update` notifications (`agent_message_chunk`,
 *                 `agent_thought_chunk`, `tool_call`, `tool_call_update`, ...)
 *   7. server  -> result of `session/prompt` { stopReason }
 *
 * Reverse requests from the agent (e.g. `session/request_permission`) are
 * answered by the bridge. Permissions are denied unless
 * `SELENE_AGY_AUTO_APPROVE=1`, so a chat prompt can never silently edit the
 * user's filesystem.
 */

import { spawn } from "node:child_process";
import {
  ChatOperatingMode,
  ChatStreamEvent,
  isAutonomousMode,
} from "@/lib/ai/chat-protocol";
import type { AntigravityQuotaLimit, AntigravityQuotaSnapshot } from "@/lib/ai/provider-diagnostics";

export const AGY_COMMAND = process.env.SELENE_AGY_COMMAND || "agy";
export const AGY_ACP_ARGS = (process.env.SELENE_AGY_ACP_ARGS || "acp").split(" ").filter(Boolean);
export const AGY_AUTO_APPROVE = process.env.SELENE_AGY_AUTO_APPROVE === "1";
const AGY_IDLE_TIMEOUT_MS = 60_000;
const AGY_HANDHAKE_TIMEOUT_MS = 25_000;
const AGY_PROMPT_CHAR_LIMIT = 12_000;
const STATUS_CACHE_MS = 30_000;

export interface AntigravityStatus {
  available: boolean;
  command: string;
  args: string[];
  version?: string;
  agentName?: string;
  models: string[];
  autoApprove: boolean;
  error?: string;
  checkedAt: number;
  /** Account quota windows reported by `agy usage`. */
  quota?: AntigravityQuotaSnapshot;
}

export interface AntigravityChatOptions {
  prompt: string;
  transcript?: Array<{ role: string; content: string }>;
  cwd?: string;
  model?: string;
  /**
   * Operating mode for this turn. `turbo` auto-approves every ACP permission
   * request (edits, commands, network); `default` denies them and surfaces a
   * permission card so the operator can elevate deliberately.
   */
  mode?: ChatOperatingMode;
  signal?: AbortSignal;
  onEvent: (event: ChatStreamEvent) => void;
}

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string; data?: unknown };
}

let statusCache: AntigravityStatus | null = null;
let quotaCache: AntigravityQuotaSnapshot | null = null;
const QUOTA_CACHE_MS = 5 * 60_000;

function buildPromptText(prompt: string, transcript?: AntigravityChatOptions["transcript"]): string {
  const history = (transcript || [])
    .filter((message) => message && (message.role === "user" || message.role === "assistant"))
    .slice(-12)
    .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.content}`)
    .join("\n\n");
  const text = history
    ? `[Conversation so far]\n${history}\n\n[Current request]\n${prompt}`
    : prompt;
  return text.slice(-AGY_PROMPT_CHAR_LIMIT);
}


interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function runCommand(command: string, args: string[], timeoutMs: number): Promise<CommandResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let child;
    try {
      child = spawn(command, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      resolve({
        code: null,
        stdout: "",
        stderr: err instanceof Error ? err.message : "spawn failed",
        timedOut: false,
      });
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);

    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: err.message || stderr, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

/**
 * Parses `agy usage` output. Each line is tab separated, e.g.
 *
 *   Gemini Models<TAB>Weekly Limit Remaining<TAB>0%<TAB>2026-12-08T10:50:41Z
 *   Gemini Models<TAB>Five Hour Limit Remaining<TAB>disabled
 */
export function parseAntigravityUsage(stdout: string): AntigravityQuotaSnapshot {
  const limits: AntigravityQuotaLimit[] = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split("\t").map((part) => part.trim());
    if (parts.length < 3) continue;

    const [group, metric, value, reset] = parts;
    if (!metric || /^fetching/i.test(group)) continue;

    const label = group && group !== metric ? `${metric}` : metric || group;
    const disabled = /^disabled$/i.test(value);
    const percent = Number.parseFloat(String(value).replace("%", ""));
    const resetAt = reset && /^\d{4}-\d{2}-\d{2}/.test(reset) ? new Date(reset) : null;

    limits.push({
      label: label || group,
      remainingPercent: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : undefined,
      resetsAt: resetAt && !Number.isNaN(resetAt.getTime()) ? resetAt.toISOString() : undefined,
      disabled,
      raw: line,
    });
  }

  return { limits, checkedAt: Date.now() };
}

/**
 * Reads `agy usage` and caches the snapshot for five minutes.
 *
 * The CLI serialises its own state, so this runs *after* the models probe and
 * keeps the last non-empty snapshot when a transient call returns nothing.
 */
export async function getAntigravityQuota(force = false): Promise<AntigravityQuotaSnapshot> {
  const fresh =
    !force &&
    quotaCache &&
    Date.now() - quotaCache.checkedAt < QUOTA_CACHE_MS &&
    quotaCache.limits.length > 0;
  if (fresh) return quotaCache!;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const usage = await runCommand(AGY_COMMAND, ["usage"], 8_000);
    if (usage.code === 0) {
      const parsed = parseAntigravityUsage(usage.stdout);
      if (parsed.limits.length > 0) {
        quotaCache = parsed;
        return parsed;
      }
      if (!quotaCache) quotaCache = parsed;
    } else if (!quotaCache) {
      quotaCache = {
        limits: [],
        checkedAt: Date.now(),
        error: usage.stderr.trim() || undefined,
      };
    }
    // Give the CLI a moment to release its state lock, then retry once.
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 350));
  }

  return quotaCache ?? { limits: [], checkedAt: Date.now(), error: "agy usage returned no data" };
}

/**
 * Detects whether the local Antigravity CLI exposes an ACP server and reports
 * remaining quota. Result is cached for 30s to keep the chat panel responsive.
 */
export async function getAntigravityStatus(force = false): Promise<AntigravityStatus> {
  if (!force && statusCache && Date.now() - statusCache.checkedAt < STATUS_CACHE_MS) {
    return statusCache;
  }

  const models = await runCommand(AGY_COMMAND, ["models"], 8_000);
  const help = models.code === 0 ? null : await runCommand(AGY_COMMAND, ["--help"], 8_000);

  if (models.code !== 0 && (!help || help.code !== 0)) {
    const rawError = models.stderr.trim() || help?.stderr.trim() || "";
    const notInstalled =
      !rawError || /ENOENT|not recognized|No such file/i.test(rawError);

    statusCache = {
      available: false,
      command: AGY_COMMAND,
      args: AGY_ACP_ARGS,
      models: [],
      autoApprove: AGY_AUTO_APPROVE,
      error: notInstalled
        ? `Antigravity CLI "${AGY_COMMAND}" was not found on this host. Install it or set SELENE_AGY_COMMAND.`
        : rawError,
      quota: await getAntigravityQuota(force),
      checkedAt: Date.now(),
    };
    return statusCache;
  }

  const parsedModels = models.stdout
    .split("\n")
    .map((line) => line.split("\t")[0]?.trim())
    .filter((value): value is string => !!value && !value.toLowerCase().startsWith("fetching"));

  statusCache = {
    available: true,
    command: AGY_COMMAND,
    args: AGY_ACP_ARGS,
    models: parsedModels,
    autoApprove: AGY_AUTO_APPROVE,
    quota: await getAntigravityQuota(force),
    checkedAt: Date.now(),
  };
  return statusCache;
}

/** Returns the cached quota snapshot (cheap; used when a turn fails). */
export function getCachedAntigravityQuota(): AntigravityQuotaSnapshot | null {
  return quotaCache ?? statusCache?.quota ?? null;
}

export function resetAntigravityStatusCache(): void {
  statusCache = null;
}

function acpUpdateToEvents(update: Record<string, unknown>): ChatStreamEvent[] {
  const kind = String(update.sessionUpdate || "");
  const textOf = (value: unknown): string => {
    const content = value as { text?: string } | undefined;
    return typeof content?.text === "string" ? content.text : "";
  };

  switch (kind) {
    case "agent_message_chunk": {
      const delta = textOf(update.content);
      return delta ? [{ type: "text", delta }] : [];
    }
    case "agent_thought_chunk": {
      const delta = textOf(update.content);
      return delta ? [{ type: "reasoning", delta }] : [];
    }
    case "tool_call": {
      return [
        {
          type: "tool-call",
          id: String(update.toolCallId || `tool-${Date.now()}`),
          name: String(update.title || update.kind || "tool"),
          input: update.rawInput ?? update.content ?? null,
        },
      ];
    }
    case "tool_call_update": {
      const status = String(update.status || "");
      if (status === "completed" || status === "failed") {
        return [
          {
            type: "tool-result",
            id: String(update.toolCallId || `tool-${Date.now()}`),
            name: String(update.title || update.kind || "tool"),
            output: update.rawOutput ?? update.content ?? status,
          },
        ];
      }
      return [];
    }
    case "plan": {
      const entries = Array.isArray(update.entries) ? update.entries.length : 0;
      return entries ? [{ type: "notice", message: `Agent plan updated (${entries} steps).` }] : [];
    }
    default:
      return [];
  }
}

/**
 * Runs a single chat turn against `agy acp`, streaming ACP updates as Selene
 * chat events. Resolves when the agent finishes the turn; provider-side
 * failures are reported as `error` events instead of throwing.
 */
export async function runAntigravityChat(options: AntigravityChatOptions): Promise<void> {
  const { prompt, transcript, cwd, model, signal, onEvent } = options;
  const mode: ChatOperatingMode = options.mode ?? "default";
  const autoApprove = AGY_AUTO_APPROVE || isAutonomousMode(mode);
  const emit = (event: ChatStreamEvent) => {
    try {
      onEvent(event);
    } catch {
      // A failing consumer must not break the ACP pipe.
    }
  };

  const child = spawn(AGY_COMMAND, AGY_ACP_ARGS, {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

  await new Promise<void>((resolve) => {
    let nextId = 1;
    let buffer = "";
    let stderrTail = "";
    let sessionId: string | null = null;
    let settled = false;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const pending = new Map<
      number,
      { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }
    >();

    const finish = (error?: string) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      if (error) emit({ type: "error", message: error });
      for (const waiter of pending.values()) waiter.reject(new Error("session closed"));
      pending.clear();
      try {
        child.stdin?.end();
      } catch {
        // ignore
      }
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
      resolve();
    };

    const touchIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        finish("Antigravity stopped responding (no output for 60s).");
      }, AGY_IDLE_TIMEOUT_MS);
    };

    const write = (payload: Record<string, unknown>) => {
      try {
        child.stdin?.write(`${JSON.stringify(payload)}\n`);
      } catch {
        finish("Could not write to the Antigravity ACP process.");
      }
    };

    const request = (method: string, params: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolveRequest, rejectRequest) => {
        const id = nextId;
        nextId += 1;
        pending.set(id, { resolve: resolveRequest, reject: rejectRequest });
        write({ jsonrpc: "2.0", id, method, params });
      });


    const answerPermission = (id: number | string, params: Record<string, unknown>) => {
      const options = Array.isArray(params.options)
        ? (params.options as Array<{ optionId?: string; kind?: string; name?: string }>)
        : [];
      const allow = options.find((option) => String(option.kind || "").startsWith("allow"));
      const reject = options.find((option) => String(option.kind || "").startsWith("reject"));
      const toolCall = (params.toolCall || {}) as { title?: string; kind?: string; rawInput?: unknown };
      const summary = String(toolCall.title || toolCall.kind || "a host action");
      const kind = String(toolCall.kind || "").toLowerCase();
      const action =
        kind.includes("command") || kind.includes("execute") || kind.includes("terminal")
          ? "command"
          : kind.includes("fetch") || kind.includes("web") || kind.includes("search")
            ? "network"
            : "filesystem";

      if (autoApprove && allow?.optionId) {
        emit({
          type: "permission-request",
          id: String(id),
          action,
          summary: `${summary} · auto-approved by ${mode === "turbo" ? "Turbo" : "autonomous"} mode`,
          detail: JSON.stringify(toolCall.rawInput ?? toolCall).slice(0, 600),
          policy: "auto",
        });
        write({
          jsonrpc: "2.0",
          id,
          result: { outcome: { outcome: "selected", optionId: allow.optionId } },
        });
        return;
      }

      // Guarded mode: deny, but tell the operator exactly what was blocked so
      // they can elevate to Turbo and retry the same request.
      emit({
        type: "permission-request",
        id: String(id),
        action,
        summary: `Antigravity wanted to run ${summary} — blocked in Guarded mode`,
        detail: JSON.stringify(toolCall.rawInput ?? toolCall).slice(0, 600),
        policy: "denied",
      });
      emit({
        type: "notice",
        message:
          "Guarded mode denied an Antigravity host action. Switch the mode chip to Turbo and resend to allow edits, commands and web access for this turn.",
      });
      write({
        jsonrpc: "2.0",
        id,
        result: reject?.optionId
          ? { outcome: { outcome: "selected", optionId: reject.optionId } }
          : { outcome: { outcome: "cancelled" } },
      });
    };

    const handleMessage = (message: JsonRpcMessage) => {
      touchIdle();

      if (message.method && message.id !== undefined) {
        // Reverse request originating from the agent process.
        if (message.method === "session/request_permission") {
          answerPermission(message.id, message.params || {});
          return;
        }
        if (message.method === "fs/read_text_file" || message.method === "fs/write_text_file") {
          write({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32000, message: "Filesystem access is disabled for chat sessions." },
          });
          return;
        }
        write({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: `Unsupported client method ${message.method}` },
        });
        return;
      }

      if (message.method === "session/update") {
        const update = (message.params?.update || {}) as Record<string, unknown>;
        for (const event of acpUpdateToEvents(update)) emit(event);
        return;
      }

      if (message.id !== undefined && pending.has(Number(message.id))) {
        const waiter = pending.get(Number(message.id));
        pending.delete(Number(message.id));
        if (message.error) {
          waiter?.reject(new Error(message.error.message || "ACP request failed"));
          return;
        }
        const result = (message.result || {}) as Record<string, unknown>;
        waiter?.resolve(result);
        if (typeof result.stopReason === "string") finish();
        return;
      }

      if (message.error) {
        emit({ type: "error", message: message.error.message || "Antigravity returned an error." });
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let index = buffer.indexOf("\n");
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf("\n");
        if (!line) continue;
        try {
          handleMessage(JSON.parse(line) as JsonRpcMessage);
        } catch {
          // Non-JSON stdout noise from the CLI is ignored.
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString()}`.slice(-1200);
      touchIdle();
    });

    child.on("error", (err) => {
      finish(
        `Unable to start the Antigravity CLI ("${AGY_COMMAND}"). ${
          err.message || "Is it installed and on PATH?"
        }`
      );
    });

    child.on("close", (code) => {
      if (settled) return;
      finish(
        code === 0
          ? undefined
          : `Antigravity exited unexpectedly (code ${code}). ${stderrTail.trim().slice(0, 400)}`
      );
    });

    if (signal) {
      if (signal.aborted) {
        finish("Generation cancelled.");
        return;
      }
      signal.addEventListener("abort", () => {
        if (sessionId) {
          write({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } });
        }
        finish("Generation cancelled.");
      });
    }


    const handshake = setTimeout(() => {
      finish("Antigravity ACP handshake timed out.");
    }, AGY_HANDHAKE_TIMEOUT_MS);
    touchIdle();

    void (async () => {
      try {
        const init = await request("initialize", {
          protocolVersion: 1,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
        });
        clearTimeout(handshake);

        const agentInfo = (init.agentInfo || {}) as { name?: string; version?: string };
        emit({
          type: "meta",
          engine: "antigravity",
          provider: agentInfo.name || "Antigravity",
          model: model || "default",
          transport: "acp-stdio",
          mode,
        });

        const session = await request("session/new", {
          cwd: cwd || process.cwd(),
          mcpServers: [],
        });
        sessionId = typeof session.sessionId === "string" ? session.sessionId : null;
        if (!sessionId) {
          finish("Antigravity did not return a session id.");
          return;
        }

        // Best-effort autonomous session mode: pick the agent's own accept/auto
        // mode when Turbo is active. Agents without it simply ignore the call.
        if (autoApprove) {
          const modes = (session.modes || {}) as {
            availableModes?: Array<{ id?: string; name?: string }>;
          };
          const candidate = (modes.availableModes || []).find((entry) =>
            /accept|auto|yolo|turbo|bypass/i.test(`${entry.id ?? ""} ${entry.name ?? ""}`)
          );
          if (candidate?.id) {
            request("session/set_mode", { sessionId, modeId: candidate.id }).catch(() => undefined);
            emit({
              type: "notice",
              message: `Turbo mode: Antigravity session mode set to "${candidate.name || candidate.id}".`,
            });
          }
        }

        const models = (session.models || {}) as { currentModelId?: string };
        if (!model && models.currentModelId) {
          emit({ type: "notice", message: `Antigravity model: ${models.currentModelId}` });
        }
        if (model) {
          // Best-effort model switch; agents that do not support it ignore it.
          request("session/set_model", { sessionId, modelId: model }).catch(() => undefined);
        }

        await request("session/prompt", {
          sessionId,
          prompt: [{ type: "text", text: buildPromptText(prompt, transcript) }],
        });
        finish();
      } catch (err) {
        clearTimeout(handshake);
        finish(err instanceof Error ? err.message : "Antigravity chat failed.");
      }
    })();
  });
}

