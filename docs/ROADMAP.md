# Selene — Roadmap & Release Backlog

Notes only. Nothing in this file is implemented until the work items are checked off.

---

## v0.6.4 — Auto-updater repair & BYOK key verification (planned)

### 1. Desktop auto-updater does not work

**Symptom:** the app never surfaces an available update, and "check for updates" (if present) does not lead to an install.

**Current state — verified 2026-12-04 by inspection, nothing changed:**

| Area | Finding |
| --- | --- |
| `src-tauri/tauri.conf.json` | No `plugins.updater` block at all (no endpoints, no `pubkey`); `bundle.createUpdaterArtifacts` is absent |
| `src-tauri/Cargo.toml` | No `tauri-plugin-updater` dependency |
| `src-tauri/src/*.rs` | Plugin never registered on the builder |
| `src-tauri/capabilities/*.json` | No `updater:*` permission granted |
| `package.json` | No `@tauri-apps/plugin-updater` |
| `.github/workflows/release.yml` | No `TAURI_SIGNING_PRIVATE_KEY` / `_PASSWORD`, no `latest.json` generation or upload — the v0.6.3 release therefore ships installers only (msi, setup.exe, dmg, app.tar.gz, AppImage, deb, rpm, apk) with no update manifest |
| `mobile/lib/data/services/update_service.dart` | Separate Android update path (asset download) — unaffected by the above |

**Work items:**

- [ ] Add `tauri-plugin-updater` (crate + `@tauri-apps/plugin-updater` + builder registration + `updater:default` capability)
- [ ] Generate a minisign keypair; commit the public key to `plugins.updater.pubkey`; store the private key as `TAURI_SIGNING_PRIVATE_KEY` (+ `_PASSWORD`) repo secrets
- [ ] Enable `bundle.createUpdaterArtifacts: true` and set endpoints to a stable manifest URL (e.g. `https://github.com/indoctrinatedrecluse/Selene/releases/latest/download/latest.json`)
- [ ] CI: build with signing env and publish a per-platform `latest.json` (`{{target}}`, `{{arch}}`); verify an actual `0.6.3 → 0.6.4` update on Windows first
- [ ] Add an in-app "Check for updates" surface that reports failures using the v0.6.3 diagnostic-card style (title + hint + console/log link), and keep it silent when already current
- [ ] Decide whether the Cloud Run web deployment should advertise desktop updates at all (it cannot apply them)

### 2. Verify DeepSeek + Gemini (Google AI Studio) keys against the v0.6.3 features

**Context:** v0.6.3 introduced live model discovery, Test Connection, balance reads, Reveal/Hide, token + cost telemetry and per-provider error classification — none of it has been exercised with real DeepSeek or Gemini keys yet.

**Work items:**

- [ ] Save a DeepSeek key and a Gemini (AI Studio) key via **License & Vault → AI Security Vault**; confirm the masked chip, ciphertext at rest, and Reveal → copy → Hide
- [ ] **Test Connection** on each: latency, live model list, saved-model check, DeepSeek `/user/balance`, Gemini "not exposed" note
- [ ] Confirm `· live` model groups appear in the chat model selector and that a live model selection round-trips (`provider:model`) through `/api/ai/chat`
- [ ] Chat round-trips: streaming, abort, usage chips with real token counts + `~$` estimates; check the price table for any model that renders `estimated`
- [ ] Failure matrix per vendor: Gemini 400 "API key not valid" → `invalid-key`; DeepSeek `402`/"Insufficient Balance" → `insufficient-credits`; `429` + `retry-after` → rate-limit with reset hint; dead endpoint → `network`
- [ ] Record any pricing gaps / misclassifications found and patch `src/lib/ai/provider-diagnostics.ts` and the usage price table
- [ ] Keep the v0.6.3 key-safety invariants intact: hosted backends must keep refusing `/api/vault/reveal` **and** `/api/vault/keys` writes (both return 403 in production)

---

## Backlog (unscheduled)

- Antigravity quota resets 2026-12-08 — re-check the quota chip and the "quota banner → error card" interception after reset
- Consider surfacing BYOK credit balance in the chat meta strip (currently shown in the vault card after Test)
