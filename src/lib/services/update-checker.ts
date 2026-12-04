import { APP_VERSION } from "@/lib/version";
import { apiFetch } from "@/lib/api-client";

export interface UpdateAsset {
  name: string;
  downloadUrl: string;
  size: number;
  platform: "windows" | "macos" | "linux" | "android" | "other";
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseName: string;
  releaseTag: string;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string;
  assets: UpdateAsset[];
  checkedAt?: string;
  error?: string;
}

const RELEASES_URL = "https://github.com/indoctrinatedrecluse/Selene/releases";

/** Turns a raw HTTP status into a sentence a user can actually act on. */
function describeUpdateStatus(status: number): string {
  if (status === 401 || status === 403) {
    return "The release oracle refused this build's signature. Restart Selene and try again.";
  }
  if (status === 404) {
    return "No published release found yet.";
  }
  if (status >= 500) {
    return "The release oracle is offline for a moment. Try again shortly.";
  }
  return `The release oracle could not be reached (HTTP ${status}).`;
}

/** Fills in every field so a partial payload can never crash the modal. */
function normalizeCheckResult(payload: Partial<UpdateCheckResult>): UpdateCheckResult {
  return {
    currentVersion: payload.currentVersion || APP_VERSION,
    latestVersion: payload.latestVersion || APP_VERSION,
    updateAvailable: Boolean(payload.updateAvailable),
    releaseName: payload.releaseName || `Selene v${APP_VERSION}`,
    releaseTag: payload.releaseTag || `v${APP_VERSION}`,
    releaseUrl: payload.releaseUrl || RELEASES_URL,
    releaseNotes: payload.releaseNotes || "",
    publishedAt: payload.publishedAt || new Date().toISOString(),
    assets: Array.isArray(payload.assets) ? payload.assets : [],
    checkedAt: payload.checkedAt,
    error: payload.error,
  };
}

export async function checkForAppUpdates(): Promise<UpdateCheckResult> {
  try {
    // apiFetch attaches the app-attestation signature (and the licence token
    // when one is cached) so the release oracle never answers with a 401.
    const res = await apiFetch("/api/updates/check", {
      cache: "no-store",
    });

    if (!res.ok) {
      throw new Error(describeUpdateStatus(res.status));
    }

    return normalizeCheckResult((await res.json()) as Partial<UpdateCheckResult>);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return normalizeCheckResult({ error: message });
  }
}

export function detectUserPlatform(): "windows" | "macos" | "linux" | "android" | "other" {
  if (typeof window === "undefined") return "other";
  const userAgent = window.navigator.userAgent.toLowerCase();

  if (userAgent.includes("android")) return "android";
  if (userAgent.includes("win")) return "windows";
  if (userAgent.includes("mac")) return "macos";
  if (userAgent.includes("linux")) return "linux";
  return "other";
}

export function formatByteSize(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}
