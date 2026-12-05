# 🛠️ Selene Developer & Operations Toolchain

> **Cross-Platform Engineering Scripts, Build Pipelines & Deployment Automation**  
> *Providing high-transparency, verbose telemetry across web, desktop, and Google Cloud Run environments.*

---

## 📂 Directory Layout

```
tools/
├── README.md                          # Comprehensive tooling & automation guide
└── scripts/
    ├── version-sync.js                # Universal multi-target version synchronizer
    ├── validate-samples.mjs           # 26/26 sample corpus validator
    ├── verify-desktop-paths.mjs       # Desktop database-path checks (v0.7.0 item 4)
    ├── verify-nsis-hooks.mjs          # Installer-hook wiring + makensis compile (items 3, 6)
    ├── build/
    │   ├── build.ps1                  # Production build & quality sanity suite (PowerShell)
    │   └── build.sh                   # Production build & quality sanity suite (Bash)
    ├── cloud/
    │   ├── deploy-cloudrun.ps1        # Google Cloud Run production deployment (PowerShell)
    │   └── deploy-cloudrun.sh         # Google Cloud Run production deployment (Bash)
    ├── desktop/
    │   ├── package-desktop.ps1        # Native desktop packager for Tauri v2 & Electron (PowerShell)
    │   ├── package-desktop.sh         # Native desktop packager for Tauri v2 & Electron (Bash)
    │   ├── run-desktop.ps1            # Native desktop launcher with auto-server boot (PowerShell)
    │   └── run-desktop.sh             # Native desktop launcher with auto-server boot (Bash)
    └── run/
        ├── run.ps1                    # Next.js Turbopack dev server with LAN endpoints (PowerShell)
        └── run.sh                     # Next.js Turbopack dev server with LAN endpoints (Bash)
```

---

## 🌙 1. Universal Version Synchronizer (`version-sync.js`)

Ensures atomic, single-source-of-truth versioning across all 10 repositories and manifests:
1. `package.json`
2. `src/lib/version.ts`
3. `src-tauri/tauri.conf.json`
4. `src-tauri/Cargo.toml`
5. `desktop-dist/index.html`
6. `electron/splash.html`
7. `package-lock.json`
8. `.github/workflows/release.yml`
9. `README.md`
10. `electron/main.js`

### Usage:
```bash
# Verify all targets match package.json version
node tools/scripts/version-sync.js --verbose

# Bump and propagate new semantic version everywhere
node tools/scripts/version-sync.js 0.5.0

# Preview changes without modifying files on disk
node tools/scripts/version-sync.js 0.5.0 --dry-run
```

---

## ⚡ 2. Production Build & Quality Sanity Suite (`build/`)

Runs pre-flight diagnostics, cleans build caches, executes TypeScript type-checking (`tsc --noEmit`), runs ESLint static analysis (`eslint`), compiles the optimized Next.js bundle via Turbopack, and prints complete artifact sizing telemetry.

### PowerShell:
```powershell
# Standard production build with sanity tests
.\tools\scripts\build\build.ps1

# Full clean sweep + verbose artifact inspection
.\tools\scripts\build\build.ps1 -Clean

# Rapid compilation (skip quality checks)
.\tools\scripts\build\build.ps1 -SkipTests
```

### Bash (Linux / macOS / WSL):
```bash
# Standard production build
./tools/scripts/build/build.sh

# Clean build and bypass tests
./tools/scripts/build/build.sh --clean --skip-tests
```

---

## ☁️ 3. Google Cloud Run Deployment Suite (`cloud/`)

Validates Google Cloud SDK credentials and active identity, executes pre-flight tests, packages the Next.js standalone container via Google Cloud Build, provisions or updates the Cloud Run service, and runs live HTTP health probes with millisecond response timing.

### PowerShell:
```powershell
# Deploy to default project (indoctrinated-licensor in us-central1)
.\tools\scripts\cloud\deploy-cloudrun.ps1

# Dry-run preview of deployment configuration
.\tools\scripts\cloud\deploy-cloudrun.ps1 -DryRun -SkipTests

# Deploy with custom resources and remote database
.\tools\scripts\cloud\deploy-cloudrun.ps1 `
    -ProjectID indoctrinated-licensor `
    -Region us-central1 `
    -ServiceName selene `
    -Memory 2Gi `
    -Cpu 2 `
    -DatabaseUrl "libsql://selene-db.turso.io" `
    -DatabaseToken "YOUR_TOKEN"
```

### Bash (Linux / macOS / WSL):
```bash
# Deploy to production
./tools/scripts/cloud/deploy-cloudrun.sh

# Preview deployment command without deploying
./tools/scripts/cloud/deploy-cloudrun.sh --dry-run --skip-tests
```

---

## 🖥️ 4. Native Desktop Packaging & Launching (`desktop/`)

### A. Packaging Desktop Distributions (`package-desktop`)
Compiles production bundles and generates native distribution packages:
- **Tauri v2 (Rust)**: NSIS `.exe` setup on Windows (no MSI — see `docs/ROADMAP.md` v0.7.0 item 3); `.dmg` on macOS; `.AppImage` and `.deb` on Linux.
- **Electron**: Configures and packages cross-platform Electron shell.

```powershell
# Package Tauri v2 binaries (default)
.\tools\scripts\desktop\package-desktop.ps1 -Target tauri

# Package Electron shell
.\tools\scripts\desktop\package-desktop.ps1 -Target electron
```

### B. Launching Desktop Applications (`run-desktop`)
Checks toolchains, automatically starts the local Next.js Turbopack development server in the background (monitoring for readiness), launches the native desktop window, and gracefully stops the background server upon application exit.

```powershell
# Launch instantly with Electron shell
.\tools\scripts\desktop\run-desktop.ps1

# Launch with Tauri v2 (Rust WebView2)
.\tools\scripts\desktop\run-desktop.ps1 -Engine tauri
```

---

## 🚀 5. Development Server Launcher (`run/`)

Verifies Node.js (v18+) and npm, checks for port occupancy (reporting process ID if occupied), inspects local IPv4 interfaces to display both localhost and LAN URLs (for mobile/tablet testing), and boots the Next.js Turbopack development server.

```powershell
# Start on default port 3000
.\tools\scripts\run\run.ps1

# Start on custom port with cache purge
.\tools\scripts\run\run.ps1 -Port 3001 -Clean
```

```bash
# Linux / macOS / WSL
./tools/scripts/run/run.sh -p 3000
```

---

## ✅ 6. Offline Verification Suites

Three checks run inside `npm test`; none of them needs a packaged build, a database server or a browser.

| Script | Proves | Evidence |
| --- | --- | --- |
| `verify-desktop-paths.mjs` | the desktop database lives in the Selene data directory, never in the install tree, and a 0.6.x `engine\data\selene.db` is migrated out of it (v0.7.0 item 4) | 6/6 checks, `src/db/database-path.ts` bundled with esbuild |
| `verify-nsis-hooks.mjs` | `bundle.windows.nsis.installerHooks` → `nsis/selene-hooks.nsh` → the hook macros; the setup still stages the VC++ runtime next to the engine and the `@libsql` addon and removes those copies again on uninstall; `bundleVCRuntime` stays on; Windows stays NSIS-only (items 3, 6) | 7/7 checks, plus a `makensis` compile of the hook file inside a minimal harness (skipped with a notice when no compiler is installed) |
| `validate-samples.mjs` | the sample corpus parses and type-checks | 26/26 samples |

```bash
npm run verify:paths   # database durability
npm run verify:nsis    # installer hooks (uses NSIS_PATH, %LOCALAPPDATA%\tauri\NSIS or PATH)
npm run validate:samples
```

The steps that need a real installer — install, save, upgrade over an older build, uninstall — live in
`docs/RELEASE-CHECKLIST.md` and are run by hand on a clean image.

