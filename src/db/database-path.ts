import fs from "fs";
import path from "path";
import { resolveSeleneDataDir } from "../lib/storage/selene-paths";

/** Files libsql / SQLite may create next to the main database file. */
const DB_SIDECAR_SUFFIXES = ["", "-wal", "-shm", "-journal"];

/**
 * Forwards a database written by an older desktop build into `targetDir`.
 *
 * Releases up to 0.6.6 resolved the database from `process.cwd()`, and Next's
 * standalone entry chdirs to `<install>\engine`, so documents were stored
 * inside the install tree — where the uninstaller deletes them on every
 * in-place upgrade. Anything that survived that is moved here on first open.
 */
export function migrateLegacyDatabase(targetDir: string): void {
  const legacyDir = path.join(process.cwd(), "data");
  if (path.resolve(legacyDir) === path.resolve(targetDir)) return;

  const legacyPath = path.join(legacyDir, "selene.db");
  if (!fs.existsSync(legacyPath)) return;

  const targetPath = path.join(targetDir, "selene.db");
  if (fs.existsSync(targetPath)) {
    console.warn(`[db] leaving ${legacyPath} in place: ${targetPath} already exists.`);
    return;
  }

  try {
    for (const suffix of DB_SIDECAR_SUFFIXES) {
      const source = `${legacyPath}${suffix}`;
      if (!fs.existsSync(source)) continue;
      const destination = `${targetPath}${suffix}`;
      try {
        fs.renameSync(source, destination);
      } catch {
        // Cross-volume move (install tree -> user profile): copy, then drop.
        fs.copyFileSync(source, destination);
        fs.unlinkSync(source);
      }
    }
    console.info(`[db] migrated the legacy database from ${legacyDir} to ${targetDir}`);
  } catch (err) {
    console.warn("[db] could not migrate the legacy database:", err);
  }
}

/**
 * Resolves the on-disk database location when `DATABASE_URL` is unset.
 *
 * - Hosted containers keep the ephemeral `/tmp` location (read-only rootfs).
 * - Everything else — the desktop sidecar above all — uses the durable Selene
 *   data directory, which is `SELENE_DATA_DIR` (set by the Tauri shell) or the
 *   per-user profile. Never the install tree: that is wiped by every upgrade.
 */
export function resolveLocalDatabaseUrl(): string {
  const isServerless = process.env.K_SERVICE || process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME;
  const dataDir = isServerless ? path.join("/tmp", "data") : resolveSeleneDataDir();

  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  } catch (err) {
    console.warn("Could not create local dataDir, falling back to /tmp:", err);
  }

  if (!isServerless) {
    migrateLegacyDatabase(dataDir);
  }

  return `file:${path.join(dataDir, "selene.db").replace(/\\/g, "/")}`;
}
