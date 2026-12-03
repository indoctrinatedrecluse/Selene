// Local dev utility: mint Selene attestation + license headers for curl testing.
//
// Usage:  SELENE_BACKEND_SECRET=<secret> node tools/scripts/mint-attestation.mjs POST /api/ai/chat
//
// The HMAC secret is never bundled with this script — set SELENE_BACKEND_SECRET
// (the same value configured on the backend) in your shell before running it.
import crypto from "node:crypto";

const APP_ID = "selene-titan-app-v1";
const SECRET = process.env.SELENE_BACKEND_SECRET;

if (!SECRET) {
  console.error(
    "SELENE_BACKEND_SECRET is not set. Export it before running this script:\n" +
      "  SELENE_BACKEND_SECRET=... node tools/scripts/mint-attestation.mjs GET /api/health"
  );
  process.exit(1);
}

const HWID = process.env.SELENE_TEST_HWID || "HWID-TEST-CLI";

const method = (process.argv[2] || "GET").toUpperCase();
const path = process.argv[3] || "/api/health";
const timestamp = new Date().toISOString();

const signature = crypto
  .createHmac("sha256", SECRET)
  .update(`${APP_ID}:${method}:${path}:${timestamp}:${HWID}`)
  .digest("hex");

const payload = { tier: "ADM", status: "active", exp: Math.floor(Date.now() / 1000) + 3600 };
const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
const tokenSig = crypto
  .createHmac("sha256", SECRET)
  .update(`${APP_ID}:${payloadB64}`)
  .digest("base64url");

console.log(
  [
    `-H "x-selene-app-id: ${APP_ID}"`,
    `-H "x-selene-timestamp: ${timestamp}"`,
    `-H "x-selene-hwid: ${HWID}"`,
    `-H "x-selene-signature: ${signature}"`,
    `-H "x-selene-license-token: ${payloadB64}.${tokenSig}"`,
  ].join(" ")
);
