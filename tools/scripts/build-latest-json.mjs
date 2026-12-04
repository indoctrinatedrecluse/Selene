#!/usr/bin/env node
/**
 * Composes the Tauri updater manifest (`latest.json`) for a published release.
 *
 * Why this exists: `tauri-action` builds `latest.json` inside every matrix leg
 * and rewrites the *same* release asset from three machines at once. Whichever
 * leg loses the race gets `404 Not Found - .../releases/assets#update-a-release-asset`
 * (a sibling deleted and re-created the asset under a new id) and the job fails
 * with a perfectly good installer already uploaded. v0.6.6 hit exactly that on
 * the Windows leg, which left `latest.json` with only the macOS entries — the
 * Windows updater then announces "no updates available".
 *
 * The workflow now runs tauri-action with `includeUpdaterJson: false` and calls
 * this script once, after every desktop leg has finished, so the manifest is
 * generated from a stable view of the uploaded assets:
 *
 *   1. Lists the release assets through the GitHub API (`gh`).
 *   2. Pairs each updater bundle with its `.sig` asset.
 *   3. Emits both the installer-specific key (`windows-x86_64-nsis`) and the
 *      base key (`windows-x86_64`) the Tauri updater falls back to.
 *   4. Uploads `latest.json` to the release with `--clobber`.
 *
 * Usage:
 *   node tools/scripts/build-latest-json.mjs v0.6.6
 *
 * Environment:
 *   GH_TOKEN / GITHUB_TOKEN  token with `contents: write`
 *   GITHUB_REPOSITORY        owner/name (defaults to indoctrinatedrecluse/Selene)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const DEFAULT_REPO = "indoctrinatedrecluse/Selene";

/**
 * Updater keys understood by `tauri-plugin-updater`. `get_urls()` searches
 * `{os}-{arch}-{installer}` first and falls back to `{os}-{arch}`, so the first
 * rule that matches an uploaded bundle also owns the base key.
 */
const PLATFORM_RULES = [
    { keys: ["windows-x86_64-nsis", "windows-x86_64"], patterns: [/x64[-_]setup\.exe$/i, /x64.*\.nsis\.zip$/i] },
    { keys: ["windows-x86_64-msi"], patterns: [/x64.*\.msi$/i] },
    { keys: ["darwin-aarch64-app", "darwin-aarch64"], patterns: [/aarch64.*\.app\.tar\.gz$/i] },
    { keys: ["darwin-x86_64-app", "darwin-x86_64"], patterns: [/x64.*\.app\.tar\.gz$/i] },
    { keys: ["linux-x86_64"], patterns: [/amd64.*\.AppImage\.tar\.gz$/i, /x86_64.*\.AppImage\.tar\.gz$/i, /amd64.*\.AppImage$/i] },
    { keys: ["linux-x86_64-deb"], patterns: [/amd64\.deb$/i] },
];

/** Platform the Windows desktop build depends on; the manifest fails without it. */
const REQUIRED_KEY = "windows-x86_64";

const repo = process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
const tag = process.argv[2] || process.env.TAG;

function fail(message) {
    console.error(`[latest-json] ${message}`);
    process.exit(1);
}

function info(message) {
    console.log(`[latest-json] ${message}`);
}

function gh(args) {
    return execFileSync("gh", args, { encoding: "utf8", env: process.env });
}

if (!tag) {
    fail("no release tag passed (usage: node tools/scripts/build-latest-json.mjs v0.6.6)");
}

const version = tag.replace(/^v/i, "");


// ------------------------------------------------------------------------------
// 1. Read the release and its assets
// ------------------------------------------------------------------------------
let release;
try {
    const raw = gh(["release", "view", tag, "--repo", repo, "--json", "tagName,body,publishedAt,assets"]);
    release = JSON.parse(raw);
} catch (error) {
    fail(`could not read release ${tag} in ${repo}: ${error.message}`);
}

const assets = release.assets ?? [];
if (assets.length === 0) {
    fail(`release ${tag} has no assets yet`);
}

const assetNames = new Set(assets.map((asset) => asset.name));
info(`release ${tag}: ${assets.length} assets, version ${version}`);

// ------------------------------------------------------------------------------
// 2. Pair updater bundles with their signatures
// ------------------------------------------------------------------------------
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "selene-latest-json-"));

function signatureFor(assetName) {
    const sigName = `${assetName}.sig`;
    if (!assetNames.has(sigName)) {
        return null;
    }
    gh(["release", "download", tag, "--repo", repo, "--pattern", sigName, "--dir", tempDir, "--clobber"]);
    const target = path.join(tempDir, sigName);
    if (!fs.existsSync(target)) {
        fail(`${sigName} was listed but could not be downloaded`);
    }
    return fs.readFileSync(target, "utf8").trim();
}

function findBundle(patterns) {
    for (const asset of assets) {
        if (asset.name.endsWith(".sig")) continue;
        if (!patterns.some((pattern) => pattern.test(asset.name))) continue;
        if (assetNames.has(`${asset.name}.sig`)) {
            return asset;
        }
    }
    return null;
}

const platforms = {};
for (const rule of PLATFORM_RULES) {
    const asset = findBundle(rule.patterns);
    if (!asset) {
        info(`skip ${rule.keys[0]}: no signed bundle uploaded`);
        continue;
    }
    const signature = signatureFor(asset.name);
    if (!signature) continue;
    for (const key of rule.keys) {
        platforms[key] = { signature, url: asset.url };
    }
    info(`${rule.keys.join(" + ")} -> ${asset.name}`);
}

if (Object.keys(platforms).length === 0) {
    fail("no signed updater bundle was found; refusing to publish an empty manifest");
}
if (!platforms[REQUIRED_KEY]) {
    fail(`no Windows bundle produced a ${REQUIRED_KEY} entry; the desktop updater would never see ${version}`);
}

// ------------------------------------------------------------------------------
// 3. Write and upload latest.json
// ------------------------------------------------------------------------------
const manifest = {
    version,
    notes: (release.body ?? "").trim(),
    pub_date: new Date(release.publishedAt ?? Date.now()).toISOString(),
    platforms,
};

const manifestPath = path.join(tempDir, "latest.json");
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
info(`manifest covers ${Object.keys(platforms).length} platform keys`);

gh(["release", "upload", tag, manifestPath, "--repo", repo, "--clobber"]);
info(`latest.json uploaded to ${tag}`);

const published = JSON.parse(gh(["release", "view", tag, "--repo", repo, "--json", "assets"]));
if (!(published.assets ?? []).some((asset) => asset.name === "latest.json")) {
    fail("latest.json is missing from the release after upload");
}

fs.rmSync(tempDir, { recursive: true, force: true });
info(`done: ${tag} latest.json -> ${Object.keys(platforms).join(", ")}`);

