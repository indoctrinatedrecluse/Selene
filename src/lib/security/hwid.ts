import os from "os";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);
const REG_TIMEOUT_MS = 2500;
let cachedHwid: string | null = null;

/**
 * Computes a stable, tamper-resistant Hardware Identifier (HWID).
 * Derived from Windows MachineGuid (or OS node), CPU, architecture, and platform.
 */
export async function getHardwareFingerprint(): Promise<string> {
  if (cachedHwid) return cachedHwid;

  const isWindows = process.platform === "win32";
  let machineGuid = "";

  if (isWindows) {
    const regExe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");
    try {
      const { stdout } = await execFileAsync(
        regExe,
        ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid", "/reg:64"],
        { timeout: REG_TIMEOUT_MS, windowsHide: true }
      );
      const match = stdout.match(/MachineGuid\s+REG_SZ\s+([A-Fa-f0-9-]+)/i);
      if (match && match[1]) {
        machineGuid = match[1].trim();
      }
    } catch {
      // Fallback to OS attributes if registry query fails or times out
    }
  }

  let hostname = "unknown-host";
  let platform: string = process.platform;
  let arch: string = process.arch;
  let cpuModel = "unknown-cpu";
  try {
    hostname = os.hostname() || hostname;
    platform = os.platform() || platform;
    arch = os.arch() || arch;
    const cpus = os.cpus();
    if (cpus && cpus.length > 0 && cpus[0]?.model) {
      cpuModel = cpus[0].model;
    }
  } catch {
    // Fallback for restricted environments
  }

  const raw = `${machineGuid}|${hostname}|${platform}|${arch}|${cpuModel}`;
  const hash = crypto.createHash("sha256").update(raw).digest("hex").toUpperCase();

  // Format as HWID-XXXX-XXXX-XXXX-XXXX (24 characters total)
  const hwid = `HWID-${hash.slice(0, 4)}-${hash.slice(4, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}`;
  if (!isWindows || machineGuid.length > 0) {
    cachedHwid = hwid;
  }
  return hwid;
}
