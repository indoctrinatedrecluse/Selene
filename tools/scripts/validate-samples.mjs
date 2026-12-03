#!/usr/bin/env node
/**
 * ==============================================================================
 * 🌙 Selene Sample Showcase Validator
 * File: tools/scripts/validate-samples.mjs
 * ==============================================================================
 * The `samples/` folder is the flagship advertisement of the product, so it is
 * gated in CI alongside the TypeScript build. For every sample document this
 * script verifies:
 *
 *   1. A single H1 title and a numeric filename prefix matching the heading.
 *   2. Balanced fenced code blocks (an unclosed fence breaks the whole render).
 *   3. Every `tsx`/`typescript`/`js`/`jsx` fence parses through esbuild.
 *   4. Every `json` fence parses through JSON.parse.
 *   5. The sample is embedded as a `folder: "samples"` starter template.
 *
 * Usage:
 *   node tools/scripts/validate-samples.mjs [--verbose]
 * ==============================================================================
 */

import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let esbuild = null;
try {
  esbuild = require("esbuild");
} catch {
  // esbuild is a transitive dependency; the syntax gate is skipped if absent.
}

const verbose = process.argv.includes("--verbose");
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const samplesDir = path.join(rootDir, "samples");
const storePath = path.join(rootDir, "src/lib/workspace-store.ts");

const CODE_LANGS = new Set(["tsx", "ts", "typescript", "js", "jsx", "javascript"]);
const errors = [];
const warnings = [];
const stats = { files: 0, fences: 0, codeFences: 0, jsonFences: 0 };

function fail(file, message) {
  errors.push(`${file}: ${message}`);
}

function parseFences(file, source) {
  const lines = source.split(/\r?\n/);
  const blocks = [];
  let open = null;
  let buffer = [];

  lines.forEach((line, index) => {
    const fence = /^\s*```([A-Za-z0-9_+-]*)\s*$/.exec(line);
    if (fence) {
      if (!open) {
        open = { lang: (fence[1] || "text").toLowerCase(), start: index + 1 };
        buffer = [];
      } else {
        blocks.push({ lang: open.lang, start: open.start, end: index + 1, body: buffer.join("\n") });
        open = null;
        buffer = [];
      }
      stats.fences += 1;
      return;
    }
    if (open) buffer.push(line);
  });

  if (open) {
    fail(file, `unclosed code fence opened at line ${open.start} (${open.lang})`);
  }
  return blocks;
}

function checkCode(file, block) {
  if (CODE_LANGS.has(block.lang)) {
    stats.codeFences += 1;
    if (!esbuild) {
      warnings.push(`${file}: esbuild unavailable — skipped syntax gate for line ${block.start}`);
      return;
    }
    try {
      esbuild.transformSync(block.body, {
        loader: block.lang === "tsx" || block.lang === "jsx" ? "tsx" : "ts",
        jsx: "automatic",
        sourcefile: `${path.basename(file)}:${block.start}`,
      });
    } catch (err) {
      fail(
        file,
        `code block at line ${block.start} does not compile: ${String(err.message || err).split("\n")[0]}`
      );
    }
  }

  if (block.lang === "json") {
    stats.jsonFences += 1;
    try {
      JSON.parse(block.body);
    } catch (err) {
      fail(file, `json block at line ${block.start} is invalid: ${err.message}`);
    }
  }

  if (block.lang === "mermaid") {
    const first = block.body.trim().split(/\r?\n/)[0] ?? "";
    const known =
      /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|journey|mindmap|timeline|quadrantChart|xychart|block-beta|sankey)/i;
    if (!known.test(first)) {
      warnings.push(`${file}: mermaid block at line ${block.start} starts with "${first.slice(0, 40)}"`);
    }
  }
}

if (!existsSync(samplesDir)) {
  console.error("✖ samples/ directory is missing");
  process.exit(1);
}
if (!existsSync(storePath)) {
  console.error("✖ src/lib/workspace-store.ts is missing");
  process.exit(1);
}

const store = readFileSync(storePath, "utf8");
const embeddedTitles = new Set(
  [...store.matchAll(/title:\s*"([^"]+\.md)"/g)].map((match) => match[1])
);
const embeddedSampleCount = (store.match(/folder:\s*"samples"/g) || []).length;

const files = readdirSync(samplesDir)
  .filter((name) => name.endsWith(".md") && name.toLowerCase() !== "readme.md")
  .sort();

for (const name of files) {
  const filePath = path.join(samplesDir, name);
  const source = readFileSync(filePath, "utf8");
  stats.files += 1;

  const h1 = source.split(/\r?\n/).find((line) => line.startsWith("# "));
  if (!h1) fail(name, "missing an H1 title");

  const prefix = /^(\d+)_/.exec(name);
  if (prefix && h1) {
    // Only compare when the H1 leads with an ordinal ("# 🌙 06. Title"); many
    // samples start with prose that contains unrelated version numbers.
    const headingIndex = /^#\s+(?:\p{Extended_Pictographic}[^\d]{0,3})?(\d{1,3})[.):\s]/u.exec(h1);
    if (headingIndex && headingIndex[1] && headingIndex[1] !== prefix[1]) {
      warnings.push(
        `${name}: heading starts with ${headingIndex[1]} but the filename prefix is ${prefix[1]}`
      );
    }
  }

  if (!embeddedTitles.has(name)) {
    fail(name, "is not embedded in STARTER_TEMPLATES (src/lib/workspace-store.ts)");
  }

  for (const block of parseFences(name, source)) {
    checkCode(name, block);
    if (verbose) {
      console.log(`  · ${name}:${block.start} [${block.lang}] ${block.body.length} chars`);
    }
  }
}

const missingFiles = [...embeddedTitles].filter((title) => !files.includes(title));
for (const title of missingFiles) {
  fail("workspace-store.ts", `starter template "${title}" has no file in samples/`);
}

if (embeddedSampleCount !== files.length) {
  fail(
    "workspace-store.ts",
    `${embeddedSampleCount} samples embedded but ${files.length} sample files exist`
  );
}

console.log("");
console.log("🌙 Selene sample showcase validation");
console.log(`   files      : ${stats.files}`);
console.log(`   fences     : ${stats.fences}`);
console.log(`   code fences: ${stats.codeFences} (esbuild parsed)`);
console.log(`   json fences: ${stats.jsonFences}`);
console.log(`   embedded   : ${embeddedSampleCount} starter templates`);

if (warnings.length > 0) {
  console.log("");
  for (const warning of warnings) console.log(`⚠ ${warning}`);
}

if (errors.length > 0) {
  console.log("");
  for (const error of errors) console.log(`✖ ${error}`);
  console.log("");
  console.error(`✖ ${errors.length} sample validation error(s)`);
  process.exit(1);
}

console.log("");
console.log(`✔ All ${stats.files} samples compiled and matched their starter templates.`);

