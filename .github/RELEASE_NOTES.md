## 🌙 Selene — Titan Edition

Welcome to the official native release of **Selene — The Hypermodern Technical Document & Code Canvas**.

### 🛠️ What changed in this release
- **Fail-closed server secrets & isolated license signing** — removed the hardcoded attestation fallback, moved license token signing to a dedicated server-only `SELENE_LICENSE_SECRET`, and switched desktop local-engine attestation to ephemeral per-launch secrets over Tauri IPC.
- **Per-license & per-IP AI rate limiting** — added sliding-window rate limiting on `/api/ai/*` routes with standard `429` + `Retry-After` headers.
- **Read-only `Program Files` compatibility** — disabled Next.js image optimization disk writes (`images.unoptimized: true`) and routed engine temp directories to `%APPDATA%\app.selene.desktop\data\cache`.
- **Android in-app APK installer** — `HermesUpdateSheet` now downloads release APKs in-app with a progress bar and launches Android's package installer via `FileProvider` + `REQUEST_INSTALL_PACKAGES`.
- **Antigravity quota interception fix** — multi-chunk quota notices within the first 400 characters are now reliably converted into structured error cards.
- **Installer process cleanup & local engine upgrade parity** — the Windows NSIS installer now terminates all running Selene processes (`selene-engine.exe`, `selene-desktop.exe`), purges stale `engine/.next/server/route-cache` files from prior builds, and busts WebView2's root HTML cache so Scriptorium, About, Updates, and the local engine all cleanly show `v0.6.7`.
- **First-open editor & license badge stability** — fixed transient false error highlights on initial document open (`spellcheck="false"` on TipTap + removed Sandpack bundler startup `showInlineErrors` noise), memoized HWID with `reg.exe` timeouts, and added retry/offline fallback so the license badge never stalls on `Verifying...`.

### 📦 Included Distributions
- **Windows**: NSIS `.exe` setup (the MSI installer was retired in v0.7.0 — installing the setup over an old MSI install now removes the stale product, so *Apps & features* keeps a single row)
- **macOS**: `.dmg` disk image (Apple Silicon / arm64)
- **Linux**: Debian `.deb` package
- **Android**: Flutter release APK (`.apk`)

Signed in-place updates are published for every desktop target as `latest.json` alongside the packages above.

See [CHANGELOG.md](https://github.com/indoctrinatedrecluse/Selene/blob/main/CHANGELOG.md) for full release details.
