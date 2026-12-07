; Selene installer hooks (NSIS)
; ---------------------------------------------------------------------------
; Releases up to and including 0.6.4 shipped a WiX/MSI installer alongside the
; NSIS one. Installing NSIS over an MSI installation leaves the old product
; registered, so "Apps & features" lists Selene twice and only the NSIS entry
; actually works (see docs/ROADMAP.md, v0.7.0 item 3).
;
; MSI Add/Remove entries are keyed by their {PRODUCT-CODE} GUID; the NSIS entry
; is keyed by the product name. So a key whose name starts with "{" and whose
; DisplayName starts with "Selen" is a stale MSI product, removable with
; `msiexec /X{...}`. Failures (e.g. a per-machine product installed while the
; current user is not an administrator) are reported but never abort setup.
;
; Plain NSIS instructions only — no LogicLib / StrFunc dependency — so this file
; keeps compiling as the bundled template evolves.

!macro SeleneRemoveStaleMsiRoot ROOTKEY KEYPATH LOOPLABEL
  StrCpy $R7 0
  ${LOOPLABEL}:
    EnumRegKey $R8 ${ROOTKEY} "${KEYPATH}" $R7
    StrCmp $R8 "" ${LOOPLABEL}_done
    IntOp $R7 $R7 + 1

    ; Skip anything that is not MSI-shaped (this includes the NSIS entry itself).
    StrCpy $R9 $R8 1
    StrCmp $R9 "{" 0 ${LOOPLABEL}

    ReadRegStr $R9 ${ROOTKEY} "${KEYPATH}\$R8" "DisplayName"
    StrCmp $R9 "" ${LOOPLABEL}
    StrCpy $R6 $R9 5
    StrCmp $R6 "Selen" 0 ${LOOPLABEL}

    DetailPrint "Selene: removing stale MSI product '$R9' ($R8)..."
    ExecWait '"$SYSDIR\msiexec.exe" /X$R8 /qn /norestart' $R6
    DetailPrint "Selene: msiexec finished with code $R6"
    Goto ${LOOPLABEL}

  ${LOOPLABEL}_done:
!macroend

!macro SeleneStopRunningProcesses
  DetailPrint "Selene: stopping any running Selene processes..."
  ExecWait '"$SYSDIR\taskkill.exe" /F /T /IM selene-engine.exe' $R6
  ExecWait '"$SYSDIR\taskkill.exe" /F /T /IM selene-engine-x86_64-pc-windows-msvc.exe' $R6
  ExecWait '"$SYSDIR\taskkill.exe" /F /T /IM selene-desktop.exe' $R6
  Sleep 500
!macroend

!macro SeleneCleanEngineRuntimeCache
  DetailPrint "Selene: clearing stale engine runtime caches..."
  RMDir /r "$INSTDIR\engine\.next\server\route-cache"
  RMDir /r "$INSTDIR\engine\.next\cache"
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro SeleneStopRunningProcesses
  !insertmacro SeleneCleanEngineRuntimeCache
  DetailPrint "Selene: checking for a legacy MSI installation..."
  !insertmacro SeleneRemoveStaleMsiRoot HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall" selene_msi_hklm64
  !insertmacro SeleneRemoveStaleMsiRoot HKLM "Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall" selene_msi_hklm32
  !insertmacro SeleneRemoveStaleMsiRoot HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall" selene_msi_hkcu
!macroend

; ---------------------------------------------------------------------------
; Stage the Visual C++ runtime where the engine's native modules look for it
; (docs/ROADMAP.md, v0.7.0 item 6).
;
; `bundle.windows.bundleVCRuntime: true` ships the MSVC runtime DLLs, but the
; bundler installs them as resources next to the main binary, i.e. in $INSTDIR.
; The only module in the payload that imports one of them is
;   $INSTDIR\engine\node_modules\@libsql\win32-x64-msvc\index.node
;   -> VCRUNTIME140.dll
; and it is loaded by the Node sidecar through libuv, which calls
;   LoadLibraryExW(<absolute path>, NULL, LOAD_WITH_ALTERED_SEARCH_PATH)
; (libuv src/win/dl.c). Measured on Windows 11 with that exact flag and an
; absolute path (MinGW probe: plugin.dll importing dep.dll): the loader searches
; the *loaded module's* directory, the system directories and the process
; working directory — but not the application directory. The copies in $INSTDIR
; are therefore invisible to the addon, and a host without a machine-wide
; redistributable would fail to load libsql (and with it /api/documents*).
;
; So stage two more copies: the engine directory, which is the sidecar's working
; directory (spawn_engine sets current_dir, src-tauri/src/lib.rs), and the
; addon's own directory. Copying files needs no elevation, unlike running
; VC_redist.x64.exe (~25 MB, machine-wide, UAC) — this installer is per-user by
; default, where that would fail silently. CopyFiles is a no-op when the source
; glob matches nothing, so a build without bundleVCRuntime is unaffected.
;
; Runs from NSIS_HOOK_POSTINSTALL, after the resources above have been extracted.
!macro SeleneStageCrt TARGETDIR
  CopyFiles /SILENT "$INSTDIR\vcruntime140*.dll" "${TARGETDIR}"
  CopyFiles /SILENT "$INSTDIR\msvcp140*.dll" "${TARGETDIR}"
  CopyFiles /SILENT "$INSTDIR\concrt140.dll" "${TARGETDIR}"
  CopyFiles /SILENT "$INSTDIR\vccorlib140.dll" "${TARGETDIR}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ClearErrors
  StrCpy $R7 "$INSTDIR\engine"
  IfFileExists "$R7\server.js" 0 selene_crt_done
  DetailPrint "Selene: staging the Visual C++ runtime next to the engine..."
  !insertmacro SeleneStageCrt "$R7"

  StrCpy $R8 "$R7\node_modules\@libsql\win32-x64-msvc"
  IfFileExists "$R8\index.node" 0 selene_crt_done
  DetailPrint "Selene: staging the Visual C++ runtime next to the libsql addon..."
  !insertmacro SeleneStageCrt "$R8"

  selene_crt_done:
  ClearErrors
!macroend

; Symmetric cleanup for the staged runtime above. Those copies are not part of
; Tauri's resource list, so the uninstaller's per-file `Delete` pass and its
; `RMDir` of the resource directories would leave them behind — and the install
; directory would survive an uninstall. Runs before those deletions
; (NSIS_HOOK_PREUNINSTALL), so the directories are empty by the time the
; template removes them.
!macro SeleneUnstageCrt TARGETDIR
  Delete "${TARGETDIR}\vcruntime140*.dll"
  Delete "${TARGETDIR}\msvcp140*.dll"
  Delete "${TARGETDIR}\concrt140.dll"
  Delete "${TARGETDIR}\vccorlib140.dll"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro SeleneStopRunningProcesses
  !insertmacro SeleneCleanEngineRuntimeCache
  ClearErrors
  !insertmacro SeleneUnstageCrt "$INSTDIR\engine"
  !insertmacro SeleneUnstageCrt "$INSTDIR\engine\node_modules\@libsql\win32-x64-msvc"
  ClearErrors
!macroend
