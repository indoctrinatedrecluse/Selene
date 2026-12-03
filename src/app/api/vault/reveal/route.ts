import { NextRequest } from "next/server";
import {
  AIProvider,
  isHostedRuntime,
  revealAIKey,
} from "@/lib/security/secure-vault";

const VALID_PROVIDERS: AIProvider[] = [
  "gemini",
  "openai",
  "anthropic",
  "deepseek",
  "openrouter",
  "custom",
];

/**
 * Reveals the decrypted key for a single provider on explicit user request.
 *
 * This endpoint deliberately refuses to run on hosted runtimes: the vault is
 * hardware-bound to the operator's machine, keys are never uploaded, and the
 * only legitimate caller is the local desktop/web app talking to localhost.
 */
export async function POST(req: NextRequest) {
  if (isHostedRuntime() && process.env.SELENE_ALLOW_REMOTE_REVEAL !== "1") {
    return Response.json(
      {
        success: false,
        message:
          "Key reveal is disabled on hosted deployments. Selene never uploads API keys — open the desktop app to inspect a stored key.",
      },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  let provider: AIProvider | undefined;
  try {
    const body = (await req.json()) as { provider?: AIProvider };
    provider = body.provider;
  } catch {
    return Response.json(
      { success: false, message: "Invalid JSON body" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!provider || !VALID_PROVIDERS.includes(provider)) {
    return Response.json(
      { success: false, message: `Unsupported provider: ${provider ?? "missing"}` },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const config = await revealAIKey(provider);
    if (!config?.apiKey) {
      return Response.json(
        { success: false, message: `No ${provider.toUpperCase()} key is stored in the vault.` },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }
    return Response.json(
      {
        success: true,
        provider,
        apiKey: config.apiKey,
        endpoint: config.endpoint,
        model: config.model,
      },
      { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json(
      { success: false, message: "Failed to decrypt the key on this device", details: msg },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
