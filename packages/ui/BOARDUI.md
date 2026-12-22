# BoardUI → Terno: the base catalog

Terno's shared controls (`src/components/`) are BoardUI's free **Base** components (boardui.com, MIT), drawn in Terno's tokens on Base UI (plans 117–122, 125). This file lists every one of BoardUI's 48 Base components (as on boardui.com/components, 2026-11-02) and where it lives in Terno. **Update it whenever a component is added or ported.**

## How to port one

1. Look on **boardui.com/components/<name>** (never the GitHub export, which lags the site). Its source is `https://www.boardui.com/r/<name>.json`. Use only components without a **Pro** mark.
2. Its structure, parts, variants, size proportions, spacing, weights, states (rest, hover, pressed, open, selected, disabled, invalid) and indicators are the spec.
3. Translate it, keeping what is Terno's:
   - **Colours:** our tokens, never BoardUI's palette. Its neutral steps become `foreground`, `muted-foreground`, `muted`, `field`, `card`, `popover` and `border`; its accent becomes `primary`; its error becomes `destructive`. Text goes only on pairs in `CONTRAST_PAIRS` (add the pair when it's a new fill).
   - **Primitive:** Base UI's when it has one. React Aria only for a part Base UI lacks (the Time Field).
   - **Heights:** Terno's control heights (32 px default, a menu's row 28 px), not BoardUI's 36 px.
   - **Corners:** the radius ladder, with corners concentric with what they hold (plan 119).
   - **Icons:** Hugeicons from `@terno/ui/icons`, at one line weight; tune it with `--icon-line`.
   - **Focus:** `focus-visible:` rings.
   - **Motion:** within `--motion`, and none when motion is reduced or off.
   - **The house look:** filled fields (`bg-field`, the border only on hover, focus and error); the secondary as a 1 px border on `card` over `shadow-xs`; the primary lit from the top, between `primary-hover` and `primary`; floating panels solid on `popover` with `shadow-menu`, menu rows highlighted in `muted` (`[--accent:var(--muted)]`); a choice of a few is `ToggleGroup variant="segmented"` (a track with a thumb, never separate outlined buttons); a panel of rows is `rounded-menu` at `p-1.5` (`rounded-palette` for command lists), anything else the inner radius plus the gap. Check it in every design, light and dark (`e2e/controls.spec.ts`, `e2e/menu-corners.spec.ts`).
4. Write any deviation, with its reason, under "Deliberate deviations" below and in the plan.
5. Probe its resting look in `apps/web/e2e/helpers/controls-markup.ts` + `controls.spec.ts` (every design, light and dark). Test its open or floating parts through a real caller.

**Never hand-build a control that is in this table.** If a screen needs one, use the Terno component. If it says "port on first use", port it here first.

## The catalog

| BoardUI | Terno | Notes |
| --- | --- | --- |
| Accordion | `accordion.tsx` | Base UI Accordion (plan 125) |
| Announcement | `announcement.tsx` | the banners above the list |
| Avatar | `avatar.tsx` | the app's own avatars are `sender-avatar.tsx` (per design) |
| Badge | `badge.tsx` | |
| Breadcrumb | port on first use | |
| Button | `button.tsx` | primary, `outline` (BoardUI's secondary), `destructive` (danger), `link`, `link-secondary`, `loading` |
| Button Group | `button-group.tsx` | the reader's Reply and its menu (plan 158). Send's filled split button is still a one-off (`send-button.tsx`): filled, its halves are the primary's states; with nobody to send to, ghost halves under an outline drawn over them (plan 173) |
| Carousel | port on first use | |
| Checkbox | `checkbox.tsx` | with `indeterminate`; `CheckboxMark` is the same box as a picture, for a row that is itself the control (an option's children can't be focusable, plan 143). Deviation: `target` draws the 16 px box inside a 24 px control of its own, with a hover fill its size, for a box beside a larger button (the digest, plan 161), where a near miss would hit the button; `target="round"` is a to-do's tick: BoardUI's radio circle (white over a contact shadow, the edge firming on hover) with the checkbox's lit accent and a tick that scales in once ticked, faint and muted on hover, for a row that is a thing to finish (the reader's items, plan 355); `target="quiet"` outlines the box when ticked too (the ink's mark on the card, the edge at the hover's), for a long column that starts ticked, where solid squares outshout the rows (plan 161, pass 3) |
| Chip | `chip.tsx` | an optional named remove. Deviation: `variant="outline"`, the same chip edged in `--input` with no wash, for something offered but not yet added (plan 434's file offer beside the draft's filled attachment chips); the reader's category chips (plan 539) pass no remove of their own: their dot slot holds the Close Button, which takes the dot's place on the chip's hover or Tab, so a chip at rest is its dot and name and nothing moves when the × comes |
| Close Button | `close-button.tsx` | |
| Color Picker | `color-swatches.tsx` | only the preset row, on RadioGroup |
| Combobox | `combobox.tsx` | on Base UI's Autocomplete (plan 203: Settings' search); the recipient field is a widget of its own (`recipient-input.tsx`) |
| Combobox, picker form | `combobox-picker.tsx` | on Base UI's Combobox (plan 248: Settings → Appearance → Font): one value, chosen from a list that finds as you type |
| Command Palette | `command.tsx` | cmdk underneath |
| Context Menu | `context-menu.tsx` | rows from `menu-styles.ts` |
| Date Calendar | `calendar.tsx` | react-day-picker; the range form (`mode="range"`, plan 287): ends filled in the primary, a joined band of the chosen day's wash between them |
| Date Picker | `calendar.tsx` in a Popover | the trigger is the secondary button; the range form (People's Custom range…, `people-range.tsx`): two months, what's chosen and its days, Cancel and Apply; its presets are the menu it opens from |
| Divider | `separator.tsx` | a hairline; `SeparatorLabel` the labelled one (plan 204's chat experiment); double dividers: port on first use |
| Drawer | port on first use | |
| Dropdown | `dropdown-menu.tsx` | rows from `menu-styles.ts` |
| File Upload | port on first use | the composers' drop zone is `composer-drop.tsx` |
| Icon Button | `icon-button.tsx` | the label and shortcut in its tooltip; `ghost` (the quiet toolbar) or `secondary` |
| Input | `input.tsx`, `input-group.tsx`, `label.tsx` | hint text and field errors: port on first use |
| Input OTP | port on first use | |
| Link Button | `button.tsx` `link` / `link-secondary` | |
| Meter | port on first use | Storage's segmented bar is the app's |
| Modal | `dialog.tsx`, `alert-dialog.tsx` | ours: `movable` drags a config dialog aside (plan 129, `lib/dialog-move.ts`); BoardUI's doesn't move |
| Notification | port on first use | |
| Number Field | `number-field.tsx` | |
| Pagination | `pagination.tsx` | the simple Previous / range / Next form |
| Popover | `popover.tsx` | Calendar uses the optional Base UI sticky positioning to keep side editors inside the viewport. |
| Progress | `progress.tsx` | plain markup |
| Radio | `radio-group.tsx` | with `RadioCard` |
| Search Field | `search-field.tsx` | |
| Segmented Control | `toggle-group.tsx` `variant="segmented"` | |
| Select | `select.tsx` | rows from `menu-styles.ts` |
| Skeleton | `skeleton.tsx` | |
| Slider | port on first use | |
| Social Button | `social-button.tsx` | the outlined `white` appearance only (plan 276), on our `outline` Button at `lg`, full width; Google and Microsoft, their marks in `brand/provider-marks.tsx` |
| Spinner | `spinner.tsx` | |
| Switch | `switch.tsx` | |
| Table | port on first use | |
| Tabs | `tabs.tsx` | default = the segmented track; `line` = BoardUI's tabs |
| Tag Group | `tag-group.tsx` | action tags only (plan 339: a ready reply's ways to answer): on Base UI's Toolbar, one Tab stop, arrows between tags, a tag acts when pressed; each tag the `outline` button's surface at `sm`, a pill in regular weight. Selection and remove: port on first use. The quick filters are a ToggleGroup |
| Textarea | `textarea.tsx` | |
| Time Field | `time-field.tsx` | React Aria (plan 122) |
| Toast | `snack-dock.tsx` (apps/web) | the snack's store and behaviour are the app's; the surface is BoardUI's |
| Tooltip | `tooltip.tsx` | |
| Tree View | port on first use | the sidebar's folders are the app's |

Terno's own, with no BoardUI counterpart: `card.tsx`, `scroll-area.tsx`, `toolbar.tsx`, `category-dot.tsx`, `kbd.tsx`/`shortcut.tsx` (BoardUI's Kbd lives inside its palette), `modal-host.tsx` (behaviour only).

## Deliberate deviations

Each item says what differs from BoardUI and why.

- **Ghost button:** stays transparent with a `muted` hover. BoardUI's ghost is an accent wash and it has no transparent button, but Terno's toolbars are Apple Mail's quiet icons.
- **Pressed is a step past hover (plan 173):** every button kind (primary, outline, secondary, ghost, danger, a group's item) has a pressed fill a step beyond its hover, and the primary's hover is its `primary-hover` stop, flat (a step toward the ink did nothing where the primary is the ink). Pressed uses the `press` variant, which never applies to an unavailable control: an `aria-disabled` button still takes the click that says why, without flashing a colour.
- **Ghost and link when unavailable:** they fade with opacity. Their glyphs are muted at rest, so a muted colour alone would leave a disabled icon looking live.
- **Danger:** it runs from the red to a darker shade, not to a lighter top. White on anything lighter than the red fails AA.
- **Shortcuts are keycaps everywhere (plan 158):** a menu row's shortcut is `Shortcut`'s keycap, as in the palette, tooltips and buttons, not BoardUI's plain menu text: one chord is one keycap in Apple's modifier order (⌃⌥⇧⌘), so the same key never reads three ways.
- **Context menu edges and columns:** at a window edge it shifts to fit instead of flipping, so its first rows stay by the pointer. The thread list's menu is the exception (plan 160): it stands by the row it's about, below it or flipped above it, so it never covers that row. Every menu, popover and select keeps `--float-inset` (12 px) from the window's edges, not Base UI's 5. A panel with a submenu keeps a chevron's column on every row, so shortcuts and chevrons form separate columns.
- **Destructive menu rows:** they keep a red wash when highlighted. Red text on `muted` fails AA in six palettes.
- **Segmented control in dark (plan 160):** the chosen thumb is the field's wash, not `muted`, which sat at 1.2:1 on the track, under the tint floor.
- **Filled fields (plans 118, 160):** the wash is the `field` token, the ink at 7 % in every palette. Plan 160 once deepened it until the field stood 1.35:1 off the list; the owner found that too dark and chose the lighter fill back (2026-11-08).
- **Kbd:** it sits on the field wash, not on `border`. Muted text on `border` fails AA in GitHub Light and Dark.
- **On the sidebar (plan 465):** `Button` (`surface="sidebar"`: its ghost and link), `CloseButton` (`surface`), `Kbd` and `Shortcut` (`tone`), `Input` and the combobox's field (`surface`) and `Progress` (`surface`) draw in the sidebar's own inks and fills (`sidebar-muted`, `-field`, `-ghost`, `-ring`, `-primary-ink`) rather than the page's. Each is the page's own in every palette before plan 465, so nothing moved; a palette whose sidebar isn't the page's lightness (First Snow's deep green) sets them. BoardUI has one surface.
- **Links on the tint and in drafts:** these use `link-secondary` (ink), because the accent fails AA there.
- **Calendar:**
  - Other months' days stay visible, muted, because a date chosen next week can fall in the next month.
  - Cells are 4 px apart, not 12, so the calendar fits the 320 px popover.
- **Command palette:** stays 640 px wide at 18 % from the top, because long subjects need the room. Rows are 36 px, not 40, so more of them show; the list keeps one height so the hint row never moves, and a section's heading stays while its rows scroll. A hint with no keys is a plain word on how the page behaves (Ask's "It keeps working if you close this" while it works).
- **Skeleton and spinner:** the skeleton pulses without BoardUI's sheen, and the spinner has no glow layers. Both effects would repaint continuously.
- **Social Button (plan 276):** only BoardUI's outlined `white` appearance, the one that carries each provider's real mark (no colorful, black, icon-only or `href`: our sign-ins are calls). It is our `outline` Button, so it loads, focuses and presses as every button does; its words come from the caller's catalog, never a built-in English default. The marks are React paths, not `dangerouslySetInnerHTML`, and Microsoft's squares have soft corners and a wider gap (the owner's pick).
- **Radio card:** BoardUI's radio has no card variant, so Terno's is the radio drawn as a bordered card.
- **Radio row:** nor a row variant: Terno's is the radio with no box of its own, a tint wash on hover, its choice shown by a fill its group slides behind it (Pro's setup step).
- **Progress:** plain markup rather than Base UI's.
- **Search clear:** out of the tab order, as BoardUI's.
- **Text fields' focus (owner, 2026-11-25):** input, textarea, input group, number and time fields focus as a 2 px ring outside the ring-colored border, 3 px in all, rather than BoardUI's 3 px ring (4 px in all): the wide one read as heavy around a calm form. Invalid fields take the same width. Buttons, checkboxes, radios and switches keep 3 px, since they ring only under Tab.
- **A composer's header rows (plan 161):** To and Subject are bare fields on the row's hairline, Apple Mail's form, not the filled Input or Textarea: the row is the field, and its label and text sit on To's lines.
- **The AI strip's change field (plan 164):** the input group (a textarea and an icon-only submit as its inline-end addon) at the strip's 28 px instead of 32, one line that grows (`field-sizing: content`), its focus ring 2 px at a fifth of the ring color rather than 3 px solid: it sits on a 38 px row between quiet icons, where the full ring read as an alert.
- **Select, inline look (plan 469):** `look="inline"` draws the trigger as a word inside a sentence (“In 2 weeks” above the date picker): a flat muted fill (foreground on muted), no border or shadow, a smaller chevron. BoardUI's select is always a field, but four field boxes in two rows read as a form; the date and time beside them stay the fields.
- **Combobox (plan 203):** a search, not a picker. The field is the search field's (the glyph at the start, the round clear at the end), with no toggle: with nothing typed there is nothing to list. The list can be wider than the field (Settings' field is the sidebar's width; a result carries its placement and why it matched), and a row runs to as many lines as it says, at the menu row's padding. A choice keeps what was typed (Base UI would put the item's text in the field), and the first result is highlighted as results come, so Enter opens it.
- **Combobox, picker form (plan 248):** a field that shows the value, with BoardUI's chevron at its end; focused, its text is selected so typing replaces it. The list opens on the chosen value (the arrows go on from it), the caller filters and ranks (`filteredItems`) and may virtualize it (rows placed with their `index`). No clear button: a picker always has a value.
- **Depth is the design's (plan 208):** the controls' shadows, sheens, raised borders and pressed-in words read `--depth-*` variables from the design (`designs/depth.ts`) rather than BoardUI's literals. `flat`, every design but Relief, is BoardUI's look as ported; Relief's `relief` rings raised controls in a dark rim with a white one inside, sinks tracks and fields, drops the switch thumb's chip and sinks its off track (rating round 2: its fill the 3:1 track, as everywhere).
- **Switch's off track (plan 435, the UI rating):** BoardUI's off track is the input's fill, about 1.2–2:1 in light palettes. Terno's is the `switch-off` token, which holds 3:1 (WCAG's non-text contrast) on the background, a card, the menu, the accent, a menu row's highlight, Settings' tint and a row Settings' search found in every palette (`SWITCH_OFF` in `themes/contrast.ts`; a custom palette's file that sets it is warned like any pair). It is the control edge where that already holds (Graphite's dark palette, and Atelier's dark, which is Graphite's), else the menu stepped toward the ink until it reaches 3.1:1, opaque, so Relief's rim over its sunk track reads as computed. After rating round 2 the on track holds 3:1 on its surface too (`SWITCH_ON`), and the knob holds 3:1 on it in both modes. The checked dark knob stays grey, mixing 32% of the track with its ink in sRGB (plan 521, `switchPairs`). The knob is the card when off (the track holds 3:1 on it). Relief's off track takes the same fill (its pale one was 1.2:1 on a menu), sunk by its shadow; its soft grey dark knob goes. The on track drops BoardUI's lit gradient (white at 16 % from the top), which paled its top under 3:1 on a lit row in Relief's light; its 1 px inner highlight stays. The off knob's lower half (the muted) holds 3:1 on the track too, so a palette's file that pales it is warned. In dark the off switch is hollow (owner, 2026-12-21): `switch-off` draws its edge, the track is clear, the knob is the muted ink and neither knob has the dot, since two filled greys read alike.
- **Announcement's `wrap` (plan 159):** an inline announcement may wrap its title instead of truncating it, so a learned rule's condition is read whole before it's accepted. BoardUI's inline announcement truncates.

- **Dialog, nested backdrop (plan 491).** Sending address setup and removal opt into Base UI’s nested backdrop so the parent Accounts panel recedes. Other dialogs retain their existing backdrop behavior.
