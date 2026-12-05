#!/usr/bin/env node
/**
 * Desktop durability check for the documents database (v0.7.0 item 4).
 *
 * `src/db/index.ts` used to build the libSQL URL from `process.cwd()`. For the
 * bundled engine that cwd is `<install>\engine`, so `selene.db` was created
 * inside the install tree: an in-place upgrade ran the previous uninstaller,
 * which cleared the tree and took the user's documents with it.
 *
 * This script bundles `src/db/database-path.ts` with esbuild (the repo has no
 * test runner) and asserts the two properties that fix relies on:
 *
 *   1. the resolved database path lives in the Selene data directory (here
 *      `SELENE_DATA_DIR`, exactly what the Tauri shell passes) and never inside
 *      the install tree;
 *   2. a database left behind by an older build in `<install>\engine\data` is
 *      moved into the data directory, so it survives the next reinstall.
 *
 * Hosted (Cloud Run) behaviour is intentionally untouched — the module still
 * returns the ephemeral `/tmp/data` location when `K_SERVICE`/`VERCEL`/
 * `AWS_LAMBDA_FUNCTION_NAME` is set, and that branch is not exercised here.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ENTRY = path.join(ROOT, "src/db/database-path.ts");
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "selene-db-path-"));

const PROFILE_DATA = path.join(WORK, "profile-data"); // stands in for SELENE_DATA_DIR
const INSTALL_DIR = path.join(WORK, "Selene"); // NSIS install root
const ENGINE_DIR = path.join(INSTALL_DIR, "engine"); // cwd of the sidecar
const LEGACY_DIR = path.join(ENGINE_DIR, "data"); // where 0.6.x wrote selene.db

const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ok    ${name}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

function isInside(child, parent) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
}

async function loadModule(tag) {
  // Fresh import per scenario: selene-paths memoises the resolved directory.
  return import(`${pathToFileURL(BUNDLE).href}?${tag}`);
}

const BUNDLE = path.join(WORK, "database-path.mjs");

try {
  await esbuild.build({
    entryPoints: [ENTRY],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    outfile: BUNDLE,
    logLevel: "silent",
  });

  fs.mkdirSync(LEGACY_DIR, { recursive: true });
  process.env.SELENE_DATA_DIR = PROFILE_DATA;
  delete process.env.K_SERVICE;
  delete process.env.VERCEL;
  delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  process.chdir(ENGINE_DIR);

  console.log("\nDesktop documents database\n");

  const first = await loadModule("resolve");
  const url = first.resolveLocalDatabaseUrl();
  const dbPath = url.replace(/^file:/, "");

  await check("resolves to <SELENE_DATA_DIR>/selene.db", () => {
    assert.equal(dbPath, path.join(PROFILE_DATA, "selene.db").replace(/\\/g, "/"));
  });

  await check("never resolves inside the install tree", () => {
    assert.equal(isInside(dbPath, INSTALL_DIR), false, `${dbPath} is inside ${INSTALL_DIR}`);
  });

  await check("creates the data directory on first open", () => {
    assert.equal(fs.existsSync(PROFILE_DATA), true);
  });

  await check("moves a 0.6.x database out of <install>\\engine\\data", async () => {
    const legacyDb = path.join(LEGACY_DIR, "selene.db");
    const legacyWal = `${legacyDb}-wal`;
    fs.writeFileSync(legacyDb, "document-from-0.6.6", "utf-8");
    fs.writeFileSync(legacyWal, "wal", "utf-8");
    fs.rmSync(path.join(PROFILE_DATA, "selene.db"), { force: true });

    const mod = await loadModule("migrate");
    assert.equal(mod.resolveLocalDatabaseUrl().replace(/^file:/, ""), dbPath);
    assert.equal(fs.existsSync(path.join(PROFILE_DATA, "selene.db")), true, "database was not migrated");
    assert.equal(fs.readFileSync(path.join(PROFILE_DATA, "selene.db"), "utf-8"), "document-from-0.6.6");
    assert.equal(fs.existsSync(path.join(PROFILE_DATA, "selene.db-wal")), true, "WAL was not migrated");
    assert.equal(fs.existsSync(legacyDb), false, "the legacy database was left behind");
    assert.equal(fs.existsSync(legacyWal), false, "the legacy WAL was left behind");
  });

  await check("keeps the database across a reinstall (install tree wiped)", () => {
    // Windows refuses to delete a directory that is a live process cwd, and the
    // sidecar's cwd is the engine folder — step out of it first.
    process.chdir(PROFILE_DATA);
    fs.rmSync(INSTALL_DIR, { recursive: true, force: true });
    assert.equal(fs.existsSync(path.join(PROFILE_DATA, "selene.db")), true);
    assert.equal(fs.readFileSync(path.join(PROFILE_DATA, "selene.db"), "utf-8"), "document-from-0.6.6");
  });

  await check("src/db/index.ts no longer derives the path from process.cwd()", () => {
    const source = fs.readFileSync(path.join(ROOT, "src/db/index.ts"), "utf-8");
    assert.equal(source.includes("process.cwd()"), false);
  });
} catch (err) {
  results.push({ name: "bundle src/db/database-path.ts with esbuild", ok: false });
  console.error(`  FAIL  bundle src/db/database-path.ts with esbuild\n        ${err.stack || err.message}`);
} finally {
  process.chdir(ROOT);
  fs.rmSync(WORK, { recursive: true, force: true });
}

const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} database-path checks passed.`);
if (failed > 0) process.exitCode = 1;
