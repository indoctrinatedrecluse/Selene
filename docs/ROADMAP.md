# Selene — Roadmap & Release Backlog

Notes only. Nothing in this file is implemented until the work items are checked off.

---

## v0.7.0 — Release signing & installer hygiene — ⏳ PENDING

Deferred out of the `0.6.x` line on purpose: this is an **identity/toolchain** problem, not a code
defect, so it must not hold a hotfix hostage. `0.6.6` installs and upgrades correctly without it; the
only cost is a first-run security prompt. Target: **v0.7.0 (major), not a `0.6.x` patch.**

### 1. Windows binaries and installers are unsigned — ⏳ pending

**Observed 2026-12-04** installing `Selene_0.6.6_x64-setup.exe` on Windows 11: SmartScreen reports an
unknown publisher and requires *More info → Run anyway*. Nothing in the shipped payload carries an
Authenticode signature.

| Artifact | Signature today | Consequence |
| --- | --- | --- |
| `Selene_0.6.6_x64-setup.exe` (NSIS) | none | SmartScreen "unrecognized app" prompt |
| `Selene_0.6.6_x64_en-US.msi` | none | same prompt, plus blocked managed installs |
| `selene-desktop.exe` / `selene-engine.exe` | none | EDR/AV heuristics flag the bundled Node runtime |
| `latest.json` + `.sig` | **minisign (real)** | unchanged — the updater trust anchor, not Authenticode |

Note: the `Sign installers` line in the app's Git-workspace Actions panel is *simulated demo output*,
not a real CI step. Do not read it as evidence of signing.

- [ ] Acquire a signing identity — decide between **Azure Trusted Signing** (subscription, individual
      eligibility, no hardware token to babysit) and an **OV/EV certificate** (CA-issued; hardware token
      or cloud HSM required by the 2023 CA/B baseline)
- [ ] CI: import the certificate / authenticate to the signing service on the `windows-latest` leg
- [ ] Tauri: configure `bundle.windows.signCommand` (or `certificateThumbprint` + `digestAlgorithm` +
      `timestampUrl`) so `tauri build` signs the installers *and* the bundled binaries
- [ ] Gate the release: `signtool verify /pa /all` on every published Windows artifact, failing the
      Windows leg (or `finalize-updater-manifest`) when verification fails
- [ ] Publish the expected publisher/subject string in the README so users can confirm it
- [ ] Re-verify the `0.6.4 → next` in-place upgrade with signed payloads — the updater must still accept
      the minisign manifest; Authenticode is an additional, independent trust layer, not a replacement

### 2. macOS `.dmg` is neither signed nor notarized — ⏳ pending

`Selene_0.6.6_aarch64.dmg` carries no Developer ID signature and is not notarized, so Gatekeeper treats
it as an unidentified developer build and requires `xattr -dr com.apple.quarantine` before first launch.

- [ ] Apple Developer Program membership + Developer ID Application certificate
- [ ] CI: sign the `.app` with hardened runtime and entitlements, `notarytool submit --wait`, then
      `xcrun stapler staple` the `.dmg`
- [ ] Drop the quarantine workaround from the README once stapling is verified

### 3. Duplicate Add/Remove Programs entry after the MSI → NSIS migration — ⏳ pending

Observed 2026-12-04 on the operator machine: installing the `0.6.6` NSIS setup over a `0.6.4` **MSI**
install leaves `Apps & Features` listing `Selene` twice — the stale MSI product
(`{F79B4738-5566-4D7B-B95F-2E7EE2B4E39C}`, `DisplayVersion 0.6.4`) plus the NSIS entry (`0.6.6`). Both
point at `C:\Software\Selene`; only the NSIS uninstaller is functional.

- [ ] Standardise on one Windows installer format per major line (recommendation: NSIS only)
- [ ] During install, detect a previous MSI product and `msiexec /X{OLD-PRODUCT-CODE} /qn` it before
      laying down files, so the migration leaves exactly one uninstall entry
- [ ] Cover it with a scripted `0.6.4`-MSI → `v0.7.0` round trip asserting a single `Apps & Features` row

---


Opened with two operator reports on a v0.6.4 install: the Updates modal answered
`Update service responded with status 401`, and an **Install now** button appeared even
though the build was current. See `CHANGELOG.md` → `[0.6.5]`.

### 1. `401` from `/api/updates/check` — ✅ fixed

**Root cause:** the attestation proxy (`src/proxy.ts`) matches `/api/:path*` and allowlists
only `/api/health`, `/api/license/*` and `/api/share*`. The update check used a bare
`fetch()` with no `x-selene-*` headers, so the request hit the protected branch and was
correctly rejected with `401 INVALID_APP_ATTESTATION`.

- [x] Server: `/api/updates*` allowlisted (public GitHub release metadata only — an install
      must be able to fetch the build that repairs it, even with a drifted attestation)
- [x] Client: `checkForAppUpdates()` uses the signed `apiFetch()` helper
- [x] Client: HTTP statuses mapped to human sentences; partial payloads normalised (the
      GitHub-error branch returned no `assets`, which would have thrown in the modal)

### 2. Phantom in-place install on a current build — ✅ fixed

- [x] `SeleneUpdateModal` tracks `idle → checking → available | current`; **Install now**
      only renders when `check_for_update` returns a real pending version
- [x] Current builds show an *Up to date* pill; the refresh button re-runs both checks

### 3. Boot copy without engine internals — ✅ done

- [x] `desktop-dist/index.html`, `SeleneSplashScreen.tsx` and `app/page.tsx` now use short,
      friendly lines (*Waking the moon…*, *Lighting the lantern…*, *Ready — opening the canvas…*)

### 4. Release pipeline hygiene — ✅ done

- [x] APK attach: `gh release upload --clobber` (5 retries) first, `action-gh-release` as fallback
- [x] Release body: Windows `.msi` + NSIS `.exe`, macOS arm64 `.dmg`, Linux `.deb` only, Android `.apk`
- [x] Dropped the stale `NO_STRIP` AppImage workaround
- [x] Round-trip confirmation of `0.6.4 → 0.6.5` on Windows — proven 2026-12-04 against the
      published manifest: the in-place install moved `selene-desktop.exe` file version, the
      registry `DisplayVersion` and the bundled `engine/` tree to the new build while
      `%APPDATA%\app.selene.desktop\data` survived untouched

---

## v0.6.6 — Local engine boot repair — ✅ SHIPPED 2026-12-04

The `0.6.4 → 0.6.5` round trip exposed the real reason the desktop shell kept landing on the
hosted engine: the sidecar was started with a Windows verbatim path (`\\?\C:\...\server.js`)
that Node's CommonJS resolver cannot parse, so it exited with
`EISDIR: illegal operation on a directory, lstat 'C:'` before binding a port.

- [x] Reproduced the failure in isolation: the shipped `selene-engine.exe` aborts on the
      verbatim argument and prints `✓ Ready in 0ms` on `127.0.0.1:4820` with the plain path
- [x] `engine_path()` in `src-tauri/src/lib.rs` strips `\\?\` (and rewrites `\\?\UNC\` → `\\`)
      for the entry script, the engine working directory and `SELENE_DATA_DIR`
- [x] Guarded by the standard suite (`npm test`) and the release workflow's verify job

---

## v0.6.4 — Auto-updater repair & BYOK key verification — ✅ SHIPPED 2026-12-04

Both planned workstreams are complete; see `CHANGELOG.md` → `[0.6.4]` for the full record.
An unplanned third workstream was added during delivery: the packaged desktop app was
actually running the *hosted* Cloud Run UI, so licence and key state never persisted locally.

### 1. Desktop auto-updater does not work — ✅ fixed

**Symptom:** the app never surfaced an available update, and "check for updates" never led to an install.

**Root cause (verified 2026-12-04):** total absence of the updater, not misconfiguration.

| Area | Finding (pre-0.6.4) | Resolution |
| --- | --- | --- |
| `src-tauri/tauri.conf.json` | No `plugins.updater` block (no endpoints, no `pubkey`); no `createUpdaterArtifacts` | `plugins.updater.endpoints` + `pubkey`, `bundle.createUpdaterArtifacts: true` |
| `src-tauri/Cargo.toml` | No `tauri-plugin-updater` dependency | `tauri-plugin-updater = "2"`, `tauri-plugin-process = "2"` |
| `src-tauri/src/lib.rs` | Plugin never registered on the builder | Registered; `check_for_update` / `install_update` commands + startup probe dialog |
| `src-tauri/capabilities/default.json` | No `updater:*` permission | `updater:default`, `process:default`, loopback remote URLs |
| `.github/workflows/release.yml` | No signing secrets, no `latest.json` | `TAURI_SIGNING_PRIVATE_KEY(_PASSWORD)` secrets set; `tauri-action` publishes signed artifacts + per-platform `latest.json` |
| `mobile/lib/data/services/update_service.dart` | Separate Android update path (asset download) | Fixed version constant + startup probe → *Update* snackbar; unaffected by the Tauri work |

- [x] Add `tauri-plugin-updater` (crate + builder registration + `updater:default` capability)
- [x] Generate a minisign keypair; commit the public key to `plugins.updater.pubkey`; store the private key as `TAURI_SIGNING_PRIVATE_KEY` (+ `_PASSWORD`) repo secrets
- [x] Enable `bundle.createUpdaterArtifacts: true` with endpoints at `https://github.com/indoctrinatedrecluse/Selene/releases/latest/download/latest.json`
- [x] CI: build with signing env and publish a per-platform `latest.json`
- [x] In-app surface: native *Install now / Later* dialog 12 s after launch plus an "Install now" card in the Updates modal (calls `install_update`, reports classified failures, silent when current)
- [x] Hosted web build deliberately does **not** attempt installs — the desktop card only renders when the Tauri bridge is present
- [ ] Round-trip confirmation of `0.6.3 → 0.6.4` on Windows — still pending; the `0.6.4 → 0.6.5` proof point moved to the v0.6.5 section above

### 2. Verify DeepSeek + Gemini (Google AI Studio) keys against the v0.6.3 features — ✅ verified, two defects fixed

Exercised with real keys from the operator's machine (keys never written to the repo, docs or CI):

- [x] Save a DeepSeek key and a Gemini (AI Studio) key; masked chip (`sk-c••••••••••••d95b`, `AQ.A••••••••••••pdZA`), AES-256-GCM ciphertext at rest, Reveal → copy → Hide
- [x] **Test Connection**: DeepSeek 435 ms with `deepseek-flash`/`deepseek-v4-pro` and `$2.66 USD` balance from `/user/balance`; Gemini 313 ms with 50 live models and the "not exposed" balance note
- [x] `· live` model groups in the selector and `provider:model` round-trip through `/api/ai/chat` (DeepSeek streamed `Selene` with `usage: 1021 in / 2 out · ~$0.000278`)
- [x] Usage chips with real token counts and `~$` estimates; price table extended for `deepseek-flash` and `deepseek-v4-pro`
- [x] Failure matrix: Gemini prepay exhaustion (`402 RESOURCE_EXHAUSTED`, "prepayment credits are depleted") → `insufficient-credits` with an `ai.studio/projects` hint instead of `invalid-key`; 401/403 → `invalid-key`; 429 + `retry-after` → `rate-limit`/`quota-exhausted`; dead endpoint → `network`
- [x] Patched findings: prepay wording in the credits matcher, `resolveModelSupport()` with `MODEL_ALIASES` (a working `deepseek-chat` is no longer reported "not in list"), and `/api/ai/chat` now accepts explicit `provider` + `model` (previously a `deepseek` request silently answered as `gemini`)
- [x] Key-safety invariants intact: hosted backends still refuse `/api/vault/reveal` **and** `/api/vault/keys` writes (403)
- [ ] Gemini end-to-end chat completion still needs a key whose AI Studio project has prepaid credits — the verified key validates, lists models and classifies cleanly, but cannot generate until it is topped up

### 3. Unplanned but shipped in v0.6.4

- [x] Packaged desktop app now runs the bundled engine on `127.0.0.1:4820` instead of redirecting to the hosted build, so licence activation, encrypted keys, git and diagnostics persist locally
- [x] `%APPDATA%\Selene` as the primary state directory (survives uninstall/reinstall/update) with one-time migration
- [x] Wheel-scrollable top bar so no action button is ever clipped
- [x] Unified Key Vault modal (desktop) and Key Vault sheet (Android)
- [x] Android BYOK chat with direct provider streaming, usage chips and the desktop error vocabulary

---

## Backlog (unscheduled)

- Antigravity quota resets 2026-12-08 — re-check the quota chip and the "quota banner → error card" interception after reset
- Consider surfacing BYOK credit balance in the chat meta strip (currently shown in the vault card after Test)
- Android in-app APK install (FileProvider + `REQUEST_INSTALL_PACKAGES`) so updates do not bounce through the browser
- `softprops/action-gh-release` returned `Resource not accessible by integration` when attaching the APK for v0.6.4 (the release was created by tauri-action in the same run). The APK was attached manually with `gh release upload`, and the workflow now has a `gh release upload --clobber` fallback with `continue-on-error`, but the root permission quirk deserves a proper look
- Linux AppImage bundling fails with `failed to run linuxdeploy` once the 63 MB engine + 89 MB Node runtime are inside the bundle (deb/rpm both succeed). v0.6.4 therefore ships `.deb` only for Linux; next cycle should either debug linuxdeploy with `--verbose`, run it with more disk headroom, or fetch the runtime at first launch instead of embedding it
- Unify the licence modal's vault tab onto the shared `VaultPanel` so there is exactly one key-management implementation
- Desktop: consider caching the engine in `%APPDATA%` on first run so `Program Files` stays read-only even if Next starts writing its image cache
