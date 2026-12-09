# Plan 366: Windows chrome and system integration

## Request

> lets do all of this first
>
> he top follow-up in the plan, along with start at sign-in, the default mail app, and a Copy button on code notifications. also the title bar, we won't use windows title bar so it doesn't look like 2 bars
>
> lets buld all of that

Plan 365's follow-ups 1, 2, 4 and 5 (Neon's ranking): Terno's own title bar on Windows, Copy on code notices, start at
sign-in (with an unread mark on the tray icon, which is all a Terno started in the tray shows), and Terno as the default
email app. Every change is Windows only: macOS and Linux build, look and behave exactly as before.

## What exists

- **Window** (`app.ts` `createWindow`): `titleBarStyle: "hiddenInset"` on macOS (traffic lights centred on the 52 px
  `--pane-bar` row, room kept by the sidebar's `pl-21`), `"default"` elsewhere: on Windows the system's title bar sits
  above the panes' own 52 px title bands, two bars.
- **Shell** (plan 250): the panes are cards on the shell's ground, 4 px from the top and 2 px from the right. Each pane's
  first row is a `drag-region` band of `--pane-bar`. The rightmost card is `<main>` in Split (unless What matters takes
  the reader's room) and `#app-list` otherwise (List layout, the wide feed). The bands: the reader's toolbar (on the
  reading column, centred, `max-w-(--reader-max)`), the list's header (three variants), the selection bar, New message,
  the held message, What matters' header (its 44 rem column), the digest's header, People's header, a person's page.
- **Appearance**: the renderer sends `{ themeSource, background, vibrancy }`; main sets the window background from it.
- **Code notices** (plan 335): `actions: [{ type: "button", text: Copy }]`; Electron 45 supports `button` actions on
  Windows too (its typings: `selection` is the Windows-only type; `selectionIndex` is the Windows-only detail), so the
  Copy button already shows there. A code toast left in Action Center by a run that quit has a dead Copy; on macOS the
  next launch sweeps them (`getHistory`, macOS only).
- **Default email app** (plan 313): `DefaultMail`, macOS only (`canBeDefault`), LaunchServices through Electron's
  `app`. The web side (`lib/default-mail.ts`, Settings → General's row, the one-time offer) reads `{ can, isDefault,
  current }` and, after `make()` says ok without being default yet, reads again when the window comes back to the front.
- **Tray** (plan 365): `TrayHost`, the taskbar overlay dot and the tooltip carry unread mail; with no window there is
  no taskbar button, so nothing shows it.

## Design

### 1. Terno's own title bar (Windows)

- `titleBarStyle: "hidden"` with `titleBarOverlay: { color: "#00000000", symbolColor, height: 52 }` on win32 only. The
  system draws minimise, maximise and close in the window's top-right corner (the corner pixel still closes: Fitts),
  over the app, with no bar of its own: transparent (Electron's docs: `#RRGGBBAA` is supported), their glyphs in the
  theme's foreground. 52 px is `--pane-bar`, the height the Mac's traffic lights are centred on, so the buttons line up
  with the rightmost pane's title band as the lights do with the sidebar's. The window's drag areas are the bands that
  already drag on macOS (`-webkit-app-region: drag`), and Windows gives them its own behaviour there (double-click
  maximises, right-click the system menu, Aero Snap).
- **The foreground** joins the appearance message (`foreground`, opaque `#rrggbb`, optional so an older
  `appearance.json` still parses); main calls `setTitleBarOverlay` with it when it changes, and uses the saved one (or
  the light/dark default) at creation. macOS and Linux ignore the field.
- **Room for the buttons** comes from the Window Controls Overlay's CSS environment variables
  (`env(titlebar-area-x)`, `env(titlebar-area-width)`), which Electron sets only when a window has an overlay: on macOS,
  Linux and the web they're undefined, the fallbacks make the room 0, and nothing moves.
  - `--bar-end` (on the rightmost card only, which carries `data-window-controls`): the overlay's width less the
    shell's 2 px right inset.
  - A band's row keeps its own end padding or `--bar-end`, whichever is larger (`pe-bar-*`), so the list's header,
    People's and the selection bar end before the buttons.
  - A centred column (the reader's toolbar, New message, the held message, a person's page, the feed, the digest) is
    not pushed: its left edge stays on the text below it. Its end padding grows only by what the buttons reach into it,
    `max(own, --bar-end − (100% − column max) / 2)`, so on a wide reader nothing changes and on a narrow one the
    toolbar's controls end before the buttons (the toolbar already fits its words to its width).
  - The scroll hairline under a band runs to the pane's edge as before (it's the band's, not the row's).
- **What floats under the buttons**: dialogs keep clear of the band's height at the top on Windows (the overlay is
  above every layer, so a dialog's close button under it couldn't be reached).
- No menu bar on Windows (the hidden title bar has none): every menu item has a key, the palette or a place in the app;
  Electron still registers the menu's accelerators for a window without a frame.
- Out: Windows 11's Snap Layouts flyout on hovering maximise comes with the native overlay; nothing to do.

### 2. Copy on code notices (Windows)

- The Copy button works through `actions` already (above): a test pins that the Windows path (`windowsNotice`) keeps
  `id` and `actions`.
- What Windows lacks is the launch sweep: on win32, a quit closes every live code notice first
  (`DesktopAttention.retireAllCodes()`, called from `will-quit` on win32 only), so Action Center never keeps a code
  whose Copy no longer answers. macOS keeps its sweep and is unchanged.

### 3. Start at sign-in (Windows)

- `login-item.ts`: `LoginItem` over Electron's `getLoginItemSettings` / `setLoginItemSettings` with
  `args: ["--terno-at-login"]` (the registry's Run entry, named by the AppUserModelID). It's offered on the same terms
  as the default email app: a packaged Windows app on the user's own profile (not the demo, a test build or a test's
  profile). State `{ can, on, blocked }`: `blocked` when the entry is there but Windows' Startup apps setting turned it
  off (`executableWillLaunchAtLogin` false), and the row says where to turn it back on.
- **Off by default**: Terno never adds itself to startup unasked. Settings → General → "Open at sign-in", a switch.
- A launch with `--terno-at-login` starts in the tray: the backend, sync and notifications run, no window opens.
  Opening Terno again (Start menu, the tray) brings a window, as today.
- The uninstaller (not an update) removes the Run entry.
- **The tray icon's unread mark**: with unread mail the tray icon carries a dot in its corner (the same red as the
  taskbar's), drawn onto the icon's own bitmaps (`withDot`), so a Terno started in the tray still says there's mail.

### 4. Default email app (Windows)

- Windows 10 and 11 don't let an app make itself the default: it registers as able to open `mailto`, and the user picks
  it in Settings. The installer registers Terno per user: a ProgID `Terno.mailto` (open: `"Terno.exe" -- "%1"`, which
  `LinkReceiver.argv` already reads), `Software\Terno\Capabilities` with `URLAssociations\mailto`, and
  `RegisteredApplications\Terno`. The uninstaller (not an update) removes them.
- `default-mail-win.ts`: `WindowsDefaultMail`. `state()` asks Windows who opens `mailto:`
  (`app.getApplicationInfoForProtocol`, Windows' own association query): default when that's this `Terno.exe`, its
  name otherwise. `make()` opens Settings at Terno's default-apps page (`ms-settings:defaultapps?registeredAppUser=
  Terno`; Windows 10 opens Default apps) and answers ok, not default yet: the page's existing flow reads the state again
  when Terno comes back to the front, and says it once it's done. The macOS `DefaultMail` is untouched; `app.ts` picks
  the Windows one on win32.
- Copy: the PC overlay (plan 365) says where the choice is made on Windows ("Windows Settings → Apps → Default apps")
  and drops Safari from the offer.

## Tests

- Unit: the window options per platform (macOS and Linux unchanged, Windows hidden with the overlay); `parseAppearance`
  with and without `foreground`; the overlay options from an appearance; `LoginItem` (can, on, blocked, set, the flag);
  `atLogin(argv)`; `withDot`; `WindowsDefaultMail` (default by path, case-insensitive; another app named; nothing
  answered; make opens the settings link only when it can); `retireAllCodes`; `windowsNotice` keeps `id` and
  `actions`; the installer script's registry lines (a text check, as plan 365's); i18n overlay keys.
- Web: a band's room for the buttons, with `--bar-end` set by a test style (the env variables exist only in a WCO
  window), screenshots of Split, List, the feed, People and a narrow reader in light and dark with a stand-in box where
  the buttons go; and that with no overlay nothing moves (the existing e2e and the UI rating's screens).
- The packaged Windows smoke (plan 365) gains: the window has no system title bar (`win.isMenuBarVisible`, the
  overlay), start at sign-in round-trips in the registry, the default-mail state reads.

## Perf and resources

Nothing new runs while idle. The tray's dotted icon is drawn once per unread change (two bitmaps of 16 and 32 px). The
login item and the default-mail state are read only when Settings shows them.

## Out of scope

Window size and position kept across closes (follow-up 3); Windows keys (6); ClearType (7); the x64-on-Arm migration,
system CAs and "remove my mail" on uninstall (8); a jump list.

## Revisions after the Codex review

1. **A banner that times out isn't the end of a code notice on Windows.** Electron 45 emits `close` with reason
   `timedOut` when a Windows banner goes to Action Center; retiring then dropped Copy's handler while the toast was still
   there. A `timedOut` close leaves the notice live until its code expires (macOS never sends that reason).
2. **Registration needs `ApplicationDescription`** (Microsoft's requirement for the picker), and the deep link
   `registeredAppUser` is documented from Windows 11 (21H2/22H2 with the 2023-04 update, 23H2 on): Windows 10 (build
   below 22000) gets the plain `ms-settings:defaultapps`.
3. **No room is reserved anywhere but Windows' rightmost card**: the band padding utilities only apply inside
   `[data-window-controls]`, which only a Windows desktop window sets, and the centring gap is `max(0px, …)`, so a pane
   narrower than its column never over-reserves.
4. **The reader toolbar refits when its room changes at the same width**: the observer's key includes the row's end
   padding (the fit already reads it).
5. **List's action preview (Apply, Cancel) and the full digest's Close** take the room too.
6. **A quit is not guaranteed** (shutdown, sign-out, a crash): live code notices are closed on `will-quit` and on a
   window's `session-end`; one that survives a lost process has a dead Copy until it expires from Action Center
   (recorded as a known edge; Electron 45 has no delivered-notification history on Windows).
7. **Startup races**: a `second-instance` before the tray exists is remembered and opens a window once startup is
   done; a second launch carrying `--terno-at-login` is ignored; `links.ready()` runs whether or not a window opened
   (a held `mailto` brings one).
8. **The sign-in switch reads Terno's own entry** (`launchItems`, by name, user scope: `on` = present, `blocked` =
   present and disabled), read again when the window comes back to the front; the uninstaller removes it from `Run`
   and `StartupApproved\Run`.
9. **`setTitleBarOverlay` only on windows made with an overlay** (a set of them; the hidden storage window has none),
   and the renderer sends `foreground` only on Windows, so macOS and Linux messages and writes are byte-identical.
10. **A dragged dialog keeps clear of the buttons**: the move's clamp keeps the dialog's top below the overlay's height
    (0 without one), and so does its first placement.
11. **Copy**: the PC overlay is shared with Linux, but the rows and the offer it changes only show where `can` is true
    (macOS, and now Windows), so Linux never sees them. On Windows the button reads "Choose in Settings…".
12. **Smoke**: the packaged Windows smoke can't exercise sign-in or the default-mail picker in demo mode or on a CI
    runner; it checks the overlay (`titleBarOverlay` geometry through the page's `navigator.windowControlsOverlay`). The
    rest is the hands-on list in plan 365 (Snap Layouts, caption hit targets, menu keys, a sign-in launch, the picker).

## Built

- **Title bar**: `appearance.ts` `windowFrame` / `titleBarOverlay` (macOS `hiddenInset`, Linux `default`, unchanged);
  `app.ts` creates Windows windows with the overlay and re-colours it from the appearance message (`overlaid` windows
  only). The renderer adds `foreground` on Windows only (`opaqueForeground`). `lib/window-controls.ts` marks the
  document (`data-wco`) and `app.tsx` the rightmost card (`data-window-controls`), on Windows only. `globals.css`:
  `--bar-end` from the WCO env() variables, `--pane-w` (registered, from the card's container width), `bar-room` /
  `bar-room-right`, `--dialog-shift`. The bands: the reader's toolbar (`READING_BAR_ROOM`), the list's and People's
  headers (`LIST_BAR_ROOM`), the selection bar, the action preview, What matters' header, the digest's header and its
  Close. The reader toolbar refits when its end padding changes. Dialogs centre below the band (`dialog.tsx`'s top,
  `dialog-move.ts`'s `overlayHeight`).
- **Code notices**: `attention.ts` keeps a `timedOut` close live; `retireAllCodes` on `will-quit` and on
  `session-end` (Windows only), heard by a hidden `BaseWindow` made with the tray so a tray-only Terno hears it too.
- **Open at sign-in**: `login-item.ts`, IPC `terno:login-item`, the preload's `loginItem` (Windows only), Settings →
  General → Open at sign-in (and Settings' find, from one state: `lib/login-item.ts`). A `--terno-at-login` launch stays in the tray; a launch during startup
  is remembered (`windowWanted`) and one at sign-in while running is ignored. The tray icon carries a dot with unread
  mail (`withDot`, `TrayHost` swaps the image only when unread starts or ends).
- **Default email app**: `default-mail-win.ts` (`WindowsDefaultMail`, `defaultAppsUrl`), `usersOwnCopy` shared with
  macOS's rule; `installer.nsh` registers and unregisters it, and removes the sign-in entry on uninstall. PC overlay copy.
- **Tests**: unit (appearance, tray, attention, login item, Windows default mail with the installer's lines, dialog move,
  Settings' find), web e2e `windows-chrome.spec.ts` (the band's room in Split and List, a centred column's edge, a wide
  reader unmoved, dialogs below the band), the packaged Windows smoke (overlay geometry, the card's reach, the sign-in
  switch not offered on a test profile). `dist:win` packages both installers with the new script.

## Known edges

- Not run on Windows yet (as plan 365): the overlay's hover colours on a transparent background, Snap Layouts, the
  menu's keys without a menu bar, a sign-in launch, the default-apps picker and a `mailto` from a browser, Copy from
  Action Center after the banner times out. They're on plan 365's hands-on list.
- A code toast that outlives a lost process (a crash, a forced kill) keeps a Copy that does nothing until Action Center
  drops it.

## Revisions after the Codex code review

1. **The reader toolbar at the narrowest window** (high): at 980 px in Split the reach still covered the Reply group
   after `tight`. `fitWords` takes one more step only inside the band's card (`data-tighter`): Spam, Star, Pin and the
   dividers give their place (`!`, `s`, `p` and the row menu still reach them). Nowhere else steps that far.
   `windows-chrome.spec.ts` checks the narrow window (fails without the step: 878 > 842) and that the step goes with the mark.
2. **Signing out with Terno in the tray** (high): `session-end` came from a window, and a tray-only Terno has none, so
   its code toasts kept dead Copy buttons. A hidden, rendererless `BaseWindow` (made with the tray, destroyed on quit)
   hears it instead; the per-window listener is gone.
3. **A tray Open during startup** (medium): `openWindow` could make a window before `whenReady` decided on one. It now
   only records the wish (`windowWanted`) until startup is done, like a second launch.
4. **Settings' find offered a row that isn't there** (medium): find asked whether the bridge exists, General whether this
   copy can. One state now (`lib/login-item.ts`, `useLoginItem`), read by both; find asks for it when it opens. Unit test
   with a bridge that answers `can: false`.
5. **Tab in a moved dialog** (low): bringing a focused control into view measured against the box the dialog is placed
   in (the window less the band), so a control plainly in view near the bottom moved it, and one under the band did
   not. `focusNudge` measures what is seen: from under the band to the window's real bottom. Unit test.
