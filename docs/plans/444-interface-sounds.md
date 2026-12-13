# Plan 444: interface sounds on the desktop (click, menu, button)

## Request (verbatim)

> i want to add sound feedback for the desktop client, off by default, toggleable in settings.
>
> i plan to do 3 sounds, one for a click on almost all things(menu items, emails), one for right click that shows a menu, and another for clicks on buttons.
>
> i want to see 5 proposals for each, should be calmed, like a wood piano sound

After hearing five timbres (Felt piano, Wood keys, Marimba, Kalimba, Tongue drum):

> i think we need variations of the wookd keys, 5 variations of each, with a more muted and shorter sound

> the right click menu should not be 2 quick taps, just one tab, all of them should be below 80ms

> ok lets go with Muted, with a 10% volume

## What exists

- **Plan 170's send sound**: `apps/web/src/lib/sounds.ts` plays `assets/sent.wav` through one `HTMLAudioElement`; `sendSound` is a backend setting (`AppSettings`, the `settings.update` schema, `DEFAULT_SETTINGS`, import's `GENERAL_KEYS`, the synced `settings` kind) shown as "Send sound" in Settings → General → Writing. The `app` scheme already serves `.wav` as `audio/wav` with `supportFetchAPI` and `stream`, and a background test run mutes its windows.
- **Context menus** are all Base UI `ContextMenu` (`packages/ui/src/components/context-menu.tsx`), used by the thread list, sidebar, reader, People and What matters. Nothing opens a native menu in a window.
- **Buttons**: `Button` renders `data-slot="button"` and `IconButton` is a `Button`, so every push button and icon button in the app carries it. Toggles carry `data-slot="toggle"` / `"toggle-group-item"`.
- **Rows**: thread rows are `role="option"`; menus' rows `role="menuitem…"`; sidebar entries, tabs and links are buttons, tabs or anchors without `data-slot="button"`.
- **Phone**: plan 437 made the phone's own open/back sounds, chosen per device; it never reads this setting.

## Design

### The sounds

Wood keys, "Muted" variation: a wooden key struck and stopped by a finger, a faint ring after, lowpassed under 2 kHz. One tap each, every file under 80 ms:

| Sound | Pitch | Length | Level (RMS, file) |
| --- | --- | --- | --- |
| click | F5 (698 Hz) | 55 ms | −26 dB |
| menu | C5 (523 Hz) | 70 ms | −23 dB |
| button | A4 (440 Hz) | 75 ms | −21 dB |

The click is the highest, shortest and quietest because it's the one heard most; the button the lowest with a little more weight. Files are level-matched; the owner's **10 % volume** is one constant gain (`VOLUME = 0.1`) at playback, so retuning is a one-line change and the files keep their 16-bit resolution.

Synthesized by `apps/web/scripts/ui-sounds.mjs` (Node, no dependencies; the recipe is the source, as plans 398 and 437): 44.1 kHz mono 16-bit WAV (no encoder delay), written to `apps/web/src/assets/ui-sounds/{click,menu,button}.wav`, about 5–7 KB each. The proposals were made with a numpy prototype; the Node port uses the same model and parameters (its tiny noise layer comes from a seeded PRNG of its own, 26 dB under the tone).

### When each plays

Only for the pointer, only with the setting on:

- **menu**: a context menu opens from a right-click (or Control-click). Base UI's open change with a `contextmenu` event is the moment; ⇧F10 and the ContextMenu key open it silently. A right-click on something with no menu is silent.
- **button**: a click on a `Button` / `IconButton` (`data-slot="button"`) or a toggle (`toggle`, `toggle-group-item`). A button that opens a dropdown is a button.
- **click**: a click on anything else interactive: thread rows and other options, menu items, tabs, tree items, links, switches, checkboxes, radios, sidebar entries (plain `button`s and `role="button"`).
- **silent**: text fields, contenteditable, selects' own text, disabled or `aria-disabled` controls, anything under `data-ui-sound="none"`, clicks on nothing interactive, clicks inside a mail frame (its events never reach the app), and keyboard activation (a click whose `detail` is 0: Enter and Space on a focused control, shortcuts, programmatic `.click()`).

`data-ui-sound="click" | "button" | "none"` on an element overrides the classification, for the rare control the roles get wrong.

### Where the code lives

- `packages/ui/src/lib/ui-feedback.ts`: a one-listener channel, `setUiFeedback(fn | null)` and `uiFeedback(kind)`. The ui package knows that a menu opened by right-click; it knows nothing of sounds or settings. `ContextMenu` composes its `onOpenChange` to call `uiFeedback("menu")` when it opens from a `contextmenu` event, then the caller's own handler (the thread list's controlled `open` keeps working).
- `apps/web/src/lib/ui-sounds/classify.ts`: the pure classifier, `soundFor(target: Element): "click" | "button" | null`, the rules above.
- `apps/web/src/lib/ui-sounds/player.ts`: Web Audio. An `HTMLAudioElement` per click would lag (tens of ms) and can't overlap fast clicks; a buffer source starts in the same frame and overlaps freely. The `AudioContext` (`latencyHint: "interactive"`) and the three decoded buffers are made on the first `pointerdown` with the setting on, so they're ready by the click that follows (a press to its click is ≥ 50 ms; decoding three 6 KB files takes a few). Each play is a new `AudioBufferSourceNode` through one `GainNode` at `VOLUME`. Never awaited; a failure (no device, decode error) is let go, like plan 170.
- `apps/web/src/lib/ui-sounds/index.ts`: `installUiSounds()` / `uninstallUiSounds()`: document capture listeners for `pointerdown` (warm or resume the context), `click` (classify, play) and the ui-feedback channel (menu). `useUiSounds()` in `app.tsx` installs them while `settings.uiSounds` is true and uninstalls when it goes false or the settings aren't loaded.

### Idle is idle

- Off (the default): no listener, no context, no buffers, nothing fetched.
- On: the context suspends 5 s after the last sound (one timeout, reset by each play, not a poll), so the audio device and Chromium's render thread rest; the next `pointerdown` resumes it before its click. Five seconds keeps a run of clicks from paying resume on every one; a right-click (whose `contextmenu` comes with the press, not a release later) after a pause may land a few ms late, which is inaudible against a 70 ms tap.
- Turned off: listeners removed, the context closed, buffers dropped.

### The setting

`uiSounds: boolean`, **off by default** (`DEFAULT_SETTINGS`), in `AppSettings`, the update schema, import's `GENERAL_KEYS` and the synced `settings` kind (beside `sendSound`, so a person's choice follows them to their other Macs; the phone has its own). Settings → General gains a **Sounds** group holding the new **Click sounds** switch and **Send sound**, moved there from Writing (the two belong together; the search index moves with it).

- en: "Sounds" · "Click sounds" · "Soft wooden taps when you click, right-click for a menu, or press a button."
- es: "Sonidos" · "Sonidos al hacer clic" · "Toques suaves de madera al hacer clic, abrir un menú con el botón derecho o pulsar un botón."

### Web

The same code runs on the web build (parity): Web Audio is there, the assets are bundled and precached with the rest (about 18 KB). Safari's gesture rule is met: the context is made and resumed inside a `pointerdown`.

## Tests

- `classify.test.ts` (jsdom): each rule: Button / IconButton / toggle → button; option row, menuitem, tab, link, switch, plain button → click; input, textarea, contenteditable, disabled, `aria-disabled`, `data-ui-sound="none"`, bare text → null; the override attribute wins; the nearest interactive ancestor decides (an icon inside a button).
- `player.test.ts` / `index.test.ts`: off installs nothing and makes no context; on plays the classified buffer through one gain at 0.1; a keyboard click (`detail` 0) is silent; the menu channel plays menu; the context suspends after 5 s idle and resumes on the next press; uninstall removes the listeners and closes the context; a throwing context or failed decode never throws out of a handler; turning the setting on plays the button sound once.
- `context-menu.test.tsx` (packages/ui): a `contextmenu` open sends `menu` once; a keyboard open sends nothing; the caller's `onOpenChange` still runs.
- `assets.test.ts`: the three WAVs are mono 44.1 kHz 16-bit, each under 80 ms (the owner's rule) and over Vite's 4 KB inline limit's worth of samples (they're imported `?no-inline` regardless: the CSP refuses `data:` fetches).
- `settings-edits.test.ts`: `uiSounds` defaults off and travels through export and import both ways; `personal.test.ts`'s synced list gains it.
- e2e (`settings` flow already open in `compose.spec.ts`'s plan 170 block): the Sounds group shows both switches, Click sounds is off, turning it on persists to the backend, and a row's click then starts a 55 ms buffer (decoded from the built bundle).
- Packaged smoke (`packaged.smoke.ts`): turned on in the packaged app, a row's click and a right-click's menu start the 55 ms and 70 ms buffers, fetched and decoded over `app://`.

## Perf

The click listener runs one `closest()` per click while on, nothing while off. No render, no React state. Three ~6 KB assets. No timer while idle beyond the one 5 s suspend timeout after a sound. Not on a hot path gated by `test:perf`/`test:ui-perf`.

## Out of scope

- A volume slider or a choice of sounds (the owner picked one set at 10 %).
- Sounds for keyboard actions, shortcuts, drag and drop, new mail or archive.
- Following macOS's "Play user interface sound effects" (not documented for apps to read, plan 170).
- The phone (plan 437 has its own).

## Revisions after the Codex review

Codex's critique of the plan (twelve points):

1. **⇧F10 and the ContextMenu key dispatch a `contextmenu` MouseEvent** (`openFocusedMenu`, `openMenuForSelection` in `thread-menu.tsx`), so the event's type can't tell them from a right-click, and `isTrusted` would silence the real right-clicks replayed from the mail frame, the reader's background and between attachments. Taken: `ui-feedback.ts` gains `quietly(event)`, a mark the two keyboard dispatches put on their event; `ContextMenu` sends `menu` only for an unmarked `contextmenu` open. Replays of real right-clicks stay unmarked and sound.
2. **Right-press, move onto an item, release**: Base UI opens on the press and dispatches a `click` (detail 1) on the item at release, so `menu` then `click`. Settled by #4's drag rule: the release is far from the press, so only the menu's tap is heard.
3. **`data-slot="button"` is overwritten** when a trigger renders a `Button` (`DropdownMenuTrigger render={<Button/>}` gives `dropdown-menu-trigger`), the composer's formatting controls are `ToolbarButton`s, and Atelier's New message is a plain `<button>`. Taken: the kind is said by `data-ui-sound`, which `Button` (so `IconButton`), `ToolbarButton`, `Toggle` and `ToggleGroupItem` set to `"button"` ahead of the caller's props (a trigger's merged props don't touch it); New message sets it itself. The classifier no longer reads `data-slot`.
4. **Clicks the app ignores**: the click that ends a space square's drag, and the digest menu's Hide help icon (its handler stops the click so Hide doesn't run). Taken: a click whose pointer moved more than 4 px from its press is a drag and silent (one rule for every drag, plan scope already excluded drag and drop); the help icon is `data-ui-sound="none"`. The listener stays in the capture phase: many inner buttons stop propagation so their row doesn't act, and they should still sound.
5. **Send would tap, then whoosh.** Taken: the Send button is `data-ui-sound="none"` while the send sound is on (the whoosh is its sound); with the send sound off it taps like any button.
6. **A cold click can beat fetch + decode**, and a right-click opens on the press. Taken: installing (the setting on, at launch or when switched) makes the context and decodes the three files at once (~18 KB from the app bundle), then rests it; a press only resumes. A buffer started on a resuming context plays as it wakes, a few ms late at worst, never dropped.
7. **Safari touch/pen** grants activation on release, not on `pointerdown`. Taken: the click handler resumes too (play wakes the context), so a tap's click is a gesture either way. The web is low priority; nothing more.
8. **A silent press could leave the context running** (a press in a field, a drag's start). Taken: every wake starts the rest timer, not just a sound.
9. **The enabling preview** has no clean path (the dialog publishes the setting after the round trip; a transition would also fire on sync or import). Taken: dropped. The next click after turning it on is the preview.
10. **The web's service worker precaches the WAVs** whether the setting is on or not. Accepted, as plan 170 accepted its whoosh: about 18 KB once, from the app's own origin. "Nothing fetched" holds on the desktop, where assets are local.
11. **`appearance.test.ts` has a complete `AppSettings` fixture.** Taken: it gains `uiSounds`.
12. **Tests**: packaged playback and the menu perf gate. Taken: the packaged smoke fetches and decodes the three WAVs over `app://` through `AudioContext.decodeAudioData` (proving CSP, scheme and MIME for Web Audio; a background run is muted, so it checks the decode, not the speaker). The right-click perf gate (`perf.spec.ts`) runs with the setting off, where the only addition is a call to an unset listener; it's run to confirm.

## Codex code review

Eight findings, all taken, each with a regression test that fails without its fix:

1. **The packaged smoke timed out**: Settings reopened on Appearance (the test before it leaves it there). It now picks General, and checks a right-click's menu tap (once, 70 ms) as well as a row's click.
2. **⇧F10 on a link in a mail's frame** went through `replayMenu`, which didn't mark it, and the attachments' forwarded right-click dropped a mark it carried. `replayMenu` takes `keyboard` (the focused-link path passes it) and the attachments forward the mark (`menu-origin.test.ts`).
3. **Send now, Send as it is and the empty-message Send** tapped before the whoosh. `useSendTap(own, later)` (`lib/sounds.ts`) gives every control that sends now `none` while the send sound is on; the question's Send keeps its tap when it schedules (`index.test.ts`).
4. **A person chip's right-click** opens a controlled dropdown, not a `ContextMenu`, so it was silent. Its `change` takes `pointer` and sends `menu` when the menu really opens (after its card, if it waits for one); ⇧F10's quiet event doesn't (`person-menu.test.tsx`).
5. **`ButtonGroupItem` and `CloseButton`** render Base UI's button directly and missed the mark: Reply/Forward and every × clicked as rows. Both carry `data-ui-sound="button"` (`ui-sound-marks.test.tsx`, with every other button kind and a trigger rendering a `Button`).
6. **A link in the composer's text** clicked: a plain click there places the caret. Anything inside editable text is silent (`classify.test.ts`).
7. **A space square dragged out and back** tapped (its click lands where it was pressed). A `pointermove` while pressed marks the gesture a drag once it passes 4 px (`index.test.ts`).
8. **A right-click right after turning sounds on** could find the files still decoding. One pending sound is kept for 250 ms and plays when they land; older, it's dropped; turning off clears it (`index.test.ts`).

## Revision: on the press (owner, 2026-12-13)

> we're making the sounds be when the click is released, lets make them when its pressed, not on release, it feels more natural that way

A sound now plays on the primary `pointerdown`, like a key going down, and the `click` listener is gone. That changes some of the rules above:
- **Keyboard** is still silent, because it never presses. The `detail` check went with the click listener.
- **A right press, or Control-press on a Mac**, plays nothing itself; the menu it opens plays the menu tap (one sound, as before).
- **Drags** now tap once at their press, since a press can't know it will become a drag. The 4 px drag rule (critique #4, code review #7) and its `pointermove` listener are gone, which also settles critique #2 (right-press, move, release on an item: only the menu's tap).
- **A second finger** (`isPrimary` false) stays silent.
- **Safari touch** (critique #7) may stay silent on the web if Safari won't resume the context in a press. The web is low priority.

`index.test.ts`: a press plays and the click after it adds nothing; right press, Control-press (Mac), a non-primary pointer and a press in a field are silent.

Codex's review of the press:
1. **A label's text** (an account's name beside its checkbox in Settings → Spaces) went silent, because only the forwarded click had reached the checkbox before. Taken: a press on a label classifies as the label's control, so a checkbox clicks and a text field or disabled control stays silent (`classify.test.ts`).
2. **The release test** went from the press straight to the click. Taken: it now dispatches the whole release (`pointerup`, `mouseup`, `click`) and checks that letting go adds nothing.
3. **A touch long-press** on a person chip would click on the press, then tap again when its menu opens. **Touch or pen on a fresh web page** could also queue sounds until the page is first activated. Not taken: Macs have no touchscreens, and the web is low priority.
