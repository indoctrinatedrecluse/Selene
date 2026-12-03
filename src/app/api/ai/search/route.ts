import { NextResponse } from "next/server";

/**
 * Grounded web search for the Delphic Oracle autonomy modes.
 *
 * Provider resolution (first configured wins):
 *   1. `TAVILY_API_KEY`        → https://api.tavily.com/search
 *   2. `BRAVE_SEARCH_API_KEY`  → https://api.search.brave.com/res/v1/web/search
 *   3. keyless DuckDuckGo HTML → https://html.duckduckgo.com/html/
 *
 * The route is read-only, caps the query length and never echoes raw HTML, so
 * it is safe to expose behind the app attestation proxy.
 */

export const maxDuration = 30;

const SEARCH_TIMEOUT_MS = 12_000;
const MAX_QUERY_CHARS = 200;
const MAX_RESULTS = 8;

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, "/")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(raw: string): string {
  if (raw.startsWith("//duckduckgo.com/l/") || raw.startsWith("https://duckduckgo.com/l/")) {
    const match = /[?&]uddg=([^&]+)/.exec(raw);
    if (match) {
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return raw;
      }
    }
  }
  return raw;
}

function parseDuckDuckGo(html: string, limit: number): SearchHit[] {
  const hits: SearchHit[] = [];
  const blockPattern =
    /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a[^>]+class="[^"]*result__a|<\/body>)/gi;
  let match: RegExpExecArray | null;
  while ((match = blockPattern.exec(html)) && hits.length < limit) {
    const url = normalizeUrl(decodeEntities(match[1]));
    const title = decodeEntities(match[2]);
    const snippetMatch = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(match[3]);
    const snippet = snippetMatch ? decodeEntities(snippetMatch[1]) : "";
    if (!title || !/^https?:\/\//i.test(url)) continue;
    if (hits.some((hit) => hit.url === url)) continue;
    hits.push({ title, url, snippet });
  }
  return hits;
}

async function searchTavily(query: string, limit: number, key: string): Promise<SearchHit[]> {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: key,
      query,
      max_results: limit,
      search_depth: "basic",
      include_answer: false,
    }),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Tavily returned HTTP ${response.status}`);
  const data = (await response.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };
  return (data.results ?? [])
    .map((hit) => ({
      title: String(hit.title ?? "").trim(),
      url: String(hit.url ?? "").trim(),
      snippet: String(hit.content ?? "").trim(),
    }))
    .filter((hit) => hit.title && hit.url)
    .slice(0, limit);
}

async function searchBrave(query: string, limit: number, key: string): Promise<SearchHit[]> {
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", String(limit));
  const response = await fetch(url, {
    headers: { Accept: "application/json", "X-Subscription-Token": key },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Brave returned HTTP ${response.status}`);
  const data = (await response.json()) as {
    web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
  };
  return (data.web?.results ?? [])
    .map((hit) => ({
      title: decodeEntities(String(hit.title ?? "")),
      url: String(hit.url ?? "").trim(),
      snippet: decodeEntities(String(hit.description ?? "")),
    }))
    .filter((hit) => hit.title && hit.url)
    .slice(0, limit);
}

async function searchDuckDuckGo(query: string, limit: number): Promise<SearchHit[]> {
  const url = new URL("https://html.duckduckgo.com/html/");
  url.searchParams.set("q", query);
  url.searchParams.set("kl", "us-en");
  const response = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`DuckDuckGo returned HTTP ${response.status}`);
  const html = await response.text();
  return parseDuckDuckGo(html, limit);
}

export async function POST(req: Request) {
  let query = "";
  let limit = 6;
  try {
    const body = (await req.json()) as { query?: string; limit?: number };
    query = String(body.query ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_CHARS);
    if (Number.isFinite(body.limit)) {
      limit = Math.min(Math.max(Number(body.limit), 1), MAX_RESULTS);
    }
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  if (!query) {
    return NextResponse.json({ success: false, error: "A query is required" }, { status: 400 });
  }

  const tavilyKey = process.env.TAVILY_API_KEY;
  const braveKey = process.env.BRAVE_SEARCH_API_KEY;
  const providers: Array<{ name: string; run: () => Promise<SearchHit[]> }> = [];

  if (tavilyKey) providers.push({ name: "tavily", run: () => searchTavily(query, limit, tavilyKey) });
  if (braveKey) providers.push({ name: "brave", run: () => searchBrave(query, limit, braveKey) });
  providers.push({ name: "duckduckgo", run: () => searchDuckDuckGo(query, limit) });

  const failures: string[] = [];
  for (const provider of providers) {
    try {
      const results = await provider.run();
      if (results.length > 0) {
        return NextResponse.json({
          success: true,
          provider: provider.name,
          query,
          results,
        });
      }
      failures.push(`${provider.name}: no results`);
    } catch (err) {
      failures.push(`${provider.name}: ${err instanceof Error ? err.message : "failed"}`);
    }
  }

  return NextResponse.json(
    {
      success: false,
      provider: providers[0]?.name ?? "none",
      query,
      results: [],
      error: "No search provider returned results.",
      detail: failures.join(" · "),
    },
    { status: 502 }
  );
}
