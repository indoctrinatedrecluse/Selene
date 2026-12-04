#!/usr/bin/env node
/**
 * Assembles the bundled desktop engine shipped inside the Tauri installers.
 *
 * The packaged desktop app no longer redirects to the hosted Cloud Run build:
 * it runs the real Next.js server on 127.0.0.1 so licensing, the encrypted key
 * vault, git and AI diagnostics all read and write LOCAL state.
 *
 * Steps:
 *   1. Requires a completed `next build` (output: "standalone").
 *   2. Copies `.next/standalone` + static assets + `public` into `src-tauri/engine`.
 *   3. Copies the running Node runtime into `src-tauri/binaries/selene-engine-<triple>`
 *      so Tauri can bundle it as an `externalBin` sidecar.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..", "..");
const standaloneDir = path.join(root, ".next", "standalone");
const staticDir = path.join(root, ".next", "static");
const publicDir = path.join(root, "public");
const engineDir = path.join(root, "src-tauri", "engine");
const binariesDir = path.join(root, "src-tauri", "binaries");

function fail(message) {
  console.error(`[desktop-engine] ${message}`);
  process.exit(1);
}

function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

/** Recursive copy that dereferences symlinks (pnpm-style links break copyFile). */
function copyTree(from, to) {
  const stat = fs.lstatSync(from);
  if (stat.isSymbolicLink()) {
    const target = fs.realpathSync(from);
    const targetStat = fs.statSync(target);
    if (targetStat.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      for (const entry of fs.readdirSync(target)) {
        copyTree(path.join(target, entry), path.join(to, entry));
      }
      return;
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(target, to);
    return;
  }
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from)) {
      copyTree(path.join(from, entry), path.join(to, entry));
    }
    return;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function detectTargetTriple() {
  try {
    const info = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
    const host = info.match(/^host:\s*(.+)$/m);
    if (host) return host[1].trim();
  } catch {
    // Fall through to a manual mapping below.
  }
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  if (process.platform === "win32") return `${arch}-pc-windows-msvc`;
  if (process.platform === "darwin") return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-gnu`;
}

if (!fs.existsSync(path.join(standaloneDir, "server.js"))) {
  fail(
    "`.next/standalone/server.js` is missing — run `npm run build` first (next.config.ts must keep output: \"standalone\")."
  );
}

console.log("[desktop-engine] assembling bundled Next.js server...");
rmrf(engineDir);
fs.mkdirSync(engineDir, { recursive: true });

// Next's standalone output also traces repo directories that are not part of
// the runtime (mobile/, src/, tools/, samples/ — several GB). Ship only what
// `server.js` actually needs.
const ENGINE_ENTRIES = ["server.js", "package.json", ".next", "node_modules"];
for (const entry of ENGINE_ENTRIES) {
  const source = path.join(standaloneDir, entry);
  if (fs.existsSync(source)) {
    copyTree(source, path.join(engineDir, entry));
  }
}

// The standalone bundle does not include static chunks or public assets.
if (fs.existsSync(staticDir)) {
  copyTree(staticDir, path.join(engineDir, ".next", "static"));
}
if (fs.existsSync(publicDir)) {
  copyTree(publicDir, path.join(engineDir, "public"));
}

// Desktop-dist splash is served by Tauri itself, not by the engine.
rmrf(path.join(engineDir, "desktop-dist"));

const triple = detectTargetTriple();
const nodeSource = process.execPath;
const ext = process.platform === "win32" ? ".exe" : "";
rmrf(binariesDir);
fs.mkdirSync(binariesDir, { recursive: true });
const nodeTarget = path.join(binariesDir, `selene-engine-${triple}${ext}`);
fs.copyFileSync(nodeSource, nodeTarget);
if (process.platform !== "win32") {
  fs.chmodSync(nodeTarget, 0o755);
}

const sizeMb = (dir) => {
  let total = 0;
  const walk = (target) => {
    const stat = fs.lstatSync(target);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(target)) walk(path.join(target, entry));
    } else {
      total += stat.size;
    }
  };
  walk(dir);
  return (total / (1024 * 1024)).toFixed(1);
};

console.log(`[desktop-engine] engine  → ${path.relative(root, engineDir)} (${sizeMb(engineDir)} MB)`);
console.log(
  `[desktop-engine] runtime → ${path.relative(root, nodeTarget)} (${(
    fs.statSync(nodeTarget).size /
    (1024 * 1024)
  ).toFixed(1)} MB)`
);
console.log(`[desktop-engine] target triple: ${triple}`);
