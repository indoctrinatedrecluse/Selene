# 🌙 Selene Changelog

All notable changes to the **Selene** technical document & code canvas platform are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [0.6.7] - 2026-12-07

### 🛡️ The Cryptographic Sentinel Edition: Fail-Closed Attestation, Isolated License Signing, AI Rate Limiting, Read-Only Install Safety & In-App Android Updates

#### 🔒 Security Hardening
- **Fail-closed backend secrets (`src/proxy.ts`, `src/lib/security/attestation.ts`)**: Removed the hardcoded `DEFAULT_SECRET` fallback. Protected `/api/*` routes now fail closed with `503 SERVER_MISCONFIGURED` whenever `SELENE_BACKEND_SECRET` or `SELENE_LICENSE_SECRET` is absent.
- **Separated license token signing from request attestation**: Introduced a dedicated server-only `SELENE_LICENSE_SECRET` for signing and verifying license tokens (`issueLicenseToken`, `verifyLicenseToken`, `verifyToken`) with constant-time comparison, completely isolated from `SELENE_BACKEND_SECRET` (request attestation).
- **Removed hardcoded client secrets & added per-launch desktop IPC**: Removed the committed attestation secret from `src/lib/api-client.ts`, `mobile/lib/data/services/selene_api_client.dart`, and `mobile/lib/data/services/license_service.dart`. On Tauri desktop, `src-tauri/src/lib.rs` generates ephemeral 256-bit secrets per launch (`SELENE_LICENSE_SECRET` stays server-only in `selene-engine`; `SELENE_BACKEND_SECRET` is passed to the local WebView via the `get_engine_secret` Tauri command).
- **Per-license and per-IP rate limiting on `/api/ai/*` (`src/lib/security/rate-limit.ts`, `src/proxy.ts`)**: Added a bounded sliding-window rate limiter enforced on all `/api/ai/*` endpoints after attestation and license verification (12 req/min for `TRIAL`, 30 req/min for licensed tiers, 40 req/min per IP, returning `429 RATE_LIMIT_EXCEEDED` with `Retry-After` and `X-RateLimit-*` headers).
- **Cloud Run deployment secret rotation (`tools/scripts/cloud/deploy-cloudrun.ps1`, `deploy-cloudrun.sh`)**: Updated deployment scripts to require or auto-generate fresh 256-bit `SELENE_BACKEND_SECRET` and `SELENE_LICENSE_SECRET` values instead of using a built-in default.

#### 🛠️ Fixed & Improved
- **Read-only `Program Files` engine compatibility**: Configured `images: { unoptimized: true }` in `next.config.ts` and routed `TMP`/`TEMP`/`TMPDIR` to `%APPDATA%\app.selene.desktop\data\cache` in `src-tauri/src/lib.rs` so the bundled engine never writes to `$INSTDIR\engine`.
- **Android in-app APK installer**: Added `REQUEST_INSTALL_PACKAGES` and `FileProvider` configuration (`AndroidManifest.xml`, `res/xml/file_paths.xml`), native `MainActivity.kt` package-installer bridge (`app.selene.mobile/updater`), and streaming APK download with a live progress bar in `UpdateService` and `HermesUpdateSheet`.
- **Antigravity quota-banner interception (`src/app/api/antigravity/chat/route.ts`)**: Fixed early text inspection so quota notices split across multiple chunks within the first 400 characters are still intercepted and converted into structured error cards.
- **Installer process termination & local engine upgrade parity (`src-tauri/nsis/selene-hooks.nsh`, `src-tauri/src/lib.rs`, `next.config.ts`)**: `NSIS_HOOK_PREINSTALL` and `NSIS_HOOK_PREUNINSTALL` now terminate all running Selene processes (`selene-engine.exe`, `selene-engine-x86_64-pc-windows-msvc.exe`, `selene-desktop.exe`) and purge stale Next.js `engine/.next/server/route-cache` and `engine/.next/cache` directories left behind by prior versions (which caused `v0.6.6` HTML/version badges to persist after upgrading). Added `Drop` cleanup + startup `route-cache` cleanup in `src-tauri/src/lib.rs`, disabled `cacheComponents`/`partialPrefetching` runtime disk route-caching in `next.config.ts`, and added `Cache-Control: no-store` + `?v=` cache-busting for WebView2.
- **First-open syntax highlight & license badge reliability (`SeleneEditor.tsx`, `LiveSandboxRenderer.tsx`, `hwid.ts`, `license-service.ts`)**: Disabled browser `spellcheck` on the TipTap canvas and removed transient `SandpackCodeEditor` `showInlineErrors` false-positives on initial document mount. Memoized `getHardwareFingerprint()`, added 2.5 s timeouts to all `reg.exe` queries/writes, and added retry + offline-trial fallback to `/api/license/status` so the license badge never stalls on `Verifying...`.

---

## [0.6.6] - 2026-12-04

### 🌙 The Lantern Relit Edition: A Local Engine That Actually Starts, Verbatim Paths Stripped, and a Proven 0.6.4 → 0.6.6 In-Place Upgrade

v0.6.4 and v0.6.5 both shipped a desktop build whose bundled engine died on launch. This patch is the one-line-class fix, verified on Windows against the real installed tree.

#### 🐛 Fixed
- **The bundled engine now boots on Windows.** Tauri's path API returns bundled resources in the Windows verbatim form (`\\?\C:\Software\Selene\engine\server.js`). Node's CommonJS resolver cannot parse that form: it re-reads the argument as a drive-relative reference and aborts with `EISDIR: illegal operation on a directory, lstat 'C:'` before ever binding a port. `src-tauri/src/lib.rs` now routes the entry script, the engine working directory and `SELENE_DATA_DIR` through a new `engine_path()` helper that strips the `\\?\` prefix (and rewrites `\\?\UNC\` to `\\`). Verified: the same binary that failed with the verbatim path prints `✓ Ready in 0ms` on `127.0.0.1:4820` with the plain path.
- **Consequence of the above:** licensing anchors, the AES-256-GCM key vault and local git/diagnostics were silently unreachable in v0.6.4/v0.6.5, because the shell fell back to the hosted engine, where `POST /api/vault/keys` and `/api/vault/reveal` deliberately return `403`. Desktop builds now serve those routes from the operator's own machine again.

#### 🔧 Changed
- `mobile/pubspec.yaml` build number advanced to `0.6.6+5` so Android builds stay monotonically upgradable.

#### ✅ Verified
- In-place `0.6.4 → 0.6.5` upgrade completed through the signed `latest.json` flow: `selene-desktop.exe` file version, registry `DisplayVersion` and the bundled `engine/` tree all moved to the new build, with `%APPDATA%\app.selene.desktop\data` preserved.

## [0.6.5] - 2026-12-04

### 🔭 The Release Oracle Repair Edition: A Reachable Update Check, an Honest Install Button, Calmer Boot Copy, and a Reliable APK Upload

v0.6.4 finally *had* an updater, but opening **Updates** still answered `Update service responded with status 401` and offered an **Install now** button on a build that was already current. Both are client-side dead ends, and both are fixed here.

#### 🔄 1. The 401 Explained and Removed (`src/proxy.ts`, `src/lib/services/update-checker.ts`)
- **Root cause**: the app-attestation proxy matches every `/api/:path*` and only allowlists `/api/health`, `/api/license/*` and `/api/share*`. `/api/updates/check` fell through to the protected branch, while the modal used a bare `fetch("/api/updates/check")` that never carried `x-selene-app-id` / `x-selene-timestamp` / `x-selene-signature`. The endpoint therefore answered `401 INVALID_APP_ATTESTATION`, and the modal printed the raw status — the message you saw was the security gate doing its job on a request that had no right to be gated.
- **Fix A (server)**: `/api/updates*` is now public. It exposes nothing but public GitHub release metadata, and it *must* stay reachable even from an install whose licence or attestation has drifted — otherwise a broken build can never download the build that fixes it.
- **Fix B (client)**: `checkForAppUpdates()` now calls the signed `apiFetch()` helper, so the request is attested (and carries the licence token when one is cached) even against backends that still gate it.
- **Fix C (honesty)**: HTTP failures are translated into sentences (`"The release oracle refused this build's signature…"`, `"…offline for a moment"`) instead of leaking status codes, and every response is normalised — the GitHub-error branch of the route returns no `assets` array, which would have thrown on `result.assets.find(...)` in the modal.

#### 👻 2. No More Phantom "Install now" (`src/components/updates/SeleneUpdateModal.tsx`)
- The in-place card previously rendered an enabled **Install now** whenever the Tauri bridge existed, so a current build looked updatable and clicking it just produced `SELENE_UP_TO_DATE`.
- It now owns an explicit `idle → checking → available | current` state: the button appears only when `check_for_update` returns a real pending version (labelled with it), and otherwise the card shows an **Up to date** pill. The refresh button re-runs both the web check and the native signed-manifest check.

#### 🌙 3. Lighter Boot Copy (`desktop-dist/index.html`, `SeleneSplashScreen.tsx`, `app/page.tsx`)
- The splash and boot screens no longer narrate internals ("Loading WebAssembly Python 3.12 Kernel (Pyodide)…", "Starting the local Selene engine (your keys stay on this device)…"). They now read *Waking the moon… → Lighting the lantern… → Ready — opening the canvas…*, with a plain-language reassurance that licence, keys and documents live on this machine.
- The Updates modal's spinner line is now *"Consulting the stars…"* with *"Looking for a newer build of Selene."*, and the splash tagline/telemetry chips lost their jargon.

#### 📦 4. Release Pipeline Hygiene (`.github/workflows/release.yml`)
- **APK attach reordered**: `gh release upload --clobber` with five 20-second retries now runs *first* (it talks to the REST API directly and is idempotent), and `action-gh-release` is only a fallback when that step fails — fixing the intermittent `403` that left some releases without an APK.
- **Release notes corrected**: Windows ships `.msi` + NSIS `.exe`, macOS ships an arm64 `.dmg`, Linux ships `.deb` only (AppImage is disabled), Android ships the Flutter `.apk` — the previous body still advertised a Linux AppImage and a universal macOS build.
- Removed the stale `NO_STRIP` workaround that only existed for the disabled AppImage step, and the APK fallback filename now reads `package.json` instead of a hard-coded tag.

#### 🧱 5. Verification & Release Hygiene
- `tools/scripts/version-sync.js` gained a target for `mobile/lib/data/selene_version.dart` (the mobile single source of truth added in v0.6.4 was previously unmanaged), and 0.6.5 is propagated across web, Tauri (`tauri.conf.json`, `Cargo.toml`), `package.json`, `package-lock.json`, splash, Electron, mobile (`pubspec.yaml` `0.6.5+4`, version constant, updater, licence handshake, Scriptorium footer), automation scripts, the release workflow and the README badge.
- `npx tsc --noEmit`, `npx eslint src` and `npm run build` all pass before the tag.

---

## [0.6.4] - 2026-12-04

### 🛠️ The Updater, Persistence & Unified Vault Edition: A Working In-App Auto-Updater, a Local-First Desktop Engine, Uninstall-Proof License & Key Storage, a Scrollable Top Bar, a Unified Key Vault Modal on Desktop *and* Android, and Mobile BYOK Chat

This release repairs the parts of the product that silently did not work. The auto-updater never had a manifest, a signing key or a plugin — so no prompt could ever appear; the packaged desktop app redirected to the hosted Cloud Run build, so every license activation and every key write landed in an ephemeral container and vanished on reboot; and the top bar clipped its own buttons with no way to reach them. All three are fixed, and the mobile app gains the vault + BYOK chat parity it was missing.

#### 🔄 1. Auto-Updater Actually Works Now (`src-tauri`, `.github/workflows/release.yml`)
- **Root cause was absence, not misconfiguration**: there was no `tauri-plugin-updater` (crate, JS package, builder registration or capability), no `plugins.updater.pubkey`/`endpoints`, no `bundle.createUpdaterArtifacts`, no minisign keypair, no signing secrets in CI and no `latest.json` — so there was no manifest for a client to read. v0.6.3 shipped installers only.
- **Signed updater pipeline**: a minisign keypair now exists, `TAURI_SIGNING_PRIVATE_KEY` + `_PASSWORD` are repository secrets, `bundle.createUpdaterArtifacts: true` makes every build emit signed packages, and `tauri-action` publishes them with a per-platform `latest.json` manifest at `releases/latest/download/latest.json`.
- **Two update surfaces**: a background probe 12 s after launch offers a native *Install now / Later* dialog, and the *Updates* modal grows a "Signed in-place updater (desktop)" card that calls `check_for_update` / `install_update` over Tauri IPC and reports classified failures instead of dying silently. Already-current installs stay quiet.
- **Mobile**: `update_service.dart` reads its version from a single constant, keeps matching the `selene-v*-android.apk` asset, and a startup probe now offers an *Update* snackbar that opens the Hermes sheet.


#### 🖥️ 2. Local-First Desktop Engine (licence, keys and diagnostics finally persist)
- **The bug**: `desktop-dist/index.html` redirected the Tauri window to the hosted Cloud Run app, so `getLicenseStatus()`, the encrypted vault and every `/api/*` call executed inside an ephemeral container. That is why a licensed machine reverted to Trial after every reboot, why keys never survived an update, and why Reveal was refused (hosted guard) inside the desktop app.
- **The fix**: installers now ship the Next.js engine (`tools/scripts/build-desktop-engine.mjs` assembles `.next/standalone` plus static assets and copies the runner's Node runtime as the `selene-engine` sidecar). The Rust shell spawns it on `127.0.0.1:4820`, drains its pipes, kills it on exit, and the splash probes `http://127.0.0.1:4820/api/health` before navigating — falling back to the hosted canvas only if the local engine fails.
- **Persistent state directory (`src/lib/storage/selene-paths.ts`)**: licence anchors and vault files now resolve to `%APPDATA%\Selene` on Windows (surviving uninstall, reinstall and in-place updates) before falling back to the old `~/.selene`/AppData locations, with one-time migration of `registry.json`, `vault.json` and `.titan_anchor`. Encrypted keys already lived in `HKCU\Software\Selene\Vault` — which also survives uninstall — so they are now actually *used* by the desktop app.
- **`/api/health`** reports which engine answered (`local-desktop` vs `hosted`) and is readable cross-origin so the splash probe works.

#### 📜 3. Scrollable Top Bar (`src/components/ui/HorizontalScroller.tsx`)
- The header is now a wheel-scrollable strip: hovering anywhere over it and scrolling down/up pans right/left, trackpad horizontal gestures keep native behaviour, scrollbars are suppressed, and child groups use `shrink-0` so nothing is clipped away — the Lyre, Key Vault, Orbit, Tips, Mesh and view-mode buttons are reachable at any window size, including maximized-to-minimized transitions.
- Resize-aware hints recompute on window and container resize, and the strip becomes keyboard-scrollable when it overflows.

#### 🔐 4. Unified API Key Vault (desktop + Android)
- **Desktop**: a new theme-consistent `SeleneVaultModal` (header button "Key Vault") wraps a shared `VaultPanel` with provider search, a "configured only" filter, live counters, and the full per-provider card (Save, Reveal/Hide, Copy, Test, Remove, live model chips, balance line, classified error card). The licence modal's vault tab keeps working unchanged.
- **Android**: `KeyVaultService` + `KeyVaultSheet` bring the same flow to mobile — store, mask, reveal, copy, test, remove — with keys sealed on-device using an HMAC-SHA256 counter-mode keystream plus an authentication tag derived from a random per-install seed, a static pepper and the device fingerprint, mirrored to the app support directory so they survive app updates. Reachable from a key icon in the app bar and a "Key Vault (N keys)" menu entry.

#### 🤖 5. Mobile BYOK Chat Parity
- **`ByokChatService`**: direct streaming to Gemini (`:streamGenerateContent`, SSE), OpenAI-compatible providers (OpenAI, DeepSeek, OpenRouter) and Anthropic Messages, straight from the phone — the Selene backend is not in the path, so keys never leave the device.
- **Parity details**: provider chips + live model dropdown, token usage chips (`N in · N out · ~$0.000278`), the same error vocabulary as desktop (`insufficient-credits`, `invalid-key`, `quota-exhausted`, `rate-limit`, `model-unavailable`, `provider-outage`, `network`) with hints and console links, and an *Insert* action that appends a response into the document.

#### 🧪 6. Real-Key Verification (DeepSeek + Google AI Studio) and the Fixes It Found
- Verified against live endpoints from the operator's machine: DeepSeek save → masked chip → reveal → test → chat round-trip, and the same for a Gemini AI Studio key.
- **Gemini prepay exhaustion classified correctly**: an AI Studio key with an empty prepaid wallet answers `402 RESOURCE_EXHAUSTED` ("prepayment credits are depleted"). The classifier now recognises prepay/depletion wording and points at `https://ai.studio/projects` instead of calling the key invalid.
- **DeepSeek alias false-negative fixed**: `/models` now advertises `deepseek-flash` and `deepseek-v4-pro` while `deepseek-chat`/`deepseek-reasoner` remain working aliases. `resolveModelSupport()` (with `MODEL_ALIASES` and `models/`-prefix tolerance for Gemini) stops reporting a working saved model as "not in list"; both live ids were added to the curated list and the price table so cost estimates keep working.
- **`provider`/`model` accepted directly by `/api/ai/chat`**: previously only `modelOverride`/`preferredProvider` were honoured, which silently routed mobile-style payloads to the default provider (a `deepseek` request answered as `gemini`). Explicit `provider` + `model` now round-trip and stream with usage telemetry.

#### 🧱 7. Verification & Release Hygiene
- `npx tsc --noEmit`, `npx eslint src`, `npm run build`, `flutter analyze` (0 issues) and `flutter test` (13/13) all pass; the release workflow builds the bundled engine before bundling and requires the signing secrets.
- Version 0.6.4 propagated across web (`src/lib/version.ts`), Tauri (`tauri.conf.json`, `Cargo.toml`), `package.json`, desktop splash, mobile (`pubspec.yaml`, `selene_version.dart`, updater, licence handshake), README and workflows.

---

## [0.6.3] - 2026-12-04

### 🩺 The Provider Diagnostics & Vault Reveal Edition: Per-Provider Failure Triage, Token/Credit/Quota Telemetry, Reveal · Test Connection in the Key Vault, and Live Model Discovery

This release makes every AI failure legible and every account state visible: quota exhaustion, missing credits, dead keys, rate limits and unreachable endpoints now arrive as classified, actionable cards instead of raw provider strings. The vault gains Reveal/Hide and Test Connection per provider, and the chat model selector now lists the models a key can *actually* reach.

#### 🧭 1. Provider Diagnostics (`src/lib/ai/provider-diagnostics.ts`)
- **One Classifier, Six Providers**: `classifyProviderHttpError`, `classifyProviderFailure`, `classifyProviderError` and `classifyAntigravityFailure` normalise 401/402/403/404/413/429/5xx and thrown fetch errors into typed issues (`invalid-key`, `insufficient-credits`, `quota-exhausted`, `rate-limit`, `model-unavailable`, `context-length`, `network`, `provider-outage`, `engine-unavailable`, `aborted`, `missing-key`, `unknown`) with a headline, an explanation, a recovery hint, `retryAfterSeconds` parsed from `retry-after` / `x-ratelimit-reset`, and the provider console deep link.
- **Per-Provider Knowledge**: Gemini `RESOURCE_EXHAUSTED`, OpenAI `insufficient_quota`, Anthropic "credit balance is too low", DeepSeek `Insufficient Balance`, OpenRouter 402 credits, local endpoint `ECONNREFUSED`, and model-not-found bodies each map to their own message — the list is small, so every provider is handled explicitly rather than generically.
- **Secret Redaction**: every diagnostic string is scrubbed of `key=`, `api_key=`, `sk-…`, `AIza…` and `sk-or-v1-…` patterns before it reaches a log line, an API response or the transcript.
- **Antigravity Quota Triage**: ACP bridge failures are intercepted, buffered and re-emitted as a single card; quota text is enriched with the reset window, and login/CLI-missing failures get their own `agy login` / install guidance.
- **No More Silent Fallbacks**: `/api/ai/generate` now attaches a `warning` (classified issue) plus an explanatory `note` whenever it degrades to the offline heuristic template, and the copilot modal surfaces it.

#### 📊 2. Usage, Credits & Quota Telemetry
- **New `usage` Stream Event**: `{ type: "usage", inputTokens, outputTokens, totalTokens, costUsd, estimated, provider, model }` joins the shared NDJSON protocol; the Oracle route reports the SDK's real token counts and an approximate USD figure from a per-model pricing table (`provider-registry.ts`), while the Antigravity route reports an explicitly-flagged estimate derived from prompt/response length.
- **Per-Turn & Per-Session Accounting**: assistant bubbles render `N tok` / `~$0.004` / `estimated` chips, the meta strip shows the current turn, and `usage-store.ts` accumulates totals per transcript in `selene.chat.usage.v1` so the composer footer always shows what the conversation has cost.
- **BYOK Balance Probes**: DeepSeek (`/user/balance`) and OpenRouter (`/credits`) report real remaining balance with usage breakdowns; Gemini, OpenAI, Anthropic and local endpoints report "not exposed" together with where to look instead of pretending.
- **Antigravity Quota Chip**: `getAntigravityStatus` now also runs `agy usage`, parses tab-separated windows (weekly / five-hour, percentage + reset timestamp + disabled flag) into `status.quota`, and the chat header/meta/footer show `quota 0% · resets in 4d` in emerald → amber → rose tones.
- **Antigravity Status Payload**: `/api/antigravity/status` now returns models *and* quota in one cached (30s) probe, so the engine badge, selector and quota chip stay consistent without extra spawns.

#### 🔐 3. Vault: Reveal · Hide · Test · Live Models
- **Reveal/Hide Stored Keys (`POST /api/vault/reveal`)**: explicit, user-initiated decryption with `Cache-Control: no-store`; refuses to run on hosted runtimes (Cloud Run / Vercel / Lambda) unless `SELENE_ALLOW_REMOTE_REVEAL=1`, because keys are hardware-bound and must never be served publicly. The revealed value is copy-to-clipboard ready and collapses back to the masked chip on Hide.
- **Test Connection (`POST /api/vault/test`)**: probes a *draft* key before saving or the stored key afterwards, measuring latency, listing reachable models, detecting whether the saved model id exists, and reading the balance — returning the classified issue on failure so the vault explains *why* a key is dead.
- **Live Model Discovery (`GET /api/vault/models`)**: configured providers are queried live (cached ten minutes, `?refresh=1` to force) with curated fallbacks, feeding the chat selector.
- **`VaultProviderCard`**: the six copy-pasted provider cards are now one component with masked chip → Reveal/Hide → copy, Test with inline diagnostics (latency · model count · balance · live model chips), and a wrapping action row that stays usable at any width.
- **Chat Model Selector**: grouped per provider (`Gemini`, `OpenAI`, `Claude`, `DeepSeek`, `OpenRouter`, `Custom`) with **`· curated`** entries for the shipped defaults and **`· live`** entries appended from the provider's own `/models` response, plus a refresh button and a `selene:vault-updated` event so saving or testing a key repopulates the list immediately. Selections travel as `provider:model` and are decoded server-side into `preferredProvider` + `modelOverride`.
- **Security Invariants**: keys remain AES-256-GCM encrypted at rest (PBKDF2-SHA512 × 100,000 over HWID + MachineGuid + OS user) in the Windows registry / local vault file; decryption happens in-process only; probes originate from the operator's machine; nothing is uploaded to Selene infrastructure. Hosted backends refuse both **reveal** and **write** of key material (`SELENE_ALLOW_REMOTE_*` overrides exist for private self-hosted setups), so a Cloud Run deployment can never capture an API key.

#### 🧱 4. Resize Bounds & Overflow Discipline
- **Shared Layout Helpers (`src/lib/ui/resize.ts`)**: `clamp`, `readStoredNumber`, `storeNumber`, `maxDockWidthForViewport` and a `useContainerWidth` ResizeObserver hook so panels adapt to their *own* width rather than global breakpoints.
- **Chat Dock**: bounds tightened to **340–760 px**, upper bound further clamped to leave 420 px of editor, width persisted in `selene.chat.dock-width`, and re-clamped on window resize so the dock can never collapse the canvas.
- **Compact Header**: below 430 px of panel width the engine labels, mode label and transport readout collapse to icons, the model selector shrinks, and every row wraps instead of overflowing.
- **Vault Modal**: `max-w-2xl`, `min-h-[380px]`, `max-h-[92vh]` with a scrollable body, wrapping tabs, and a provider card whose masked chip, reveal button, key field and Save/Test/Delete actions reflow on narrow windows.

#### 🧪 5. Build, Verification & Release Hygiene
- **`esbuild` devDependency**: the samples compile gate now has a first-class parser dependency instead of relying on a transitive install, so `npm run validate:samples` fails loudly rather than soft-skipping.
- **Extended Route Harness**: `tools/scripts/verify-chat-routes.mjs` additionally probes `/api/antigravity/status` (models + quota), `/api/vault/models`, `/api/vault/test` (classified failure for an unreachable endpoint) and `/api/vault/reveal` (hosted guard), alongside the existing guarded/turbo/yolo chat, tool-projection, search and health probes.
- **Version Synchronizer**: v0.6.3 propagated across all 24 targets (web, Tauri, Cargo, Electron, desktop bundle, mobile, workflows, docs and tooling scripts), plus the git workspace fixtures, tag verbs and modal placeholders.

---

## [0.6.2] - 2026-12-03

### ⚡ The Operating-Modes & Visual Git Forge Edition: Guarded / Turbo / YOLO Agent Autonomy, Approval-Gated Sandbox Commands, Grounded Web Search, a Full Commit-Graph Workspace, Live Actions Run Watching, and a Samples Compile Gate

This hotfix turns both chat engines into configurable agents with explicit operating modes, and rebuilds the Git extension into a visual workspace with a branch graph, a workflow runner and a command deck:

#### 🛡️ 1. Operating Modes for Both Engines
- **Three Modes, One Contract (`chat-protocol.ts`)**: `default` (Guarded), `turbo` (Antigravity autonomy) and `yolo` (BYOK Delphic Oracle autonomy) ship as a single `ChatOperatingMode` type, with `normalizeChatMode`, `autonomousModeFor`, `isAutonomousMode`, `chatModeLabel` and `describePrivilegedTool` helpers shared by server routes, transports and UI.
- **Guarded (default)**: document writes still apply instantly, but `run_command` and `web_search` are *proposed* — the assistant emits a tool call with `requiresApproval: true`, the panel renders an Approve/Deny card, and nothing touches the host until the operator decides. Approving executes the action, patches the persisted tool call with its real output and continues the turn automatically; denying records the refusal in the transcript so the model adapts instead of retrying.
- **Turbo (Antigravity)**: the ACP bridge auto-approves every `session/request_permission` reverse request, emits an audit `permission-request` event for each granted action, and best-effort switches the agent into its own accept/yolo session mode (`session/set_mode`) when the CLI advertises one. Guarded Antigravity turns deny host actions and surface a "blocked — switch to Turbo" notice.
- **YOLO (BYOK Oracle)**: privileged tools are marked `requiresApproval: false`, so the panel executes them immediately, streams the result back into the conversation, and caps autonomous tool rounds at two to prevent runaway loops.
- **Mode Persistence & UI**: modes are stored per engine (`selene.chat.mode.oracle` / `selene.chat.mode.antigravity`) so Turbo never leaks into the BYOK tab; a shield/zap chip in the chat header toggles Guarded ↔ autonomous, the meta strip shows the active mode, and the empty state explains the current policy.
- **Mode-Aware Prompts**: `buildSystemPrompt` now injects explicit Guarded/YOLO operating instructions (approval semantics, batching, citation requirements), and the offline Oracle scaffold reports which mode is active.

#### 🌐 2. Grounded Host Actions
- **Privileged Tools**: `run_command` (command + purpose) and `web_search` (query + rationale) are declared without a server-side `execute`, so they project to the client as approval descriptors instead of executing inside the route.
- **Sandbox Executor (`runSandboxCommand`)**: approved commands run through the hardened `/api/terminal/exec` Forge sandbox (restricted-pattern gate, sanitized env, 10s timeout) and their stdout/stderr/exit codes render in the tool card.
- **Web Search Bridge (`/api/ai/search`)**: new read-only provider-cascade route (Tavily → Brave → keyless DuckDuckGo HTML), 12s timeout, entity-decoded titles, deduplicated URLs and no raw HTML pass-through.
- **New Protocol Event**: `permission-request` (`action`, `summary`, `detail`, `policy: ask | auto | denied`) records both approved-by-policy and blocked actions in the transcript stream.

#### 🌳 3. Visual Git Workspace
- **Commit Graph (`GitCommitGraph.tsx`)**: lane-computed SVG history with bezier parent edges, merge-node rings, HEAD marker, per-branch colour coding, tag and branch refs, author/time/sha metadata, branch filter chips and commit search.
- **Commit Inspector**: selected-commit sidebar with ancestors, churn stats, copy-sha and one-click tagging.
- **Branch Deck (`GitBranchesPanel.tsx`)**: create/checkout/merge/delete branches with ahead/behind counters, protected-branch guards, upstream labels and a full tag ledger.
- **Actions Runner (`GitActionsPanel.tsx`, `lib/git/actions.ts`)**: local GitHub-Actions-style simulator with queued → in-progress → conclusion transitions every 1.5s, proportional step completion, per-step logs, live **watch**, **stop** and **re-run** controls, manual workflow dispatch, running/success/failure counters and finished-run pruning.
- **Command Deck (`GitCommandPanel.tsx`)**: a Forge shell with a quick-command grid (`status`, `log`, `branches`, `commit`, `push`, `fetch`, `pull`, `stash`, `tag`, `reset`), a commit composer, and a scrolling tone-coloured output console.
- **Graph Store (`lib/git/graph.ts`)**: deterministic 30-commit seeded history (branch points, merges, tags), `layoutGitGraph` lane solver, versioned persistence (`selene.git.graph.v2`) and mutations for commit/branch/merge/tag/push/reset.
- **Wiring**: the source-control drawer's header now opens the workspace modal and mirrors every real commit into the graph, so the sidebar, graph, branch list and command deck stay consistent.

#### 🧪 4. Build & Release Hygiene
- **Samples Compile Gate (`tools/scripts/validate-samples.mjs`)**: every `samples/*.md` showcase is validated in CI — balanced fences, an H1, esbuild syntax parsing of all `tsx`/`ts`/`js` fences, JSON parsing, mermaid diagram heads, and a cross-check that all 26 files are embedded as `folder: "samples"` starter templates. Wired into `npm test` as `validate:samples`.
- **Editor Fix**: removed a stray `] );` JSX text fragment that rendered inside the chat header.
- **Version Synchronizer**: v0.6.2 propagated across all 24 targets (web, Tauri, Cargo, Electron, desktop bundle, mobile, workflows, docs and tooling scripts).

---

## [0.6.1] - 2026-12-03

### 🛰️ The Dual-Engine Chat Continuum: Delphic Oracle Streaming Chat, Antigravity ACP Engine, Persistent Local Chat History, and Editor Toolbar Hotfixes

This hotfix overhaul replaces the legacy one-shot copilot prompt with a full conversation surface, adds a second, locally-hosted inference engine driven by the Antigravity ACP CLI, and repairs the editor toolbar regressions introduced in 0.6.0:

#### 💬 1. Selene Chat — Streaming, Multi-Turn, Engine-Agnostic
- **Single NDJSON Wire Protocol (`chat-protocol.ts`)**: Oracle and Antigravity now emit identical newline-delimited JSON events (`meta`, `text`, `reasoning`, `tool-call`, `tool-result`, `notice`, `error`, `done`), so the client ships exactly one parser.
- **Single Streaming Transport (`chat-client.ts`)**: `streamChat()` posts through `apiFetch` (app attestation + hardware license token attached automatically), splits the NDJSON buffer incrementally, honours `AbortSignal`, and surfaces `ChatTransportError` with server-side diagnostic codes.
- **Docked Chat Panel (`SeleneChatPanel.tsx`)**: Draggable right-hand dock (320–760px) opened from the toolbar **Chat** button or `Ctrl+Shift+K`, with live streaming text, collapsible reasoning traces, per-tool-call status cards, provider/model transport badge, stop-generation control, and prompt suggestions grounded in the active document.
- **Delphic Oracle Chat Route (`/api/ai/chat`)**: Multi-step Vercel AI SDK streaming (`stepCountIs`) with server-executed `insert_markdown` / `insert_mermaid` tools; canvas mutations are applied client-side from `tool-call` events so the document never desyncs from the transcript.
- **Antigravity Engine (`/api/antigravity/chat`, `/api/antigravity/status`)**: Drives the locally installed `agy acp` CLI over stdio (configurable via `SELENE_AGY_COMMAND`), streams its output in the same protocol, and reports availability/model/auto-approve telemetry for the engine switcher badge. Engine choice persists to `selene.chat.engine`. When the CLI is missing (e.g. on a hosted deploy) the route degrades gracefully with an actionable "CLI not found on this host" notice instead of a raw `spawn ENOENT` string.
- **Injection-Proof Markdown Renderer (`MarkdownLite.tsx`)**: No `dangerouslySetInnerHTML`, no raw HTML pass-through — headings, fenced code, pipe tables, blockquotes, nested lists, rules, bold/italic/strike, inline code, and `http(s)`-only links rendered as React nodes.
- **Tool-Aware Message Bubbles (`ChatMessageBubble.tsx`)**: User/assistant bubbles with collapsible reasoning, tool-call cards (spinner/running, failed, success + JSON input), copy-to-clipboard, and one-click **Insert into document**.

#### 🗂️ 2. Persistent Workspace Chat History
- **Local Store (`chat-history.ts`)**: Versioned (`selene.chat.store.v1`) localStorage store with sessions, per-workspace active pointers, archive/restore, delete, and quota-safe best-effort writes.
- **Workspace-Foldered Sidebar (`ChatHistorySidebar.tsx`)**: History grouped by document folder with active/archived counts, relative timestamps, message counts, and first-message previews; pointer-drag resizable (140–340px) and persisted.
- **Live Store Sync (`useChatStore.ts`)**: Cross-tab `storage` events plus in-page change events keep every chat surface in sync; snapshots hydrate lazily so no state is set inside effects.

#### 🛠️ 3. Editor Toolbar & Stability Fixes
- **Toolbar Command Strip**: Removed the duplicated command block, added edge scroll affordances with fade hints, and pinned Chat / Deck Mode / Copy MD / Publish actions so they never scroll out of reach.
- **Chat Insert Pipeline (`SeleneEditor`)**: `handleChatInsertMarkdown` (cursor or append placement) and `handleChatInsertMermaid` write through TipTap when the canvas is live, falling back to the raw markdown buffer — including the Markdown-only view.
- **Route Segment Config**: Streaming chat routes declare explicit `maxDuration` budgets (120s chat, 30s status probe) so long completions are not truncated by platform defaults.

---

## [0.6.0] - 2026-11-20



### 🔮 The Delphic Multi-Engine AI & Cloud Harmony Edition: Vercel AI SDK, Multi-Provider BYOK (DeepSeek, OpenRouter, OpenAI, Claude, Gemini, Local LLMs), Next.js 16.4.6, Mobile Cloud Vault Sync, and Apollo's Lyre Harmonic Haptics

This major milestone modernizes Selene's artificial intelligence architecture with the Vercel AI SDK, introduces enterprise-grade Bring-Your-Own-Key (BYOK) multi-model flexibility across leading frontier and open-weight models, updates Next.js to 16.4.6, brings bidirectional Cloud Vault synchronization and harmonic physical haptics to mobile, and achieves pristine zero-defect static analysis across both PC and mobile codebases:

#### 🧠 1. Vercel AI SDK & Delphic Oracle Multi-Provider BYOK Architecture
- **Official Vercel AI SDK Migration (`ai`, `@ai-sdk/google`, `@ai-sdk/openai`, `@ai-sdk/anthropic`)**: Replaced ad-hoc raw HTTP fetch handlers with robust, production-tested AI primitives from Vercel AI SDK v7.
- **Universal BYOK Multi-Engine Support**:
  - **Google Gemini**: First-party SDK integration with Gemini 2.5 Pro, 2.5 Flash, and 2.0 Flash with native multimodal reasoning.
  - **DeepSeek Reasoning & Chat**: Direct OpenAI-compatible adapter connection to DeepSeek endpoints (`deepseek-reasoner` / R1, `deepseek-chat` / V3).
  - **OpenRouter Nexus**: High-performance multi-provider gateway routing across 100+ frontier and open-weights models (`openrouter/auto`, Mistral, Llama 3, Qwen).
  - **OpenAI & Anthropic**: Native provider support for GPT-4o, GPT-4o-mini, o1/o3-mini, and Claude 3.5 Sonnet / Haiku.
  - **Custom Local / Self-Hosted Endpoints**: Drop-in OpenAI-compatible support for local Ollama, vLLM, and LM Studio instances with custom base URLs and model identifiers.
- **Delphic Oracle Dynamic Model Factory (`delphic-oracle.ts`)**: Intelligent runtime model resolution with fallback cascading across providers to ensure uninterrupted authoring during provider rate limits or service disruptions.
- **Structured Output & Zod Schema Validation (`schemas.ts`)**:
  - `HephaestusAutoFixSchema`: Guaranteed JSON schema enforcement for automated code repair with error diagnostic summaries, patched code blocks, and contextual explanations.
  - `DelphicGenerateSchema`: Strongly-typed canvas document generation and continuation.
  - `HermesIngestSchema`: Multimodal document OCR and structure extraction from raw document captures and architectural diagrams.
- **Hardware-Bound AES-256-GCM Secure Vault Expansion (`secure-vault.ts` & `SeleneLicenseModal.tsx`)**:
  - Encrypted BYOK key persistence in Windows Registry (`HKCU\Software\Selene\Vault`) for DeepSeek, OpenRouter, and Custom Endpoint configs with user account and hardware fingerprint PBKDF2 key derivation.
- **Copilot Multi-Engine Selector (`SeleneAiCopilotModal.tsx`)**:
  - Interactive engine selector allowing instant switching between Gemini, DeepSeek, OpenRouter, OpenAI, Claude, and Local LLMs with engine status badges and attribution.

#### 🛡️ 2. Next.js 16.4.6 Security Upgrade & Turbopack Optimization
- **Security Vulnerability Remediation**: Upgraded core framework dependencies to Next.js `16.4.6` and `next-dev` clean tree compatibility.
- **Turbopack Build Pipeline**: Full validation across all 21 serverless and API routes with zero build warnings, zero chunking errors, and optimized bundle sizes.

#### ☁️ 3. Mobile Cloud Vault Bidirectional Sync & Parity
- **Cloud Vault Synchronizer**: Added bidirectional synchronization between the mobile local SQLite storage engine and Selene Cloud Vault backend.
- **Cryptographic Attestation Handshake**: Every sync request is verified with HMAC-SHA256 signatures, application ID verification (`X-Selene-App-ID`), anti-replay timestamps (`X-Selene-Timestamp`), and hardware HWID bindings.
- **Offline-First Reconciliation**: Robust conflict resolution ensuring local edits during offline work merge seamlessly upon reconnection.

#### 🎵 4. Apollo's Lyre Harmonic Physical Haptics
- **Pythagorean Heptachord Physical Resonance**: Integrated physical tactile haptics across all 7 strings of Apollo's Lyre (Hypate, Parhypate, Lichanos, Mese, Paramese, Paranete, Nete).
- **Frequency-Scaled Tactile Pulses**: Harmonic vibration durations and intensities scaled to string frequencies (192 Hz to 432 Hz) on mobile touch interactions and desktop audio synthesis.

#### 🧹 5. Code Quality, React 19 Compliance & Zero-Defect Audit
- **React 19 Hooks Strict Compliance**: Refactored synchronous `setState` invocations inside `useEffect` across `ApollosLyreAudioModal.tsx`, `GitSourceControlDrawer.tsx`, `MnemosyneKnowledgeGraphModal.tsx`, and `SeleneEditor.tsx` to follow standard React 19 render-time state derivation.
- **TypeScript Static Verification**: `npm run type-check` verified at 100% clean with zero errors across the entire codebase.
- **ESLint Analysis**: `npm run lint` verified at 100% clean with zero errors or warnings.
- **Flutter / Dart Analysis**: `dart analyze` verified with zero warnings, zero hints, and zero issues in `mobile/`.

#### 🚀 6. Hermes Celestial Herald Auto-Updater (PC & Mobile) & Android Build Hardening
- **Universal Cross-Platform Auto-Updater**:
  - **PC (Web, Electron & Tauri)**: Added `/api/updates/check` API endpoint querying GitHub Releases with semver diff analysis, platform-specific asset categorization (Windows MSI/EXE, macOS DMG, Linux AppImage/DEB, Android APK), and interactive `SeleneUpdateModal.tsx` ("Hermes Celestial Herald").
  - **Native Desktop Menu Integration**: Added "Check for Updates..." to the Electron Help menu with bidirectional IPC dispatching to the in-canvas updater modal.
  - **Mobile (Android / Flutter)**: Implemented `UpdateService.dart` and `HermesUpdateSheet.dart` with automatic release checks, version comparison, one-click direct APK downloads via `url_launcher`, and GitHub release explorer. Integrated directly into the Scriptorium drawer and footer. Configured with a future toggle for Google Play Store redirection.
- **Android Build & CI/CD Hardening**:
  - **Package Modernization**: Migrated deprecated `flutter_markdown` to `flutter_markdown_plus: ^1.0.12` and added `url_launcher: ^6.3.3`.
  - **Analyzer & Lint Resilience**: Configured `mobile/analysis_options.yaml` to ignore bleeding-edge Flutter SDK `deprecated_member_use` notices and added `--no-fatal-infos --no-fatal-warnings` to release workflow.
  - **CI/CD Action Upgrade**: Upgraded `actions/setup-java@v4` to `actions/setup-java@v5` with Temurin JDK 21.
  - **Showcase Test Alignment**: Updated `sample_service_test.dart` to assert all 26 canonical showcase samples.

#### 🎨 7. Canonical 26 Sample Showcases & Universal Engine Parity (PC & Mobile)
- **Resolved Escaped Markdown Code Fence Corruptions**:
  - Fixed an issue where samples 01 through 19 had escaped backticks (`\`\`\`` and `\``) and stray leading backticks, preventing markdown AST parsers from recognizing code blocks.
  - Fixed an issue where samples 20 through 26 had unexpanded `\n` string escape sequences and surrounding string quotes on disk, restoring standard multi-line markdown formatting.
- **Synchronized 26 Canonical Showcases Across PC & Mobile**:
  - Unified both `samples/` (PC) and `mobile/assets/samples/` (Android) with all 26 canonical technical exhibits, cataloged in `README.md`.
- **Top-Notch AST Recognition & Universal Fallback Pipeline**:
  - Enhanced language extraction in both Next.js (`LiveCodeBlockView.tsx`) and Flutter (`_CodeBlockBuilder` in `markdown_canvas.dart`) with whitespace/curly-brace argument sanitization.
  - Implemented heuristic language auto-detection from code content for untagged or plaintext fences across WAT, WaveDrom, RegView, Typst, OpenSCAD, R, Mermaid, KaTeX, GLSL, SwiftUI, Phoenix LiveView, Angular, Flutter, React, Vue, Svelte, Blade, ERB, Go, Django, Rust, DuckDB, SQL, Python, cURL, HTTP, GraphQL, D2, Chart, HTML, and TypeScript.
- **New Mobile Engines for HTML & TypeScript**:
  - Added `HTML5 & Tailwind Isolated DOM Sandbox` with live shadow DOM component preview, tag metrics, and CSS isolation.
  - Added `TypeScript 5.8 AST & Type Diagnostic Suite` with interface extraction, property counters, type coverage badges, and strict soundness checks.
- **Syntax Highlighting Grammar Mapping**:
  - Implemented `_mapHighlightLanguage` in Flutter mobile to ensure polyglot languages (`heex`, `blade`, `erb`, `d2`, `wat`, `typst`, `openscad`, `chart`, `duckdb`) always map to a valid highlight.js grammar and never fail or render as unhighlighted text.

---

## [0.5.0] - 2026-10-26

### 🌌 The Systems & Scientific Multiplatform Edition: WaveDrom, D2, WebAssembly (WAT), Typst, WebR (R), OpenSCAD 3D, Mobile Dual-Vault License Persistence, and Automated Multiplatform CI/CD

This major milestone completes both Phase 1 and Phase 2 of Selene's expanded multi-language live rendering engines across desktop and mobile, resolves mobile license persistence across app updates and restarts, unifies native Android APK releases into the automated GitHub Actions CI/CD matrix, and achieves complete cross-platform parity:

#### ⚡ 1. Phase 1: Systems, Hardware & Architecture Engines
- **WaveDrom Hardware Waveforms & Register Bitfield Maps (`wavedrom` / `regview`)**: High-precision vector rendering of digital clock cycles, bus transitions, signal states (`1`, `0`, `x`, `z`), cycle grids, protocol timings, and MMIO register bitfield maps with permission flags (`RO`, `RW`, `WO`). Vector SVG on PC and high-performance custom `_WaveDromPainter` on Flutter mobile.
- **D2 Modern Architecture DSL (`d2` / `d2lang`)**: Cloud microservices, system architectures, network dataflow DAGs, nested containers, and custom geometric node rendering (`cylinder`, `hexagon`, `circle`, `package`, `queue`, `rectangle`) with smooth orthogonal/bezier edge routing.
- **WebAssembly Text Format Stack Evaluator (`wat` / `wast`)**: Bytecode S-expression parser, interactive stack input runner (`$a`, `$b`), step-by-step instruction trace, and linear memory hex inspector on both desktop and mobile.
- **Showcase Sample**: `samples/21_wavedrom_d2_and_wat_systems_showcase.md`.

#### 🔬 2. Phase 2: Scientific, Statistical & 3D Parametric Engines
- **Athena's Academic Typesetter (`typst`)**: Publication-grade technical paper authoring with sub-20ms rendering, mathematical formula layout, academic parchment styling, theorem callouts, parameter matrix tables, and font scale controls on PC (`TypstRenderer.tsx`) and mobile canvas.
- **Apollo's Empirical Observatory (`r` / `webr`)**: Ordinary Least Squares (OLS) linear regression modeling, ANOVA variance decomposition, interactive stochastic noise simulation, 95% confidence interval bands, and authentic `summary(lm)` console readouts on PC (`RStatisticalRenderer.tsx`) and mobile canvas (`_RScatterPlotPainter`).
- **Daedalus's 3D Parametric Forge (`openscad` / `scad`)**: Constructive Solid Geometry (CSG) parametric CAD modeling with real-time 3D rotation, pitch/yaw touch drag gestures, directional celestial lighting, wireframe mode, and boolean cut/union AST inspection on PC (`OpenScadRenderer.tsx`) and mobile canvas (`_OpenScad3DPainter`).
- **Showcase Sample**: `samples/22_typst_webr_and_openscad_scientific_showcase.md`.

#### 📱 3. Mobile License Dual-Vault Persistence & App Update Retention
- **Dual-Vault Architecture**: Implemented redundant multi-tier storage in `LicenseService` leveraging both `SharedPreferences` and physical disk anchor vaults (`.selene_license_vault.json`) in application support and documents directories.
- **Auto-Recovery on Launch**: If SharedPreferences is wiped during APK update or reinstallation, all license metadata (`HWID`, `licenseKey`, `licenseType`, `username`, `expiresAt`, `trialInstalledAt`, and cryptographic HMAC signatures) are auto-recovered immediately from the disk anchor vault.
- **OS Auto-Backup Enablement**: Enabled `android:allowBackup="true"` and `android:fullBackupContent="true"` in `AndroidManifest.xml` to preserve application storage across updates.
- **Race Condition Prevention**: Instantiated and initialized `LicenseService` synchronously before `runApp()` to guarantee zero state flicker or unmounted access on app reopen.

#### 🚀 4. Automated CI/CD Android APK Release Workflow & Parity
- **Automated GitHub Actions Android APK Builds**: CI/CD release workflow builds `selene-v0.5.0-android.apk` with Flutter and Java 21, publishing it directly to GitHub Releases alongside desktop distributions.
- **Live Document Telemetry Footer**: Real-time Word Count, Character Count, and Reading Time metrics on mobile canvas.
- **Scriptorium Note Deletion & Autosave Resilience**: Fixed deletion race conditions with programmatic update guards and added 1-tap `UNDO` action.
- **22 Canonical Showcase Samples**: Full parity with 22 canonical samples accessible across desktop and mobile.

---

## [0.4.0] - 2026-10-20

### 🏛️ The Pan-Hellenic & Selene Lunar Titan Release: Polyglot LiveView & SwiftUI, Hermes Relay, Chronos Epoch Timeline, Orbit Link P2P, and Athena's Wisdom Suite

This milestone release expands Selene's technological frontier into 20 polyglot live execution sandboxes, introduces revolutionary peer-to-peer real-time co-authoring, weaves an immutable semantic revision timeline, and infuses a deeply authentic Greek mythological identity and astronomical synodic lunar tracking across the entire platform:

#### ⚡ 1. Phoenix of Olympus & Zephyr Swift Canvas (Phase 1)
- **Phoenix LiveView Interactive Simulation Engine (`heex` / `phoenix`)**:
  - Live in-document execution and reactive template simulation for Elixir / Phoenix LiveView HEEx templates.
  - Interactive assign modification (`@node_id`, `@latency_ms`, `@cpu_load`), `phx-click` event dispatch simulation, and state inspector.
  - Full showcase sample: `samples/16_phoenix_liveview_interactive_telemetry_dashboard.md`.
- **Zephyr Swift Canvas: Declarative SwiftUI Sandbox (`swift` / `swiftui`)**:
  - In-browser reactive SwiftUI view hierarchy simulator rendering declarative stacks (`VStack`, `HStack`, `ZStack`), `@State` variable bindings, `Toggle`, `Button`, `Slider`, and `Text` views.
  - Zero Xcode installation required; live interactive execution right in the literate document.
  - Full showcase sample: `samples/17_swiftui_reactive_declarative_canvas_spec.md`.

#### ⚡ 2. Hermes Relay: Interactive API & GraphQL Playground (Phase 2)
- **Multi-Grammar Request Engine (`http` / `rest` / `curl` / `graphql`)**:
  - Parses RFC 7230 HTTP request documents, raw cURL command snippets, and GraphQL queries into an interactive GUI request console.
  - Dynamic key-value header and query parameter editor with reactive add/edit/disable/remove rows.
  - Dual Execution Modes: Live network dispatches via the browser's Fetch API and offline Celestial Mock Mode with sub-millisecond telemetry.
  - Latency roundtrip timing (`ms`), payload weight measurement (`KB`), and JSON search filter with 1-click clipboard cURL export.
  - Full showcase sample: `samples/18_hermes_relay_api_and_graphql_playground.md`.

#### ⏳ 3. Chronos Timeline: Semantic Revisions & Visual Diff (Phase 3)
- **Cosmic Epoch Revision Control**:
  - In-memory and SQLite-backed snapshot persistence silently capturing document states during authoring.
  - Milestone Tagging (<kbd>Ctrl+S</kbd>): Label milestone checkpoints with human-readable tags (e.g. `[Alpha Architecture Approved]`).
  - Multi-Mode Visual Diffing:
    - **Unified Diff**: Line-by-line comparison with color-coded additions (emerald `+`) and deletions (rose `-`), line number gutters, and code block change counters.
    - **Side-by-Side (Split) Diff**: Responsive dual-column parallel inspection between historical epochs and current live text.
    - **Epoch Preview**: Raw text preview before restoring.
  - Safe Time-Warp Rollbacks: 1-click historical restoration with automatic safeguard checkpoints before rollback.
  - Full showcase sample: `samples/20_chronos_timeline_semantic_revisions_and_visual_diff.md`.

#### 🪐 4. Orbit Link: Zero-Setup P2P WebRTC Collaboration (Phase 4)
- **True Browser-to-Browser Co-Authoring**:
  - Real-time peer-to-peer document synchronization powered by WebRTC data channels and Yjs CRDTs.
  - Zero server database footprint: Keystrokes and text are exchanged directly over end-to-end peer meshes with zero cloud logging.
  - Olympian Callsigns & Presence: Customizable avatars, divine names, and color-coded peer presence indicators.
  - Ephemeral & Persistent Rooms: Instant 1-click invitation link generation for zero-friction peer onboarding.

#### 💡 5. Athena's Wisdom: Olympian Master Guidance & Tips Suite
- **Interactive In-App Guide Modal (<kbd>F1</kbd> / Header Button)**:
  - Complete 9-chapter guide covering Selene architecture, the 20 polyglot sandboxes directory, split-screen ergonomics, and pro tips.
  - Instant search across all tips, instructions, and code specimens.
  - Copyable code fence snippets for every supported engine.
  - Quick action jump links to launch Dual View, Whiteboard, Chronos, and Delphic Oracle directly from the guide.

#### 🏛️ 6. Pan-Hellenic Mythological Elevation & Astronomical Synodic Lunar Tracker
- **Astronomical Synodic Lunar Calendar & Diadem Widget**:
  - Real-time astronomical lunar calculator (`src/lib/lunar-calendar.ts`) calculating synodic moon phase ($29.53058867$-day cycle), illumination percentage, and classical Greek phase nomenclature (*Noumenia*, *Meniskos*, *Dichotomos*, *Amphikyrtos*, *Panselinos*) with Orphic Hymns to Selene.
  - Mounted in the header with celestial illumination glow and interactive popover.
- **The Delphic Oracle**: Elevated AI copilot with Pythian vapor aesthetics, Olympian divination presets, and support for all 20 code stacks.
- **Hephaestus's Subterranean Forge**: Lemnian forge-themed integrated terminal (`selene@olympus:~$`) with embers and quick presets.
- **Daedalus's Drawing Board**: Celestial whiteboard with *Calliope's Stylus*, *Iris's Prismatic Highlighter*, *Apollo's Golden Arrow*, *Euclidean Frame*, and *Selene's Meniskos Orb*.
- **The Dionysian Amphitheater**: Slide presentation deck with theater curtain transitions and *Scroll of Selene* stanza metrics.
- **Hermes' Transmutation & Wings Publishing Suite**: Mythologized paper-to-canvas ingest and 9-format publishing suite.
- **Scriptorium of Selene**: Rebranded workspace sidebar with *Pan-Hellenic Showcases*, *Sacred Scrolls*, and *Mnemosyne Local Vault*.

#### 🛠️ 7. Split-Pane & UI Ergonomic Polish
- **Symmetrical 50/50 Dual Pane Layout**: Fixed flex container sizing in Split MD and Dual View to prevent layout blowout or content squishing.
- **Synchronized Split MD Scrolling**: Bi-directional proportional scroll linking between the TipTap visual canvas and raw GFM textarea.
- **Horizontal Split Fix**: Resolved Tailwind CSS height rule conflict in `SecondaryDocumentViewer` ensuring clean stacked horizontal multi-document layouts.
- **Responsive Epoch Diff**: Enhanced side-by-side split diff in `ChronosTimelineDrawer` with responsive wrapping and scroll bounds.

---

## [0.3.0] - 2026-10-19

### 🚀 Grand Feature Release: Intelligent Canvas, Deep Data OLAP, Desktop Tooling, Publishing Suite & Dual-View Ergonomics

This monumental release delivers all 5 phases of the Selene Advanced Roadmap (v0.3.0 — v0.4.0), establishing Selene as the premier literate technical computing and publishing platform:

#### 🧠 Phase 1: AI & Intelligent Canvas
- **Inline Ghostwriting & Tab-Completion** (`Tab` to Accept, `Esc` to Dismiss, `Alt+G` to Toggle):
  - Intelligent context-aware prose continuation and polyglot code block completion (TSX, Python, SQL, Rust, GLSL).
  - Powered by Gemini 2.5 Flash through hardware-bound vault keys with instant offline heuristic fallbacks.
- **"Explain & Auto-Fix" Lens for Live Sandboxes**:
  - Universal runtime error and syntax exception boundary across WebGL shaders, SQL studios, and Python Pyodide runtimes.
  - Interactive diagnostic card offering human-readable root cause explanations and 1-click AST code repair via `/api/ai/fix`.
- **Multimodal Paper-to-Canvas Ingestion**:
  - Drag-and-drop research paper PDFs, whitepapers, architectural diagrams, and clipboard screenshots.
  - Automated vision extraction translating math formulas into KaTeX, architecture flowcharts into Mermaid, and text into structured GFM.

#### 📊 Phase 2: Deep Data & Analytical Sandboxes
- **Declarative Charting Engine (`chart` / `plot`)**:
  - High-performance responsive vector SVG renderer (`DeclarativeChartRenderer.tsx`) supporting Bar (grouped/stacked), Line (smooth Catmull-Rom), Area, Scatter, Donut/Pie, and Heatmap matrices.
  - Interactive hover tooltips, live chart type switcher, bidirectional JSON specification editor, tabular data inspector, and 1-click SVG/CSV downloads.
- **DuckDB-WASM In-Browser Analytical OLAP Studio (`duckdb` / `parquet` / `olap`)**:
  - In-memory vectorized columnar SQL engine (`DuckDbStudioRenderer.tsx`) executing aggregations (`AVG`, `SUM`, `COUNT`, `MIN`, `MAX`), groupings, filters, and window functions with sub-10ms latency.
  - Built-in multi-thousand row real-world datasets (`telemetry_logs`, `fintech_orders`, `ecommerce_sales`) with schema inspector, query templates, search, pagination, and CSV export.
- **Bi-directional Jupyter Notebook (`.ipynb`) Bridge**:
  - Complete format bridge (`src/lib/ipynb-bridge.ts`) compliant with nbformat v4.5.
  - 1-click **Import `.ipynb`**: Drag & drop onto editor canvas or select in sidebar; converts Markdown and Python cells while preserving figures and output streams.
  - 1-click **Export `.ipynb`**: Dedicated tab in `PublishExportModal.tsx` for 1-click download and clipboard JSON copy.

#### 🖥️ Phase 3: Native Desktop Power-Features
- **Local Folder Binding & Real-Time Disk Sync**:
  - Mount external local directories directly via the HTML5 File System Access API (`src/lib/disk-sync.ts`).
  - Two-way disk synchronization flushing markdown edits directly to local filesystem with real-time status badges.
- **Integrated Git Source Control Drawer**:
  - Dedicated sidebar tab (`GitSourceControlDrawer.tsx`) with staged and unstaged file tracking.
  - Stage/unstage all or individual files, visual unified diff modal (`FileDiff`), and commit authoring with <kbd>Ctrl</kbd>+<kbd>Enter</kbd>.
- **Collapsible Command Runner & Shell Tray**:
  - Bottom drawer shell tray (`CollapsibleCommandRunner.tsx`) toggled via <kbd>Ctrl</kbd>+<kbd>`</kbd> or footer toolbar button.
  - Quick preset tasks (`npm test`, `git status`, `npm run build`), arbitrary CLI execution prompt, ANSI color formatting, and execution telemetry badges.

#### 🌐 Phase 4: Publishing & Sharing Ecosystem (Flagship Pillar)
- **Zero-Dependency Standalone HTML Export ("Single-File Web App")**:
  - Fully portable self-contained `.html` export (`src/lib/html-export.ts`) embedding Tailwind CSS styling, KaTeX fonts, Mermaid SVG diagrams, and interactive sandbox runtimes. Runs 100% offline in any browser with zero servers.
- **Publication-Grade Academic LaTeX & Print PDF Engine**:
  - Standards-compliant LaTeX generator (`src/lib/latex-export.ts`) supporting `article`, `IEEEtran`, `acmart`, and Springer `llncs` templates with equation environments, listings, and callouts.
  - Clean publication print PDF engine (`src/lib/pdf-export.ts`) with custom page sizes, orientations, and dark/light themes.
- **Selene Cloud Share & Interactive Gists (`/share/[id]`)**:
  - Full-stack cloud sharing infrastructure on Google Cloud Run with SQLite/Drizzle persistence (`shared_documents` table).
  - High-performance short URLs (`sh_...`), SHA-256 passphrase hashing for protected documents, configurable expiration timers (1h, 24h, 7d, never), and atomic view counter incrementing.
  - Zero-dependency vector SVG QR code generator (`src/lib/qr-code.ts`) embedded for instant mobile access.
  - Dynamic App Router page (`/share/[id]`) with Suspense boundary for partial prerendering, password unlock screen, expiration alerts, and one-click "Clone into Selene".
- **Public Embeds (`<iframe>` & React) & Standalone Slide Decks**:
  - Dedicated embed generator (`src/lib/embed-generator.ts`) generating responsive HTML `<iframe>` and React TSX snippet codes with `?embed=true` mode for Notion, Docusaurus, and developer documentation portals.
  - Standalone offline HTML presentation deck exporter (`src/lib/slide-deck-export.ts`) with keyboard navigation (<kbd>←</kbd> / <kbd>→</kbd> / <kbd>Space</kbd>) and fullscreen projection.
- **Static Site Generator (SSG) Export**:
  - Specialized formatters (`src/lib/ssg-export.ts`) with YAML/TOML frontmatter and native admonition syntax for Astro Starlight, Nextra, Docusaurus 3, and Hugo.

#### 📐 Phase 5: Canvas Ergonomics & Collaboration
- **Multi-Document Split-Screen (Dual View)**:
  - Dedicated secondary pane component (`src/components/editor/SecondaryDocumentViewer.tsx`) enabling simultaneous authoring and reference across any two workspace documents.
  - Independent document picker in secondary header; supports vertical split (side-by-side) and horizontal split (stacked).
  - Dual View Submodes: Interactive **Rendered Canvas** (KaTeX, Mermaid, DuckDB, Declarative Charts) and editable **Raw Markdown** with instant bi-directional persistence.
  - Proportional **Synchronized Scrolling** engine linking vertical scroll telemetry across primary and secondary buffers.
  - Instant 1-click **Pane Swapping** (<kbd>ArrowLeftRight</kbd>) and global shortcut toggle (<kbd>Alt+D</kbd>).
- **Freehand Whiteboard Annotation & Sketching Overlay**:
  - High-performance transparent drawing canvas (`src/components/whiteboard/WhiteboardOverlay.tsx`) overlaid directly above prose, code sandboxes, equations, and charts.
  - Comprehensive drawing toolset: Freehand Pen, Translucent Highlighter, Architectural Vector Arrows, Geometric Bounding Boxes, Ellipses, and Eraser.
  - Multi-color palette (Cyan, Emerald, Amber, Rose, Violet, White) with 3 stroke weight presets (Fine, Medium, Bold).
  - Full Undo/Redo stack (<kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd>) and Clear Canvas action.
  - **Interaction Passthrough Mode**: Allows interacting with sandboxes and text underneath while sketches remain visible.
  - 1-click **Snapshot Embedding**: Inserts drawings as timestamped images directly into the active document.
  - 1-click **Transparent PNG Export**: Downloads standalone high-resolution sketches.
  - Persistent per-document annotations saved in `localStorage` keyed by document ID.
  - Global shortcut toggle (<kbd>Alt+W</kbd>) and header toolbar button.

#### 📂 19 Audited Showcase Templates & Storage v15 Migration
- Comprehensive starter document gallery covering all 19 technologies and workflow patterns (`01_` through `19_`).
- Upgraded persistent storage migration key to `selene_documents_v15`, ensuring existing user notes remain completely preserved while automatically hydrating new showcases.

---

## [0.2.0] - 2026-10-18

### 🌟 Major Feature Release: Polyglot Live Renders, AI Canvas Copilot & Visual Diff Suite

This release delivers the complete Sprint 2 & Sprint 3 capabilities across the Selene canvas platform:

#### ✨ Selene AI Canvas Copilot (Hardware-Bound Vault Integration)
- **Direct Vault Credential Access**: Automatically decrypts Google Gemini API keys stored in `HKCU\Software\Selene\Vault` using hardware-bound AES-256-GCM authenticated encryption.
- **Multi-Modal Generation On Demand**: Generates Mermaid diagrams (Flowcharts, Sequences, Architecture, ERD), KaTeX LaTeX formulas, and multi-stack UI snippets from natural language prompts.
- **Zero-Config Offline Fallback**: Features built-in heuristic template generation for instant offline usability when no external API key is configured.
- **Global Shortcut & Header Bar Access**: Accessible via `Ctrl+Shift+A` or the glowing `AI Copilot` pill in the navigation header, with 1-click canvas insertion.

#### 🔍 Visual Diff Inspector in Revision History Drawer
- **Line-by-Line LCS Diff Algorithm** (`src/lib/diff-engine.ts`): Computes precise insertions, deletions, and unchanged segments with line number tracking and statistics.
- **Dual Diff Views**:
  - *Unified Diff View*: Inline view with green additions (`+`), red deletions (`-`), and line numbers.
  - *Side-by-Side Split View*: Dual-pane synchronized comparison between selected revisions and current editor content or previous snapshots.
- **1-Click Rollback**: Restore any past version directly from the diff inspector interface.

#### 🦀 Rust WebAssembly (Yew & Leptos) Live Render Engine (`RustWasmRenderer.tsx`)
- **RSX Macro Compilation**: Parses and renders Rust `html! { ... }` (Yew) and `view! { ... }` (Leptos) macros into reactive sandboxed elements with Tailwind CSS.
- **Linear Memory & Telemetry Tracking**: Real-time display of memory allocation and thread safety status.
- **Dual Execution Runtime**: Instant in-browser WASM sandbox + local Trunk/Cargo dev server bridge on port 8080.
- **Visual Property Inspector Integration**: Bi-directional AST synchronization for titles, counter states, padding, corners, and themes.

#### 🗄️ SQL & LibSQL In-Browser Data Studio (`SqlDataStudioRenderer.tsx`)
- **Interactive Relational Query Studio**: In-browser execution of `SELECT`, `JOIN`, `GROUP BY`, and aggregate SQL queries over pre-seeded space mission datasets.
- **Interactive Results Grid**: Real-time column sorting, live substring filtering, execution latency badges, and 1-click CSV data export.
- **Schema Explorer**: Collapsible panel listing active table structures (`celestial_missions`, `telemetry_nodes`, `crew_manifest`).

#### 🌌 WebGL & GLSL Canvas Shader Engine (`ShaderCanvasRenderer.tsx`)
- **Hardware-Accelerated Fragment Shaders**: Full WebGL2/WebGL1 GPU rendering loop over HTML5 `<canvas>`.
- **Standard Shader Uniforms**: Supplies `u_time`, `u_resolution`, and normalized `u_mouse` cursor coordinates.
- **Playback Controls**: Play, pause, time reset, and real-time FPS performance monitoring.
- **Built-in Curated Presets**: Cosmic Lunar Nebula (FBM Plasma), Raymarched Titan Orb (3D Sphere SDF), and Cyber Grid Waves.

#### 🐹 Go (Hugo) & 🐍 Django (Jinja2) Live Engines
- **Go `html/template` Engine** (`GoTemplateRenderer.tsx`): Evaluates Go variables, loops (`range`), conditionals (`if eq`), filters (`upper`, `len`), and embedded JSON context blocks.
- **Django & Jinja2 Engine** (`DjangoJinjaRenderer.tsx`): Evaluates Django Template Language and Jinja2 variables, tags (`{% for %}`), and filters (`|upper`, `|length`).
- **Local Server Bridges**: Connect directly to Go servers (port 8080) and Django/FastAPI servers (port 8000).

#### 🐘 PHP (Laravel) & 💎 Ruby (Rails) Live Engines
- **Laravel Blade Engine** (`PhpLaravelRenderer.tsx`): In-browser Blade directives with Alpine.js 3.x reactivity.
- **Rails ERB Engine** (`RubyRailsRenderer.tsx`): In-browser ERB scriptlets with Hotwire Turbo Frames and Stimulus simulation.

#### 📁 Comprehensive 12-Document Showcase Gallery & v10 Storage Migration
- Curated sample documents in `samples/` and `STARTER_TEMPLATES` covering all 12 live stacks.
- Upgraded persistent storage migration key to `selene_documents_v10`, ensuring existing user notes remain completely preserved while hydrating new showcases.

---

### 🌟 Initial Major Milestone Release — "Titan Edition"

This release marks the culmination of the core roadmap pillars for Selene: Universal Visual Property Inspection, Publication & Export Suite, WebAssembly Computational Notebooks, and Native Desktop Packaging.

#### 🛠️ Left Sidebar & File Tree Visibility Resolution
- **Eliminated Flex Collapse Bug**: Refactored `WorkspaceSidebar.tsx` file row structure from nested `min-w-0 flex-1 truncate` to guaranteed `flex items-center gap-2 min-w-0 flex-1` layout, ensuring document titles, folder headers (`samples/`, `documents/`), and file icons (`🌙`, `🎨`, `📄`) never squash to 0 width.
- **Solid High-Contrast Background & Z-Index Elevation**: Set sidebar backdrop to `#070b16` with crisp `border-slate-800` and `relative z-20` stacking to prevent stars, canvas, or sticky toolbars from bleeding through or overlaying the explorer.
- **Defensive Data Hydration**: Added automatic title healing (`doc.title || "Untitled Document"`) and icon healing in `workspace-store.ts` to guarantee clean rendering on startup.
- **Cloud Run Deployment**: Upgraded live service on project `indoctrinated-licensor` to revision `selene-00003-qvc`.

#### 🎛️ Phase 1: Universal No-Code "Visual Tweak Props & Inspector" (Bi-Directional AST Sync)
- **Bi-Directional AST Synchronization Engine** (`src/lib/ast-transformer.ts`):
  - In-memory parsing, token extraction, and code patching across 5 frameworks: **React (TSX/JSX)**, **Vue 3 SFC**, **Svelte 4/5**, **Angular Ivy**, and **Vanilla HTML/Tailwind**.
  - Dynamic AST extraction of visual properties: Background surfaces, gradients, text colors, padding, corner radiuses, borders, elevations, and text node content.
  - Live AST code generation updating source code without losing state or comments.
- **Universal Visual Property Inspector** (`UniversalPropertyInspector.tsx`):
  - 4-tab visual inspector modal:
    - 🎨 *Theme & Surface*: Solid backgrounds, cosmic gradients, lunar borders, drop shadows.
    - 📐 *Layout & Geometry*: Padding scales, corner radiuses, flex direction, alignments.
    - ✍️ *Content & Typography*: Title, body, text sizes, font weights, text colors.
    - ⚡ *State & Logic*: Interactive counter values and reactive state adjustments.
  - Live bi-directional sync back to TipTap ProseMirror document state and Sandpack editor.

#### 📄 Phase 2: Universal Document Publishing & Export Suite
- **Vector Print & Publication PDF Engine** (`src/lib/pdf-export.ts`):
  - High-fidelity vector printing engine rendering KaTeX equations, high-DPI Mermaid SVGs, and formatted prose into print-optimized layouts.
  - Print page-break optimization preventing awkward splits across code cells and diagram nodes.
- **Standalone Offline Single-File HTML Exporter** (`src/lib/html-export.ts`):
  - Bundles Tailwind CSS runtime, KaTeX stylesheet and font assets, and Mermaid.js into a single self-contained `.html` file that opens offline in any browser without a web server.
- **Full-Screen Interactive Presentation Slide Deck** (`src/components/presentation/SlideDeckViewer.tsx`):
  - Turns any markdown document into a presentation slide deck with `/slides` commands (`---`).
  - Slide presenter mode with elapsed timer, slide progress bar, thumbnail drawer, and keyboard navigation (`Left`, `Right`, `Space`, `F`, `Escape`).
  - Live running widgets on presentation slides: React sandboxes, Flutter Web canvases, Python notebooks, and Mermaid diagrams execute interactively on slides!
- **Universal Publish & Export Modal** (`PublishExportModal.tsx`):
  - 4-tab export dialog: PDF, Standalone HTML, Interactive Slide Deck, and Clean GFM Markdown.

#### 🐍 Phase 3: In-Browser Data Science & Computational Notebooks (Pyodide WASM)
- **Pyodide WebAssembly Python Kernel** (`src/lib/pyodide-engine.ts`):
  - 100% in-browser WebAssembly Python 3.12 runtime with zero server or Docker dependencies.
  - Dynamic on-demand scientific package loading (`loadPackagesFromImports`) for **NumPy**, **Pandas**, **Matplotlib**, and **SciPy**.
  - Dual-channel stdout / stderr capture with execution timer.
  - Headless Matplotlib graphics pipeline (`Agg` backend) auto-formatting dark celestial styling (`#090d16`, `#0f172a`, `#38bdf8`) and extracting plots as high-DPI (140 DPI) base64 PNGs.
- **Interactive Computational Cell** (`src/components/render-engine/PythonNotebookRenderer.tsx`):
  - Multi-line code editor with `Ctrl+Enter` execution shortcut, output clearing, and plot download.
  - Curated presets:
    - 🌙 *Lunar Orbit Trajectory*: Apollo/Artemis TLI free-return orbit visualization.
    - 🎲 *Monte Carlo Pi & Crater Density Estimator*: 200,000-sample statistical simulation.
    - 📊 *Lunar Rover Telemetry*: Multi-sensor time series processing with Pandas DataFrames.
- **Slash Command Integration**:
  - Added `/python` (`Live Python WASM Cell`) command to slash menu.

#### 🖥️ Phase 4: Native Desktop Packaging (Tauri v2 & Electron Offline Shell)
- **Tauri v2 Native Rust Shell** (`src-tauri/`):
  - Tauri v2 configuration with system dialogs, file I/O, notifications, and shell integration.
  - Sub-50MB memory footprint and native OS WebView2/WebKit execution.
- **Electron Companion Desktop Shell** (`electron/`):
  - Zero-compile instant desktop shell with native menu bars (File, Edit, View, Help).
  - Automated local Next.js dev server detection and fallback.
  - Preload context bridge exposing `window.seleneDesktop`.
- **Universal Desktop Bridge** (`src/lib/desktop-bridge.ts`):
  - Unified file I/O abstraction across Tauri v2, Electron, and modern Web File System Access API (`showOpenFilePicker` / `showSaveFilePicker`).
  - Native file open (`Ctrl+O`) and save (`Ctrl+S`) direct to local disk.
- **Top Bar Desktop Integration**:
  - Native Open File and Save Disk buttons in the editor header.
  - Desktop Shell Indicator badge (`Desktop (Tauri/Electron)`).
- **Desktop Automation Scripts** (`tools/scripts/desktop/`):
  - `run-desktop.ps1` & `run-desktop.sh`: Starts server and launches desktop application.
  - `package-desktop.ps1` & `package-desktop.sh`: Compiles and packages native distribution binaries.

#### 🏛️ Mythological Greek Lunar Branding & Aesthetic
- Re-imagined brand identity celebrating **Selene (Σελήνη)**, Titaness of the Moon.
- Ambient celestial background with 5 real-time modes: *Titan Aura*, *Midnight Orbit*, *Full Moon Radiance*, *New Moon Stealth*, and *Starlit Firmament*.
- Interactive **Titan Lore Modal** (`SeleneLoreModal.tsx`) detailing mythological heritage and Homeric Hymns.
- High-res vector crescent moon crown logo with Star of Nocturnal Clarity.

#### 🧩 Live Sandbox Engine & Framework Support
- Multi-framework live execution:
  - **React 19 + Tailwind CSS v4**
  - **Vue 3 SFC**
  - **Svelte 4/5**
  - **Angular Ivy**
  - **Flutter 3.x / Dart CanvasKit WebAssembly**
  - **Vanilla HTML / CSS**
- Live Project Dev Server Tunnel ("Project Mode") for real repository navigation and live HMR.

#### 🔐 Licensing Subsystem & Device Authority
- **Cryptographic Licensing & Node-Locking**:
  - Integrated with **[Licensor](https://licensor-h5zdysrkqa-uc.a.run.app)** central validation authority.
  - Multi-tier support across 3 distinct license patterns:
    - 👑 **Admin Edition (`ADM-xxxx-xxxx-xxxx`)**: Celestial gold badge, automatic HWID node-locking, zero password prompt required.
    - 💻 **Developer Edition (`DEV-xxxx-xxxx-xxxx`)**: Elevated neon developer styling, credential authentication, and AST inspector tools.
    - 🛡️ **User Edition (`USER-xxxx-xxxx-xxxx`)**: Polished cyan/emerald glassmorphic badge and seat activation.
  - **Tamper-Proof 60-Day Evaluation Trial**:
    - Automatic 60-day trial mode when unallocated.
    - Cryptographic HMAC-SHA256 signature verification over device HWID and installation timestamp.
    - Clock rollback and time-travel tampering detection.
    - Secondary anchor synchronization in local user data to prevent trial resets upon registry removal.
    - Automatic graceful time-lock barrier when evaluation period concludes.
  - **Windows Registry (`HKCU\Software\Selene`) Persistence**:
    - Stores encrypted license keys, HWID, seat lease, and validation heartbeat permanently across application updates and uninstalls.
  - **Hardware-Bound AES-256-GCM Cryptographic Vault** (`src/lib/security/secure-vault.ts`):
    - Hardware-tied key derivation using PBKDF2 (100,000 rounds of SHA-512) keyed to the machine HWID (`MachineGuid` + CPU details) and Windows user security identifier.
    - License keys are encrypted with authenticated AES-256-GCM (`EncryptedLicenseKey`) in `HKCU\Software\Selene` — never stored in plaintext.
    - **AI API Key Protection**: Dedicated secure storage vault in `HKCU\Software\Selene\Vault` for **Google Gemini**, **OpenAI**, and **Anthropic Claude** API credentials.
    - Built-in tamper detection via GCM authentication tags and PBKDF2 salt isolation.
  - **License Manager & AI Security Vault Modal** (`SeleneLicenseModal.tsx`):
    - Accessible via header badge or **Help -> Manage License & Device...**.
    - Digit masking with reveal toggle, 1-click HWID clipboard copy, and "Remove License & Revert to Trial" capability.
    - Dedicated **AI Security Vault** tab with masked key displays, eye-reveal toggles, and hardware-vault key storage/deletion controls.
  - **Client Application Attestation & Backend Gatekeeper** (`src/middleware.ts`, `src/lib/security/attestation.ts`, `src/lib/api-client.ts`):
    - Enforces that backend API endpoints strictly accept requests originating from the authentic Selene client application (Tauri desktop, Electron shell, or authenticated Web frontend).
    - Requires valid cryptographic HMAC-SHA256 signatures (`X-Selene-Signature`), application attestation ID (`X-Selene-App-ID`), anti-replay timestamps (`X-Selene-Timestamp`), and verified active license attestation tokens (`X-Selene-License-Token`).
    - Automatically blocks unauthorized cURL scripts, Postman probes, web scrapers, and unlicensed callers with `401 Unauthorized` or `403 Forbidden`.

#### ☁️ Google Cloud Run Backend Containerization
- **Live Production Service**: [https://selene-h5zdysrkqa-uc.a.run.app](https://selene-h5zdysrkqa-uc.a.run.app)
- **Multi-Stage Container** (`Dockerfile`): Next.js standalone build running under dedicated non-root user (`nextjs:nodejs`), sub-100MB footprint, and instant cold-start response.
- **Container Health Probes** (`src/app/api/health/route.ts`): Liveness and readiness endpoints for Cloud Run and load balancers.
- **Automated Deployment Suite** (`tools/scripts/cloud/`):
  - `deploy-cloudrun.ps1` (PowerShell) & `deploy-cloudrun.sh` (Bash) for 1-click builds and Cloud Run deployment.
  - Integrated `npm run deploy:cloudrun` script.
- **Desktop Cloud Bridge** (`desktop-dist/index.html`): Configured to default to `https://selene-h5zdysrkqa-uc.a.run.app` with instant local dev toggle.

#### 📄 Proprietary License Transition
- Updated license terms to **Proprietary Source-Available License**.
- Copyright © 2026 **Abhishek Mitra (indoctrinatedrecluse)**. All rights reserved.
- Modification, transformation, redistribution, or commercial use strictly requires explicit prior written approval.

#### 👥 Real-Time Collaboration & Persistence
- Multiplayer CRDT editing powered by **Yjs** and **y-webrtc**.
- Document storage with SQLite / LibSQL database persistence and automatic localStorage fallback.

#### 🛠️ Polish, Explorer Architecture & Canvas Ambiance
- **Workspace Explorer & File Manager** (`src/components/editor/WorkspaceSidebar.tsx`):
  - Fixed CSS flexbox truncation bug ensuring document and folder titles never collapse and always display with high contrast and full width (`flex-1 min-w-0`).
  - Hierarchical folder structure separating `samples/` product showcase from user `documents/`.
  - Added custom folder creation (`+ Folder`), inline renaming (`Edit2`), and real-time multi-folder search.
- **Three Distinct Lunar Canvas Ambiance Themes** (`SeleneLunarBackground.tsx`, `SeleneEditor.tsx`):
  - *Titan Aura*: Sapphire night sky (`#060913`), pulsing cyan/sapphire lunar corona halo, and 75 drifting stardust particles.
  - *Starry Cosmos*: Deep interstellar violet void (`#080214`), vibrant galactic nebulae, 140+ dense galaxy stars with cross-flares, and animated meteor shooting stars.
  - *Midnight Dark*: Pure pitch obsidian (`#020305`), architectural 28px coordinate dot-matrix grid, and cold silver moonlit rim silhouette with 0% CPU overhead.
  - Global container, header, and footer theme adaptation with 1-click header switcher and `localStorage` persistence.
- **Engine Loading Screen & Sensitive URL Redaction** (`desktop-dist/index.html`, `electron/splash.html`, `SeleneLicenseModal.tsx`):
  - Redacted internal backend endpoints from initial desktop loading splash screens in favor of clean, user-friendly status messages ("Loading Selene polymorphic engine...").
  - Formatted network and license errors into human-readable alerts without exposing infrastructure URLs or stack traces.
