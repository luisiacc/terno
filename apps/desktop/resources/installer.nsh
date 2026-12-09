; Plan 365: Terno's additions to electron-builder's NSIS installer (package-win.mjs, nsis.include).

; Is Terno running? electron-builder's own check asks PowerShell's Get-CimInstance first. On Windows on Arm the x86
; installer gets an emulated 32-bit PowerShell whose query can spin for hours, holding the installer's lock so every
; later update fails (t3code #45160), and PowerShell 5.1 miscounts a single result (t3code #25831). So the check uses
; electron-builder's tasklist/taskkill path alone, per user: no PowerShell at all.
!include "getProcessInfo.nsh"
Var pid
Var /GLOBAL IsPowerShellAvailable

!macro customCheckAppRunning
  StrCpy $IsPowerShellAvailable 1
  !insertmacro _CHECK_APP_RUNNING
!macroend

!macro customInstall
  ; Chromium's sandboxed processes must read the app: on some machines a per-user folder under %LOCALAPPDATA%\Programs
  ; lacks the grant for ALL RESTRICTED APPLICATION PACKAGES, and Terno exits at start (electron/electron#51761)
  nsExec::Exec '"$SYSDIR\icacls.exe" "$INSTDIR" /grant "*S-1-15-2-2:(OI)(CI)(RX)" /Q'
  Pop $0

  ; terno:// links to emails (plan 201), for this user. "--" ends Chromium's switches: nothing in a link is read as one
  WriteRegStr HKCU "Software\Classes\terno" "" "URL:Terno email link"
  WriteRegStr HKCU "Software\Classes\terno" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\terno\DefaultIcon" "" "$\"$INSTDIR\${APP_EXECUTABLE_FILENAME}$\",0"
  WriteRegStr HKCU "Software\Classes\terno\shell\open\command" "" "$\"$INSTDIR\${APP_EXECUTABLE_FILENAME}$\" -- $\"%1$\""
!macroend

!macro customUnInstall
  ; an update uninstalls the old copy first: the link stays registered then
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\terno"
  ${endIf}
!macroend
