import { NextRequest } from "next/server";
import { AIProvider } from "@/lib/security/secure-vault";
import { getProviderModelCatalog } from "@/lib/ai/provider-diagnostics";

export const maxDuration = 60;

const VALID_PROVIDERS: AIProvider[] = [
  "gemini",
  "openai",
  "anthropic",
  "deepseek",
  "openrouter",
  "custom",
];

/**
 * Returns the model catalog for the chat selector. Configured providers are
 * probed live (cached for ten minutes); everything else falls back to curated
 * defaults so the selector always renders.
 */
export async function GET(req: NextRequest) {
  const refresh = req.nextUrl.searchParams.get("refresh") === "1";
  const requested = req.nextUrl.searchParams.get("provider") as AIProvider | null;
  const providers = requested && VALID_PROVIDERS.includes(requested) ? [requested] : undefined;

  try {
    const catalog = await getProviderModelCatalog({ refresh, providers });
    return Response.json(
      { success: true, refresh, providers: catalog, checkedAt: Date.now() },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json(
      { success: false, message: "Failed to build the model catalog", details: msg, providers: [] },
      { status: 500 }
    );
  }
}
