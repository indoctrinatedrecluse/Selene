## 🌙 Selene — Titan Edition

Welcome to the official native release of **Selene — The Hypermodern Technical Document & Code Canvas**.

### 🛠️ What changed in this release
- **The local engine actually starts** — bundled paths are handed to Node in plain DOS form, so the desktop shell serves licensing, the encrypted key vault and diagnostics from your own machine instead of quietly falling back to the hosted engine.
- **Updates work again** — the release-metadata endpoint is now reachable from the client, so the updater reports the real version instead of `401`.
- **No phantom installs** — the in-place *Install now* button only appears when a signed build is actually pending; otherwise the modal says you are current.
- **Calmer start-up copy** — the splash and boot screens speak in plain, friendly lines instead of engine internals.

### 📦 Included Distributions
- **Windows**: NSIS `.exe` setup (the MSI installer was retired in v0.7.0 — installing the setup over an old MSI install now removes the stale product, so *Apps & features* keeps a single row)
- **macOS**: `.dmg` disk image (Apple Silicon / arm64)
- **Linux**: Debian `.deb` package
- **Android**: Flutter release APK (`.apk`)

Signed in-place updates are published for every desktop target as `latest.json` alongside the packages above.

See [CHANGELOG.md](https://github.com/indoctrinatedrecluse/Selene/blob/main/CHANGELOG.md) for full release details.
