# Release checklist — fresh-machine verification

CI proves that the bundle compiles and that `latest.json` composes; it never runs the packaged app on
a machine that is not the builder's. The steps below are the manual gate that closes that gap
(`docs/ROADMAP.md` v0.7.0 item 7). Run them on a **clean** image — Windows Sandbox, a fresh VM, or a
spare machine that has never had Selene, Node, the VC++ redistributable or WebView2 on it.

Record the result in the GitHub release body under **Verified on** (the `/api/health` payloads plus the
document IDs you created). A CI log line is not evidence for these steps.

## 0. Before tagging

- [ ] `npm ci` (clean tree, no stale `node_modules`)
- [ ] `npm test` — type-check, lint, `verify:paths` (6/6 database-path checks), `verify:nsis` (7/7
      installer-hook checks, including a makensis compile of `src-tauri/nsis/selene-hooks.nsh`), 26/26
      samples
- [ ] `node tools/scripts/version-sync.js` and a `CHANGELOG.md` entry for the version being tagged
- [ ] `node tools/scripts/build-desktop-engine.mjs` produces `src-tauri/binaries/selene-engine-*.exe`
      and `src-tauri/engine/`, and `src-tauri/engine/server.js` exists

## 1. Windows — install, save, upgrade, uninstall

Image: Windows 11 or a **WebView2-free Windows 10**. Before installing, confirm the image is clean:

```powershell
Test-Path C:\Windows\System32\vcruntime140.dll        # expect False on a pristine image
Test-Path C:\Windows\System32\msvcp140.dll            # expect False
Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' -ErrorAction SilentlyContinue
```

- [ ] Run `Selene_<version>_x64-setup.exe`. With the embedded WebView2 bootstrapper the setup needs **one
      network fetch** when WebView2 is absent (see `docs/ROADMAP.md` item 5 — switch
      `bundle.windows.webviewInstallMode` to `offlineInstaller` for a fully offline image, +~127 MB).
- [ ] The window opens without a missing-DLL dialog. `selene-engine.exe` binds `127.0.0.1:4820`, and
      `GET http://127.0.0.1:4820/api/health` reports `"engine":"local-desktop"`.
- [ ] `vcruntime140.dll` exists next to the engine **and** next to the addon that imports it:
      `Selene\engine\vcruntime140.dll` and
      `Selene\engine\node_modules\@libsql\win32-x64-msvc\vcruntime140.dll`
      (`src-tauri/nsis/selene-hooks.nsh`, item 6). The install-root copy alone is not enough — the
      loader the sidecar uses never searches the application directory.
- [ ] Create a document (`smoke-<date>`); it saves and re-opens after an app restart.
- [ ] `%APPDATA%\app.selene.desktop\data\selene.db` exists, and **nothing** was created under
      `C:\Program Files\Selene\engine\data` (v0.7.0 item 4 — this is the assertion `npm run verify:paths`
      makes offline, re-confirmed here against the packaged build).
- [ ] Install the **next** build over the running one (silent `/S` is fine; `-NoShortcut` optional).
      The smoke document is still listed, with the same content.
- [ ] `Apps & Features` lists **exactly one** `Selene` row after the upgrade. If the image started from a
      pre-0.6.6 **MSI** install (`{F79B4738-5566-4D7B-B95F-2E7EE2B4E39C}`), the NSIS setup must have
      removed it (`src-tauri/nsis/selene-hooks.nsh`, item 3).
- [ ] Uninstall: `C:\Program Files\Selene` (or `C:\Software\Selene`) is gone, the licence/vault/documents
      under `%APPDATA%\app.selene.desktop\data` survive, and no `Selene` row remains.
- [ ] Once signing lands (item 1): `signtool verify /pa /all Selene_<version>_x64-setup.exe`,
      `selene-desktop.exe` and `selene-engine.exe` all verify.

## 2. Linux — `.deb`

Image: clean Ubuntu 22.04/24.04 (no Node, no `webkit2gtk` preinstalled).

- [ ] `sudo apt install ./selene_<version>_amd64.deb` pulls its declared dependencies and installs.
- [ ] Launch: window opens, `curl http://127.0.0.1:4820/api/health` → `"engine":"local-desktop"`.
- [ ] Create a document; `~/.local/share/app.selene.desktop/data/selene.db` exists.
- [ ] Upgrade with the next `.deb`; the document survives.
- [ ] `sudo apt remove selene`; user data under `~/.local/share/app.selene.desktop` survives.

## 3. macOS — `.dmg`

Image: clean macOS 13+ VM or spare Mac.

- [ ] Open `Selene_<version>_aarch64.dmg`, drag to `/Applications`, launch.
      Until item 2 lands, Gatekeeper needs *System Settings → Privacy & Security → Open Anyway* (or
      `xattr -dr com.apple.quarantine /Applications/Selene.app`); once notarized this step must pass with
      no prompt.
- [ ] `curl http://127.0.0.1:4820/api/health` → `"engine":"local-desktop"`.
- [ ] Create a document; `~/Library/Application Support/app.selene.desktop/data/selene.db` exists.
- [ ] Replace the app with the next `.dmg`; the document survives.

## 4. Hosted deployment still healthy

- [ ] Cloud Run revision answers `/api/health` with `"engine":"hosted"`.
- [ ] `latest.json` served from the release resolves for all published platforms, and an existing install
      offers the new version (the updater path is upstream of everything else).
