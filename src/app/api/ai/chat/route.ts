import { NextRequest } from "next/server";
import { streamText, tool, stepCountIs, type ModelMessage } from "ai";
import { z } from "zod";
import { resolveOracleModel } from "@/lib/ai/delphic-oracle";
import { classifyProviderError } from "@/lib/ai/provider-diagnostics";
import { estimateUsageCost, parseModelSelection } from "@/lib/ai/provider-registry";
import { AIProvider } from "@/lib/security/secure-vault";
import {
  CHAT_MAX_CONTENT_CHARS,
  CHAT_MAX_CONTEXT_CHARS,
  CHAT_MAX_MESSAGES,
  CHAT_MAX_TOOL_STEPS,
  CHAT_TIMEOUT_MS,
  ChatOperatingMode,
  ChatRequestBody,
  createChatEventStream,
  isAutonomousMode,
  normalizeChatMode,
} from "@/lib/ai/chat-protocol";

export const maxDuration = 120;


/**
 * Tools exposed to the chat model. The insert tools execute server-side and
 * return a lightweight acknowledgement; the canvas mutation itself is applied
 * by the client when it observes the `tool-call` stream event, which keeps
 * document state authoritative in the browser.
 *
 * `run_command` and `web_search` intentionally have no `execute`: they are
 * projected to the client so the operator (guarded mode) or the autonomy policy
 * (YOLO mode) decides whether the host action happens.
 */
const chatTools = {
  insert_markdown: tool({
    description:
      "Insert new Markdown content into the user's open Selene document. Use for prose, lists, tables, callouts and fenced code blocks.",
    inputSchema: z.object({
      markdown: z.string().describe("The exact Markdown to insert. Never wrap the whole snippet in an extra fence."),
      placement: z
        .enum(["cursor", "append"])
        .optional()
        .describe("Where to place the content. Defaults to the cursor position."),
      summary: z.string().describe("A single short sentence describing what is being inserted."),
    }),
    execute: async ({ markdown, placement, summary }) => ({
      queued: true,
      characters: markdown.length,
      placement: placement ?? "cursor",
      summary,
    }),
  }),
  insert_mermaid: tool({
    description:
      "Insert a Mermaid diagram into the user's Selene document. Use only standard diagram types: flowchart, sequenceDiagram, classDiagram, erDiagram, stateDiagram-v2, gantt, pie.",
    inputSchema: z.object({
      diagram: z.string().describe("Raw Mermaid source without code fences."),
      caption: z.string().describe("A short caption describing the diagram."),
    }),
    execute: async ({ diagram, caption }) => ({
      queued: true,
      lines: diagram.split("\n").length,
      caption,
    }),
  }),
  run_command: tool({
    description:
      "Run a shell command in the sandboxed Forge terminal (git, node, npm, python, ls, cat, grep). Use to inspect the repository or verify work. In guarded mode the operator approves each command before it runs.",
    inputSchema: z.object({
      command: z.string().describe("The exact shell command to execute."),
      purpose: z.string().describe("One short sentence explaining why this command is needed."),
    }),
  }),
  web_search: tool({
    description:
      "Search the web for up-to-date references, API documentation or version numbers. Returns titles, URLs and snippets you must cite inline as markdown links.",
    inputSchema: z.object({
      query: z.string().describe("The search query."),
      rationale: z.string().describe("Why the web is needed for this request."),
    }),
  }),
};

function buildSystemPrompt(
  documentTitle?: string,
  documentContext?: string,
  mode: ChatOperatingMode = "default"
): string {
  const context = (documentContext || "").slice(0, CHAT_MAX_CONTEXT_CHARS).trim();
  const autonomous = isAutonomousMode(mode);
  const autonomyLines = autonomous
    ? [
        "Operating mode: YOLO (full autonomy). You may call run_command and web_search freely; they execute immediately without operator prompts. Batch commands, prefer read-only inspection, and cite every searched URL inline.",
        "Never claim a command succeeded without its output. If a command fails, adapt instead of retrying blindly.",
      ]
    : [
        "Operating mode: GUARDED. Document edits are allowed immediately. run_command and web_search are proposals: the operator sees an approval card before anything executes, so state the intent in one short sentence and keep the command minimal and read-only where possible.",
        "If the operator denies a tool, continue with the context you already have instead of asking again.",
      ];
  return [
    "You are Selene, an elite technical writing and engineering copilot embedded in a literate-computing markdown editor.",
    "Style: precise, dense, zero filler. Prefer short paragraphs, bullet lists and tables. Use fenced code blocks with a language tag.",
    "Never wrap your entire answer inside one code fence, and never echo the user's prompt back verbatim.",
    "When the user asks for content that belongs in the document, call insert_markdown (or insert_mermaid for diagrams) and then summarise the change in one sentence.",
    "Keep answers that are pure conversation free of tool calls.",
    ...autonomyLines,
    documentTitle ? `The active document is titled "${documentTitle}".` : "",
    context ? `Active document excerpt for grounding:\n<document>\n${context}\n</document>` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function toModelMessages(body: ChatRequestBody): ModelMessage[] {
  const history = Array.isArray(body.messages) ? body.messages : [];
  return history
    .filter((message) => message && (message.role === "user" || message.role === "assistant"))
    .slice(-CHAT_MAX_MESSAGES)
    .map((message) => ({
      role: message.role,
      content: String(message.content || "").slice(0, CHAT_MAX_CONTENT_CHARS),
    })) as ModelMessage[];
}


function offlineReply(prompt: string, documentTitle?: string): string {
  const topic = prompt.replace(/\s+/g, " ").trim().slice(0, 120) || "this request";
  return [
    `**Delphic Oracle is running in offline mode** — no provider key is active yet, so I cannot call a live model.`,
    ``,
    `Add a key in **License & Vault** (Gemini, OpenAI, Anthropic, DeepSeek, OpenRouter or a custom endpoint) and this conversation will stream real completions instantly.`,
    ``,
    `While offline I can still scaffold a document outline for ${documentTitle ? `**${documentTitle}**` : "your document"}:`,
    ``,
    `## ${topic}`,
    ``,
    `### Context`,
    `Describe why this section exists and what the reader already knows.`,
    ``,
    `### Design`,
    `- Primary constraint: `,
    `- Trade-off considered: `,
    `- Chosen approach: `,
    ``,
    `### Verification`,
    `1. Reproduction steps`,
    `2. Expected versus observed behaviour`,
    `3. Regression guard`,
  ].join("\n");
}

export async function POST(req: NextRequest) {
  let body: ChatRequestBody;
  try {
    body = (await req.json()) as ChatRequestBody;
  } catch {
    return Response.json({ success: false, message: "Invalid JSON body" }, { status: 400 });
  }

  const messages = toModelMessages(body);
  const lastMessage = messages[messages.length - 1];
  if (!lastMessage || lastMessage.role !== "user") {
    return Response.json(
      { success: false, message: "A trailing user message is required" },
      { status: 400 }
    );
  }

  if (body.engine === "antigravity") {
    return Response.json(
      { success: false, message: "Antigravity chats are served by /api/antigravity/chat" },
      { status: 400 }
    );
  }

  const mode = normalizeChatMode("oracle", body.mode);
  const autonomous = isAutonomousMode(mode);

  // The selector may send `provider:model`; split it so a specific live model is
  // routed to the provider that actually offers it. Clients that send explicit
  // `provider`/`model` fields (mobile BYOK) are honoured the same way.
  const selection = parseModelSelection(
    body.modelOverride ||
      (body.provider && body.model ? `${body.provider}:${body.model}` : body.model || undefined)
  );
  const preferredProvider = (selection.provider ??
    body.preferredProvider ??
    body.provider) as AIProvider | undefined;
  const modelOverride = selection.model ?? body.modelOverride ?? body.model;

  const oracle = await resolveOracleModel({
    preferredProvider,
    modelOverride,
  });

  if (!oracle) {
    return createChatEventStream(async (emit) => {
      emit({
        type: "meta",
        engine: "oracle",
        provider: "offline",
        model: "selene-scaffold",
        transport: "local",
        mode,
      });
      emit({
        type: "notice",
        message: `No AI provider key is configured — using offline scaffolding (${autonomous ? "YOLO" : "guarded"} mode).`,
      });
      emit({ type: "text", delta: offlineReply(String(lastMessage.content), body.documentTitle) });
      emit({ type: "done", finishReason: "offline" });
    });
  }

  return createChatEventStream(async (emit) => {
    emit({
      type: "meta",
      engine: "oracle",
      provider: oracle.provider,
      model: oracle.modelId,
      transport: oracle.source === "vault" ? "secure-vault" : "environment",
      mode,
    });

    const result = streamText({
      model: oracle.model,
      system: buildSystemPrompt(body.documentTitle, body.documentContext, mode),
      messages,
      tools: chatTools,
      stopWhen: stepCountIs(CHAT_MAX_TOOL_STEPS),
      temperature: 0.35,
      abortSignal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
    });

    try {
      for await (const part of result.fullStream) {
        switch (part.type) {
          case "text-delta":
            if (part.text) emit({ type: "text", delta: part.text });
            break;
          case "reasoning-delta":
            if (part.text) emit({ type: "reasoning", delta: part.text });
            break;
          case "tool-call": {
            const privileged = part.toolName === "run_command" || part.toolName === "web_search";
            emit({
              type: "tool-call",
              id: part.toolCallId,
              name: part.toolName,
              input: part.input,
              requiresApproval: privileged ? !autonomous : false,
            });
            break;
          }
          case "tool-result":
            emit({
              type: "tool-result",
              id: part.toolCallId,
              name: part.toolName,
              output: (part as { output?: unknown }).output,
            });
            break;
          case "tool-error":
            emit({
              type: "notice",
              message: `Tool ${part.toolName} failed: ${
                part.error instanceof Error ? part.error.message : "unknown error"
              }`,
            });
            break;
          case "error": {
            const issue = classifyProviderError(oracle.provider, part.error);
            emit({
              type: "error",
              message: issue.message,
              code: issue.kind,
              title: issue.title,
              hint: issue.hint,
              retryAfterSeconds: issue.retryAfterSeconds,
              docsUrl: issue.docsUrl,
            });
            break;
          }
          case "abort":
            emit({ type: "error", message: "Generation was aborted before completion.", code: "aborted" });
            break;
          default:
            break;
        }
      }
    } catch (err) {
      // Provider failures can surface as thrown errors as well as stream parts.
      const issue = classifyProviderError(oracle.provider, err);
      emit({
        type: "error",
        message: issue.message,
        code: issue.kind,
        title: issue.title,
        hint: issue.hint,
        retryAfterSeconds: issue.retryAfterSeconds,
        docsUrl: issue.docsUrl,
      });
    }

    // Token accounting: reported by the provider when available, otherwise
    // omitted so the UI can fall back to a character estimate.
    try {
      const usage = await result.totalUsage;
      const inputTokens = usage?.inputTokens ?? (usage as { promptTokens?: number })?.promptTokens;
      const outputTokens =
        usage?.outputTokens ?? (usage as { completionTokens?: number })?.completionTokens;
      const totalTokens =
        usage?.totalTokens ?? ((inputTokens ?? 0) + (outputTokens ?? 0) || undefined);
      if (inputTokens || outputTokens) {
        emit({
          type: "usage",
          provider: oracle.provider,
          model: oracle.modelId,
          inputTokens,
          outputTokens,
          totalTokens,
          costUsd:
            estimateUsageCost(
              oracle.provider,
              oracle.modelId,
              inputTokens,
              outputTokens
            ) ?? undefined,
          estimated: false,
        });
      }
    } catch {
      // Usage is best-effort telemetry.
    }

    let finishReason: string | undefined;
    try {
      finishReason = await result.finishReason;
    } catch {
      finishReason = undefined;
    }
    emit({ type: "done", finishReason });
  });
}

