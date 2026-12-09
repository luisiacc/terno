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
  ; installed or removed by hand while Terno runs (often in the tray): ask it to quit as its own Quit does (drafts saved,
  ; the mailbox closed) rather than be ended: `Terno.exe --terno-quit` hands the request to the running copy and exits.
  ; Up to 30 s for that quit; whatever is still running after it is closed as electron-builder does. An update needs
  ; none of this: Terno is already quitting into it
  ${IfNot} ${isUpdated}
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --terno-quit'
      StrCpy $R9 0
      ${Do}
        !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R8
        ${If} $R8 != 0
          ${ExitDo}
        ${EndIf}
        Sleep 500
        IntOp $R9 $R9 + 1
      ${LoopUntil} $R9 >= 60
    ${EndIf}
  ${EndIf}
  ; an agent holding the bridge open would keep its file from being replaced or removed: its session ends (the agent
  ; answers "Can't reach Terno" until it starts the command again)
  nsExec::Exec `"$CmdPath" /C taskkill /F /IM terno-mcp.exe /FI "USERNAME eq %USERNAME%"`
  Pop $0
  !insertmacro _CHECK_APP_RUNNING
!macroend

!macro customInstall
  ; Chromium's sandboxed processes must read the app: on some machines a per-user folder under %LOCALAPPDATA%\Programs
  ; lacks the grants for ALL APPLICATION PACKAGES and ALL RESTRICTED APPLICATION PACKAGES, and Terno exits at start
  ; (electron/electron#51761)
  nsExec::Exec '"$SYSDIR\icacls.exe" "$INSTDIR" /grant "*S-1-15-2-1:(OI)(CI)(RX)" /grant "*S-1-15-2-2:(OI)(CI)(RX)" /Q'
  Pop $0

  ; terno:// links to emails (plan 201), for this user. "--" ends Chromium's switches: nothing in a link is read as one
  WriteRegStr HKCU "Software\Classes\terno" "" "URL:Terno email link"
  WriteRegStr HKCU "Software\Classes\terno" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\terno\DefaultIcon" "" "$\"$INSTDIR\${APP_EXECUTABLE_FILENAME}$\",0"
  WriteRegStr HKCU "Software\Classes\terno\shell\open\command" "" "$\"$INSTDIR\${APP_EXECUTABLE_FILENAME}$\" -- $\"%1$\""
!macroend

!macro customUnInstall
  ; an update uninstalls the old copy first: the link stays registered then
  ${IfNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\terno"
  ${EndIf}
!macroend
