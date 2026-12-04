/**
 * Wire protocol for Selene chat streaming.
 *
 * Both the Delphic Oracle engine (`/api/ai/chat`) and the Antigravity ACP engine
 * (`/api/antigravity/chat`) emit newline-delimited JSON (`application/x-ndjson`)
 * using this exact event shape, so the client only needs one parser.
 */

export type ChatEngineId = "oracle" | "antigravity";

/**
 * Operating modes shared by both engines.
 *
 * - `default` — guarded autonomy: document writes are allowed, but command
 *   execution and network access are proposed to the user for approval.
 * - `turbo`   — Antigravity-only full autonomy (edits, commands, web).
 * - `yolo`    — Delphic Oracle (BYOK) full autonomy (edits, commands, web).
 */
export type ChatOperatingMode = "default" | "turbo" | "yolo";

export type ChatPermissionAction = "command" | "network" | "filesystem";

export type ChatStreamEvent =
  | {
      type: "meta";
      engine: string;
      provider: string;
      model: string;
      transport?: string;
      mode?: ChatOperatingMode;
    }
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  | {
      type: "tool-call";
      id: string;
      name: string;
      input: unknown;
      requiresApproval?: boolean;
    }
  | { type: "tool-result"; id: string; name: string; output: unknown }
  | {
      type: "permission-request";
      id: string;
      action: ChatPermissionAction;
      summary: string;
      detail?: string;
      /** `auto` = already granted by the active autonomous mode. */
      policy: "ask" | "auto" | "denied";
    }
  | { type: "notice"; message: string }
  | {
      type: "error";
      message: string;
      /** Stable machine code, e.g. `insufficient-credits`. */
      code?: string;
      /** Short headline for the error card. */
      title?: string;
      /** Actionable next step. */
      hint?: string;
      retryAfterSeconds?: number;
      /** Provider console link for billing / key management. */
      docsUrl?: string;
    }
  | ({ type: "usage" } & ChatUsage)
  | { type: "done"; finishReason?: string };

/** Token / cost accounting for a single turn. */
export interface ChatUsage {
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  /** Approximate USD spend for BYOK providers with known list prices. */
  costUsd?: number;
  /** True when tokens were estimated from text length (e.g. ACP engines). */
  estimated?: boolean;
}

export interface ChatRequestMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequestBody {
  messages: ChatRequestMessage[];
  workspace?: string;
  documentTitle?: string;
  documentContext?: string;
  preferredProvider?: string;
  modelOverride?: string;
  /** Explicit provider id (mobile BYOK clients send this instead of modelOverride). */
  provider?: string;
  /** Explicit model id, paired with `provider`. */
  model?: string;
  engine?: ChatEngineId;
  mode?: ChatOperatingMode;
}

/** Tool calls that are gated behind an explicit user approval in guarded mode. */
export const CHAT_PRIVILEGED_TOOLS = ["run_command", "web_search"] as const;

export type ChatPrivilegedTool = (typeof CHAT_PRIVILEGED_TOOLS)[number];

export function isPrivilegedChatTool(name: string): name is ChatPrivilegedTool {
  return (CHAT_PRIVILEGED_TOOLS as readonly string[]).includes(name);
}

/** True for `turbo` (Antigravity) and `yolo` (BYOK Oracle). */
export function isAutonomousMode(mode: ChatOperatingMode | undefined): boolean {
  return mode === "turbo" || mode === "yolo";
}

/** The autonomous mode id for an engine. */
export function autonomousModeFor(engine: ChatEngineId): ChatOperatingMode {
  return engine === "antigravity" ? "turbo" : "yolo";
}

/** Human label for a mode + engine pair, e.g. "Turbo" or "YOLO". */
export function chatModeLabel(engine: ChatEngineId, mode: ChatOperatingMode): string {
  if (mode === "default") return "Guarded";
  return engine === "antigravity" ? "Turbo" : "YOLO";
}

export function normalizeChatMode(
  engine: ChatEngineId,
  mode: unknown
): ChatOperatingMode {
  if (mode === autonomousModeFor(engine)) return mode as ChatOperatingMode;
  return "default";
}

export interface PrivilegedToolDescriptor {
  action: ChatPermissionAction;
  /** One-line description shown on the approval card. */
  summary: string;
  /** The exact payload that will be sent to the host. */
  detail: string;
}

/** Normalises the arguments of a privileged tool into an approval description. */
export function describePrivilegedTool(
  name: string,
  input: unknown
): PrivilegedToolDescriptor {
  const payload = (input ?? {}) as Record<string, unknown>;
  if (name === "run_command") {
    const command = typeof payload.command === "string" ? payload.command : "";
    const purpose = typeof payload.purpose === "string" ? payload.purpose : "";
    return {
      action: "command",
      summary: purpose || "Run a shell command in the sandbox",
      detail: command,
    };
  }
  if (name === "web_search") {
    const query = typeof payload.query === "string" ? payload.query : "";
    return {
      action: "network",
      summary: "Search the web for grounded references",
      detail: query,
    };
  }
  return {
    action: "filesystem",
    summary: name.replace(/_/g, " "),
    detail: JSON.stringify(input ?? {}),
  };
}

export const CHAT_MAX_MESSAGES = 24;
export const CHAT_MAX_CONTENT_CHARS = 6000;
export const CHAT_MAX_CONTEXT_CHARS = 4000;
export const CHAT_TIMEOUT_MS = 90_000;
export const CHAT_MAX_TOOL_STEPS = 4;

/** NDJSON helpers shared by server routes and the client parser. */
export function encodeChatEvent(event: ChatStreamEvent): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(event)}\n`);
}

export function parseChatEvent(line: string): ChatStreamEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as ChatStreamEvent;
    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Wraps an async producer into an NDJSON `Response`. Any thrown error is folded
 * into an `error` event so the client always receives a well-formed stream.
 */
export function createChatEventStream(
  run: (emit: (event: ChatStreamEvent) => void) => Promise<void>
): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const emit = (event: ChatStreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encodeChatEvent(event));
        } catch {
          closed = true;
        }
      };
      try {
        await run(emit);
      } catch (err) {
        emit({
          type: "error",
          message: err instanceof Error ? err.message : "Unexpected streaming failure",
        });
      } finally {
        if (!closed) {
          try {
            controller.close();
          } catch {
            // Already closed by the consumer.
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

