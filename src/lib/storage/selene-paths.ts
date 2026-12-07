import os from "os";
import path from "path";
import fs from "fs";

/**
 * Resolves the single on-disk home for Selene's persistent state (license
 * anchor, vault mirror, workspace cache).
 *
 * Ordering matters: on Windows the Roaming AppData directory is used first
 * because it survives app restarts, in-place updates, uninstalls and
 * reinstalls. Serverless containers fall through to the legacy `~/.selene`
 * locations, so hosted behaviour is unchanged.
 */

let resolvedDir: string | null = null;
let migrationDone = false;

/** Files that are copied forward from an older Selene directory if missing. */
const MIGRATED_FILES = ["registry.json", "vault.json", ".titan_anchor"];

export function candidateDataDirs(): string[] {
  return [
    process.env.SELENE_DATA_DIR || "",
    process.env.APPDATA ? path.join(process.env.APPDATA, "Selene") : "",
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Selene") : "",
    path.join(os.homedir(), ".selene"),
    "/home/nextjs/.selene",
    "/tmp/data/.selene",
    path.join(os.tmpdir(), ".selene"),
    path.join(process.cwd(), ".selene"),
  ].filter(Boolean);
}

function isUsable(dir: string): boolean {
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.write_probe_${process.pid}_${Date.now()}`);
    fs.writeFileSync(probe, "probe", "utf-8");
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

/** Copies legacy state files into `target` when they are not present yet. */
function migrateLegacyState(target: string): void {
  if (migrationDone) return;
  migrationDone = true;
  for (const candidate of candidateDataDirs()) {
    if (candidate === target) continue;
    for (const file of MIGRATED_FILES) {
      const destination = path.join(/*turbopackIgnore: true*/ target, file);
      const source = path.join(/*turbopackIgnore: true*/ candidate, file);
      try {
        if (
          fs.existsSync(/*turbopackIgnore: true*/ destination) ||
          !fs.existsSync(/*turbopackIgnore: true*/ source)
        ) {
          continue;
        }
        fs.copyFileSync(source, destination);
      } catch {
        // A failed migration is non-fatal: the caller re-creates state.
      }
    }
  }
}

export function resolveSeleneDataDir(): string {
  if (resolvedDir) return resolvedDir;

  for (const candidate of candidateDataDirs()) {
    if (isUsable(candidate)) {
      resolvedDir = candidate;
      migrateLegacyState(candidate);
      return candidate;
    }
  }

  const fallback = path.join(os.tmpdir(), "selene_runtime");
  try {
    fs.mkdirSync(fallback, { recursive: true });
    resolvedDir = fallback;
  } catch {
    resolvedDir = os.tmpdir();
  }
  return resolvedDir;
}
