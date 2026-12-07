/**
 * Sliding-window in-memory rate limiter for `/api/ai/*` routes.
 *
 * Keys by both verified license identity (tier + HWID) and client IP so neither
 * a single license nor a single IP can exhaust server-side AI quotas.
 * Map size is capped to prevent unbounded memory growth under churn.
 */

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtSeconds: number;
  retryAfterSeconds: number;
  scope: "license" | "ip";
}

interface Bucket {
  timestamps: number[];
}

const WINDOW_MS = 60_000;
const MAX_BUCKETS = 10_000;
const buckets = new Map<string, Bucket>();

function pruneIfNeeded(now: number): void {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [key, bucket] of buckets) {
    if (bucket.timestamps.length === 0 || now - bucket.timestamps[bucket.timestamps.length - 1] > WINDOW_MS) {
      buckets.delete(key);
    }
    if (buckets.size < MAX_BUCKETS * 0.8) break;
  }
}

function checkBucket(key: string, limit: number, now: number): { allowed: boolean; remaining: number; resetAtMs: number } {
  pruneIfNeeded(now);
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { timestamps: [] };
    buckets.set(key, bucket);
  }

  const cutoff = now - WINDOW_MS;
  while (bucket.timestamps.length > 0 && bucket.timestamps[0] <= cutoff) {
    bucket.timestamps.shift();
  }

  if (bucket.timestamps.length >= limit) {
    const oldest = bucket.timestamps[0] ?? now;
    return {
      allowed: false,
      remaining: 0,
      resetAtMs: oldest + WINDOW_MS,
    };
  }

  bucket.timestamps.push(now);
  const oldest = bucket.timestamps[0] ?? now;
  return {
    allowed: true,
    remaining: Math.max(0, limit - bucket.timestamps.length),
    resetAtMs: oldest + WINDOW_MS,
  };
}

export function checkAiRateLimit(params: {
  ip: string;
  hwid: string;
  tier?: string;
}): RateLimitDecision {
  const now = Date.now();
  const tier = (params.tier || "USER").toUpperCase();
  const licenseLimit = tier === "TRIAL" ? 12 : 30;
  const ipLimit = 40;

  const licenseCheck = checkBucket(`lic:${tier}:${params.hwid}`, licenseLimit, now);
  if (!licenseCheck.allowed) {
    const retryAfterSeconds = Math.max(1, Math.ceil((licenseCheck.resetAtMs - now) / 1000));
    return {
      allowed: false,
      limit: licenseLimit,
      remaining: 0,
      resetAtSeconds: Math.ceil(licenseCheck.resetAtMs / 1000),
      retryAfterSeconds,
      scope: "license",
    };
  }

  const ipCheck = checkBucket(`ip:${params.ip}`, ipLimit, now);
  if (!ipCheck.allowed) {
    const retryAfterSeconds = Math.max(1, Math.ceil((ipCheck.resetAtMs - now) / 1000));
    return {
      allowed: false,
      limit: ipLimit,
      remaining: 0,
      resetAtSeconds: Math.ceil(ipCheck.resetAtMs / 1000),
      retryAfterSeconds,
      scope: "ip",
    };
  }

  return {
    allowed: true,
    limit: licenseLimit,
    remaining: Math.min(licenseCheck.remaining, ipCheck.remaining),
    resetAtSeconds: Math.ceil(Math.min(licenseCheck.resetAtMs, ipCheck.resetAtMs) / 1000),
    retryAfterSeconds: 0,
    scope: "license",
  };
}
