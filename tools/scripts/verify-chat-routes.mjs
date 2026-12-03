// Local verification harness for the Selene chat routes (not shipped).
import crypto from "node:crypto";

const APP_ID = "selene-titan-app-v1";
const SECRET = process.env.SELENE_BACKEND_SECRET;
const HWID = "HWID-TEST-CLI";
const BASE = process.env.SELENE_TEST_BASE || "http://localhost:3321";

if (!SECRET) {
  console.error("Set SELENE_BACKEND_SECRET");
  process.exit(1);
}

function headers(method, path) {
  const timestamp = new Date().toISOString();
  const signature = crypto
    .createHmac("sha256", SECRET)
    .update(`${APP_ID}:${method}:${path}:${timestamp}:${HWID}`)
    .digest("hex");
  const payload = { tier: "ADM", status: "active", exp: Math.floor(Date.now() / 1000) + 3600 };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const tokenSig = crypto
    .createHmac("sha256", SECRET)
    .update(`${APP_ID}:${payloadB64}`)
    .digest("base64url");
  return {
    "content-type": "application/json",
    accept: "application/x-ndjson",
    "x-selene-app-id": APP_ID,
    "x-selene-timestamp": timestamp,
    "x-selene-hwid": HWID,
    "x-selene-signature": signature,
    "x-selene-license-token": `${payloadB64}.${tokenSig}`,
  };
}

async function run(label, path, body) {
  process.stdout.write(`\n=== ${label} (${path}) ===\n`);
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: headers("POST", path),
    body: JSON.stringify(body),
  });
  process.stdout.write(`status: ${res.status} ${res.headers.get("content-type") || ""}\n`);
  if (!res.body) {
    process.stdout.write(`body: ${await res.text()}\n`);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let printed = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      if (printed < 40) {
        process.stdout.write(`  ${line.slice(0, 220)}\n`);
        printed += 1;
      }
    }
  }
  if (buffer.trim()) process.stdout.write(`  ${buffer.trim().slice(0, 220)}\n`);
  process.stdout.write(`events printed: ${printed}${printed >= 40 ? "+" : ""}\n`);
}

const prompt = { role: "user", content: "Reply with exactly: hello selene" };

await run("Antigravity chat (guarded)", "/api/antigravity/chat", {
  messages: [prompt],
  workspace: "general",
  documentTitle: "hotfix-test.md",
  mode: "default",
});

await run("Antigravity chat (turbo)", "/api/antigravity/chat", {
  messages: [prompt],
  workspace: "general",
  documentTitle: "hotfix-test.md",
  mode: "turbo",
});

await run("Oracle chat (guarded)", "/api/ai/chat", {
  messages: [prompt],
  workspace: "general",
  documentTitle: "hotfix-test.md",
  mode: "default",
});

await run("Oracle chat (yolo)", "/api/ai/chat", {
  messages: [prompt],
  workspace: "general",
  documentTitle: "hotfix-test.md",
  mode: "yolo",
});

// Privileged-tool projection: ask for a command so the model emits run_command.
await run("Oracle autonomy probe (tool projection)", "/api/ai/chat", {
  messages: [
    {
      role: "user",
      content: "Run the shell command `git status --short` in the sandbox, then summarise the output.",
    },
  ],
  workspace: "general",
  documentTitle: "hotfix-test.md",
  mode: "default",
});

async function probeSearch() {
  const path = "/api/ai/search";
  process.stdout.write(`\n=== Web search bridge (${path}) ===\n`);
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: headers("POST", path),
    body: JSON.stringify({ query: "node.js 22 release notes", limit: 3 }),
  });
  process.stdout.write(`status: ${res.status} ${res.headers.get("content-type") || ""}\n`);
  const text = await res.text();
  process.stdout.write(`${text.slice(0, 600)}\n`);
}

async function probeHealth() {
  process.stdout.write("\n=== Health ===\n");
  const res = await fetch(`${BASE}/api/health`);
  process.stdout.write(`status: ${res.status}\n`);
  process.stdout.write(`${(await res.text()).slice(0, 300)}\n`);
}

async function probeAntigravityStatus() {
  const path = "/api/antigravity/status";
  process.stdout.write(`\n=== Antigravity status + quota (${path}) ===\n`);
  const res = await fetch(BASE + path, { headers: headers("GET", path) });
  process.stdout.write(`status: ${res.status}\n`);
  process.stdout.write(`${(await res.text()).slice(0, 900)}\n`);
}

async function probeVaultCatalog() {
  const path = "/api/vault/models";
  process.stdout.write(`\n=== Vault model catalog (${path}) ===\n`);
  const res = await fetch(BASE + path, { headers: headers("GET", path) });
  process.stdout.write(`status: ${res.status}\n`);
  process.stdout.write(`${(await res.text()).slice(0, 900)}\n`);
}

async function probeVaultTest() {
  const path = "/api/vault/test";
  process.stdout.write(`\n=== Vault connection test — unreachable custom endpoint (${path}) ===\n`);
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: headers("POST", path),
    body: JSON.stringify({
      provider: "custom",
      apiKey: "probe-not-a-real-key",
      endpoint: "http://127.0.0.1:9/v1",
    }),
  });
  process.stdout.write(`status: ${res.status}\n`);
  process.stdout.write(`${(await res.text()).slice(0, 900)}\n`);
}

async function probeVaultReveal() {
  const path = "/api/vault/reveal";
  process.stdout.write(`\n=== Vault reveal guard (${path}) ===\n`);
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: headers("POST", path),
    body: JSON.stringify({ provider: "gemini" }),
  });
  process.stdout.write(`status: ${res.status} (403 expected on hosted, 404 when no key locally)\n`);
  process.stdout.write(`${(await res.text()).slice(0, 400)}\n`);
}

async function probeVaultWriteGuard() {
  const path = "/api/vault/keys";
  process.stdout.write(`\n=== Vault write guard (${path}) ===\n`);
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: headers("POST", path),
    body: JSON.stringify({ provider: "gemini", apiKey: "probe-not-a-real-key" }),
  });
  process.stdout.write(`status: ${res.status} (403 expected on hosted, 200 locally)\n`);
  process.stdout.write(`${(await res.text()).slice(0, 300)}\n`);
}

await probeHealth();
await probeSearch();
await probeAntigravityStatus();
await probeVaultCatalog();
await probeVaultTest();
await probeVaultReveal();
await probeVaultWriteGuard();

