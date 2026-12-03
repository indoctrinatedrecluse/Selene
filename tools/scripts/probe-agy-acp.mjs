// Temporary probe for the Antigravity ACP stdio protocol.
import { spawn } from "node:child_process";

const child = spawn("agy", ["acp"], { stdio: ["pipe", "pipe", "pipe"] });
let nextId = 1;
let sessionId = null;

function send(method, params) {
  const id = nextId++;
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  return id;
}

const seen = new Set();
let buffer = "";
child.stdout.on("data", (chunk) => {
  buffer += chunk.toString();
  let index;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.id === 1) {
      console.log("INIT OK:", JSON.stringify(msg.result?.agentInfo));
      send("session/new", { cwd: process.cwd(), mcpServers: [] });
      continue;
    }
    if (msg.result?.sessionId && !sessionId) {
      sessionId = msg.result.sessionId;
      console.log("SESSION:", sessionId);
      send("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: "Reply with exactly: ACP_OK" }],
      });
      continue;
    }
    if (msg.method === "session/update") {
      const update = msg.params?.update ?? {};
      const kind = update.sessionUpdate;
      if (!seen.has(kind)) {
        seen.add(kind);
        console.log("UPDATE", kind, JSON.stringify(update).slice(0, 700));
      }
      if (kind === "agent_message_chunk") {
        const text = update.content?.text ?? "";
        process.stdout.write(`CHUNK[${text.length}] `);
      }
      continue;
    }
    if (msg.method && msg.id !== undefined) {
      console.log("REQ", msg.method, JSON.stringify(msg.params).slice(0, 300));
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { outcome: { outcome: "selected", optionId: msg.params?.options?.[0]?.optionId } },
        })}\n`
      );
      continue;
    }
    if (msg.result?.stopReason) {
      console.log("\nPROMPT RESULT:", JSON.stringify(msg.result).slice(0, 600));
      child.kill("SIGTERM");
      process.exit(0);
    }
    if (msg.error) console.log("ERROR:", JSON.stringify(msg.error).slice(0, 400));
  }
});
child.stderr.on("data", (chunk) => console.log("ERR:", chunk.toString().slice(0, 400)));

send("initialize", {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
});

setTimeout(() => {
  console.log("\nTIMEOUT (seen:", Array.from(seen).join(","), ")");
  child.kill("SIGTERM");
  process.exit(0);
}, 60000);
