import crypto from "crypto";

/**
 * Selene Cryptographic Client Attestation & License Gatekeeper
 * 
 * Ensures that the hosted backend ONLY accepts requests originating from:
 * 1. Legitimate Selene application clients (Desktop Tauri, Electron shell, or authenticated Web app).
 * 2. Clients possessing a verified, active license (ADM, DEV, USER) or valid evaluation trial.
 * 
 * Rejects raw unauthorized cURL, Postman, automated scrapers, and third-party callers.
 */

export const SELENE_APP_ID = "selene-titan-app-v1";
export const ATTESTATION_WINDOW_SECONDS = 300; // 5-minute replay-prevention window

export function getBackendSecret(): string {
  const secret = process.env.SELENE_BACKEND_SECRET?.trim();
  if (!secret) {
    throw new Error("SELENE_BACKEND_SECRET is not configured on this server.");
  }
  return secret;
}

export function getLicenseSecret(): string {
  const secret = process.env.SELENE_LICENSE_SECRET?.trim();
  if (!secret) {
    throw new Error("SELENE_LICENSE_SECRET is not configured on this server.");
  }
  return secret;
}

export function getClientSecret(): string {
  return process.env.NEXT_PUBLIC_SELENE_CLIENT_SECRET?.trim() || "";
}

export interface LicenseTokenPayload {
  tier: "ADM" | "DEV" | "USER" | "TRIAL";
  licenseKey: string;
  hwid: string;
  username: string;
  status: string;
  iat: number;
  exp: number;
}

/**
 * Generates an HMAC-SHA256 signature for a client request.
 */
export function signRequest(
  method: string,
  pathname: string,
  timestamp: string,
  hwid: string,
  secret: string = getClientSecret()
): string {
  const normalizedMethod = method.toUpperCase();
  const raw = `${SELENE_APP_ID}:${normalizedMethod}:${pathname}:${timestamp}:${hwid}`;
  return crypto.createHmac("sha256", secret).update(raw).digest("hex");
}

/**
 * Issues a cryptographically signed license attestation token.
 */
export function issueLicenseToken(payload: Omit<LicenseTokenPayload, "iat" | "exp">, durationSeconds: number = 86400 * 30): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: LicenseTokenPayload = {
    ...payload,
    iat: now,
    exp: now + durationSeconds,
  };

  const payloadB64 = Buffer.from(JSON.stringify(fullPayload)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", getLicenseSecret())
    .update(`${SELENE_APP_ID}:${payloadB64}`)
    .digest("base64url");

  return `${payloadB64}.${signature}`;
}

/**
 * Verifies and decodes a license attestation token.
 */
export function verifyLicenseToken(token: string): { valid: boolean; payload?: LicenseTokenPayload; reason?: string } {
  if (!token || !token.includes(".")) {
    return { valid: false, reason: "Malformed license token format." };
  }

  let licenseSecret: string;
  try {
    licenseSecret = getLicenseSecret();
  } catch {
    return { valid: false, reason: "License verification secret is not configured on this server." };
  }

  const [payloadB64, signature] = token.split(".");
  if (!payloadB64 || !signature) {
    return { valid: false, reason: "Malformed license token format." };
  }

  const expectedSignature = crypto
    .createHmac("sha256", licenseSecret)
    .update(`${SELENE_APP_ID}:${payloadB64}`)
    .digest("base64url");

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSignature);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: "Cryptographic license token signature mismatch. Tampering detected." };
  }

  try {
    const payload: LicenseTokenPayload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8"));
    const now = Math.floor(Date.now() / 1000);

    if (payload.exp < now) {
      return { valid: false, reason: "License attestation token has expired." };
    }

    if (payload.status === "tampered" || payload.status === "expired") {
      return { valid: false, reason: `License status is invalid (${payload.status}).` };
    }

    return { valid: true, payload };
  } catch {
    return { valid: false, reason: "Failed to parse license token payload." };
  }
}

/**
 * Validates incoming HTTP headers for client attestation.
 */
export function verifyRequestAttestation(
  method: string,
  pathname: string,
  headers: Headers
): { valid: boolean; reason?: string } {
  const appId = headers.get("x-selene-app-id");
  const timestamp = headers.get("x-selene-timestamp");
  const hwid = headers.get("x-selene-hwid") || "unknown-hwid";
  const signature = headers.get("x-selene-signature");

  if (!appId || appId !== SELENE_APP_ID) {
    return { valid: false, reason: "Missing or invalid Application Attestation ID (X-Selene-App-ID)." };
  }

  if (!timestamp || !signature) {
    return { valid: false, reason: "Missing required attestation signature or timestamp headers." };
  }

  // Replay Attack & Clock Drift Protection
  const reqTimeMs = new Date(timestamp).getTime();
  if (isNaN(reqTimeMs)) {
    return { valid: false, reason: "Invalid attestation timestamp format." };
  }

  const nowMs = Date.now();
  const diffSeconds = Math.abs(nowMs - reqTimeMs) / 1000;

  if (diffSeconds > ATTESTATION_WINDOW_SECONDS) {
    return {
      valid: false,
      reason: `Attestation timestamp expired (${Math.round(diffSeconds)}s drift exceeds ${ATTESTATION_WINDOW_SECONDS}s window). Replay rejected.`,
    };
  }

  // Verify HMAC signature
  let backendSecret: string;
  try {
    backendSecret = getBackendSecret();
  } catch {
    return { valid: false, reason: "Backend attestation secret is not configured on this server." };
  }
  const expectedSignature = signRequest(method, pathname, timestamp, hwid, backendSecret);

  try {
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSignature);

    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { valid: false, reason: "Client attestation signature mismatch. Request origin not recognized." };
    }
  } catch {
    return { valid: false, reason: "Signature verification failed." };
  }

  return { valid: true };
}
