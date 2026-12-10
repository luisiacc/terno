# Plan 368: Terno in the Microsoft Store

## Request

> 10 a month? no fucking way, tell me another way that's ree

> ok and if we do that do we have to redirect people to it or can we allow them to download the file?

> ok lets do the store

Plan 365 signed Windows installers through Azure Artifact Signing (about $10 a month). The owner turned that down.
The free route is the Microsoft Store. Registration is free for individuals and, since May 2026, for companies. The
Store re-signs MSIX packages with Microsoft's own certificate after certification, so Terno needs no certificate.
terno.app downloads the Store's **web installer**, a small Microsoft-signed `.exe` that installs Terno through the Store
without opening it (plan 367, the site). This plan is the app side: an MSIX package, and what changes when Terno runs
packaged.

## Owner decisions

- **Windows ships through the Store**, not Azure-signed NSIS installers. Plan 365's NSIS path stays as it is (off until
  `TERNO_RELEASE_WINDOWS` is set), so nothing is removed.
- **macOS must not change at all** (plan 365's rule). Every change here is behind `win32` and, inside that, behind the
  package check, or in Windows-only files.

## What exists

- Plan 365 builds Windows' app (`package-win.mjs`):
  - one `win-unpacked` / `win-arm64-unpacked` folder per architecture, which the NSIS installers carry
  - the agents' bridge `resources\bin\terno-mcp.exe`, built with llvm-mingw
  - the profile in `%LOCALAPPDATA%\Terno` (`profile.ts`)
  - the tray, and the AppUserModelID `dev.terno.mail`
  - updates through `NsisUpdater` when the build is signed (`updates/policy.ts`, `probe()`)
- Plan 366 adds:
  - **Start at sign-in** (`login-item.ts`, the registry's Run key through Electron, `--terno-at-login`)
  - **Default email app** (`default-mail-win.ts`). The installer registers a ProgID, Capabilities and
    RegisteredApplications in HKCU, and Settings opens `ms-settings:defaultapps?registeredAppUser=Terno`.
- The NSIS installer (`installer.nsh`) also:
  - registers `terno://` in HKCU
  - grants the AppContainer read access on the install folder
  - asks a running Terno to quit before installing
- Plan 330's one-click agents write each agent app's own config with the bridge's absolute path:
  - Claude Desktop: `%APPDATA%\Claude\claude_desktop_config.json`, written as a temp file, then a rename
  - Claude Code: `claude mcp add`
  - Codex: `codex mcp add`, which writes `%USERPROFILE%\.codex\config.toml`

## What the Microsoft docs say (the rules this plan builds on)

- **The Store signs MSIX packages** after certification, at no cost; an `.exe`/`.msi` submission must be signed by the
  publisher ([code signing options](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options),
  [Sign an MSIX package](https://learn.microsoft.com/en-us/windows/msix/package/signing-package-overview)). So Terno
  submits MSIX.
- **A packaged desktop app runs with some virtualization**
  ([behind the scenes](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes)):
  - **Files in AppData:** on Windows 10 1903 and later, new files and folders created in AppData go to a private
    per-user, per-app location, which the app sees merged into AppData. They're removed when the app is uninstalled.
    Changes to files that already exist go to the real files, and reads fall back to the real AppData.
  - **HKCU:** writes are copied on write to a private location.
  - Turning this off takes the `unvirtualizedResources` restricted capability with
    `desktop6:FileSystemWriteVirtualization`. Microsoft says that capability is "almost never approved" for the Store
    and meant for certain games ([desktop6:FileSystemWriteVirtualization](https://learn.microsoft.com/en-us/uwp/schemas/appxpackage/uapmanifestschema/element-desktop6-filesystemwritevirtualization),
    [capability declarations](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/app-capability-declarations)).
    Flexible virtualization needs Windows 11 and the same capability. **Terno doesn't ask for it**, and the design
    lives with virtualization.
- **Start at sign-in** is a manifest **startup task**
  ([StartupTask](https://learn.microsoft.com/en-us/uwp/api/windows.applicationmodel.startuptask),
  [desktop:StartupTask](https://learn.microsoft.com/en-us/uwp/schemas/appxpackage/uapmanifestschema/element-desktop-startuptask)):
  - `Enabled="true"` would turn it on at the first launch, which Terno never does unasked (plan 366), so it's
    `Enabled="false"`.
  - A packaged desktop app turns it on with `RequestEnableAsync`, with no consent dialog, reads it with `GetAsync` and
    `State`, and turns it off with `Disable`.
  - When the user turned it off in Task Manager or Settings (`DisabledByUser`), only they can turn it back on.
  - `uap5:Extension` with `Category="windows.startupTask"` takes `uap10:Parameters`, the command line for desktop apps
    with package identity ([uap5:Extension](https://learn.microsoft.com/en-us/uwp/schemas/appxpackage/uapmanifestschema/element-uap5-extension)).
    That carries `--terno-at-login`.
- **Protocols** (`terno`, `mailto`) are manifest extensions. A full-trust app gets parameters on activation
  ([packaging extensions](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/desktop-to-uwp-extensions)).
  Electron says `setAsDefaultProtocolClient` registers nothing other apps can see in a Store app
  ([electron.d.ts](../../node_modules/electron/electron.d.ts)).
- **Default apps page:** `ms-settings:defaultapps?registeredAUMID=<AUMID>` opens a packaged app's own page on Windows 11
  (21H2/22H2 with the 2023-04 update, or later). It's for apps whose manifest declares `uap:Protocol`
  ([Launch the Default Apps settings page](https://learn.microsoft.com/en-us/windows/apps/develop/launch/launch-default-apps-settings)).
- **Execution alias:** an `Application` can have one alias ([packaging extensions](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/desktop-to-uwp-extensions)).
  A console program declares `desktop4:Subsystem="console"`. The alias appears in
  `%LOCALAPPDATA%\Microsoft\WindowsApps`, which doesn't change from version to version.
- **Electron** sets `process.windowsStore` to `true` when the app runs as an MSIX package
  ([electron.d.ts](../../node_modules/electron/electron.d.ts), `windowsStore`).
- **Paying outside the Store:** non-game PC apps may use "a secure third-party purchase API" for digital items. They
  identify the provider, authenticate the user, meet PCI DSS (Stripe does), and say so in Partner Center at submission
  ([Store Policies 10.8.1](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)). Pro (plan 85) is
  bought on terno.app through Stripe, so it's allowed, and the submission says so.
- **Identity:** Partner Center's Product identity page gives `Package/Identity/Name`, `Package/Identity/Publisher` and
  `Package/Properties/PublisherDisplayName`. The manifest must carry them exactly, and its display name must be the
  reserved name ([Store readiness checklist](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist)).
- **Registration:** free for individuals ([Sept 2025](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/))
  and for companies through storedeveloper.microsoft.com ([May 2026](https://blogs.windows.com/windowsdeveloper/2026/05/07/publish-to-microsoft-store-as-a-company-now-with-free-registration-and-faster-onboarding/)).
  The older sign-up page still lists $99 for companies, so the owner checks the page at sign-up.

## Design

### 1. The package: `pnpm dist:win:store`

`apps/desktop/scripts/package-win-store.mjs` builds one **MSIX per architecture**, `Terno-<v>-win-x64.msix` and
`Terno-<v>-win-arm64.msix`. Partner Center takes several packages in one submission and serves each device its own, so
there's no bundle.

**The app, as NSIS builds it.** It reuses plan 365's staging (`stageApp`, `stageBridges`, `commonConfig("win32")`) and
packages with electron-builder's `dir` target. That gives the same `Terno.exe`, `resources\app.asar`, bridge, fuses and
checks (`assertWinExecutable`, `assertFuses`). The NSIS step is shared code, not copied: `package-win.mjs` and the Store
script both use `win-app.mjs` (`wantedArches`, `winAppConfig`, `assertWinApp`); the NSIS-only checks (app-update.yml,
the publisher, the installer, the channel file) stay in `package-win.mjs` (Codex #7).

**The layout, written by Terno (`store-manifest.mjs`), not electron-builder's appx target.**
- electron-builder's template has one `Application`, no startup-task parameters and no alias. It also needs Windows, a
  Parallels VM, or pwsh with wine.
- A pure `storeManifest({ identity, version, arch, languages })` returns `AppxManifest.xml` and is unit-tested.
- `writeLayout` lays out, per architecture:
  - `app\…`: the unpacked app
  - `AppxManifest.xml`
  - `assets\…`: the tile and logo PNGs, generated once from `icon.png` and committed under `resources/appx/`
  These steps run on any OS.
- **Packing** is `makeappx pack /d <layout> /p <msix> /o`, which runs on Windows only:
  - on CI, the Windows SDK's `makeappx.exe`
  - elsewhere, `TERNO_MAKEAPPX` names a copy
  Off Windows without it, the script stops after the layout and says how to pack.
- After packing, the script checks:
  - that the package is a zip with `AppxManifest.xml`, `AppxBlockMap.xml` and `[Content_Types].xml`
  - that its manifest is the one written
  - that it holds `app\Terno.exe` and `app\resources\bin\terno-mcp.exe` for the right PE machine

**The manifest:**
- `Identity`:
  - `Name` and `Publisher` from `apps/desktop/store.json` (Partner Center's values, which aren't secret: anyone can
    read them from the Store)
  - `Version` is `<major>.<minor>.<patch>.0` (the Store requires revision 0)
  - `ProcessorArchitecture` is `x64` / `arm64`
- `PublisherDisplayName` and `DisplayName` (`Terno`) come from `store.json` too. With `store.json` unfilled the build
  refuses, unless `TERNO_STORE_TEST_IDENTITY=1`, which uses `CN=Terno Test` / `Terno.Test` for sideloading.
- `TargetDeviceFamily Windows.Desktop`, `MinVersion 10.0.19041.0` (Windows 10 2004, the first with `uap10`).
- Capabilities: `runFullTrust` (every packaged desktop app; the Store approves it routinely) and `internetClient`.
- **Application `Terno`:** `app\Terno.exe`, `Windows.FullTrustApplication`, visual elements and tiles. Its extensions:
  - `uap3:Protocol Name="terno"` and `Name="mailto"`, `Parameters="-- &quot;%1&quot;"`, as the installer's command line.
    `LinkReceiver.argv` already reads either form.
  - `uap5:Extension Category="windows.startupTask"`, `Executable="app\Terno.exe"`,
    `uap10:Parameters="--terno-at-login"`, `uap5:StartupTask TaskId="TernoAtSignIn" Enabled="false"
    DisplayName="Terno"`.
  - `uap5:Extension Category="windows.appExecutionAlias"` with `Executable="app\resources\bin\terno-mcp.exe"` and
    `uap5:AppExecutionAlias desktop4:Subsystem="console"` → `terno-mcp.exe`: the agents' bridge, declared by the app
    itself with the bridge as the extension's executable (as Windows Terminal declares `wt.exe`).
- **One application only.** The first build had a second application, `TernoAgents`, with `AppListEntry="none"`;
  Partner Center refused it at upload (2026-12-10): "se especifica una aplicación desatendida. No tienes permiso para
  crear una aplicación desatendida … la renuncia "HeadlessAppBypass"". An application without a Start entry is a
  headless app, which needs a waiver from Microsoft; an extension on the one application needs none. The application
  carries `desktop4:SupportsMultipleInstances="true"`: Windows refuses a console alias otherwise ("The AppExecutionAlias
  element cannot declare the attribute Subsystem with value console without declaring the attribute
  SupportsMultipleInstances with value true in element Application", seen registering it in the VM). Terno stays one
  copy through Electron's single-instance lock, as the installer's copy does.

### 2. How Terno knows it's the Store's: `process.windowsStore`

The package decides at runtime, not a build flag. The same `win-unpacked` goes into the NSIS installer and the MSIX, and
only the MSIX copy has package identity. That copy:
- must never run the NSIS updater, which would install a second, unpackaged Terno
- must never use HKCU or Run-key registration that virtualization would hide

`isStorePackage(process)` in `apps/desktop/src/store-package.ts` says whether this copy is the Store's (`win32` and
`process.windowsStore === true`). The package family name comes from Windows (`GetCurrentPackageFamilyName`, through the
helper below), never from parsing the install path. (As built, after the revisions.)

**The package helper** `resources\bin\terno-package.exe` (`native/terno-package.c`, llvm-mingw, only in the MSIX): verbs
`family`, `startup-state`, `startup-enable`, `startup-disable`; one line out; the task id fixed in the binary; run with
`SystemRoot` as its whole environment, 10 s and 256 bytes at most, one call at a time (`StorePackage`). It calls WinRT's
`StartupTask` through the ABI (RoGetActivationFactory, IAsyncInfo's status, IAsyncOperation's GetResults), so it needs
neither PowerShell (blocked in S mode) nor .NET. A failure is "unknown": the login row hides and a bridge path falls back
to the PATH alias.

### 3. What changes for a packaged copy

**Updates.**
- `unsupportedReason` gains a `"store"` reason: a packaged Windows copy reports it before the signature check. The
  controller then never touches the network (as for every unsupported copy).
- The Store updates Terno.
- The copy:
  - About says "Updates come from the Microsoft Store" with the line "Windows keeps Terno up to date through the
    Microsoft Store."
  - A manual check says the same.
  - Settings' update switches stay hidden, as for any copy that can't update itself.
- The new `UnsupportedReason` value is a type change in `@terno/core/updates` plus en and es copy. macOS never produces
  it.

**The profile** (revised, Codex #2): the Store copy keeps it in `%USERPROFILE%\.terno` (`storeProfile`), outside
AppData, where nothing is virtualized.
- Uninstalling keeps it, like NSIS: unsent drafts and queued sends have no other copy.
- Attachments Terno opens and files it saves for agents live under the profile, so Photos, an editor or an agent sees
  them (in AppData they'd be in the package's private folder, invisible to other apps).
- Not Documents: OneDrive's folder backup syncs it, and SQLite mustn't live in a synced folder.
- **Why the home folder and not a documented Windows location** (for review): every per-user place Windows documents
  for app data fails one rule. `%LOCALAPPDATA%`/`%APPDATA%` are virtualized for a packaged app (new files go to the
  package's private copy, which an uninstall deletes and other apps can't see); `ApplicationData.LocalFolder` is that
  same private copy; `%ProgramData%` is shared by every user; Documents is synced. A folder in the user's profile root
  is the one place that is real, per user and unsynced. The dot name follows tools that already keep data there
  (`.vscode`, `.docker`, `.claude`); Windows doesn't hide it. The cost: Windows doesn't list it
  under the app, so the privacy policy and the uninstall copy must name it.
- Electron's own caches (`sessionData`, logs) stay in AppData's private folder and go at uninstall, which is right for
  caches.

**Start at sign-in** (`login-item.ts`). The Store copy can't use the Run key: an HKCU write is virtualized and Windows
never sees it. A `StoreLoginItem` keeps `LoginItem`'s shape (`state()`, `set(on)` → `{ can, on, blocked }`), so IPC and
Settings don't change.
- It drives the manifest's startup task through `StartupTask`'s WinRT API: `GetAsync("TernoAtSignIn")`, `State`,
  `RequestEnableAsync`, `Disable`, through the package helper (§2; revised from PowerShell, Codex #8).
- The helper runs inside Terno's package (a packaged app's children keep its identity), which `StartupTask` needs.
  **VM-checked.**
- State mapping (revised, Codex #9), `stateOfStartupTask`:
  - `Enabled` → on; `Disabled` → off
  - `DisabledByUser` → `blocked`, `managed: "windows"`: only the user can turn it back on, in Windows' Startup apps; the
    switch is disabled and the row says where
  - `EnabledByPolicy` / `DisabledByPolicy` → `managed: "policy"`: "Your organization manages this setting."
  - no answer → the row isn't shown
- `set(on)` asks only when the task is Terno's to change and differs, then reads the state back: what Windows says,
  never what was asked. One helper call at a time, 10 s each; nothing runs at launch.
- A Store launch at sign-in carries `--terno-at-login` (`uap10:Parameters`), which `atLogin(argv)` already reads.
- NSIS and macOS keep `LoginItem` (`app.ts` picks one by `storePackage`).

**Default email app** (`default-mail-win.ts`).
- The manifest's `mailto` protocol makes Terno a choice. There are no registry writes (the installer's don't run).
- `state()`: who opens `mailto:` comes from `getApplicationInfoForProtocol` as before. The compared path is the
  packaged `Terno.exe`. **VM-checked:** what Windows answers for a packaged handler. If it names something else, the
  comparison follows what Windows says.
- `make()` opens `ms-settings:defaultapps?registeredAUMID=<PFN>!Terno` on build 22621 or later (Windows 11 22H2 with
  the April 2023 update, Codex #10) when the PFN is known, and `ms-settings:defaultapps` otherwise.

**`terno://`**: the manifest's protocol. The installer's HKCU keys don't exist; nothing else changes.

**Notifications and the AUMID.** A packaged app's notifications and taskbar button belong to its package's AUMID
(`<PFN>!Terno`). Setting `dev.terno.mail` would point Windows at an id no shortcut or package carries. So the Store
copy doesn't call `app.setAppUserModelId`. The Run-key name `dev.terno.mail` stays NSIS's.

**The agents' bridge.**
- The package's folder name has the version in it, so an agent's config that named `…\WindowsApps\…\terno-mcp.exe`
  would break at the next update.
- The Store copy hands out the package-qualified alias, `%LOCALAPPDATA%\Microsoft\WindowsApps\<PFN>\terno-mcp.exe`
  (Codex #4): stable across updates, and no other package's alias of the same name can take it. Without the PFN it's the
  PATH alias, `…\WindowsApps\terno-mcp.exe`. One `bridgeCommand()` in `app.ts` answers both the one-click rows
  (`AgentApps`, made on first use) and Settings' by-hand steps (`terno:agent-info`).
- Each entry carries `TERNO_USER_DATA` = the profile (`%USERPROFILE%\.terno`), so the bridge finds `agent.pipe` and the
  token however it's started.
- **Codex** (`%USERPROFILE%\.codex`) and **Claude Code** (`claude mcp add`, `%USERPROFILE%\.claude.json`, and the
  skill in `%USERPROFILE%\.claude\skills`) live outside AppData, so they aren't virtualized and nothing changes.
- **Claude Desktop** keeps `%APPDATA%\Claude\claude_desktop_config.json`, in AppData. Terno's temp file and rename
  would create a new file, which goes to Terno's private folder, so Claude Desktop would never see it. An in-place write
  would reach the real file but lose the atomic rename. Revised (Codex #1): the Store copy never writes it. The row reads
  "elsewhere" ("Claude Desktop keeps its settings somewhere Terno doesn't change. Set it up by hand."), and the by-hand
  steps show the alias path. `AgentAppsHost.store`.

**The tray, windows, attachments, safeStorage:**
- **The tray, windows and attachments:** no change. Zone.Identifier and the temp folder are outside AppData's
  virtualization rules, or the same. VM-checked.
- **safeStorage:** DPAPI is per user and Electron's key lives in the profile's `Local State`, so it works the same.
- **The AppContainer read grant** NSIS makes isn't needed. The WindowsApps folder already grants `ALL APPLICATION
  PACKAGES` read and execute. VM-checked: the renderer starts.
- **Quitting:** `--terno-quit` stays NSIS's. A Store update of a running app is Windows' and the Store's to handle. Its
  behaviour with a tray app running isn't documented, so it's not testable before a real Store release. It's a
  follow-up (below).

### 4. Store policy and the listing

- **Payments:** Pro through Stripe on terno.app (10.8.1, a non-game PC app). Declare the third-party purchase API in
  the submission.
- **Privacy policy URL:** https://terno.app/privacy/ (required, because Terno handles personal data).
- **Age rating:** Partner Center's IARC questionnaire. An email client with no user-to-user features of its own
  normally rates 3+/Everyone; the owner answers it.
- **Certification (WACK):**
  - the manifest's schema, its capabilities (runFullTrust: say "desktop app" in the notes) and its version
  - a package that launches; no crash at start
  - Electron apps pass it routinely
  - the in-app updater is off in the Store copy (above)
- **Notes for certification:** Terno needs an email account to show anything, and the demo mailbox is only a launch
  flag (`--demo`), which a Store app's tester can't pass. So the notes give a throwaway test mailbox made for the
  testers (never the owner's), and say Pro is bought on terno.app.

### 5. Releases

- `RELEASING.md` → "Windows (Microsoft Store)". After a stable release is published:
  - `pnpm release:store v<version>` checks the release is published and stable, then starts
    `.github/workflows/store.yml` from main (workflow_dispatch, `version` input)
  - the workflow runs on `windows-2025` in the `release` environment (for the Google and Microsoft client ids that
    every build carries; no Azure)
  - it checks out `refs/tags/v<version>`, and `release-ci.mjs store-check` confirms through GitHub's API that the
    release is published and stable, that HEAD is the tag's commit, and that package.json says the version (Codex #6)
  - `release.mjs build-store` builds, packages, packs and checks both MSIX files; it refuses `TERNO_VERSION`, a nightly,
    `TERNO_WIN_ARCH`, the test identity and `TERNO_WIN_SIGN`
  - it keeps both as the run's `store-packages` artifact
- The owner downloads the artifact and uploads both `.msix` files in Partner Center → the app → a new submission →
  Packages, then submits.
- The Store submission API can automate this later (follow-up).
- **Nightlies never go to the Store.** `build-store` refuses a nightly version and a dirty tree.

### 6. The owner's to-dos

1. Register as a company at https://storedeveloper.microsoft.com (Luisiacc LLC). Check that the page shows no fee.
   Microsoft verifies the company, which can take a few days.
2. Partner Center → Apps and games → New product → MSIX or PWA app → reserve the name **Terno**. If it's taken, reserve
   "Terno Mail" or similar, and tell me the name. Done 2026-12-10: "Terno" was taken, so the product is **Terno Mail**
   (Store ID `9NCTJ9CCJTF8`), and `store.json` holds its identity with `displayName` "Terno Mail".
3. In the new app → Product management → **Product identity**, copy three values into `apps/desktop/store.json`:
   - Package/Identity/Name
   - Package/Identity/Publisher (`CN=…`)
   - Package/Properties/PublisherDisplayName
   Then commit. These are public values.
4. Fill in the listing:
   - the description (from the site's copy), screenshots (from `pnpm --filter @terno/site shots`), and category
     Productivity
   - privacy policy https://terno.app/privacy/ and support https://terno.app
   - age rating (IARC), pricing Free, markets
   - Properties → declare the third-party purchase API (Stripe), and say in Notes for certification that Pro is bought
     on terno.app and the app works fully without it
   - Notes for certification: a throwaway test mailbox made for Microsoft's testers (never your own), with its sign-in
   - Submission options → restricted capabilities: `runFullTrust`, "Terno is a desktop (Win32) app packaged as MSIX"
5. After the next stable release: `pnpm release:store v<version>`, download the run's artifact, and upload both `.msix`
   files to a new submission. Certification takes a few hours to a few days.
6. Once it's live, give me the Store product ID (Product identity → Store ID, 12 characters) for the site's web
   installer link (plan 367).
7. **Before `WINDOWS_STORE` is set on the site (plan 367, a follow-up there, not on this branch):** the site's Windows
   privacy sentence (en and es, in `apps/site`'s copy) names `%LOCALAPPDATA%\Terno` as the folder to delete. The Store's
   copy keeps its profile in `%USERPROFILE%\.terno`, so the sentence must name that folder (and keep
   `%LOCALAPPDATA%\Terno` only for an installer copy, if the site still offers one).

## Tests

- `store-manifest.test.ts` (unit):
  - the manifest for x64 and arm64: identity, version `x.y.z.0`, MinVersion, capabilities
  - both protocols with their parameters
  - the startup task with `Enabled="false"` and `--terno-at-login`
  - one application, whose extensions include the bridge's console alias with the bridge as its executable (no
    second, headless application)
  - XML escaping of identity values
  - a refusal for an empty `store.json` without the test identity, and for a nightly or a version with a fourth part
- The layout's file mapping: assets present, PNG sizes read from their headers.
- `store-package.test.ts`: `storePackage` on win32 with and without `windowsStore`, never on darwin. The PFN from an
  install path, and null for a path that doesn't parse.
- `updates/policy.test.ts`: `"store"` for a packaged Windows Store copy, ahead of the signature check. macOS and NSIS are
  unchanged.
- `login-item.test.ts`:
  - `StoreLoginItem` maps each `StartupTaskState`, with an injected runner
  - set on and off, one call at a time
  - a timeout or unreadable answer reads as off and can-toggle
  - the script is fixed: no argument reaches it
- `default-mail-win.test.ts`: the `registeredAUMID` link when packaged with a PFN, and the plain one without.
- `agent-apps.test.ts`: the Store copy's command is the alias path. Claude Desktop in place:
  - writes over an existing file and keeps the backup
  - refuses an absent file with the new error
  - "changed" when the file changed
  - NSIS and macOS still use the temp file and rename
- `updates` copy (web): `unsupportedText("store")` and About's title.
- `release-ci.test.ts`: `store.yml`:
  - dispatch only, with a tag input
  - resolves the release from main's scripts, checks out its SHA, and holds no Azure secret
  - actions pinned, no secret in `run:`
  - uploads the two `.msix`
  - `build-store` refuses nightlies
- i18n: en and es for every new key.

**The VM** (Windows 11 on Arm, UTM, through `vm.sh`) runs a sideloaded arm64 package, signed with a throwaway test
certificate (`CN=Terno Test`) trusted in the guest only, in Developer Mode. It uses the demo mailbox (`TERNO_DEMO=1`,
`TERNO_DEMO_FILES=1` as user environment variables, since a Start-menu launch takes no arguments), and an empty
non-demo profile with no account for the switches the demo hides (start at sign-in, agents, default app). It checks:
- install and start; the tray; close and reopen
- `terno://` and `mailto:` links from Run
- start at sign-in on and off, a sign-out and sign-in, the tray start
- the default-apps page and state
- the bridge through the alias, set up in Codex, Claude Code (if installable) and Claude Desktop's config
- attachments open and save
- About's update row
- quit, and uninstall

## Perf

No hot path changes:
- One `process.windowsStore` read at start.
- The helper (`terno-package.exe`) runs only when Settings → General shows the start-at-sign-in row, the user flips
  it, or Agents asks for the bridge's command; never at launch unless Terno set agents up before.
- The package adds no idle work.

## Out of scope (follow-ups)

- **A Store update while Terno runs in the tray.** How the Store closes a running full-trust app to update it isn't
  documented for tray apps. Check it on the first real Store update, and if it waits forever, handle Restart Manager's
  close or offer "Restart to update" through `StoreContext`.
- **Automating submissions** with the Store submission API (an Entra app associated with Partner Center).
- **Scaled and unplated taskbar icons** (`resources.pri` via makepri): the first package carries single-size assets.
- A CI smoke of the installed MSIX (needs a signed test install on the runner).
- winget.
- A smoke test that installs both NSIS and Store copies on one account.

## Revisions after the Codex review

Codex read the plan against the code. Each of its twelve points, and what changed:

1. **Claude Desktop in place could erase its config, and the backup would keep others' secrets.** Agreed. The Store copy
   never writes Claude Desktop's config. Its row reads "elsewhere" (the existing status: "Claude keeps its settings
   somewhere Terno doesn't change. Set it up by hand.") and offers the hand setup, which copies only Terno's entry.
   No backup is made.
2. **Losing the profile at uninstall is avoidable.** Agreed. The Store copy's profile is **`%USERPROFILE%\.terno`**,
   outside AppData, so it isn't virtualized: it survives an uninstall as NSIS's does, and other processes see real
   files. Documents was rejected because OneDrive's folder backup syncs it, and SQLite mustn't live there. NSIS keeps
   `%LOCALAPPDATA%\Terno`, and macOS is unchanged. `profile.ts` picks the folder; the backend, the bridge
   (`TERNO_USER_DATA` in each agent's entry) and Opened Attachments all follow `userData`.
3. **Opened attachments and agent files under a virtualized profile can't be found by an unpackaged viewer or agent.**
   Fixed by 2: both live under `userData`, now a real folder. The VM checks that Photos, Notepad and an agent read the
   bytes, and that the Mark of the Web is still there.
4. **Two producers of the bridge command, and a global alias names no owner.**
   - One resolver, `bridgeCommand()` in `app.ts`, now serves both `AgentApps` and `terno:agent-info`.
   - The Store copy's command is the **package-qualified alias**, `%LOCALAPPDATA%\Microsoft\WindowsApps\<PFN>\terno-mcp.exe`.
     It names its package, and Windows keeps it across updates.
   - The PFN comes from Windows (`GetCurrentPackageFamilyName`, through the helper in 8), not from a path.
   - `bridgeReady` still checks the file. The VM checks the alias path, and an upgrade with a client already set up (12).
5. **"Edit Config once" doesn't establish which file Claude reads.** Moot after 1: the Store copy doesn't write it.
6. **The Store build must be tied to a published release.** `store.yml` first resolves the tag through GitHub's API
   from the workflow's own code: it must be an exact `vX.Y.Z`, a published release, neither a draft nor a prerelease.
   Then it checks out that tag's commit and verifies that `HEAD` is that commit and `package.json`'s version is X.Y.Z.
   `build-store` refuses `TERNO_VERSION` and has its own `PHASE_SECRETS` entry: the Google and Microsoft client ids,
   no Azure secret.
7. **`app-update.yml` only exists for NSIS.** The shared step (`packageWinApp`) checks staging, PE, resources and fuses.
   The updater file, publisher, installer and channel checks stay in `package-win.mjs`. `probe()` returns `"store"`
   before reading `app-update.yml`, and a test covers it.
8. **PowerShell is blocked in S mode** (Store-only machines, exactly this audience), and the existing runner passes the
   whole environment.
   - The Store copy gets a native helper instead: `terno-package.exe` (`native/terno-package.c`, Windows only, built
     with llvm-mingw like the bridge, packed into the MSIX only).
   - It takes fixed verbs (`family`, `startup-state`, `startup-enable`, `startup-disable`) and prints one word or an
     error code.
   - It calls `GetCurrentPackageFamilyName`, plus `StartupTask` through WinRT's ABI (`RoGetActivationFactory`, the
     interface ids read from Windows' own metadata in the VM).
   - It's spawned with an allow-listed environment (`SystemRoot`), bounded output and a 10 s bound.
   - A failure is **unavailable**: the row isn't shown, and a `set` re-reads, so a denied change never looks done.
9. **The row can't show policy.** `LoginItemState` gains `managed?: "windows" | "policy"`:
   - `DisabledByUser` → on, blocked, managed by Windows: "Turned off in Windows Settings → Apps → Startup. Turn it on
     there to open Terno at sign-in again."
   - `DisabledByPolicy` and `EnabledByPolicy` → managed by policy: "Your organization manages this."
   - The switch is disabled while managed, and the row still reads on focus. NSIS never sets `managed`.
10. **Default Apps deep link.** `MaxVersionTested` was already in the manifest (10.0.26100.0). The Store copy uses
    `registeredAUMID=<PFN>!Terno` only on build 22621 (22H2) and later, where the April 2023 update is part of every
    supported servicing level now. Elsewhere it opens the generic page. The AUMID comes from the helper's family.
    NSIS's existing check isn't changed.
11. **Don't hide update controls for every unsupported copy.** Only the Store reason changes what's shown:
    - About's title and the manual check's words say updates come from the Microsoft Store
    - the update preferences group and its search entries are hidden for that reason only
    - macOS's unsupported copies are unchanged, and a test covers both
12. **A running-package upgrade can be tested now.** The VM installs a second test package (`1.1.2.0`) over a running
    `1.1.1.0` with Terno in the tray and an agent session open:
    - first with `-DeferRegistrationWhenPackagesAreInUse`, then quit, and check the new version, a draft and the
      bridge entry
    - then with `-ForceApplicationShutdown` on disposable data
    The results go in the VM rounds below.

## Revisions after the code review

Codex reviewed the series through `a68ac1173` (nine findings). Fixed in `b055a03aa`, each with a regression test that
fails without it, except where noted:

1. **The packed MSIX's directory is ZIP64** (Microsoft's writer always writes the ZIP64 records and puts `0xffffffff`
   in the classic footer), so `zipNames()` would have refused every real package. It now follows the ZIP64 locator to
   the ZIP64 record's count and offset. Test: a ZIP64 fixture. A real SDK-produced MSIX still needs to go through it
   on the first CI run (the local builds use electron-builder's writer).
2. **`store.yml` let the tag's own scripts judge the tag.** It now checks out main, resolves the release with main's
   `release-ci.mjs store-resolve` (an exact `vX.Y.Z`, a published release, not a draft or prerelease, its tag commit a
   40-hex SHA), checks out that SHA, verifies `HEAD` and reads `package.json`'s version as data, and only then runs the
   release's code. The only `${{ inputs` use is one `env:` line. Tests in `release-ci.test.ts`.
3. **No PATH-alias fallback for the bridge.** A failed family lookup leaves the command null: Agents shows "Windows
   didn’t say where Terno’s agent command is. Quit Terno from the tray and open it again, then come back here." (`settings.agents.noCommand`, en and es), one-click
   setup and the other-apps copy are hidden, nothing is cached, and the next open asks Windows again. Test: a failed
   lookup, then a successful retry.
4. **Opposite start-at-sign-in toggles from two windows could interleave.** `StoreLoginItem.set()` runs read, change,
   read back as one transaction on a promise chain. Test: enable and disable at once end disabled, in order.
5. **`build-store` didn't refuse a changed checkout.** It runs `git status --porcelain --untracked-files=normal` first
   and stops on any line (`storeTreeProblems`). Test.
6. **The helper was only tested against a fake runner.** Answered by the VM rounds below, which run `family` and
   `startup-state` inside the package, the helper outside it (must fail), and the switch through the app.
7. **English shell-facing strings in a manifest that lists Spanish.** Every name Windows shows (the protocols, the
   agents application, the description) is now the product's name, which needs no translation. Test.
8. **The helper ran at every Store launch** for the skill refresh. The refresh now skips the Store's copy when
   `agent-apps.json` doesn't exist (Terno never set agents up), so a user who never opened Agents pays nothing.
9. **The helper polls WinRT's async operations every 10 ms instead of registering `Completed`.** Declined: the helper
   lives for one verb and well under a second, the poll is bounded (8 s), and a completion delegate in C needs a
   hand-built COM object for a parameterized interface id per result type, which is more code to get wrong than the
   wake-ups it saves.

## VM rounds

Windows 11 on Arm in UTM, driven by Astra through `vm.sh`, on the VM's local test account, with a throwaway
`CN=Terno Test` certificate trusted in the guest only and Developer Mode on. The local packages were built with
`pnpm dist:win:store` (arm64, `TERNO_STORE_TEST_IDENTITY=1`). Docker hung on the Mac during this work (no container
would start), so the bridge and the helper in those layouts are binaries llvm-mingw built earlier in the series,
copied in by a stand-in for the compiler; the CI build compiles them. Each layout goes to the guest as a zip; the kit
(`store-install.ps1`) joins it, packs it with the SDK's `makeappx`, signs it with `signtool` and installs it with
`Add-AppxPackage`.

**Probe 1 (1a–1d), getting a package in.**
- 1a stopped at the guest's sign-in screen; 1b and 1c found the share at `Z:\share\…` (Z: is the VM folder, not the
  share) and that the elevated shell couldn't see Z: until the files were copied from a normal one.
- 1c: the 148 MB layout hit the WebDAV client's 50 MB file limit. Layouts now go as parts under 45 MB with a SHA-256,
  and the kit joins them with a stream copy and checks the hash. The limit itself was left alone.
- 1d: installed (`INSTALL OK`, Terno.Test 1.1.1.0 arm64, running from its WindowsApps folder, tray icon present).
  That layout was an early build from before `profile.ts`, so it used `%LOCALAPPDATA%\Terno`. It opened the demo
  mailbox an earlier NSIS round had left there, with its two drafts: **a packaged app reads files that already exist
  in AppData through to the real folder**, as Microsoft documents. That's one more reason the Store's copy keeps its
  profile in `%USERPROFILE%\.terno` (§3): a profile under AppData would read an NSIS install's existing files and
  write new ones to the package's private copy, a split no one could follow.
- The two problems that copy showed were `app.unclean_exit` (fatal, main) records from builds `1.1.0+ef98c77385-dirty`
  and `1.1.0+a8b8ad0f44`: the earlier NSIS rounds' VM restarts, left in that profile. Not new.

**Round 2 (the current code, `b055a03`, 1.1.1.0, after a `-Fresh` install).**
- Pass: install; the first run on an empty `%USERPROFILE%\.terno` ("Welcome to Terno"); About says "Updates come from
  the Microsoft Store" with no update preferences and Check for Updates disabled; "Open at sign-in" turns the startup
  task on (Task Manager: Terno, Enabled), and after a Windows sign-out and sign-in Terno starts in the tray with no
  window; turned off in Task Manager, the row is disabled and says "Turned off in Windows Settings → Apps → Startup…";
  `terno://` brings the window forward; Agents shows the package alias
  `…\WindowsApps\Terno.Test_eqsjw5e8t9vn2\terno-mcp.exe` with `TERNO_USER_DATA` = `.terno`, Codex's one-click setup
  works, Claude Desktop reads "elsewhere".
- The probe, inside the package: the helper's `family` → `Terno.Test_eqsjw5e8t9vn2`, `startup-state` → `0`; outside the
  package the helper fails, as it must. WinRT through PowerShell: Disabled → `RequestEnableAsync` Enabled → `Disable`
  Disabled. The bridge through the package alias answers `initialize` and lists the tools.
- Differed: (a) "Choose in Settings…" landed on the general Default apps page, and the `mailto:` chooser listed two
  "Terno" entries: the VM still has the NSIS 1.1.0 install, which registers `mailto` itself. Round 2b settles the page.
  The row then said "Email links in other apps open in Terno" while the *other* copy held them: **fixed**
  (`631ec3294`), it now says "another copy of Terno. Choose this one in Settings, or uninstall the other." A `mailto:`
  picked for the new copy with no account shows "Connect an account to write mail" and keeps the link (plan 313's
  held link), as designed. (b) A Task Manager window left open still showed Enabled after Terno turned the task off,
  while WinRT read Disabled; round 2b settles it. (c) After the deferred update (below) and Quit, the guest restarted
  into the Windows install media's Setup screen.

**Round 2b (recovery, the update, startup, default apps, uninstall).**
- The guest: Setup was cancelled with no key pressed and Windows booted normally (Windows 11 Pro 24H2, 26100.4349).
  The restart was a **bugcheck 0x7E** (`c0000005`) with a minidump, the same code as the guest's earlier crash in plan
  366's round 2b. Likely the guest's virtual drivers under UTM, but **unproven**: the dump wasn't analysed. A bugcheck
  is a fault in kernel-mode code, and nothing in the logs ties it to Terno.
- **Deferred update.** At 18:36 Windows logged "Marking package {1.1.2.0} for deferred registration because {1.1.1.0}
  is still running": `-DeferRegistrationWhenPackagesAreInUse` working as documented. After the reboot no Terno process
  ran and the package still read 1.1.1.0; Terno was started from Start, and a minute later its six processes ran from
  the 1.1.2.0 folder and the bridge's `serverInfo` said 1.1.2. So Windows applied it at the next launch with nothing of
  Terno's running, which is the documented behaviour, not Terno holding it back. Settings kept: same profile, no
  onboarding, Codex still set up, start at sign-in still off. About read "1.1.1 (b055a03)" throughout, which proves
  nothing here: the 1.1.2 test layout was repackaged from the 1.1.1 build, so its main bundle carries 1.1.1 as its
  built-in version (a CI build runs `pnpm build` at the release commit, so a real one matches). Not shown: that Quit
  alone, with Windows left running, lets a pending update apply. Round 2's Quit was followed by the crash. That and
  the Store's own update of a running tray app stay in Out of scope.
- **Start at sign-in:** Terno, a fresh Task Manager, a fresh Settings → Apps → Startup and WinRT agree both ways; an
  already-open Task Manager or Settings window shows the value from when it opened. No change needed.
- **Default apps:** `ms-settings:defaultapps?registeredAUMID=Terno.Test_eqsjw5e8t9vn2!Terno` opens the package's own
  page (MAILTO and TERNO), so the Store copy's link works; `registeredAppUser=Terno` opens the NSIS copy's (MAILTO
  only). The page round 2 saw was the NSIS copy's. Not checked: that Terno reads itself as the default once the Store's
  copy is picked with Always (Electron's protocol query against the package's `Terno.exe` path). The row is honest
  either way ("another copy" or the app's name), so this is left for the first Store install.
- **Uninstall:** `Remove-AppxPackage` removed the package, its Start entry and
  `%LOCALAPPDATA%\Packages\Terno.Test_eqsjw5e8t9vn2`; `%USERPROFILE%\.terno` survived, as designed.
- The logs (install, probe, helper and WinRT outputs) are in the VM folder's `share/installers/store-probe2/results`.

## The first upload (2026-12-10)

- Partner Center refused the x64 package: the second application, `TernoAgents` with `AppListEntry="none"`, is a
  headless app ("HeadlessAppBypass" waiver). The bridge's alias moved onto the one application (§1). Registering that
  in the VM failed until the application declared `desktop4:SupportsMultipleInstances="true"` (0x80080204, a console
  alias needs it). With both, the CI's arm64 layout, its manifest replaced, registered in Developer Mode: one Start
  entry ("Terno Mail"), `terno-mcp.exe` under `WindowsApps` and under the package family's folder, two bridges at once
  through the family path answered `initialize` and `tools/list`, and Start opened twice left one Terno main process.
- Codex's review of the fix found no defect; it tightened the manifest test (the application's executable, the
  alias's bridge executable and console subsystem). Not rechecked under the new attribute: a link opened while the
  Store copy runs (the second process hands it over by Electron's single-instance lock, as the installer's copy does).
- CI: the Windows jobs check out without `core.autocrlf` (pnpm refused the CRLF patches) and unpack llvm-mingw with
  Windows' own `tar` (one runner had no `unzip`).
