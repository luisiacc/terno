# Plan 365: Terno on Windows

## Request

> what do we need to provide support also for windows

> for the signing route, whatever is easieast and cheapest.
> closing the window, yes stay in the system tray
> arm64 yes to both
> windows 10 and above.
>
> proceed to create a worktree and start working on this fully until everything you cna do isdone.
>
> get neon opinion and review when you're done, and also get astra to do code reviews for possible bugs.
>
> we must not affect at all the mac builds.
>
> also have a subagent look in https://github.com/pingdotgg/t3code for things they have done for windows compatiblity fixes that we can use here so we don't run into those issues.

## Owner decisions

- **Signing:** the easiest and cheapest route: Azure Artifact Signing (formerly Trusted Signing, about $10 a month), through electron-builder's `win.azureSignOptions`. The owner sets up the account and its identity check (RELEASING.md → Windows); until then Windows stays out of releases (below).
- **Closing the window** keeps Terno running in the system tray, so mail and notifications keep coming.
- **Architectures:** x64 and arm64.
- **Floor:** Windows 10 and later (Electron 45's own floor).
- **macOS must not change at all.** Every Windows path is behind `process.platform === "win32"` (or a build-time platform), the Mac's packaging and release steps are untouched, and the Mac's agents' bridge compiles to the same bytes as before (checked, below).

## What exists

Plan 189 (Linux) did most of the groundwork: `package-stage.mjs` is shared, the menu has a non-Mac template (`menuTemplate`, `platform !== "darwin"`), the window has a system frame and `autoHideMenuBar` off macOS, updates report an unsupported reason off macOS, diagnostics already know `win32` (`DIAG_OS`), and the keybindings map ⌘ to Ctrl off macOS (`chordOf(input, isMac)`, `isMac` in `apps/web/src/lib/select.ts`). Scrollbars are styled the same everywhere (`globals.css`), so Windows' classic scrollbars never show. Secrets go through `safeStorage`, which uses DPAPI on Windows. SQLite is `node:sqlite`: no native modules.

What's macOS- or POSIX-only today:

- **Packaging:** `package.mjs` (Mac), `package-linux.mjs` (Linux); nothing for Windows.
- **The agents' bridge** (`native/terno-mcp.c`, plan 293) is POSIX: a Unix socket, `poll`, `/Library/Application Support` or `~/.config`. The backend listens on `<profile>/agent.sock` (`packages/backend/src/agent-socket.ts`). `canConnectAgents` refuses `win32`; `readLoginShell` runs a POSIX login shell; `runCli` kills a process group (`process.kill(-pid)`); `findOnPath` takes only absolute POSIX dirs and checks `X_OK`; Claude Desktop's config path is the Mac's or Linux's.
- **Updates:** `engine.ts` is `MacUpdater` + Squirrel's events; `probe()` returns the `"linux"` reason for every non-Mac packaged build.
- **Main:** `window-all-closed` quits off macOS; the badge is `app.dock?.setBadge`; no AppUserModelId (Windows shows no notification without one); `second-instance` focuses the first window or nothing.
- **Attachments** opened in place get macOS's quarantine mark only; their names are cleaned for macOS and Linux, not for Windows (`:` makes an alternate data stream, `<>"|?*` and `CON`… can't be written).
- **Releases:** `release.yml` has `linux`, `mac` and `draft`; `releaseAssets` knows `mac` and `linux`.

## Lessons from t3code

A research pass over [pingdotgg/t3code](https://github.com/pingdotgg/t3code) (an Electron app that ships on Windows) for what bit them there. What this plan takes:

- **The installer's "is the app running?" check hangs on ARM64.** NSIS is x86, so on Windows on Arm it ran an emulated 32-bit PowerShell whose `Get-CimInstance` spun for hours, holding the installer's mutex, and every later update failed silently (t3code #45719, #45160). Its `.Count` on a single result is also empty in PowerShell 5.1, so a lone leftover process was never closed (#25831). Terno's installer replaces the check (`customCheckAppRunning`) with electron-builder's own `tasklist`/`taskkill` path: no PowerShell at all.
- **AppContainer ACLs.** On some machines a per-user install under `%LOCALAPPDATA%\Programs` lacks the grant Chromium's sandbox needs, and the app exits at once (#26149, electron#51761): the installer grants `*S-1-15-2-2` read and execute on the install folder.
- **Antivirus slows the updater's signature check** past electron-updater's 20 s bound (#25945): the engine retries the check (three tries) before it calls an update bad.
- **`.cmd` shims** can't be spawned without a shell since CVE-2024-27980, and a shell needs every argument escaped for cmd; a path with `(` breaks cmd's `IF (…)` blocks inside npm shims (#45513); `detached` with a shell loses stdio (#30544). Terno spawns `.exe` directly, runs a shim through `cmd.exe /d /s /c` with escaped arguments, never detached on Windows, `windowsHide` always.
- **Windows' environment is case-insensitive** (`Path` vs `PATH`, `PATHEXT`), and **the app's PATH is stale**: a CLI installed after Terno started isn't on it (#37632). Terno reads `Path` case-insensitively and adds the user's and the machine's PATH from the registry (`reg.exe query`, by its absolute path) when it looks for `claude` and `codex`.
- **Process trees:** no process groups on Windows, so a CLI's children outlive it; `taskkill /T /F` ends the tree.
- **System tools by absolute path** (`%SystemRoot%\System32\…`), never through PATH or the working folder.
- **A native helper needs a static CRT** or it fails to start without the VC++ redistributable (`0xC0000135`, #39683): the bridge links statically.
- **Signing:** Azure's signing service returns transient errors often enough that t3code retries; a failed signing fails Terno's Windows job, which is rerun (no partial release is ever drafted).
- **PowerShell on GitHub's `windows-11-arm` runner crashes intermittently**: Terno's release runs on the x64 runner only; its steps use Node, not PowerShell, where they can.
- Not taken: t3code has no tray, no Mark of the Web and no AltGr handling; its window-controls overlay and Alt-menu workaround aren't needed with the system frame.

## Design

### 1. Packages: one NSIS installer per architecture

`pnpm dist:win` (`apps/desktop/scripts/package-win.mjs`) packages `dist/` with the shared staging (`stageApp`, `stageBridges`, `commonConfig("win32")`) as **two per-user NSIS installers**, `Terno-<v>-win-x64-setup.exe` and `Terno-<v>-win-arm64-setup.exe` (`nsis.buildUniversalInstaller: false`: one universal installer would double every download and update), plus their blockmaps and one channel file (`latest.yml` / `nightly.yml`) listing both. electron-updater's `findFile` picks the installer whose name holds `process.arch`, as on the Mac.

- **Per user, one click.** `oneClick: true`, `perMachine: false`: installs into `%LOCALAPPDATA%\Programs\Terno` with no admin prompt and no wizard, then starts Terno. Shortcuts in the Start menu and on the desktop. Uninstall keeps the profile (`deleteAppDataOnUninstall: false`): local-only data has no other copy (AGENTS.md).
- **Runs on Windows or a Mac.** NSIS builds anywhere electron-builder runs; signing needs Windows (Azure's signing tool), so releases build on `windows-latest`. Both architectures package on the x64 runner: each downloads its own Electron, and only the bridge is native.
- **Signing**, only when `TERNO_WIN_SIGN=1` (release.mjs sets it on CI): `win.azureSignOptions` from `AZURE_SIGN_ENDPOINT`, `AZURE_SIGN_ACCOUNT`, `AZURE_SIGN_PROFILE`, `AZURE_SIGN_PUBLISHER` (the certificate's subject CN), with the service principal in `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`. electron-builder signs the app's executables, the bridge and the installer, and writes `publisherName` into `app-update.yml`, which electron-updater checks every update against.
- **Checks after packaging**, failing the build: each installer, blockmap and the channel file exist; the channel file lists both installers with sizes and hashes matching the files; each `win-unpacked` / `win-arm64-unpacked` holds `Terno.exe`, `resources/app.asar`, `resources/bin/terno-mcp.exe`, `resources/mcp/SKILL.md`, `resources/LICENSE`, `resources/icon.png`; each executable's PE machine matches its architecture (read from the PE header in JS: no tools needed); the fuses read back (`assertFuses`, `platform: "win32"`); with signing on, every `.exe` carries an Authenticode signature (`Get-AuthenticodeSignature`, release.mjs on Windows).
- **Fuses.** The same table as Linux, plus embedded asar integrity as on macOS: electron-builder writes the integrity resource into `Terno.exe` (seen in the packaging run), and the release smoke proves the app starts with it before anything ships.
- **The `terno://` scheme** is registered by the installer (`protocols`, as on macOS and Linux). `mailto` is not claimed (default email app on Windows is a follow-up).

### 2. The agents' bridge on Windows

**Named pipe, announced in a file.** The backend can't listen on a Unix socket path on Windows (Node takes `\\.\pipe\…` only). A predictable pipe name would let another local process create it first and collect the token the bridge sends, so on Windows `startAgentSocket` listens on a **random** pipe, `\\.\pipe\terno-agent-<32 hex>`, and writes that name to `<profile>/agent.pipe` (where `agent.sock` is elsewhere) after it listens; the file goes when the endpoint closes. The profile under `%LOCALAPPDATA%` is readable by the user alone (Windows' default ACL), as the 0700 profile is elsewhere; `chmod` does nothing there and is skipped. `agentPaths()` names `agent.pipe` on Windows. A new pipe name comes with each endpoint start (not each token rotation). Other users can open the pipe (Node's default pipe ACL) but get nothing without the token: the token stays the boundary, as on macOS.

**Half-close.** Named pipes have no half-close. When the agent's stdin ends, the Windows bridge doesn't shut down its side: it waits until every request it forwarded has its answer (or the pipe drops, which answers them as lost), then exits. The server already treats a closed connection as the end.

**The C.** `terno-mcp.c` keeps its POSIX code byte for byte; the Windows transport is added under `#ifdef _WIN32`: wide-character paths (`%LOCALAPPDATA%\Terno`, or `TERNO_USER_DATA`), the pipe name read from `agent.pipe` (`TERNO_SOCKET` names that file, as it names the socket elsewhere), the token file, an overlapped pipe handle (a blocking read on a synchronous handle would block writes on it), a reader thread for stdin (anonymous pipes can't be waited on), and one loop on `WaitForMultipleObjects`. The scanner, the offline answers and the request bookkeeping are shared, unchanged. Compiled with **llvm-mingw** (`x86_64-w64-mingw32-clang`, `aarch64-w64-mingw32-clang`, statically linked: no DLL beyond Windows' own), locally in its Docker image or from its pinned Windows release in CI. `mcp-bridge.mjs` gains `bridgeCompiler({ os: "win32", arch })` and `assertWinExecutable` (PE machine and subsystem). **Proof the Mac is untouched:** below (Revisions, 12).

**One-click agents** (plan 330) on Windows:

- `canConnectAgents` accepts `win32`.
- No login shell: `readLoginShell` returns the GUI's own PATH (and `CODEX_HOME`, `CLAUDE_CONFIG_DIR`) on Windows, where installers update the user's PATH in the registry and the app inherits it.
- `findOnPath` on Windows: absolute dirs (`C:\…`), each name with `PATHEXT`'s extensions (`.EXE`, `.CMD`, …), no `X_OK`.
- `runCli` on Windows: a `.exe` is spawned directly; a `.cmd`/`.bat` shim (npm's `codex.cmd`) runs through `cmd.exe /d /s /c` with every argument escaped for cmd (Node refuses to spawn a `.cmd` without a shell since CVE-2024-27980). No process groups: the whole tree is ended with `taskkill /T /F /PID` at the bound. `windowsHide: true`, so no console window flashes.
- Claude Desktop's config on Windows: `%APPDATA%\Claude\claude_desktop_config.json`; installed = that folder exists (as on Linux).
- The entry's command is `…\resources\bin\terno-mcp.exe`; `classify` accepts `terno-mcp.exe`.

### 3. The app on Windows

- **Tray** (`apps/desktop/src/tray.ts`, Windows only). Closing the last window leaves Terno running; a tray icon (Terno's, from `icon.png`) opens the window on a click and has a menu: Open Terno and Quit Terno. The first time a window closes to the tray, one notification says so ("Terno is still running: new mail keeps arriving. Open Terno from the tray icon, or quit it from there."), remembered in the profile. Closing destroys the window (its renderer's memory goes, as on macOS); opening makes a new one. `window-all-closed` doesn't quit on `win32`; `second-instance` and the tray make a window when none is open. Quit from the menu, the tray or the installer's update ends it as today (the coordinated shutdown).
- **Notifications:** `app.setAppUserModelId("dev.terno.mail")` at start on Windows (the installer's shortcuts carry the same id), or toasts never show.
- **Unread badge:** a small dot overlaid on the taskbar button (`win.setOverlayIcon`), described with the count for screen readers, cleared at zero; and the tray's tooltip says "Terno: N unread". Windows has no badge API (`app.setBadgeCount` is macOS and Linux Unity only).
- **Window:** the system frame and menu as on Linux (`autoHideMenuBar`, Alt shows it), the window icon. Windows draws the title bar dark when the theme is dark (Electron follows `nativeTheme`).
- **Attachments opened in place:** the Mark of the Web, `Zone.Identifier` with `ZoneId=3` (Internet) written beside the file, so Windows and Office treat it as downloaded (Office opens it in Protected View). On Windows the disk name is also cleaned of what Windows can't write: `<>:"/\|?*`, reserved names (`CON`, `NUL`, `COM1`…), trailing dots and spaces.
- **AltGr:** on Windows AltGr reports Ctrl+Alt. A key typed with AltGr (`getModifierState("AltGraph")`) is read as the character it typed, so a character shortcut (`#`, `?` …) works on Spanish and other layouts, and no Ctrl+Alt shortcut fires by accident.
- **Copy:** "This Mac" in Settings → Devices says "This computer" off macOS (en, es).
- **Updates:** `probe()` on a packaged Windows build: supported when `app-update.yml` names a `publisherName` (a signed release); otherwise `"unsigned"`. The engine on Windows is electron-updater's `NsisUpdater`: `ready` when its `update-downloaded` fires (after the sha512 and the publisher's signature check), its errors as the validator's. The install runs silently at quit and restarts Terno, as Squirrel does on the Mac. The offer is the installer for this architecture (or nothing).

Not changed on Windows: network watch (no `scutil`; the backend's own backstops as on Linux), the Contacts reader, the move-to-Applications offer, the default email app (all macOS only).

### 4. Releases: Windows joins when signing is ready

`release.yml` gains a **`windows`** job on `windows-latest`, in the `release` environment, `contents: read`, run only when the repository variable `TERNO_RELEASE_WINDOWS` is `1`: it checks the SHA and its secrets (Google and Microsoft clients, Azure signing), installs llvm-mingw (pinned, checksum checked), runs `release.mjs build-win` (build, package both architectures, sign, check), installs the x64 installer silently, runs `windows.smoke.ts` against the installed copy, and uploads the installers, blockmaps and channel file. The **draft** job needs `windows` too and includes its files when it ran; with the variable unset the job is skipped and the draft is exactly today's (macOS and Linux). `releaseAssets(version, platforms)` gains `windows`; the draft takes the platforms from what was built. **macOS's job is untouched.**

### 5. Proof: `windows.smoke.ts`

A packaged smoke for Windows (`pnpm --filter @terno/desktop test:smoke:windows`), run by the release job on the installed x64 copy: it launches from `%LOCALAPPDATA%\Programs\Terno\Terno.exe` in demo mode with a temp profile and checks the demo mailbox renders; the menu is the non-Mac one and hidden; `safeStorage` seals and opens through DPAPI (a `v10` blob that opens after a restart); closing the window leaves the process and the tray, and the tray brings a window back; the bundled `terno-mcp.exe` answers `initialize` and a tool call through the named pipe once agents are on; and Quit leaves no process behind.

## Tests

- `release-ci.test.ts`: `releaseAssets` with `windows`; the workflow's `windows` job is gated by the variable, checks the SHA, installs and smokes before uploading; the draft needs it and is still the only writer; actions pinned; no secret interpolated in `run:`.
- `mcp-bridge.test.ts`: the Mac's preprocessed source is unchanged (old vs new); `bridgeCompiler` for `win32`; `assertWinBridge` on PE headers (fixtures).
- `agent-socket` (backend): on `win32` (injected platform) it listens on a random pipe, writes `agent.pipe`, removes it on close; on POSIX unchanged.
- `agent-apps.test.ts`: `canConnectAgents` on `win32`; `findOnPath` with `PATHEXT`; cmd escaping; Claude Desktop's Windows path; `classify` with `.exe`.
- `opened-attachments.test.ts`: Windows disk names; the Zone.Identifier mark.
- `updates/policy.test.ts`: `win32` packaged signed → supported, unsigned → `"unsigned"`; the Windows offer by architecture.
- `menu.test.ts`, `appearance`: unchanged for macOS; Windows shares Linux's template.
- `tray` decisions (`tray.test.ts`): when a close keeps running, when the one-time note shows, the menu's items and labels from the catalog.
- `packages/core` keybindings: AltGr input resolves to its character on Windows; unchanged on macOS.
- `windows.smoke.ts` as above, on GitHub's runner.

## Perf

No hot path changes. The tray adds one icon and no timers; the overlay is set only when the unread count changes.

## Out of scope (follow-ups)

- Default email app on Windows (`mailto` registration and Settings → Default apps).
- Embedded asar integrity on Windows; a Windows `test:startup` gate.
- Microsoft Store (MSIX) and winget.
- The site's Windows download button (after the first Windows release is out).
- Network-change events on Windows (`NotifyIpInterfaceChange`).
- Unit-testing the whole suite on Windows CI.

## Owner's to-dos

1. Azure: create an Artifact Signing account and a public-trust certificate profile for Luisiacc LLC (identity validation takes a few days), and an app registration (service principal) with the "Artifact Signing Certificate Profile Signer" role. RELEASING.md → Windows lists each step and each secret.
2. Add the seven `AZURE_*` secrets to the `release` environment and set the repository variable `TERNO_RELEASE_WINDOWS=1`.

## Revisions after the Codex review

The plan critique (Codex, gpt-6.2-sol) raised 12 points, all taken:

1. **A skipped Windows job would skip the draft too** (a dependency's skip propagates). The draft runs on its own condition: macOS and Linux must succeed, and Windows (with its arm64 check) must succeed when `TERNO_RELEASE_WINDOWS` is `1` and be skipped when it isn't. The draft's file list follows the same variable (`releasePlatforms`), so an enabled release missing a Windows file fails.
2. **electron-builder's `${os}` is `win`, not `win32`**, and the bridge is an `.exe`: `bridgeDir` maps `win32` to `win`, `bridgeName` adds `.exe`; the Mac's and Linux's paths are unchanged.
3. **pnpm is a `.cmd` on Windows**, which `spawnSync` can't start without a shell: `release.mjs`'s `step` runs pnpm through the shell there (fixed words, nothing to escape), and `dist:win` sets no POSIX-style variables.
4. **Stock NSIS doesn't register `terno://`**: `installer.nsh` writes it under `HKCU\Software\Classes\terno` (with `--` before `%1`, so nothing in a link is read as a Chromium switch) and removes it on uninstall, not on an update. Notification clicks work while Terno runs, which the tray now guarantees.
5. **electron-updater's signature check fails open** (a failed PowerShell probe resolves as valid) and its cached-installer path skips it. Terno's own check (`win-signature.ts`) runs PowerShell by its absolute path with the script encoded, retries three times (antivirus), and refuses anything but a valid signature by the publisher in `app-update.yml`; it runs as electron-updater's verifier and again on `update-downloaded`, so a cached installer is checked too. Only then is the update ready.
6. **Install contract on Windows:** Restart Now runs the coordinated shutdown, then the installer silently with a relaunch (`quitAndInstall(true, true)`); an ordinary Quit with an update ready installs silently without one (`autoInstallOnAppQuit`), after the same shutdown. A manually started installer finds Terno running and asks to close it (electron-builder's prompt), then ends it: drafts are saved as they're typed, so at most the last moment of typing is at risk (known edge, below).
7. **`findFile` falls back to the first `.exe`**: the offer is strict (`offerForWindows`/`exeForArch`): no installer named for this architecture, no update and no required version.
8. **Playwright can't attach to the shipped binary**: as on Linux, the installed copy is checked shipped and probed without Playwright (`test:smoke:shipped`, now Windows-aware), then the runner's test copy is made inspectable for `windows.smoke.ts`. A second job installs the arm64 installer on GitHub's `windows-11-arm` runner and runs the same checks. Windows 10 itself has no hosted runner; Electron 45 supports it, and nothing here uses an API newer than Windows 10's.
9. **Closing the last window would destroy unsaved draft state**: on Windows a close first asks the page to save its drafts (the quit's own flush request) and closes only once it says it did; if it fails or doesn't answer in 5 s, the window stays. A page that hasn't loaded has nothing to save. The tray menu has no New Message (it would race a window that isn't listening yet): Open Terno and Quit Terno.
10. **Pipe security:** Node can't set a pipe's ACL. Its default DACL gives other users read access only, and connecting needs read and write, so only this user (and administrators) can open it; the token stays the boundary. The bridge checks the pipe's server process runs as the same user before it sends the token, connects with `SECURITY_IDENTIFICATION` (the server can't impersonate it), and only follows a name with Terno's prefix and 32 hex digits. The profile under `%LOCALAPPDATA%` is the user's alone by Windows' default ACL; an explicit `TERNO_USER_DATA` profile has whatever ACL its folder has (as its 0700 is the user's choice elsewhere).
11. **CLI discovery and execution share Windows' environment**: the registry PATH is read again whenever the Agents settings ask (no cache on Windows), and the CLI's environment carries `SystemRoot`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `PATHEXT`, `TEMP` and the rest of what a Windows program needs.
12. **Mac parity proof**: the Windows transport sits in its own file (`terno-mcp-win.h`), included only under `_WIN32`. The Mac bridge compiled from the old and the new source (both architectures) has identical `__TEXT,__text`, `__cstring`, `__const` and `__DATA,__data` sections, and identical preprocessed source; the existing bridge suite (13 tests) passes on the Mac. Every main-process change is behind `process.platform === "win32"` or a tray host only Windows creates.

## Built

- **Profile in `%LOCALAPPDATA%\Terno`** (not Electron's roaming `%APPDATA%`): a mailbox of gigabytes never copies itself between machines with a roaming profile (audit finding). The bridge looks there too.
- **PC copy overlay** (`packages/i18n/src/locales/{en,es}.pc.ts`, `setDevice`/`deviceOf`): 77 messages that name the Mac ("this Mac", the Dock, Finder, macOS's settings, ⌘ and ⌃, Return) read their PC wording on Windows and Linux; a Mac bundles the overlay (no lazy loading) but never reads it. The type check holds the overlay's keys and placeholders to `en.ts`. The badge row is hidden on Linux, which has no badge.
- **Keys:** off the Mac a binding on the Control key itself (`ctrl+1`, plan 326's spaces) is typed as `mod+1`, which chordOf calls the Control key there, so Ctrl+1–9 switch spaces on Windows and Linux; AltGr (Ctrl+Alt on Windows) types its character, so `#` and `?` shortcuts work on Spanish and German keyboards. macOS's resolution is unchanged.
- **Attachments:** names Windows can't hold are cleaned (`windowsFileName`, also for files handed to agents), and opened copies carry the Mark of the Web.
- **Packaging verified on the Mac**, unsigned: both installers (x86 NSIS stubs, ~100 MB each), blockmaps and one `latest.yml` listing both with matching sizes and hashes; each `Terno.exe` is a windowed PE for its architecture, fused as expected; each `terno-mcp.exe` a console PE for its architecture, statically linked against Windows' own UCRT. electron-builder wrote the asar integrity resource into both executables, so that fuse is on for Windows as on macOS; the release smoke proves the app starts with it before anything ships.
- **Not run here:** nothing in this series has run on Windows itself (no Windows machine or VM was available). The Windows bridge tests, the shipped probe and `windows.smoke.ts` run in the release's Windows jobs, which start once signing is set up; until then nothing about the Mac or Linux releases changes.

## Known edges and follow-ups

- A manually started installer while Terno is open closes it after asking; the last moment of typing in a draft may not be saved.
- `apps/desktop/scripts/dev.mjs --seeded` spawns `pnpm.cmd` without a shell, which Node refuses on Windows: dev on Windows needs it fixed.
- Export names that are Windows reserved names ("Con.pdf") are refused by the Save dialog (rare; audit finding 6).
- WAL throttling reads `terno.db-shm`'s header, whose lock bytes Windows locks mandatorily: the read may fail there and the throttle skip a beat (degrades, never corrupts; to measure on Windows).
- The site's Windows download button, after the first Windows release.

## Revisions after the Astra code review

Astra (Codex, gpt-6.2-astra) reviewed the series for bugs: 12 findings, all fixed.

1. **P1, a rejected cached installer could still run on Quit**: electron-updater arms its quit handler as soon as a download lands. Auto-install now stays off until Terno's own signature check passes for that download, then the handler is armed; a new download disarms it.
2. **P1, `build-win` would fail before packaging**: `build.mjs` and `package-stage.mjs` imported absolute paths, which Node on Windows reads as a URL scheme (`C:`). They import file URLs now (the same modules on macOS).
3. **P1, closing the window during Restart Now's draft save could lose the draft**: while a quit or restart is saving, a close waits (`closeAction`, `tray.ts`), and the window goes with the quit.
4. **P1, the signature check put the file name inside PowerShell's script**, where `‘ ’` also delimit strings. The path now reaches PowerShell as data (an environment variable) read by a fixed script, in the app and in `release.mjs`.
5. **P2, the bridge could wait forever after the agent's stdin ends**, for a request the SDK refused and never answers. With no half-close on a pipe, the Windows bridge sends an end-of-input line (`END_OF_INPUT`, `serve.ts`); the server answers what it accepted and closes, as on a socket's end, and the bridge exits on the close.
6. **P2, a locked file could leave the pipe listening after agents were turned off**: each file's removal is attempted on its own and never throws, so closing always stops listening.
7. **P2, macOS's agent-entry rules had widened** (`terno-mcp.exe`, backslashes): `classify` takes the platform; a Mac's rules are exactly the old ones.
8. **P2, a timed-out CLI could still be writing**: on Windows the timeout is reported once taskkill has ended the whole tree.
9. **P2, the smoke fixtures' cleanup used `ps`**: on Windows a test's Electron is ended with its tree by taskkill.
10. **P2, Windows releases skipped the required-update stamp** (plan 95): `package-win.mjs` stamps `minimumVersion` into the channel file.
11. **P2, the Windows smoke could misread the bridge's output**: it reads it whole after `close`.
12. **P3, a close that couldn't save said nothing**: a message now says the window stayed open with the draft in it.

**Mac smoke**: with the series packaged, the Mac smoke suite has 74 passing and 9 failing; `main`'s own build (414439221) fails the same 9 on this machine (stale expectations such as Lumen as the default style, and this Mac's Spanish system language in the mailbox gate), so none comes from this series.

## Revisions after Neon's review

Neon (Gemini 4 Neon) gave an opinion of the whole approach and reviewed the code: 15 findings. B1 (the smoke cleanup's `ps`) and B4 (the `minimumVersion` stamp) were already fixed after Astra's review. Fixed now, each with a test where it can have one:

- **B12, the draft job ran on a cancelled run** (`always()`): a nightly cancelled after the Mac and Linux builds would have published. It's `!cancelled()` now, so macOS and Linux releases behave exactly as before; with Windows off, both Windows jobs must be skipped.
- **B3, an earlier ready update let Restart Now run a later rejected download**: the engine keeps the installer its check passed for the current download; installing anything else throws, and the controller brings Terno back. A check that ends after a newer download started changes nothing.
- **B5, a manual install or uninstall ended a running Terno with taskkill**, skipping its coordinated quit (and a tray app has no window for taskkill's polite close). The installer now runs `Terno.exe --terno-quit`, which hands the running copy a quit request (Windows only; a lone request exits at once), waits up to 30 s for that quit, and only then falls back to electron-builder's check. It also ends this user's `terno-mcp.exe` sessions, which would otherwise keep the bridge's file from being replaced.
- **B6**: the installer grants `ALL APPLICATION PACKAGES` as well as `ALL RESTRICTED APPLICATION PACKAGES`.
- **B8, reg.exe prints in the console's code page**, garbling a PATH under a non-ASCII user name: the registry's PATHs are read through Windows PowerShell 5.1 in UTF-8.
- **B2, B10, attachments on Windows**: a copy isn't made read-only (an attribute there that can stop the bounded cleanup deleting it; the Mark of the Web already opens Office files in Protected View), and its name is at most 100 bytes so the path stays under Windows' 260 characters, still never a reserved name once shortened.
- **B11**: a window brought back from the tray (its icon, the Start menu) comes to the front once painted.
- **B14**: a busy pipe is retried until the 2 s bound, not once.
- **A2, Windows toasts have no subtitle**, so a mail's subject or a code's sender would vanish: on Windows it leads the body.

Not taken, with reasons:

- **B7, matching the publisher's CN only**: electron-builder writes the CN as `publisherName` and electron-updater matches the same way; a public CA issues a code-signing certificate for that CN only to the validated organization. RELEASING.md asks for the CN.
- **B9, Claude Desktop from the Microsoft Store (MSIX)**: its virtualized config path isn't documented, and one-click agents use documented paths only (plan 330); the Windows path used is the one Claude's documentation gives.
- **B13, Windows source maps to Sentry**: without the CLI the upload warns and the maps stay in the run's artifact for 90 days (`pnpm diag:symbolicate`); the CLI's installer is Unix-only. Follow-up.
- **B14's unbounded pipe write**: the POSIX bridge's socket write blocks the same way; the app reads continuously.

Neon's opinion of the approach (section A), ranked, kept here as the follow-ups that matter most before Windows reaches users:

1. **Window chrome.** With the system title bar, the sidebar's 52 px top band (the Mac's title bar line, kept on Linux by plan 189) sits under it: a doubled bar. A Windows design with `titleBarOverlay` (the native buttons drawn over the app's own bar, in the theme's colors) is the fix; it changes how a main screen looks, so it goes through the UI rating (plan 158). Alt also shows the hidden menu bar.
2. **Code notices' Copy button** needs a toast template (`toastXml`) on Windows; today the code shows without it.
3. **Window size, position and maximized state** are lost when the window closes to the tray (macOS doesn't keep them either, but Windows closes far more often).
4. **Start at sign-in** (`setLoginItemSettings`, started in the tray), so notifications survive a reboot; and an unread mark on the tray icon itself.
5. **Default email app** (`mailto`, RegisteredApplications).
6. Windows keys: Ctrl+Shift+V (paste as plain text), F5, F3, Alt+Left/Right, Ctrl+Y.
7. Type on ClearType at 100–150 % scaling; the "system" typeface reaching Segoe UI.
8. An x64 copy on Windows on Arm stays x64 across updates; corporate root CAs (`--use-system-ca` for the backend, once Electron's Node is confirmed to take it); an "also remove my mail" choice on uninstall.
9. **Before turning Windows on**, a hands-on pass on real Windows 10 and 11 (100/125/150 % scaling, light and dark, two monitors, a non-ASCII user name): nothing in this series has run on Windows yet.
