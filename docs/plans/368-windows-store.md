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
script both call one `packageWinApp({ arches, targets })` that holds the electron-builder config and the per-architecture
checks.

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
- **Application `TernoAgents`:** `app\resources\bin\terno-mcp.exe`, `desktop4:Subsystem="console"`,
  `desktop4:SupportsMultipleInstances="true"`, `AppListEntry="none"` (no Start entry). Its one extension is
  `uap5:AppExecutionAlias` → `terno-mcp.exe`.

### 2. How Terno knows it's the Store's: `process.windowsStore`

The package decides at runtime, not a build flag. The same `win-unpacked` goes into the NSIS installer and the MSIX, and
only the MSIX copy has package identity. That copy:
- must never run the NSIS updater, which would install a second, unpackaged Terno
- must never use HKCU or Run-key registration that virtualization would hide

One helper, `storePackage(process)` in `apps/desktop/src/store-package.ts`, says whether this copy is the Store's
(`win32` and `process.windowsStore === true`) and finds the Package Family Name. The PFN is read from the install path
`…\WindowsApps\<PackageFullName>\app\Terno.exe`: the full name's format `Name_Version_Arch_ResourceId_PublisherId` is
documented, and the PFN is `Name_PublisherId`. When the path doesn't parse, the PFN is null.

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

**The profile** stays `%LOCALAPPDATA%\Terno` by path, so nothing in the code moves.
- Under virtualization its new files go to the package's private folder, which Terno sees as `%LOCALAPPDATA%\Terno` and
  so does the bridge (also packaged).
- The consequence, which can't be avoided without the restricted capability: **uninstalling the Store copy removes the
  profile**, including unsent drafts and queued sends, where NSIS keeps it. That's how every Store app works, and
  Windows' uninstall dialog says the app's data goes with it. Plan 365's rule ("local-only data has no other copy") is
  why NSIS keeps it; the Store can't, and the plan says so rather than hiding it.
- A profile an NSIS copy already wrote would be read through the fallback, and only changes to its existing files would
  reach the real folder. Windows never shipped as NSIS (no stable release carried it), so no one has one. Installing
  both on one account is out of scope.

**Start at sign-in** (`login-item.ts`). The Store copy can't use the Run key: an HKCU write is virtualized and Windows
never sees it. A `StoreLoginItem` keeps `LoginItem`'s shape (`state()`, `set(on)` → `{ can, on, blocked }`), so IPC and
Settings don't change.
- It drives the manifest's startup task through `StartupTask`'s WinRT API: `GetAsync("TernoAtSignIn")`, `State`,
  `RequestEnableAsync`, `Disable`.
- Node has no WinRT, so a fixed PowerShell script makes the call (`%SystemRoot%\System32\WindowsPowerShell\v1.0\
  powershell.exe -NoProfile -NonInteractive -EncodedCommand`, by absolute path, no input interpolated). It loads the
  WinRT type the way .NET Framework desktop apps do.
- The child runs inside Terno's package (a packaged app's children keep its identity unless created with a breakaway
  attribute), which `StartupTask` needs. **VM-checked before building on it.**
- State mapping:
  - `Enabled` and `EnabledByPolicy` → `on`
  - `Disabled` → off
  - `DisabledByUser` and `DisabledByPolicy` → `on` and `blocked`. The row already says where to turn it back on.
- One call at a time, each bounded at 15 s.
- The result is cached until the next `set` or a fresh read when Settings → General opens. A read is a PowerShell
  start, about half a second to a second, so it never runs at launch.
- A Store launch at sign-in carries `--terno-at-login` (`uap10:Parameters`), which `atLogin(argv)` already reads.
- NSIS and macOS keep `LoginItem` (`app.ts` picks one by `storePackage`).

**Default email app** (`default-mail-win.ts`).
- The manifest's `mailto` protocol makes Terno a choice. There are no registry writes (the installer's don't run).
- `state()`: who opens `mailto:` comes from `getApplicationInfoForProtocol` as before. The compared path is the
  packaged `Terno.exe`. **VM-checked:** what Windows answers for a packaged handler. If it names something else, the
  comparison follows what Windows says.
- `make()` opens `ms-settings:defaultapps?registeredAUMID=<PFN>!Terno` on Windows 11 when the PFN is known, and
  `ms-settings:defaultapps` otherwise.

**`terno://`**: the manifest's protocol. The installer's HKCU keys don't exist; nothing else changes.

**Notifications and the AUMID.** A packaged app's notifications and taskbar button belong to its package's AUMID
(`<PFN>!Terno`). Setting `dev.terno.mail` would point Windows at an id no shortcut or package carries. So the Store
copy doesn't call `app.setAppUserModelId`. The Run-key name `dev.terno.mail` stays NSIS's.

**The agents' bridge.**
- The package's folder name has the version in it, so an agent's config that named `…\WindowsApps\…\terno-mcp.exe`
  would break at the next update.
- The Store copy hands out the alias, `%LOCALAPPDATA%\Microsoft\WindowsApps\terno-mcp.exe`
  (`AgentAppsHost.mcpCommand`).
- Started through the alias, the bridge runs inside the package: it sees the profile's `agent.pipe` and token as Terno
  does.
- `classify()` already compares the file name (`terno-mcp.exe`) and the path; an entry from an earlier version keeps
  the same alias path.
- **Codex** (`%USERPROFILE%\.codex`) and **Claude Code** (`claude mcp add`, `%USERPROFILE%\.claude.json`, and the
  skill in `%USERPROFILE%\.claude\skills`) live outside AppData, so they aren't virtualized and nothing changes.
- **Claude Desktop** keeps `%APPDATA%\Claude\claude_desktop_config.json`, in AppData. Terno's temp file and rename
  would create a new file, which goes to Terno's private folder, so Claude Desktop would never see it. The Store copy
  therefore:
  - writes the existing file in place (open, truncate, write), which the docs say reaches the real file
  - first keeps a copy of the old text in Terno's profile (`claude-desktop-config.json.bak`), so a write cut short can
    be restored by hand
  - keeps the "changed since you looked" check, now just before the write
  - when the file doesn't exist, can't create it where Claude Desktop reads, and says so: "Open Claude Desktop → Settings
    → Developer → Edit Config once, then try again." Claude's MCP guide documents that Edit Config creates the file.
  - knows Claude Desktop is installed from `%APPDATA%\Claude` existing, as before (a read, so the fallback sees it)
- **VM-checked:** that the in-place write reaches the real file, and what Claude Desktop reads.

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
- **Notes for certification:** Terno needs an email account to show anything. The tester can use "Try the demo"
  (Terno's own demo mailbox), so no credentials are given.

### 5. Releases

- `RELEASING.md` → "Windows (Microsoft Store)". After a stable release is published:
  - `pnpm release:store v<version>` starts `.github/workflows/store.yml` (workflow_dispatch, `tag` input)
  - the workflow runs on `windows-2025` in the `release` environment (for the Google and Microsoft client ids that
    every build carries)
  - it checks out the tag and runs `release.mjs build-store`: build, package, pack and check both MSIX files
  - it keeps both as the run's artifact (`store-<version>`, 30 days)
- The owner downloads the artifact and uploads both `.msix` files in Partner Center → the app → a new submission →
  Packages, then submits.
- The Store submission API can automate this later (follow-up).
- **Nightlies never go to the Store.** `build-store` refuses a nightly version and a dirty tree.

### 6. The owner's to-dos

1. Register as a company at https://storedeveloper.microsoft.com (Luisiacc LLC). Check that the page shows no fee.
   Microsoft verifies the company, which can take a few days.
2. Partner Center → Apps and games → New product → MSIX or PWA app → reserve the name **Terno**. If it's taken, reserve
   "Terno Mail" or similar, and tell me the name.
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
   - Properties → declare the third-party purchase API (Stripe)
5. After the next stable release: `pnpm release:store v<version>`, download the run's artifact, and upload both `.msix`
   files to a new submission. Certification takes a few hours to a few days.
6. Once it's live, give me the Store product ID (Product identity → Store ID, 12 characters) for the site's web
   installer link (plan 367).

## Tests

- `store-manifest.test.ts` (unit):
  - the manifest for x64 and arm64: identity, version `x.y.z.0`, MinVersion, capabilities
  - both protocols with their parameters
  - the startup task with `Enabled="false"` and `--terno-at-login`
  - the `TernoAgents` application with its console alias and no Start entry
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
  - checks out the tag and holds no Azure secret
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
- The PowerShell call runs only when Settings → General shows the start-at-sign-in row or the user flips it.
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
