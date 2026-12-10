# Terno iPhone — Round 4 Design Review

Reviewed from rendered 2× PNGs (`docs/design/mobile/shots/r4/*.png`, light and dark) and verified against `kit.css` and `screens/*.html`.

Scores are 1–10 per facet: **Hierarchy** (visual hierarchy), **iOS 26** (native iOS 26 feel), **Clarity** (would a new user know what to do), **Polish** (polish and alignment), **Dark** (dark mode).

---

## Screen-by-screen review

### 01-what-matters
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 8 | 8 | **8.6** |

- **Two-line vertical balance (`.item`):** `padding: 7px 20px 9px` with `.sent { padding-top: 9px }` leaves 16 pt above line 1 and only 9 pt below line 2 (visible under `before the deposit is due` and `Dr. Torres`). Change `.item` to `padding: 9px 20px 13px` and `.sent`/`.w` to `padding-top: 8px` so single-line rows stay centered on the 40 pt avatar while two-line rows clear the hairline below.
- **Newsletter row scale & tokens (`.item.nl`):** `.item.nl .sent` drops to `16px/20px` while every other row is `17px/22px`, and `.mini.m1`/`.m2` use hardcoded `oklch` values instead of avatar tokens. Keep `.item.nl .sent` at `17px/22px; padding-top: 8px`, drive `.mini` from `[data-c]` avatar colors, and remove the manual `…` after `Morning Brew` so truncation never produces `Mornin...`.
- **Dark-mode logo luminance (`kit.css` `.logo`):** `[data-mode="dark"] .logo` at `oklch(0.32 0 0)` pops noticeably brighter than tinted person avatars (`oklch(0.74 0.1 H / 0.16)` over `0.205`). Lower dark `.logo` to `oklch(0.265 0 0)` so merchant and person circles share one calm plane.

---

### 02-inbox
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 8 | 8 | 6 | 8 | **7.8** |

- **Broken `2 drafts` icon & text spine (`.drafts`):** `kit.js` replaces `<i data-i="doc">` with `<svg>`, so `.drafts > i:first-child { width: 40px }` never matches. In the rendered PNG the doc icon hugs 4 pt inside the left pill curve and `2 drafts` lands at ~49 pt instead of the 72 pt text spine. Wrap the icon in `<span class="ic">` (`width: 40px; display: inline-flex; justify-content: center; flex: none`) inside `.drafts { padding: 11px 16px 11px 4px }` so the icon centers over the 40 pt avatars and `2 drafts` aligns dead-on 72 pt.
- **Swiped row bottom hairline & tile proportions (`.swiped`):** `.swiped::after { bottom: 0 }` is clipped by `.swiped { overflow: hidden }`, leaving no separator above `Iberdrola`. Keep `.swiped + .row::before` visible at `left: 0` instead of `display: none`. Inset `.swiped .acts` to `inset: 6px 12px 6px 0` with `border-radius: 18px` so the 114 pt tall tiles feel less boxy against the right edge.
- **Space dropdown spacing (`.large-sub`):** `.space-link` (`gap: 2px`) crowds the chevron and leaves an extra space before `· 12 unread`. Use `gap: 3px`, `color: var(--ink-2)` on the chevron, and single-space separator (`Everything ⌄ · 12 unread`), and apply the exact same markup to `10-undo-send`.
- **Dark-mode archive swipe saturation (`kit.css`):** `[data-mode="dark"] --swipe-archive` (`oklch(0.52 0.11 150)`) reads overly saturated beside neutral graphite. Mute to `oklch(0.48 0.085 150)`.

---

### 03-mailboxes
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 8 | 9 | 9 | **8.8** |

- **Paired nav-button width mismatch (`.gbtn.pair > span`):** Local CSS shrinks each slot to `38px`, whereas `kit.css` (`02-inbox`, `08-people`) uses `40px`. Remove the local override so paired glass pills share one width across all tabs.
- **Top-right `...` clarity:** Sitting next to the `LA` Settings avatar, `...` inside `[ ... | compose ]` is slightly opaque (Edit mailboxes vs Settings). Keep the control quiet, or move `Edit` to a standard text glass pill if editing mailboxes/categories is its primary role.

---

### 04-reader
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 8 | 8 | 8 | 6 | 8 | **7.6** |

- **Cropped 3rd intent pill (`.answers`):** The third pill (`One question first`) clips right at `✎ O` against the rounded card corner, reading like a layout bug rather than a scrollable rail. Either widen the fade mask (`calc(100% - 36px)`) and tighten pill 2 (`Tomorrow` or `Sign tomorrow` with `padding: 0 12px`) so at least one full word (`One…` / `Ask…`) peeks cleanly into the fade, or wrap cleanly to a second row when 3 pills exist.
- **Sliced `LA` avatar in folded messages (`.folded .stack`):** Combining `kit.css`'s `box-shadow: 0 0 0 2px var(--bg)` with `04-reader`'s `border: 1.5px solid var(--bg)` creates a 3.5 pt double ring that, at `margin-left: -8px`, slices the `A` in `LA` in half (`L/` + `MR`). Remove `border: 1.5px solid var(--bg)`, size the avatars to `22px` (`font-size: 9px`), use a single `1.5px` `var(--bg)` shadow, and set `.ab + .ab { margin-left: -5px }` (`22 + 22 - 5 = 39 pt`).
- **Off-center `Reply` button in bottom toolbar (`.toolbar`):** `justify-content: space-between` between a 96 pt pair on the left and a 48 pt `Trash` circle on the right pushes `[ ↩ Reply ]` ~24 pt right of true center (visibly off the home indicator). Switch `.toolbar` to `display: grid; grid-template-columns: 1fr auto 1fr; align-items: end;` with the pair `justify-self: start` and `Trash` `justify-self: end` so `Reply` sits dead-center.
- **PDF attachment crowding toolbar fade (`.att` / `.toolbar::before`):** The toolbar gradient starts 24 pt above the bar and washes over the bottom of `Lease_Fuencarral_12.pdf`. Shorten `.toolbar::before` to `inset: -14px 0 0 0` and increase `.msg` bottom padding from `104px` to `120px` so scrolled content clears the bar cleanly.
- **Recipient disclosure cue (`.mh .n span`):** Add a muted `13px` `chevron-down` (`gap: 3px`) after `to you` so a new user knows tapping expands full recipients and timestamps.

---

### 05-compose
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 8 | 8 | **8.6** |

- **Hidden signature under accessory bar (`.sig`):** `<div class="sig">Luis<br>+34 600 123 456</div>` is completely obscured behind `.acc::before`. Either shorten header fields to `min-height: 44px` and `.text` top padding to `12px` so the signature starts visibly above the fade, or remove the clipped signature from this initial viewport state.
- **Flat Send button vs glass Close button (`.send`):** Top-right `.send` lacks `box-shadow: var(--glass-shadow)`, sitting flat beside the shadowed glass `×` button. Use `.gbtn.primary` so both top-corner circles share elevation.
- **Tight account diamond in `Cc/Bcc, From:` (`.cc .diamond`):** `margin: 0 4px 0 2px` nearly touches `luis@gmail.com`. Change to `margin: 0 5px 0 4px`.
- **Dark-mode attachment remove contrast (`.attc .rm`):** `color: var(--bg)` inside `background: var(--ink-3)` renders low-contrast in dark mode. In dark mode set `.attc .rm { background: oklch(1 0 0 / 0.16); color: var(--ink-read); }`.

---

### 06-search-ask
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 8 | 8 | 9 | **8.6** |

- **Aggressive search-bar top fade (`.bar::before`):** `inset: -44px -16px -8px` fades out `Sofía Peña` mid-avatar well above the glass bar. Tighten to `inset: -20px -16px -8px` so list rows stay crisp until right behind the glass capsule.
- **Adjacent identical `×` controls (`.searchbar .x` and `.dismiss`):** Clear-query `×` inside the field and dismiss `×` outside sit 15 pt apart using the exact same stroke glyph. Keep the inner clear icon visually subordinate (`width: 16px; height: 16px; opacity: 0.75` — rendered as `xmark.circle.fill` in native SF Symbols) vs the full-weight `xmark` dismiss button.
- **Tight gap below `Search` title (`.chips`):** Add `padding-top: 4px` (so `padding: 4px 20px 12px`) to give the filter rail breathing room below the 34 pt title.

---

### 07-ask-answer
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 8 | 9 | **8.8** |

- **Overhanging source citation badges (`.row .n`):** At `left: 46px; top: 38px; width: 19px; height: 19px`, badges `1` and `2` protrude 5 pt into the 12 pt avatar-to-text gap and 5 pt below the 40 pt avatar (nearly touching the hairline below and notching the `.logo` ring). Shrink to `18px × 18px` at `left: 44px; top: 35px` so the badge tucks onto the avatar corner with 10 pt clear to the text and 12 pt clear to the hairline.
- **Light-mode inline citation tint (`.cite`):** Raise light-mode fill from `11%` to `14%` (`color-mix(in srgb, var(--accent) 14%, transparent)`) so numbered badges read crisply against `--tint`.
- **AI provenance placement (`.ai-card .prov`):** Placed bottom-left at `13px` here vs top-right at `12px` in `04-reader` and `11-person`. Standardize one placement across all Whisper cards (see Consistency below).

---

### 08-people
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 8 | 9 | 9 | 9 | 7 | **8.4** |

- **Dark-mode separation between "Waiting on you" and "You're waiting":** In dark mode, `--ink` (`0.946`) and `--ink-read` (`0.888`) are too close to separate `Marta Ruiz` (`Waiting on you`) from `Carlos Benítez` (`You're waiting`) at a glance. Keep `Waiting on you` at `font-weight: 600; color: var(--ink)` (with `l1 .w` at `color: var(--ink)`), and drop `.p.theirs .l1 b` and `.p.theirs .l2` to `color: var(--ink-2)` (or `oklch(0.80 0 0)` on the name, `var(--ink-2)` on `You're waiting` and wait time) so urgency scans cleanly in dark mode without adding groups, badges, or gaps.
- **Line-1 to line-2 breathing (`.p .l2`):** Add `margin-top: 2px` to match the two-line spacing in Inbox and Person conversations.

---

### 09-settings
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 8 | 9 | **8.8** |

- **Floating bottom hairline under `Signatures` (`.sheet::after`):** The 54 pt solid-to-60% bottom gradient erases the `Snippets` text while leaving the hairline above it visible, making the `Writing` card look broken at the bottom. Change `.sheet::after` to `height: 40px; background: linear-gradient(to bottom, transparent, var(--grouped) 92%)` so `Snippets` peeks legibly and signals scrollability.
- **Light-mode `.behind` card tone:** `background: var(--bg); opacity: 0.5` over `#000` renders as a muddy `#808080` band. Set light `.behind` to `opacity: 0.78` across all full-height sheets (`05`, `09`, `13`, `14`, `18`) to match iOS's dimmed page-sheet presentation.

---

### 10-undo-send
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 7 | 9 | **8.6** |

- **Missing space dropdown in subtitle (`.large-sub`):** Renders plain `Everything · 11 unread`, dropping the `.space-link` medium weight and `⌄` chevron from `02-inbox`. Match `02-inbox` verbatim.
- **Stretched Undo pill width (`.undo`):** Fixed `width: 230px` leaves a ~36 pt empty void between `Sent to Marta` and `Undo`. Tighten to `width: 208px` (`left: calc(50% - 104px)`) with `gap: 16px` and update the SVG `viewBox="0 0 208 48"` path so the pill feels taut.
- **Clearance below `Iberdrola` metadata & alignment to tab bar:** At `bottom: 108px`, the top of the Undo pill sits only ~4 pt below `◆ Personal ● Bills`. Lower `.undo` to `bottom: 102px` (a crisp 12 pt above the 90 pt tab-bar top, matching `19-first-sync`'s status pill slot) and add a subtle `edge-fade` behind it if list items scroll beneath.

---

### 11-person
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 8 | 9 | **8.8** |

- **Detached chevrons inside Whisper card (`.ai-card .line`):** Combining `.line { gap: 10px }` with `.chev { margin-left: 4px }` creates a 14 pt gap between `2 days` / `By Fri` and the tiny `>` chevron. Wrap `.w` and `.chev` in a right-aligned group (`display: inline-flex; align-items: center; gap: 5px; margin-left: auto`) and drop `.chev { margin-left: 4px }`.
- **Multi-line wrapping room (`.ai-card .line`):** `padding: 4px 0` will feel tight if a commitment wraps to two lines (`She'll confirm the move-in date` already sits within 10 pt of `By Fri`). Set `padding: 10px 0` with `min-height: 44px`.

---

### 12-welcome
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 8 | 9 | **8.8** |

- **Button horizontal margin (`kit.css` `.brand-btn`):** Uses `margin: 0 24px`, while `18-pro-offer` and main content use `20px`. Change `.brand-btn` to `margin: 0 20px` to stay on the 20 pt spine.
- **Optical centering of `t` inside app mark (`.mark`):** At `line-height: 1`, the descenderless serif `t` sits ~2 pt above optical center. Add `padding-top: 3px` to center it visually inside the 84 × 84 squircle.

---

### 13-my-account
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 8 | 9 | **8.8** |

- **2 pt left-edge offset on plan card (`.plan`):** `padding: 18px` places `Terno PRO` at 34 pt from screen left, while the grouped cells below (`padding: 0 16px`) and section headers (`32px`) sit at 32 pt. Change `.plan` to `padding: 16px 16px 17px` so every card title and label aligns on 32 pt.
- **Single-word orphan wrap (`On every device`):** `Sync settings, categories and rules` wraps solely for the word `rules`. Shorten to `Sync settings and rules` (or `Sync categories and rules`) if accurate, keeping both rows crisp 52 pt cells.

---

### 14-write-sheet
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 7 | 7 | 8 | 6 | 7 | **7.0** |

*Alternative rendered at `docs/design/mobile/alt/r4/14-write-sheet.html` (`-light.png`, `-dark.png`).*

- **Hint colliding with bottom action bar (`.sheet`, `.bar`):** At `top: 278px`, only 238 pt remains above the 336 pt keyboard; `.bar` (`position: absolute; bottom: 340px`, top at `y=456`) overlaps `.hint`'s line box (`y=461`), leaving ~4 pt above `Write` and breaking outright on a 3-line prompt. Raise `.sheet` to `top: 256px` (still keeping `To`, `From`, and `Subject` cleanly visible above the sheet without the clipped `Hi Marta,` line), switch `.sheet` to flex column with `padding-bottom: 336px`, and place `.bar` in normal flow with `margin-top: auto; padding: 12px 16px`.
- **Orphan ghost-pill style & mismatched heights (`.bar .pill.ghost`, `.bar .go`):** This is the only screen in the app using hairline-bordered ghost pills (`height: 36px`), sitting next to a `40px` primary `Write` pill with no selected state to distinguish tone modifiers from actions. Replace `.pill.ghost` with Terno's soft-filled pills (`background: var(--fill)`, dark `oklch(0.31 0 0)`), match all four buttons at `height: 38px; border-radius: 19px`, and give an active tone a soft accent tint (`color-mix(in srgb, var(--accent) 12%, var(--bg))`, dark `20%`) with `color: var(--accent)`.

---

### 15-move-sheet
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 8 | 9 | 8 | 7 | **8.2** |

- **Weak dark-mode dim & missing sheet edge (`kit.css` / `.dim`):** `rgb(0 0 0 / 0.22)` barely dims the dark reader behind the sheet, and the dark sheet (`oklch(0.24 0 0)`) has no top hairline so its top curve melts into the card behind it. Add `[data-mode="dark"] .dim { background: rgb(0 0 0 / 0.48); }` and `[data-mode="dark"] .sheet { border-top: 0.5px solid rgb(255 255 255 / 0.10); }` globally in `kit.css`.
- **Excess blank space in medium detent (`.sheet`):** `top: 300px` leaves ~200 pt of empty space below `Projects`. Start the medium detent around `top: 360px` (expanding to large when the user focuses `Find or create` or has more categories).
- **Row geometry mismatch with `20-later-sheet` (`.list .cell`):** Uses `min-height: 52px; gap: 14px` (`58px` hairline inset) vs `20-later-sheet`'s `54px` height and `56px` hairline inset. Standardize both picker sheets to one rule (`min-height: 52px; padding: 0 20px; gap: 12px; left: 56px` hairline).
- **Subtitle truncation (`.sh .t small`):** Add `min-width: 0; flex: 1; padding: 0 8px` on `.sh .t` and `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` on `small` so long subjects never wrap the header.

---

### 16-to-sort
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 7 | 7 | 7 | 7 | 7 | **7.0** |

*Alternative rendered at `docs/design/mobile/alt/r4/16-to-sort.html` (`-light.png`, `-dark.png`).*

- **12-pill visual clutter & ambiguous `×` button (`.decide`, `.yn`):** Every row repeats three pills (`Category ⌄`, `×`, `✓`), packing 12 pills onto one screen with dead space in the middle of each row. A new user cannot tell whether `×` means skip, keep in Inbox, mute sender, or delete. Replace `[ × ] [ ✓ ]` with a borderless muted `Skip` text action (`height: 36px; padding: 0 10px; color: var(--ink-2)`) and one crisp accent-tinted `Confirm` pill (`background: color-mix(in srgb, var(--accent) 11%, var(--bg))`, dark `18%`, `color: var(--accent)`, `font-weight: 600`), paired with `Confirm all` in the nav bar.
- **Low-contrast green checkmarks (`.yn .y`):** `--ok` on `15%`/`22%` green tint reads dim in both light and dark modes; moving the confirm pill to Atelier's soft accent tint solves both contrast and palette harmony.
- **Missing count in subtitle & bulky header copy (`.intro`):** `03-mailboxes` shows badge `8`, but `16-to-sort` drops the count in favor of a two-line instruction block. Use `.large-sub` (`8 emails · tap a category to change`), show right-aligned `15px` date or group count (`4 emails`) on line 1 (matching Inbox), and move the teaching note (`Confirming files these emails and teaches Terno where similar mail belongs.`) to a quiet `13px` footer at `padding-left: 72px` below the list.

---

### 17-context-menu
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 8 | 9 | 8 | 7 | **8.2** |

- **Detached menu gap (`.menu`):** The lifted card ends at `y≈276` while `.menu` sits at `top: 320px` — a 44 pt gap that disconnects the menu from the message. Move `.menu` to `top: 286px` (10 pt below the lifted preview, matching native `UIContextMenuInteraction`).
- **Dark-mode lifted preview separation (`.lift`):** Uses `background: var(--bg)` (`0.205`) with no border over the dark blur, so the preview card edges dissolve into the backdrop. In dark mode set `.lift { background: var(--cell); border: 0.5px solid var(--glass-edge); }`.

---

### 18-pro-offer
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 8 | 9 | 8 | 8 | 9 | **8.4** |

- **~100 pt vertical void above CTA (`.ex`, `.price`):** The three live Whisper previews sit high and slightly compressed (`margin-bottom: 14px`), leaving a large blank gap above `Subscribe · $15 a month`. Increase `.lede` bottom padding to `22px`, `.ex` bottom margin to `18px`, and `.whisper` vertical padding to `15px 16px` so the sheet balances top to bottom.
- **Interactive styling on `Restore purchase` (`.price .fine`):** `Cancel any time · Restore purchase` renders both phrases identically in `var(--ink-2)`. Style `Restore purchase` as a clearly tappable link (`color: var(--accent)` or `font-weight: 500; color: var(--ink-read)`).
- **Display title size (`.head h1`):** Uses `32px/38px` instead of the app's standard `.large` `34px/41px`. Match `34px/41px`.

---

### 19-first-sync
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 7 | 9 | 8 | 6 | 7 | **7.4** |

- **CSS bug makes `Open Inbox` look disabled (`.empty span`):** `.empty span { font: 400 15px/21px; color: var(--ink-2); }` matches `<span class="pill">Open Inbox</span>`, overriding `.pill`'s `color: var(--ink)` and `font-weight: 500` so the CTA renders as regular gray text on a gray pill in both light and dark modes. Change the body copy element to `<p>` (targeting `.empty p`), and style `Open Inbox` at `height: 44px; border-radius: 22px; padding: 0 20px; font-weight: 600; color: var(--ink)` (or `.pill.on` primary accent so the ready action invites a tap).
- **Floating status pill height offset (`.prog`):** Sits at `bottom: 112px` while `10-undo-send`'s floating pill sits at `bottom: 108px`. Unify the floating-above-tabbar slot to `bottom: 102px` (12 pt above the 90 pt tab bar).
- **Progress verb clarity (`.prog`):** Change `2,140 of 5,600 emails` to `Reading 2,140 of 5,600` so the pill stays self-explanatory after the user taps `Open Inbox`.

---

### 20-later-sheet
| Hierarchy | iOS 26 | Clarity | Polish | Dark | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 8 | 7 | **8.4** |

- **Weak dark-mode backdrop dim & sheet edge (`.dim`, `.sheet`):** Same as `15-move-sheet` — `rgb(0 0 0 / 0.22)` leaves `Overdue` and avatars behind the sheet nearly full-brightness in dark mode. Apply the global `[data-mode="dark"] .dim { background: rgb(0 0 0 / 0.48); }` and `[data-mode="dark"] .sheet { border-top: 0.5px solid rgb(255 255 255 / 0.10); }` rules in `kit.css`.
- **Row geometry mismatch with `15-move-sheet` (`.opt`):** `height: 54px; gap: 12px` (`56px` hairline) differs from `15-move-sheet`'s `52px` / `14px` / `58px`. Unify both sheets on `min-height: 52px; padding: 0 20px; gap: 12px; left: 56px` hairline.
- **Duplicate icon & subtitle overflow:** `Saturday` and `Pick a day…` both use `calendar` (use `calendar` vs `calendar.badge.plus` in SF Symbols), and `.sh span` needs single-line ellipsis truncation for long What matters sentences like row 1 (`Send Marta the signed lease before the deposit is due`).

---

## Consistency across screens

1. **One content line:** The app already establishes a clean **20 pt outer content spine** and **16 pt card/capsule outset**, with **72 pt** as the avatar-row text spine (`20 + 40 + 12`). Fix the four outliers that step off it:
   - `02-inbox` `.drafts` text lands at ~49 pt instead of 72 pt (broken `> i:first-child` selector).
   - `12-welcome` `.brand-btn` uses `24 pt` margins instead of `20 pt`.
   - `13-my-account` `.plan` uses `18 pt` padding (text at 34 pt) vs `16 pt` (32 pt) in the cards below it.
   - `03-mailboxes` overrides `.gbtn.pair > span` to `38 pt` instead of `40 pt`.

2. **One hairline inset rule:**
   - Avatar lists: `left: 72px; right: 0` (consistent on `01`, `02`, `06`, `07`, `08`, `10`, `16`).
   - Non-avatar lists & compose fields: `left: 20px; right: 0` (`05`, `11`).
   - Inset-grouped cards: `left: 54px` with icon, `left: 16px` without (`03`, `09`, `13`).
   - Full-bleed conversation separators: `left: 0` (`04`; fix `02` `.swiped` so its bottom full-bleed hairline actually renders).
   - **Fix the one conflict:** detent picker sheets split between `58px` (`15-move-sheet`) and `56px` (`20-later-sheet`). Lock both to `56px` (`20 + 24 + 12`).

3. **One header pattern:**
   - **Root tabs (`01`, `03`, `08`):** `Everything ⌄` glass pill left, actions + `LA` right, `34 pt` large title + `15 pt` subtitle.
   - **Pushed views (`02`, `04`, `07`, `10`, `11`, `16`):** `< Parent` glass pill left, actions right. Fix `10-undo-send` to keep `02-inbox`'s `Everything ⌄` dropdown in `.large-sub`, and give `16-to-sort` a standard `.large-sub` instead of a 2-line paragraph.
   - **Sheets:** Unify `.sheet` nav bars to ONE vertical metric (`grabber` `6pt` top + `5pt` tall, nav bar `height: 52px; padding: 4px 16px 0`) instead of mixing `padding: 4px 16px 0` (`09`, `13`), `padding: 6px 16px 8px` (`14`), and `padding: 8px 16px 6px`/`10px` (`05`, `15`, `20`). Unify sheet-dimmed backdrop in dark mode (`0.48` + `0.5px` top edge) in `kit.css`. Unify the floating-above-tabbar status/undo slot (`10`, `19`) to `bottom: 102px`.

4. **One way to show AI:**
   - Keep the Whisper card (`var(--tint)`, `border-radius: 22px`, no border, no sparkle; `oklch(0.285 0 0)` on dark sheets).
   - **Standardize provenance:** `04-reader` and `11-person` put `Written with AI` top-right at `12px`, while `07-ask-answer` puts `Written with AI from 2 emails` bottom-left at `13px`. Pick one rule — **bottom-left footer at `13px` in `var(--ink-2)`** (like `07-ask-answer`) keeps the top of every Whisper card calmer and supports longer phrases (`from 2 emails`) without colliding with headers.
   - **Standardize Whisper body type:** Collapse four sizes (`15.5/21.5`, `16/22`, `17/23`, `17/25`) to two: `16px/22px` for summaries and open items (`04`, `11`), `17px/24px` for primary Ask answers and Write prompts (`07`, `14`).
   - **Retire ghost pills:** Replace `14-write-sheet`'s `.pill.ghost` with soft-filled pills so every pill in the app uses one component language.

5. **One way to show time:**
   - 24-hour clock (`8:47`, `9:12`, `7:40`, `19:10`, `18:00`, `Fri 9:00`) and relative labels (`Now`, `Yesterday`, `Tue`, `Nov 28`) are already disciplined and consistent across lists.
   - Keep right-column time/status labels at `15px` across every list (`01`, `02`, `04`, `06`, `07`, `08`, `10`, `11`, `16`, `20`), with `font-weight: 500` reserved for items needing action today (`Today`, `Overdue`, `Waiting on you`) and `400` in `var(--ink-2)` for passive timestamps and `You're waiting`.

---

## Alternatives produced

- **`docs/design/mobile/alt/r4/14-write-sheet.html`** (`-light.png`, `-dark.png`): Raises the detent to `256 pt` (preserving To/From/Subject context above), switches to flex layout so the hint and action bar never collide, and replaces the wireframe ghost pills with level `38 pt` soft-filled tone pills (showing active selection state).
- **`docs/design/mobile/alt/r4/16-to-sort.html`** (`-light.png`, `-dark.png`): Cuts pill count from 12 to 8 by replacing ambiguous `[ × ]` + dim `[ ✓ ]` with plain `Skip` + crisp Atelier accent-tinted `Confirm` (matching `Confirm all`), restores the `8 emails` count into `.large-sub`, adds right-aligned dates/counts on line 1, and moves the teaching copy to a calm footer aligned to the 72 pt spine.
