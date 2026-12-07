# Selene — Roadmap & Release Backlog

Notes only. Nothing in this file is implemented until the work items are checked off.

---

## v0.7.0 — Signing, installer hygiene & fresh-machine portability — ⏳ PENDING

Scope: making a shipped build safe and predictable on a machine that is not the operator's — code
signing, installer behaviour, and what the bundled local engine assumes about the host.

Items 1–3 are **identity/toolchain** work, deferred deliberately so they cannot hold a hotfix hostage:
`0.6.6` installs and upgrades correctly without them, and the only cost is a first-run security
prompt. Items 4–8 came out of the 2026-12-04 architecture review of the bundled engine (how the
desktop sidecar behaves on a PC that has never seen Node, a build toolchain or a VC++ redistributable).

Target: **v0.7.0 (major), not a `0.6.x` patch** — with item 4 flagged as fix-before-release, because it
is a data-loss path rather than a papercut.

**Status 2026-12-05:** items 3–8 are implemented in code and unit-verified where that is possible without
a build; each carries an explicit "needs a packaged build / clean image" step that the next release tag
must clear (`docs/RELEASE-CHECKLIST.md`). Items 1–2 stay blocked on signing credentials.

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

### 3. Duplicate Add/Remove Programs entry after the MSI → NSIS migration — 🛠 fixed in code, needs a build to verify

Observed 2026-12-04 on the operator machine: installing the `0.6.6` NSIS setup over a `0.6.4` **MSI**
install leaves `Apps & Features` listing `Selene` twice — the stale MSI product
(`{F79B4738-5566-4D7B-B95F-2E7EE2B4E39C}`, `DisplayVersion 0.6.4`) plus the NSIS entry (`0.6.6`). Both
point at `C:\Software\Selene`; only the NSIS uninstaller is functional.

- [x] Standardise on one Windows installer format per major line — `src-tauri/tauri.windows.conf.json`
      pins `bundle.targets: ["nsis"]`, so the Windows leg no longer produces an MSI to double up with
- [x] During install, detect a previous MSI product and `msiexec /X{OLD-PRODUCT-CODE} /qn` it before
      laying down files — `src-tauri/nsis/selene-hooks.nsh` (`NSIS_HOOK_PREINSTALL`) walks the
      HKLM / HKLM-WOW64 / HKCU `Uninstall` keys, keeps only MSI-shaped `{GUID}` keys whose `DisplayName`
      starts with `Selen`, and removes them. Compile-checked against the NSIS that `tauri` ships
      (makensis 3.13) and dry-run over this machine's real ARP table: 336 MSI entries scanned, **0 false
      positives** on the live NSIS entry, positive control fires
- [ ] Cover it with a scripted `0.6.4`-MSI → `v0.7.0` round trip asserting a single `Apps & Features` row
      — needs a packaged build; the manual steps are in `docs/RELEASE-CHECKLIST.md` §1

### 4. The documents database is written inside the install tree — 🛠 fixed in code, per-machine run still to confirm

Found by code inspection 2026-12-04 while reviewing how the bundled engine behaves on a fresh PC. Not
yet reproduced end-to-end: no `selene.db` exists on the operator machine, because the file is created
lazily on the first `/api/documents` call, so nothing has been lost **yet**.

`src/db/index.ts` builds the libsql URL as `file:${process.cwd()}/data/selene.db` whenever
`DATABASE_URL` is unset. For the desktop sidecar `process.cwd()` is `<install>\engine` — set twice over,
by `current_dir()` in `spawn_engine` (`src-tauri/src/lib.rs`) and again by Next's own standalone entry
(`server.js:6`, `process.chdir(__dirname)`), so the documents/revisions/shared-docs store lands at
`C:\Software\Selene\engine\data\selene.db`:

- **Silent data loss on upgrade** — an in-place update runs the previous NSIS uninstaller, which clears
  the install tree (observed 2026-12-04 when removing the stale 0.6.4 MSI pruned `C:\Software\Selene`
  before the 0.6.6 reinstall). Documents save in one version and vanish in the next.
- **Broken on read-only installs** — a per-machine install under `C:\Program Files\Selene` cannot create
  that directory; the surrounding `try/catch` only `console.warn`s, so `/api/documents` and `/api/share`
  fail at runtime. The current per-user install is writable (verified), which is exactly why nobody has
  noticed.
- **Inconsistent with everything else** — `SELENE_DATA_DIR` is already passed by the Rust shell and
  already honoured, with a write probe and legacy migration, by `src/lib/storage/selene-paths.ts`
  (licence, vault mirror, workspace cache). Those survive reinstalls and upgrades; the DB does not.
- **Still latent** — `<install>\engine\data` does not exist on the operator machine: the store is created
  lazily on the first authenticated `/api/documents` call, and `/api/documents` answers `401`
  `INVALID_APP_ATTESTATION` to anything outside the app. Nothing has been lost yet, and the bug only
  surfaces when a user first saves a document.

- [x] Resolve `selene.db` through `selene-paths.ts` / `SELENE_DATA_DIR` instead of `process.cwd()` —
      the URL now comes from `src/db/database-path.ts` → `resolveSeleneDataDir()`, which is the same
      resolver that already backs the licence, vault and workspace state. Hosted/container behaviour is
      deliberately untouched (`/tmp/data` when `K_SERVICE`/`VERCEL`/`AWS_LAMBDA_FUNCTION_NAME` is set)
- [x] Migrate an existing `<install>\engine\data\selene.db` into the data dir on first boot, then remove
      the original — `migrateLegacyDatabase()` moves `selene.db` plus its `-wal`/`-shm`/`-journal`
      sidecars (rename, falling back to copy+unlink across volumes) and never overwrites a database that
      already exists in the data dir
- [x] Test: the resolved DB path is outside the install tree and survives a simulated reinstall —
      `npm run verify:paths` (`tools/scripts/verify-desktop-paths.mjs`) bundles the module with esbuild,
      then asserts 6/6: path is `<SELENE_DATA_DIR>/selene.db`, is not inside the install tree, the data
      dir is created on first open, a 0.6.x database + WAL in `<install>\engine\data` is moved and the
      original removed, the database survives wiping the install tree, and `src/db/index.ts` no longer
      mentions `process.cwd()`. Wired into `npm test`
- [x] **v0.6.7**: Set `images: { unoptimized: true }` in `next.config.ts` and routed `TMP`/`TEMP`/`TMPDIR` to `SELENE_DATA_DIR/cache` in `src-tauri/src/lib.rs` so the engine never writes to `$INSTDIR\engine` on read-only installs.
- [ ] Reproduce the read-only failure (per-machine NSIS into `C:\Program Files`) before closing this item
      — now expected to pass rather than fail, but it needs a real per-machine install
      (`docs/RELEASE-CHECKLIST.md` §1 covers the per-user path)

### 5. A first run on Windows can need internet for WebView2 — 🛠 configured, clean-image install still to confirm

`tauri.conf.json` sets no `bundle.windows.webviewInstallMode`, so Tauri's default bootstrapper downloads
the Evergreen runtime when it is missing. Windows 11 ships WebView2; a clean Windows 10 image may not,
and an offline install then has no window at all. Note this is a *shell* requirement only — the engine is
a console sidecar and never touches WebView2.

- [x] Set `bundle.windows.webviewInstallMode` to `embedBootstrapper` (~2 MB, one online fetch) and say
      which in the README — set with `silent: true` in `src-tauri/tauri.conf.json`; the README runtime
      matrix now states the trade-off and points at `offlineInstaller` (+~127 MB) for air-gapped images
- [ ] Confirm an offline install launches and reaches `/api/health` on a WebView2-free Win10 image —
      `docs/RELEASE-CHECKLIST.md` §1 step 1

### 6. The `@libsql` native module assumes `vcruntime140.dll` exists — 🛠 bundled and staged, clean-image load still to confirm

Verified 2026-12-04 against the installed payload. Exactly two native modules ship
(`engine\node_modules\**\*.node`) and both were load-tested with the bundled runtime
(`selene-engine.exe --version` → **v22.23.5**, so no Node install is involved):

| Shipped binary | Dynamic VC++ runtime import | Load test on Windows 11 |
| --- | --- | --- |
| `selene-engine.exe` (Node 22, 87 MB) | **none** — imports only OS DLLs | runs; `--version` OK |
| `@img\sharp-win32-x64\...\*.node` | **none** | `require('sharp')` → function |
| `@libsql\win32-x64-msvc\index.node` | **`VCRUNTIME140.dll`** | loads; `file:` DB round-trip OK |

So the nested `node_modules` tree needs no compiler, no `npm ci` and no VC++ redistributable *on this
machine* — because a redistributable is installed here (`System32\vcruntime140.dll`,
`msvcp140.dll`, plus the SysWOW64 pair). Windows has shipped the UCRT since Win10 but **not** the VC++
runtime, so a pristine image with no redistributable installed would fail to load that one module, and
with it `/api/documents*` and `/api/share*` (`/api/health` keeps reporting `ok`, because it touches no
native code and gated routes 401 in middleware before the handler's imports resolve).

- [x] Ship the redistributable DLLs app-local — `bundle.windows.bundleVCRuntime: true` in
      `src-tauri/tauri.conf.json`
- [x] …and put them where the addon's loader actually looks. Measured 2026-12-05 through the pinned
      bundler source (`tauri-cli-v2.12.3`): those DLLs are added as *resources*, so they land in the
      install root (`$INSTDIR`), while `index.node` is loaded from
      `$INSTDIR\engine\node_modules\@libsql\win32-x64-msvc` by libuv, which calls
      `LoadLibraryExW(<absolute path>, NULL, LOAD_WITH_ALTERED_SEARCH_PATH)`. A MinGW probe reproducing
      those two calls shows the loader searching the loaded module's directory, the system directories
      and the process working directory — **never the application directory** — so the install-root
      copies alone would not have covered a VC++-free host. `NSIS_HOOK_POSTINSTALL` in
      `src-tauri/nsis/selene-hooks.nsh` therefore stages the same files next to the engine (the
      sidecar's working directory) and next to `index.node`. Verified by compiling the hook with
      makensis 3.13 and running it in a silent setup: both directories receive the DLLs,
      `WebView2Loader.dll` is left alone, and a payload without `engine\` copies nothing.
      `NSIS_HOOK_PREUNINSTALL` removes those copies again — they are not part of Tauri's resource list,
      so without it the uninstaller leaves 12 files behind and the install directory survives
      (measured both ways). `npm run verify:nsis` keeps the wiring and the compilation honest
- [x] Rejected the alternative — running `VC_redist.x64.exe` from the setup: ~25 MB instead of ~2 MB,
      a machine-wide mutation, and it needs elevation although the installer defaults to a per-user
      install (`currentUser`), where it fails silently on a locked-down or offline machine — for one
      178 KB DLL that app-local deployment already covers
- [ ] Assert it on a Windows Sandbox / clean Win10 image with no VC++ redistributable installed —
      `docs/RELEASE-CHECKLIST.md` §1 (pre-flight checks `System32\vcruntime140.dll` is absent, then
      requires a document save, which is the first code path that loads libsql)

### 7. Release checklist: fresh-machine smoke test — 🛠 written, to run on the next tag

None of items 4–6 is exercised by the current pipeline, which proves the build compiles and the manifest
composes but never runs the bundled engine on a machine that is not the operator's.

- [x] Write the checklist — [`docs/RELEASE-CHECKLIST.md`](RELEASE-CHECKLIST.md): Windows Sandbox /
      clean VM, install → `selene-engine` binds `127.0.0.1:4820` → `/api/health` reports
      `engine:"local-desktop"` → create a document → upgrade to the next build → **the document is still
      there** (this single step would have caught item 4), plus the uninstall and single-ARP-row checks.
      Linked from the README release section
- [ ] Run that pass for Windows, the `.deb` (no Node, no `webkit2gtk` preinstalled) and the `.dmg` on the
      next tagged build — cannot be done from the operator machine, which is the machine that built it
- [ ] Record the result in the release notes instead of a CI log line

### 8. Document the desktop runtime matrix — ✅ done

A user cannot currently tell what a fresh machine needs; the answer lives only in
`tools/scripts/build-desktop-engine.mjs`.

- [x] README: what the desktop needs from the OS (WebView2, UCRT, VC++ — now bundled — plus the fact that
      the loader needs *nothing*: no Node, npm, database server or build toolchain) — new
      *What a desktop install assumes about the host* section
- [x] State the footprint honestly — ~159 MB installed (87 MB embedded Node runtime + 72 MB engine
      bundle), 38.8 MB installer (`Selene_0.6.6_x64-setup.exe`; the MSI built to 59.5 MB and is no longer
      produced) — and that the engine version is welded to the app version
- [x] Explain the two deployment targets: Cloud Run (web, Android, `engine:"hosted"`) and the bundled
      engine (desktop, `engine:"local-desktop"`), both produced from the same `next build`

---

## v0.6.5 — Release-oracle repair — ✅ SHIPPED 2026-12-04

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

- [x] **v0.6.7**: Fixed multi-chunk early quota-banner interception in `src/app/api/antigravity/chat/route.ts` (inspects the first 400 chars even across split chunks); re-check live once quota resets 2026-12-08
- Consider surfacing BYOK credit balance in the chat meta strip (currently shown in the vault card after Test)
- [x] **v0.6.7**: Android in-app APK install (`FileProvider` + `REQUEST_INSTALL_PACKAGES` + `MainActivity` `MethodChannel` + streaming progress bar in `HermesUpdateSheet`)
- `softprops/action-gh-release` returned `Resource not accessible by integration` when attaching the APK for v0.6.4 (the release was created by tauri-action in the same run). The APK was attached manually with `gh release upload`, and the workflow now has a `gh release upload --clobber` fallback with `continue-on-error`, but the root permission quirk deserves a proper look
- Linux AppImage bundling fails with `failed to run linuxdeploy` once the 63 MB engine + 89 MB Node runtime are inside the bundle (deb/rpm both succeed). Linux releases therefore ship `.deb` only until `linuxdeploy` or bundle trimming is addressed
- Unify the licence modal's vault tab onto the shared `VaultPanel` so there is exactly one key-management implementation
