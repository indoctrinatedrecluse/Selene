import { NextRequest } from "next/server";
import { AIProvider } from "@/lib/security/secure-vault";
import { probeProvider } from "@/lib/ai/provider-diagnostics";

export const maxDuration = 30;

const VALID_PROVIDERS: AIProvider[] = [
  "gemini",
  "openai",
  "anthropic",
  "deepseek",
  "openrouter",
  "custom",
];

/**
 * Tests a provider connection and lists the models the key can reach.
 *
 * The body may include a *draft* key/endpoint (typed but not yet saved) or omit
 * them to test the key already stored in the encrypted vault. Nothing is written
 * here and the key is never echoed back in the response.
 */
export async function POST(req: NextRequest) {
  let body: {
    provider?: AIProvider;
    apiKey?: string;
    endpoint?: string;
    model?: string;
  };
  try {
    body = await req.json();
  } catch {
    return Response.json({ success: false, message: "Invalid JSON body" }, { status: 400 });
  }

  const provider = body.provider;
  if (!provider || !VALID_PROVIDERS.includes(provider)) {
    return Response.json(
      { success: false, message: `Unsupported provider: ${provider ?? "missing"}` },
      { status: 400 }
    );
  }

  try {
    const result = await probeProvider(provider, {
      apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
      endpoint: typeof body.endpoint === "string" ? body.endpoint : undefined,
      model: typeof body.model === "string" ? body.model : undefined,
    });

    return Response.json(
      {
        success: true,
        ...result,
        message: result.ok
          ? `${provider.toUpperCase()} responded in ${result.latencyMs} ms · ${result.models.length} models`
          : result.error?.message || "Connection test failed.",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json(
      {
        success: false,
        message: "The connection test could not run.",
        error: { kind: "unknown", title: "Probe failed", message: msg },
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
