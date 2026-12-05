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

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Selene: checking for a legacy MSI installation..."
  !insertmacro SeleneRemoveStaleMsiRoot HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall" selene_msi_hklm64
  !insertmacro SeleneRemoveStaleMsiRoot HKLM "Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall" selene_msi_hklm32
  !insertmacro SeleneRemoveStaleMsiRoot HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall" selene_msi_hkcu
!macroend
