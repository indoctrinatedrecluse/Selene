#!/usr/bin/env node
/**
 * Installer guard for the NSIS hooks (v0.7.0 items 3 and 6).
 *
 * `src-tauri/nsis/selene-hooks.nsh` is compiled into every Windows setup, but
 * nothing in the build touches it until the release job runs `tauri build`, so a
 * typo in it costs a release. It also carries two behaviours that are easy to
 * drop by accident:
 *
 *   3. `NSIS_HOOK_PREINSTALL` removes a stale MSI product, so *Apps & features*
 *      keeps a single Selene row;
 *   6. `NSIS_HOOK_POSTINSTALL` stages the Visual C++ runtime next to the engine
 *      and next to the `@libsql` addon, because the loader node uses
 *      (`LoadLibraryExW` + `LOAD_WITH_ALTERED_SEARCH_PATH`) does not search the
 *      application directory, so the copies Tauri leaves in the install root are
 *      invisible to that addon.
 *
 * This script asserts the wiring (config → file → macros), the intent of both
 * hooks, and — when a `makensis` is available (NSIS_PATH, Tauri's downloaded
 * toolset, PATH, or the default install) — that the file still compiles inside a
 * minimal harness. Without a compiler it reports the compile step as skipped
 * rather than failing, so `npm test` stays runnable on a machine that has never
 * built a Windows bundle.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TAURI_DIR = path.join(ROOT, "src-tauri");
const HOOKS_FILE = path.join(TAURI_DIR, "nsis", "selene-hooks.nsh");
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "selene-nsis-hooks-"));

const results = [];

function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true });
    console.log(`  ok    ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(TAURI_DIR, file), "utf8"));
}

function findMakensis() {
  const candidates = [];
  if (process.env.NSIS_PATH) {
    candidates.push(path.join(process.env.NSIS_PATH, "makensis.exe"));
  }
  if (process.env.LOCALAPPDATA) {
    // Where `tauri build` unpacks the NSIS toolset it downloads.
    candidates.push(path.join(process.env.LOCALAPPDATA, "tauri", "NSIS", "makensis.exe"));
  }
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir, "makensis.exe"));
  }
  candidates.push("C:\\Program Files (x86)\\NSIS\\makensis.exe");
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

const config = readJson("tauri.conf.json");
const windowsConfig = readJson("tauri.windows.conf.json");
const hooks = fs.existsSync(HOOKS_FILE) ? fs.readFileSync(HOOKS_FILE, "utf8") : "";

check("tauri.conf.json points bundle.windows.nsis.installerHooks at the hooks file", () => {
  const configured = config?.bundle?.windows?.nsis?.installerHooks;
  assert.equal(configured, "nsis/selene-hooks.nsh", `installerHooks is ${JSON.stringify(configured)}`);
  assert.ok(fs.existsSync(path.join(TAURI_DIR, configured)), `${configured} does not exist`);
  return configured;
});

check("tauri.conf.json still bundles the Visual C++ runtime app-local", () => {
  assert.equal(config?.bundle?.windows?.bundleVCRuntime, true, "bundleVCRuntime must stay true");
  return "bundleVCRuntime: true";
});

check("tauri.windows.conf.json keeps Windows on the NSIS target only", () => {
  assert.deepEqual(windowsConfig?.bundle?.targets, ["nsis"], "an MSI target would recreate the duplicate row");
  return 'targets: ["nsis"]';
});

check("hooks define process termination, pre-install MSI cleanup, and post-install CRT staging", () => {
  assert.match(hooks, /!macro NSIS_HOOK_PREINSTALL/, "NSIS_HOOK_PREINSTALL is missing");
  assert.match(hooks, /!macro NSIS_HOOK_POSTINSTALL/, "NSIS_HOOK_POSTINSTALL is missing");
  assert.match(hooks, /taskkill\.exe"?\s*\/F\s+\/T\s+\/IM\s+selene-engine\.exe/i, "pre-install must stop selene-engine.exe");
  assert.match(hooks, /taskkill\.exe"?\s*\/F\s+\/T\s+\/IM\s+selene-desktop\.exe/i, "pre-install must stop selene-desktop.exe");
  assert.match(hooks, /RMDir\s+\/r\s+"\$INSTDIR\\engine\\\.next\\server\\route-cache"/i, "hooks must clear stale route-cache");
  assert.match(hooks, /msiexec\.exe"?\s*\/X\$R8/, "the MSI cleanup no longer uninstalls the stale product");
  return "process stop + both macros present";
});

check("post-install stages vcruntime140/msvcp140 next to the engine and the @libsql addon", () => {
  // The install-root copies Tauri makes are not enough: the sidecar's loader does
  // not search the application directory, only the module directory and the
  // process working directory (see the header comment in the hooks file).
  assert.match(hooks, /CopyFiles[^\n]*vcruntime140\*\.dll/, "no vcruntime140* copy");
  assert.match(hooks, /CopyFiles[^\n]*msvcp140\*\.dll/, "no msvcp140* copy");
  assert.match(hooks, /\$INSTDIR\\engine/, "the engine directory is no longer a target");
  assert.match(hooks, /node_modules\\@libsql\\win32-x64-msvc/, "the addon directory is no longer a target");
  return "engine + addon";
});

check("pre-uninstall removes the staged runtime copies again", () => {
  // They are not in tauri's resource list, so without this the install directory
  // would survive an uninstall.
  assert.match(hooks, /!macro NSIS_HOOK_PREUNINSTALL/, "NSIS_HOOK_PREUNINSTALL is missing");
  assert.match(hooks, /Delete[^\n]*vcruntime140\*\.dll/, "no vcruntime140* delete");
  assert.match(hooks, /Delete[^\n]*msvcp140\*\.dll/, "no msvcp140* delete");
  return "engine + addon";
});

const makensis = findMakensis();
check("hooks compile with makensis", () => {
  if (!makensis) return "skipped — no makensis found (NSIS_PATH, %LOCALAPPDATA%\\tauri\\NSIS, PATH)";

  // Minimal stand-in for tauri's installer.nsi: only what the hooks use
  // ($INSTDIR, $R6-$R9) plus the two insertion points are provided.
  const harness = path.join(WORK, "harness.nsi");
  fs.writeFileSync(
    harness,
    [
      "Unicode true",
      'Name "selene-hooks-harness"',
      'OutFile "harness.exe"',
      "RequestExecutionLevel user",
      `!include "${HOOKS_FILE.replace(/\\/g, "\\\\")}"`,
      'Section "Install"',
      '  StrCpy $INSTDIR "$TEMP\\selene-hooks-harness"',
      '  WriteUninstaller "$INSTDIR\\uninstall.exe"',
      "  !insertmacro NSIS_HOOK_PREINSTALL",
      "  !insertmacro NSIS_HOOK_POSTINSTALL",
      "SectionEnd",
      'Section "Uninstall"',
      "  !ifmacrodef NSIS_HOOK_PREUNINSTALL",
      "    !insertmacro NSIS_HOOK_PREUNINSTALL",
      "  !endif",
      "  !ifmacrodef NSIS_HOOK_POSTUNINSTALL",
      "    !insertmacro NSIS_HOOK_POSTUNINSTALL",
      "  !endif",
      "SectionEnd",
      "",
    ].join("\n")
  );

  try {
    execFileSync(makensis, ["/V2", harness], { cwd: WORK, encoding: "utf8", stdio: "pipe" });
  } catch (err) {
    const output = `${err.stdout ?? ""}${err.stderr ?? ""}`.trim();
    throw new Error(`makensis failed (${makensis}):\n        ${output.split("\n").join("\n        ")}`);
  }
  return `${path.basename(path.dirname(makensis))}\\makensis`;
});

fs.rmSync(WORK, { recursive: true, force: true });

const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.error(`\n${failed.length}/${results.length} installer-hook checks failed.`);
  process.exit(1);
}
console.log(`\n${results.length}/${results.length} installer-hook checks passed.`);
