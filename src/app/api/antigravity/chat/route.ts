import { NextRequest } from "next/server";
import {
  CHAT_MAX_CONTENT_CHARS,
  CHAT_MAX_MESSAGES,
  ChatRequestBody,
  ChatStreamEvent,
  createChatEventStream,
  normalizeChatMode,
} from "@/lib/ai/chat-protocol";
import { getAntigravityStatus, runAntigravityChat } from "@/lib/ai/antigravity";
import { classifyAntigravityFailure } from "@/lib/ai/provider-diagnostics";

export const maxDuration = 120;

/** Rough token estimate for ACP engines that do not report usage. */
const CHARS_PER_TOKEN = 4;

/**
 * `agy` reports an exhausted quota as ordinary assistant text rather than a
 * protocol error, so the first chunk is inspected and converted into a real
 * error card instead of a raw warning line in the transcript.
 */
const QUOTA_NOTICE_PATTERN =
  /(?:individual\s+)?quota\s+(?:reached|exceeded|exhausted)|upgrade your subscription|usage limit (?:reached|exceeded)/i;

/**
 * Streams a single Antigravity (`agy acp`) chat turn as NDJSON, using the same
 * event protocol as /api/ai/chat so the client can share one parser.
 *
 * Bridge errors (quota exhaustion, expired login, missing CLI) are intercepted
 * and re-emitted as a single classified error card with a recovery hint.
 */
export async function POST(req: NextRequest) {
  let body: ChatRequestBody;
  try {
    body = (await req.json()) as ChatRequestBody;
  } catch {
    return Response.json({ success: false, message: "Invalid JSON body" }, { status: 400 });
  }

  const history = (Array.isArray(body.messages) ? body.messages : [])
    .filter((message) => message && (message.role === "user" || message.role === "assistant"))
    .slice(-CHAT_MAX_MESSAGES)
    .map((message) => ({
      role: message.role,
      content: String(message.content || "").slice(0, CHAT_MAX_CONTENT_CHARS),
    }));

  const lastMessage = history[history.length - 1];
  if (!lastMessage || lastMessage.role !== "user") {
    return Response.json(
      { success: false, message: "A trailing user message is required" },
      { status: 400 }
    );
  }

  const status = await getAntigravityStatus();
  const quota = status.quota ?? null;
  const mode = normalizeChatMode("antigravity", body.mode);

  if (!status.available) {
    return createChatEventStream(async (emit) => {
      const issue = classifyAntigravityFailure(
        status.error || `Antigravity CLI "${status.command}" was not found.`,
        quota
      );
      emit({
        type: "meta",
        engine: "antigravity",
        provider: "antigravity",
        model: body.modelOverride || "unavailable",
        transport: "acp-stdio",
        mode,
      });
      emit({
        type: "error",
        message: issue.message,
        code: issue.kind,
        title: issue.title,
        hint: issue.hint,
      });
      emit({ type: "done", finishReason: "unavailable" });
    });
  }

  const controller = new AbortController();
  req.signal.addEventListener("abort", () => controller.abort());

  const promptChars = history.reduce((total, message) => total + message.content.length, 0);

  return createChatEventStream(async (emit) => {
    let outputChars = 0;
    const failures: string[] = [];
    const quotaNotices: string[] = [];
    let meaningfulOutput = false;
    let earlyText = "";

    const forward = (event: ChatStreamEvent) => {
      if (event.type === "text") {
        // Convert early quota banners into a structured, actionable error card.
        if (!meaningfulOutput) {
          earlyText = `${earlyText}${event.delta}`.slice(-400);
          if (QUOTA_NOTICE_PATTERN.test(earlyText)) {
            quotaNotices.push(event.delta.trim());
            return;
          }
        }
        if (event.delta.trim()) meaningfulOutput = true;
        outputChars += event.delta.length;
        emit(event);
        return;
      }
      if (event.type === "tool-call" || event.type === "tool-result") {
        meaningfulOutput = true;
      }
      if (event.type === "error") {
        failures.push(event.message);
        return;
      }
      emit(event);
    };

    try {
      await runAntigravityChat({
        prompt: lastMessage.content,
        transcript: history.slice(0, -1),
        cwd: process.env.SELENE_AGY_CWD || process.cwd(),
        model: body.modelOverride,
        mode,
        signal: controller.signal,
        onEvent: forward,
      });
    } catch (err) {
      failures.push(err instanceof Error ? err.message : "Antigravity chat failed.");
    }

    if (quotaNotices.length > 0) failures.push(quotaNotices.join(" "));

    if (failures.length > 0) {
      const issue = classifyAntigravityFailure(failures.join("\n"), quota);
      emit({
        type: "error",
        message: issue.message,
        code: issue.kind,
        title: issue.title,
        hint: issue.hint,
      });
    }

    if (outputChars > 0) {
      emit({
        type: "usage",
        provider: "antigravity",
        model: body.modelOverride || "auto",
        inputTokens: Math.ceil(promptChars / CHARS_PER_TOKEN),
        outputTokens: Math.ceil(outputChars / CHARS_PER_TOKEN),
        totalTokens: Math.ceil((promptChars + outputChars) / CHARS_PER_TOKEN),
        estimated: true,
      });
    }

    emit({ type: "done", finishReason: failures.length > 0 ? "error" : "end_turn" });
  });
}
