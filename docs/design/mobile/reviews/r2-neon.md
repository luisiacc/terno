# Terno iPhone — Round 2 Design Review

Reviewed all 15 screens in `docs/design/mobile/shots/r2/` (light and dark, 2×) against their HTML/CSS sources and the Atelier / iOS 26 constraints. Row density is treated as intentionally airy throughout; no tightening is proposed.

---

## Screen-by-Screen Review

### 01 · What matters (`01-what-matters`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 8 | 8 | 7 | 6 | 7 |

- **Newsletters row truncates at `Str...` with ~120pt of dead air**: In `01-what-matters.html`, the trailing chevron `<i data-i="chevron-right" class="s">` compiles to `<svg class="i s">` and collides with `.item .s { flex: 1; min-width: 0; }`, turning the chevron into a half-width flex column.
  - **Fix**: Rename the sentence container class to `.item .sent` (or scope `.item > div.s`) so `<svg class="i s">` never matches.
- **Overdue vs. received date ambiguity (`Yesterday`)**: On `02-inbox`, `Yesterday` means *received yesterday*; on `01-what-matters`, red `Yesterday` means *overdue since yesterday* alongside `Waiting` (state) and `Dec 18` (future event). A new user reads `Yesterday` as a message timestamp.
  - **Fix**: Label overdue items `Overdue` or `Due yesterday` (keep `var(--danger)`, `500` weight), keeping `Today`, `Waiting`, `Mon`, `Dec 18` unambiguous.
- **Low-contrast right-column dates (`Waiting`, `Mon`, `Dec 18`)**: `.item .w` uses `var(--ink-3)` (`~2.7:1` in light, `~3.3:1` in dark — fails WCAG AA for 14pt text).
  - **Fix**: Change `.item .w` to `var(--ink-2)`, and promote `.item .w.today` to `var(--ink-read)` at `500` weight.
- **Newsletter avatar stack clips `N` and looks unbalanced**: `.nl-stack` places two `22pt` circles at `left: 0` and `right: 0` inside `36pt`, overlapping by `8pt` with `S` cutting into `N` while `m1` uses pale `var(--fill)`.
  - **Fix**: Stack diagonally inside a `40×40pt` slot (`24pt` circles at `top: 0; left: 0; z-index: 2` and `bottom: 0; right: 0`, both with real avatar hues or publisher monograms and a `1.5pt` `var(--bg)` knockout ring).
- **Content rail drifts 2pt from Inbox**: `.item` uses `36pt` avatar + `14pt` gap (`70pt` text edge and hairline) vs. `72pt` on `02-inbox`.
  - **Fix**: Use `38pt` avatar + `14pt` gap (or `40pt` + `12pt`) so the text edge and `.item + .item::after` hairline lock to `72pt`. Give `.earlier` `padding-top: 18px` for calmer separation below the final row.

---

### 02 · Inbox (`02-inbox`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 8 | 7 | 8 | 7 | 6 |

- **Dark mode contrast failure on swiped `More` action**: `style="background:var(--ink-2)"` resolves to `oklch(0.738 0 0)` (bright light gray) behind `#fff` text/icon (~2.1:1 contrast).
  - **Fix**: Add a dedicated `--swipe-more` token (`oklch(0.47 0.01 90)` light, `oklch(0.38 0 0)` dark) so white icon + label stay ≥ 5:1 in both modes.
- **Swiped row separators and sharp corners fight iOS 26**: `.swiped::before` (`left: 72px`) draws a bright line directly across the top edge of the `More` tile in dark mode, and the revealed `More` / `Archive` tiles are flat `0pt`-radius blocks.
  - **Fix**: Suppress the top and bottom hairlines of the actively swiped row (standard `UIContextualAction` behavior), and if targeting iOS 26 rounded trailing actions, inset the tiles `margin: 4px 0` with `border-radius: 14px` and `4pt` gap (`8pt` trailing screen inset).
- **Drafts banner breaks card margin & radius grammar**: `.drafts` uses `margin: 2px 20px 6px; padding: 10px 14px; border-radius: 16px;` (`40pt` tall), sitting narrower than `.ai-card` and `.group` (`16pt` side margin) with an orphaned `16pt` corner radius.
  - **Fix**: Set `.drafts` to `margin: 4px 16px 8px; padding: 11px 16px; border-radius: 20px;` (true capsule) so its outer edges align with `16pt` cards and nav buttons.
- **No Space indicator when filtered**: Subtitle reads `All accounts · 12 unread`, which ignores the active Space name (`Everything` vs. `Work`).
  - **Fix**: Reflect the active Space in `.large-sub` (`Everything · 12 unread` or `Work · 3 unread`).
- **Top-right buttons not grouped**: `Filter` and `Compose` float as two separate `44pt` circles (`gap: 8px`) instead of an iOS 26 glass capsule pair (`.gbtn.pair`, already used in `04-reader`).
  - **Fix**: Group `Filter` and `Compose` in `.gbtn.pair` (or keep `Compose` standalone if visually emphasized — pick one rule across all nav bars).

---

### 03 · Mailboxes (`03-mailboxes`) — *Alternative provided in `docs/design/mobile/alt/r2/03-mailboxes.html`*
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 6 | 7 | 6 | 7 | 8 |

- **Spaces breaks its global lens contract and collides with Categories**: The top-left slot is given to `Edit` (wrong side for iOS Mail, where `Edit` belongs top-right), and Spaces are rendered as a separate `Everything / Work / Home` pill row below the title — putting a Space named `Home` directly above a Category named `Home` and an Account named `Work`!
  - **Fix**: Restore `Everything ⌄` (`.gbtn.space-btn`) in the top-left nav slot to match `01-what-matters` and `08-people`. Move `Edit` into a trailing `•••` menu paired with `Compose` (`.gbtn.pair` `[Compose | •••]` + `[LA]`), removing the redundant Space pill row.
- **`Accounts` section is completely buried behind the tab bar**: The extra `48pt` Space pill row pushes `Accounts` down to `y = 740pt`, hiding `Personal` and `Work` under the floating tab bar.
  - **Fix**: Removing the Space pill bar lifts the list `48pt` without tightening any row, immediately bringing `Accounts` and `Personal` cleanly above the tab bar while `Work` peeks behind the glass to cue scrolling.
- **Tiny marks inside `24pt` `.ic` column**: `8pt` dots and `7pt` diamonds look undersized next to `22pt` mailbox icons.
  - **Fix**: Bump category dots to `9pt` and account diamonds to `8pt` inside `.group .cell .ic`.

---

### 04 · Reader (`04-reader`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 8 | 9 | 8 | 7 | 7 |

- **Intent pill rail clips mid-word (`tomorrow`) and hides pill #3 completely**: `.answers` fades out the `w` in `I'll sign it tomorrow` right against the card's right radius while `One question first` is 100% invisible offscreen. It reads as a broken truncation rather than a scrollable rail.
  - **Fix**: Shorten pill #2 (`Sign tomorrow`) or wrap to 2 clean lines (`flex-wrap: wrap`) so at least 2 full pills sit cleanly inside the `16pt` padding and a 3rd pill either sits cleanly on line 2 or peeks by `≥ 36pt` to unmistakably signal horizontal scroll.
- **`Written with AI` fails contrast**: `.ai-card .prov` uses `var(--ink-3)` on `var(--tint)` (`~2.4:1` light, `~2.9:1` dark).
  - **Fix**: Use `var(--ink-2)` at `12pt` regular.
- **1–2pt left-rail drift between `.folded` and `.msg`**: `.folded` avatar stack is `41pt` + `10pt` gap (`71pt` text start); `.msg` avatar is `38pt` + `12pt` gap (`70pt` text start); `02-inbox` is `72pt`.
  - **Fix**: Set `.msg .mh .avatar` to `40×40pt` (`gap: 12pt` → `72pt`) and `.folded .stack` width to `40pt` (`24pt` avatars overlapping `-8pt`, `gap: 12pt` → `72pt`).
- **Dark-mode `PDF` badge contrast**: `.att .ft` uses `var(--danger)` (`oklch(0.704 0.17 22)` coral-pink in dark mode) behind `#fff` `10pt` bold text (`~3.2:1`).
  - **Fix**: Add a document-red surface token (`oklch(0.50 0.17 26)` in dark mode) for `.att .ft` so white `PDF` text clears 5:1.
- **Tight top clearance on subject**: `.subject` (`padding-top: 4px`) crowds the bottom shadow of the `< Inbox` glass button.
  - **Fix**: Increase `.subject` `padding-top` to `8px`.

---

### 05 · Compose / Reply (`05-compose`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 8 | 8 | 7 | 7 | 8 |

- **No editable `Subject:` row**: The sheet title shows truncated `Re: Lease for Calle Fuencarr…`, and the form jumps straight from `Cc/Bcc, From:` to the body. Users have no visible way to edit the subject (and new-compose vs. reply layouts diverge).
  - **Fix**: Show the `Subject:` field row (`min-height: 46px`, `margin: 0 20px`) below `Cc/Bcc, From:` in both new compose and reply (or tap-to-expand inside the collapsed `Cc/Bcc, From, Subject` disclosure, matching Apple Mail).
- **Attachment chip has no remove (`×`) affordance**: `Lease_signed.pdf 418 KB` has no way to remove an accidental attachment.
  - **Fix**: Add a trailing `20pt` circular `×` remove button inside `.attc` (`padding-right: 8px`, `44pt` hit slop) and unify its PDF badge dark-mode red token with `04-reader`.
- **`Cc/Bcc, From:` low contrast**: `.cc` uses `var(--ink-3)` (`~2.7:1` light) and `luis@gmail.com` uses `var(--ink-2)`, making the active sending account too faint.
  - **Fix**: Use `var(--ink-2)` for `Cc/Bcc, From:` and `var(--ink-read)` for `luis@gmail.com` so multi-account senders immediately verify which address they are sending from.
- **Floating accessory bar lacks a scroll-edge fade**: `.acc` floats over scrollable body text with no backing gradient; scrolled lines will collide behind the transparent gap between `.caps` and `Write`.
  - **Fix**: Add `.acc::before` gradient fade (`transparent` → `var(--bg)`) matching `.tabbar::before` and set `.text { padding-bottom: 72px; }`.
- **Thin Send arrow & dark-mode `.behind` card**: `.send` uses `class="s"` (`17pt` icon) inside a `44pt` button — bump to `20pt` (`stroke-width: 2.2`). Give `.behind` a subtle `0.5px` top edge (`rgb(255 255 255 / 0.08)`) in dark mode so the stacked card behind the sheet reads cleanly.

---

### 06 · Search & Ask (`06-search-ask`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 8 | 8 | 7 | 7 | 8 |

- **Two `×` buttons 14pt apart + cramped query text**: Inside `.searchbar`, `when is my flight to lisbon|` butts directly against a `22pt` gray `(×)` clear button, which sits `14pt` from a `48pt` glass `[×]` dismiss button. Even though iOS 26 `Tab(role: .search)` uses a trailing glass `×` to exit search focus, putting two identically weighted `×` circles side by side with zero text fade causes mis-taps.
  - **Fix**: Size the inline clear circle down to native `18pt` (`svg` `10pt`), add `padding-right: 8px` and a right-edge text fade mask before the clear circle so long queries never slam into it, and keep the outer `48pt` glass `×` strictly for exiting search.
- **`Starred` chip hard-clipped at `St`**: `.chips` clips `Starred` mid-word with no edge fade.
  - **Fix**: Add `padding-right: 20px` and a right-edge fade mask (`linear-gradient(to right, #000 90%, transparent 100%)`) on `.chips`.
- **Ask card text misaligned with Messages below**: `.ask-row` (`margin: 4px 16px 8px; padding: 14px 16px;`) starts its text at `69pt`, while `.row` below starts text at `72pt` (`3pt` jump).
  - **Fix**: Put the `.ask-row` icon inside a `40pt` centered box (`padding: 14px 16px 14px 16px; gap: 12px;`) or `padding-left: 20px` with `36pt` icon slot so `When is my flight to Lisbon?` aligns dead-on at `72pt` with `TAP Air Portugal`.
- **No Space scope indication**: If the user is in the `Work` Space, there is no cue whether Search covers `Work` or `Everything`.
  - **Fix**: Place a quiet `Everything ⌄` (or active Space) glass pill in the top-right inline with `Search` (or in a `44pt` nav bar above `Search`) so scope is always visible and switchable.

---

### 07 · Ask Answer (`07-ask-answer`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 8 | 8 | 8 | 6 | 7 |

- **Orphaned citation badge `2 .` wraps alone onto a new line**: In paragraph 2, `separately` wraps and leaves `[2] .` stranded on line 3, and both `[1] .` and `[2] .` float a period after a space + round pill.
  - **Fix**: Place the period *before* the citation pill and join with a non-breaking space (`TP 1023.&nbsp;<span class="cite">1</span>`, `separately.&nbsp;<span class="cite">2</span>`) or wrap `word + cite` in `white-space: nowrap` so a citation never orphans.
- **Source number badges `(1)` `(2)` disconnect visually in dark mode**: `.row .n` uses `var(--bg)` fill + `var(--ink-2)` text, blending into dark avatars and failing to pair visually with the accent-tinted citation pills inside the Whisper card.
  - **Fix**: Give `.row .n` the same accent tint (`background: color-mix(in oklch, var(--accent) 16%, var(--bg)); color: var(--accent);`) plus a `1.5px solid var(--bg)` knockout ring so inline `[1]`/`[2]` visually match source `[1]`/`[2]`.
- **Provenance contrast**: `Written with AI from 2 emails` uses `var(--ink-3)` (~2.4:1 light, ~2.9:1 dark). Switch to `var(--ink-2)`.
- **Unnecessary disclosure chevrons on email rows**: `07-ask-answer` adds trailing `>` chevrons on thread rows, pushing `Nov 28` and `Dec 2` `29pt` left of the `20pt` right margin — unlike `02-inbox`, `06-search-ask`, and `11-person`.
  - **Fix**: Remove the trailing `>` chevrons so `Nov 28` and `Dec 2` align to `20pt` right margin like every other email row in the app.

---

### 08 · People (`08-people`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 7 | 8 | 7 | 7 | 7 |

- **Inconsistent time grammar undermines "longest first"**: The right column mixes elapsed durations (`2 days`), relative days (`Yesterday`, `Today`), calendar dates (`Dec 3`), and weekdays (`Tue`). Why `2 days` sits above `Dec 3` (7 days ago) is unclear because there is no break between `Waiting on you` and `You're waiting`.
  - **Fix**: Use one consistent elapsed-wait grammar (`2 days`, `1 day`, `Today`, `7 days`, `2 days`) and insert the same `14pt` visual breathing gap between `Ana Navarro` (end of `Waiting on you`) and `Carlos Benítez` (start of `You're waiting`) as between `Sofía Peña` and `Elena López`.
- **`Compose` disappears from the top bar**: `01-what-matters` has `[Compose]` `[LA]`, while `08-people` swaps `Compose` for `Filter`.
  - **Fix**: Pair `[Filter | Compose]` in `.gbtn.pair` beside `[LA]` so Compose never vanishes on a primary tab.
- **AA contrast failures on `You're waiting` dates and `Elena López`**: `.p.theirs .l1 .w` (`Dec 3`, `Tue`) and `.p.quiet .l2` (`Nothing open · last email Nov 30`) use `var(--ink-3)` (`< 3.5:1` in both modes).
  - **Fix**: Change both to `var(--ink-2)`, and keep `Waiting on you` durations in `var(--ink-read)` (`500` weight) to preserve hierarchy.
- **Content rail jumps +6pt wider than Inbox**: `44pt` avatar + `14pt` gap = `78pt` hairline inset (`left: 78px`) vs. `72pt` on Inbox and Search.
  - **Fix**: Use `40pt` avatar + `12pt` gap (`72pt` text edge and hairline) so switching tabs keeps the left text rail rock-steady.

---

### 09 · Settings (`09-settings`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 9 | 8 | 9 | 7 | 8 |

- **`Snippets` text collides with the Home Indicator**: At the bottom of the screen, the `p` descenders in `Snippets` intersect the `5pt` home indicator bar, and the `Writing` card clips abruptly at `y = 852pt`.
  - **Fix**: Add a subtle bottom scroll-edge fade above the home indicator (`34pt` safe area) and `padding-bottom: 44px` on the scrollable sheet content.
- **`Done` button breaks corner concentricity**: `.sheet .nav` has `padding-top: 6px; height: 52px;`, placing the `44pt` `Done` capsule only `~7pt` from the top of the sheet vs. `16pt` from the right edge (noticeably lopsided against the `38pt` sheet corner radius).
  - **Fix**: Set `.sheet .nav` to `padding: 12px 16px 0; height: 56px;` so `Done` sits concentrically at `12pt` top / `16pt` right.
- **Dark-mode `.behind` card**: Nearly invisible on `#000`; add `border-top: 0.5px solid rgb(255 255 255 / 0.08)` so the underlying app deck reads cleanly.
- Otherwise, `09-settings` is very close to finished: grouping, copy, hierarchy, and `My Account` Pro card feel genuinely native to iOS 26.

---

### 10 · Undo Send (`10-undo-send`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 8 | 7 | 7 | 6 | 7 |

- **Draining border looks like a broken stroke**: `stroke-dasharray="62 100"` starts at the top-left tangent point (`x = 24, y = 0.75`), wraps the right end, stops mid-bottom, and leaves the entire left semicircle completely bare with no background track underneath — reading as a rendering artifact rather than a draining timer.
  - **Fix**: (1) Render a full `1px` quiet track `<rect>` underneath in `var(--glass-edge)` (`color-mix(in oklch, var(--accent) 18%, transparent)` in light, `rgb(255 255 255 / 0.14)` in dark) so the capsule always keeps a complete border. (2) Start the drain at **top-center** (`M midX, 1 ...`) using a custom rounded-pill `<path>` so it drains smoothly clockwise around the capsule. (3) Increase draining stroke width from `1.5px` to `2px` so progress is legible at a glance.
- **Inbox rows out of chronological order & missing `.meta`**: `Marta Ruiz, me` is timestamped `9:31` (10 minutes before `9:41` status bar) yet sits *below* `Ana Navarro` (`9:12`), and all account diamonds / category dots from `02-inbox` disappeared.
  - **Fix**: Put `Marta Ruiz, me` (`Now` or `9:41`) at row 1 (or keep consistent Inbox sort) and restore `.meta` (`◆ Personal`, `• Home`, `◆ Work`, `• Bills`) so `10-undo-send` matches `02-inbox`.
- **Dark-mode `Undo` pill button**: `.undo .u` uses `var(--fill)` (`0.29`) on `--glass` (`rgb(42 42 45 / 0.84)`), creating minimal button separation; switch dark-mode `.undo .u` background to `oklch(1 0 0 / 0.10)`.

---

### 11 · Person (`11-person`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 8 | 8 | 7 | 7 | 8 |

- **Redundant `MR` avatar repeated 4 times**: The `80pt` hero avatar already identifies Marta Ruiz, yet every conversation row underneath repeats the identical maroon `MR` circle (`MR`, `MR`, `MR`), wasting `52pt` of width and cluttering the list.
  - **Fix**: Omit sender avatars in a Person's `Conversations` list. Align thread subjects directly to `20pt` left margin (`padding: 12px 20px 13px`) with `20pt`-inset hairlines (`left: 20px`), matching the `Conversations` heading. Keep `.meta` for account diamonds (`◆ Personal`) when a person spans multiple accounts.
- **`Open between you` Whisper card lacks touch targets & provenance**: Both lines have `padding: 4px 0` (`30pt` height — well below Apple's `44pt` minimum touch target), no hairline separating them, no tap affordance, and no `Written with AI` provenance (unlike `04-reader` and `07-ask-answer`).
  - **Fix**: Give each `.line` `min-height: 44px; align-items: center;` with a `0.5px` `var(--hair)` divider between items, bold the state lead (`<b>Waiting on you</b> · the signed lease`), add a quiet trailing `>` (`13pt`, `var(--ink-3)`), and include a `12pt` `var(--ink-2)` `Written with AI` label in `.h`.
- **Mixed time grammar inside `Open between you`**: `2 days` (elapsed) stacked directly over `Fri` (upcoming) with no directional qualifier; label the second `Due Fri` or `By Fri`.

---

### 12 · Welcome (`12-welcome`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 9 | 8 | 9 | 8 | 6 |

- **Brand mark inverts into harsh sky-blue in dark mode**: `.mark` uses `background: var(--accent); color: var(--on-accent);`. In light mode that produces a refined ink-navy tile with a white serif `t`; in dark mode it turns into a bright cyan sticker with a dark `t`, breaking brand recognition.
  - **Fix**: Keep `.mark` anchored to deep Atelier ink-navy (`oklch(0.28 0.055 256)` with `#fff` `t` and a `0.5px` `rgb(255 255 255 / 0.14)` specular border in dark mode), matching how iOS 26 dark-mode app icons preserve brand hue on dark glass.
- **Undersized `Sign in` tap target**: `Already have Terno Pro? Sign in` is `13pt` inline text (`18pt` line-height) at `bottom: 44px`, giving `Sign in` a `~45×18pt` hit box.
  - **Fix**: Make `Already have Terno Pro? Sign in` a dedicated `44pt`-tall tappable row (`15pt` text) above the `13pt` privacy line (`Your mail stays on your devices.`), keeping both comfortably above the home indicator.
- **IMAP / other providers check**: If Terno supports IMAP/iCloud at mobile launch, add a quiet `Add another account` text action beneath `Continue with Microsoft` (if Google + Microsoft only, keep as-is).
- Otherwise, `12-welcome` is clean, calm, and nearly finished in light mode.

---

### 13 · My Account (`13-my-account`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 8 | 7 | 7 | 5 | 8 |

- **Truncated switch label (unused `.wrap` class)**: `Sync settings, categories and rul...` clips with an ellipsis because `<span class="lbl">` on line 25 omits the `.wrap` class defined on line 10!
  - **Fix**: Tighten copy to `Sync settings and rules` (or `Sync settings, categories & rules`) AND apply `.wrap` with `padding: 12px 0` on multi-line cells so it never truncates at larger Dynamic Type sizes.
- **Broken hairline inset on `On every device` group**: Line 23 uses `<div class="group">` instead of `<div class="group plain">`, so the hairline between `Share AI work` and `Sync settings…` starts at `left: 54px` (indented under the `r` in `Share`) despite there being no icons!
  - **Fix**: Add `plain` (`<div class="group plain">`) so the hairline aligns at `left: 16px` under `S`.
- **Breaks Settings sheet presentation**: `09-settings` is a modal `.sheet` (`top: 64px` with `.behind`), yet `13-my-account` (pushed via `< Settings`) drops out of the sheet to full-screen with no `Done` button.
  - **Fix**: Keep `13-my-account` inside the same `.sheet` container as `09-settings` (`top: 64px`, `38pt` top radius, `.behind` card, optional `Done` pill top-right).
- **Devices list lacks status cue & revoke action**: `.here { color: var(--ok); }` is defined in CSS but unused, and neither device has a chevron or way to remove a lost device.
  - **Fix**: Apply `.here` to `Active now` on `This iPhone` (or show a `6pt` `var(--ok)` dot beside `Active now`), and add a disclosure chevron on other devices (`MacBook Pro`) leading to device details / `Remove device`.

---

### 14 · Write with AI Sheet (`14-write-sheet`) — *Alternative provided in `docs/design/mobile/alt/r2/14-write-sheet.html`*
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 6 | 5 | 6 | 6 | 7 |

- **Broken keyboard geometry & 110pt dead void**: The prompt box displays an active text cursor (`|`) with *no keyboard on screen*, and pins `Write it` at `bottom: 40px` leaving `~110pt` of empty void. When opened from `05-compose` (where the `336pt` keyboard is already up), a real iPhone keyboard would bury the tone pills, hint, and `Write it` button.
  - **Fix**: Anchor the Write sheet directly above the live `336pt` keyboard (`top: 278px`, content height `~238pt`), keeping the keyboard continuously up with zero bounce. Place the compact tone pills and primary `Write` button in a `56pt` bar right above the keyboard so everything stays thumb-reachable while typing, and the dimmed compose header + `Hi Marta,` remain visible above the sheet.
- **Missing close (`×`) button**: Unlike `05-compose` and `15-move-sheet`, `14-write-sheet` has no `×` glass button in its header.
  - **Fix**: Add a `44pt` top-left `×` glass circle concentric with the `38pt` sheet corner (`padding: 6px 16px 8px`).
- **Ambiguous pills (`Shorter`, `Warmer`, `More formal`) on an empty draft**: Comparative labels (`Shorter`, `Warmer`, `More formal`) imply rewriting existing text, yet the draft behind the sheet only says `Hi Marta,`.
  - **Fix**: Use tone-modifier labels (`Brief`, `Warm`, `Formal`) when drafting from a prompt; switch to one-tap rewrite labels (`Shorter`, `Warmer`, `More formal`) only when the draft already contains body text.
- **Use Whisper surface for prompt**: Change `.prompt` background from `var(--fill)` to `var(--tint)` (`border-radius: 22px`) so AI input shares the Whisper surface language.

---

### 15 · Move Sheet (`15-move-sheet`)
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode |
| :---: | :---: | :---: | :---: | :---: |
| 7 | 7 | 8 | 5 | 7 |

- **Hairline inset off by 4pt**: `.list .cell` adds `margin: 0 4px` on top of `padding: 0 16px`, so labels start at `58pt` from the sheet edge — while `.sheet .cell + .cell::before { left: 58px; }` offsets `58pt` *from `.cell`* (`62pt` from sheet edge), visibly overshooting every row's first letter by `4pt`.
  - **Fix**: Remove `margin: 0 4px` on `.list .cell`; set `padding: 0 20px` and `.cell + .cell::before { left: 58px; }` (`20 + 24 + 14 = 58px`) so hairlines land pixel-exact under `B`/`T`/`N`/`W`.
- **Segmented control and search field have mismatched widths**: `.seg` uses `margin: 0 20px` while `.field` right below uses `margin: 12px 16px 6px`, making the search pill jut out `4pt` wider on both sides.
  - **Fix**: Put both `.seg` and `.field` on `margin: 0 16px` (`margin-top: 12px` on `.field`), aligned cleanly with the `×` button (`16pt`).
- **Broken backdrop framing**: `.under` is an empty flat rectangle starting at `top: 54px` with square corners under a black status bar — even in light mode! On iOS, medium-detent sheets dim the full-bleed parent screen (`04-reader`) edge-to-edge without shrinking it into a black bezel, keeping the status bar dark ink in light mode.
  - **Fix**: Render the dimmed full-bleed `04-reader` underneath edge-to-edge (status bar stays dark in light mode, white in dark mode).
- **Search placeholder contrast**: `.field` uses `var(--ink-3)` on `var(--fill)` (~2.4:1 light, ~2.8:1 dark). Switch to `var(--ink-2)`.

---

## Consistency Across Screens

Lock these five rules in the kit and React Native theme tokens before building:

1. **One content line (`20pt` outer rail, `72pt` avatar-list text rail, `16pt` card outer rail)**:
   - Large titles, subtitles, un-avatared thread rows (`11-person`), and section captions on plain backgrounds start at `20pt`.
   - All avatared lists (`01-what-matters`, `02-inbox`, `06-search-ask`, `07-ask-answer`, `08-people`, `04-reader` message header & folded row) align their text edge to **`72pt`** (`20pt` padding + `40pt` avatar/stack + `12pt` gap; or `38pt` + `14pt` on What matters if lighter faces are wanted, still summing to `72pt`). Currently they drift across `69pt`, `70pt`, `71pt`, `72pt`, and `78pt`.
   - Cards, Whisper surfaces, grouped containers, banners, and sheet controls (`02-inbox` drafts pill, `04-reader` AI card, `09-settings` groups, `15-move-sheet` `.seg` & `.field`) all sit on **`16pt`** horizontal margins.

2. **One hairline inset rule**:
   - **Avatared lists**: `left: 72px; right: 0;` (flush with text column).
   - **Un-avatared plain lists** (`11-person` Conversations, `05-compose` fields): `left: 20px; right: 0;` (or `margin: 0 20px` on compose fields).
   - **Grouped inset cells with icons** (`03-mailboxes`, `09-settings`, `13-my-account` Devices): `left: 54px; right: 0;` (`16 + 24 + 14`).
   - **Grouped inset cells without icons** (`13-my-account` switches & actions): `left: 16px; right: 0;`.
   - **Conversation messages** (`04-reader`): full-bleed `left: 0; right: 0;` (Apple Mail rule).
   - **Actively swiped row**: hide both adjacent hairlines while revealed.

3. **One header pattern**:
   - **Root tabs** (`01-what-matters`, `03-mailboxes`, `08-people`): Top-left is ALWAYS the global Space lens `Everything ⌄` (`.gbtn.space-btn`). Top-right is ALWAYS `[secondary/Compose glass control]` + `LA` avatar button (`44pt` circle opening Settings). Never drop `Compose` on a root tab; pair secondary actions (`Filter`, `•••`) with `Compose` in a single `.gbtn.pair` capsule.
   - **Pushed stack views** (`02-inbox`, `04-reader`, `07-ask-answer`, `11-person`): Top-left is `< Parent` glass pill; top-right holds view-specific glass controls (`•••`, pair capsule).
   - **Sheets**: Full-height modal sheets (`05-compose`, `09-settings`, `13-my-account` pushed inside Settings) use `38pt` top radius with `12pt` top / `16pt` side nav button inset so `44pt` glass buttons stay concentric with the sheet corners. Every dismissible sheet includes either a top-left `×` or top-right `Done` glass button.

4. **One way to show AI ("Whisper")**:
   - Surface: `var(--tint)`, `border-radius: 22px`, no border, no sparkle mark — used consistently on `04-reader` Summary, `06-search-ask` Ask card, `07-ask-answer` Answer card, `11-person` Open between you, and `14-write-sheet` prompt box.
   - Provenance: Always `12pt` regular in `var(--ink-2)` (never `var(--ink-3)` which fails AA): `Written with AI` (right side of `.ai-card .h` on summary/person cards) or `Written with AI from N emails` (footer on Ask answers). Add it to `11-person` so every AI-authored summary declares itself identically.

5. **One way to show time**:
   - **Received/sent email timestamps** (`02-inbox`, `04-reader`, `06-search-ask`, `07-ask-answer`, `10-undo-send`, `11-person` Conversations): Today → `9:12` (locale 12h/24h); Yesterday → `Yesterday`; This week → `Tue`; Older this year → `Nov 28`; Prior year → `Dec 12, 2025`. Always `15pt` regular `var(--ink-2)`.
   - **Elapsed waiting duration** (`08-people`, `11-person` Open): `Today`, `1 day`, `2 days`, `7 days` — never mixed with `Dec 3` / `Tue` in the same column.
   - **Deadlines / upcoming events** (`01-what-matters`): Overdue → `Overdue` or `Due yesterday` (`var(--danger)`, `500`); Today → `Today` (`var(--ink-read)`, `500`); Waiting → `Waiting` (`var(--ink-2)`); Upcoming → `Mon`, `Dec 18` (`var(--ink-2)`). Never reuse plain `Yesterday` for overdue.

---

## Transitions Spec

All springs use native iOS Core Animation / UIKit (`CASpringAnimation` / `UISpringTimingParameters` via React Native Reanimated / `react-native-screens` native stack & sheet primitives). Under **Reduce Motion**, replace translations/scales with `180ms` ease-out cross-dissolves (`opacity`) and disable parallax/spring bounce.

| Flow | Native primitive & presentation | Motion curve & timing | Detail & haptics |
| :--- | :--- | :--- | :--- |
| **Row → Conversation** | Native `UINavigationController` push (`react-native-screens` native stack) | System iOS push spring (`mass: 1, stiffness: 1000, damping: 500`, ~`350ms`) with full interactive left-edge swipe-back (`interactivePopGestureRecognizer`) | Tapped row highlights briefly (`--fill`, `60ms`), then pushes `04-reader`. Floating tab bar transitions smoothly into the reader's glass toolbar (native `hidesBottomBarWhenPushed` / iOS 26 toolbar morph). No haptic on tap. |
| **Answer pill → Reply sheet with written draft** | Native `UISheetPresentationController` (`.large` detent, draggable to `.medium`/minimized draft dock) | Native sheet spring (`damping: 0.92`, `response: 0.42s`); keyboard rises in sync via `UIKeyboardWillShow` curve (`250ms` iOS keyboard curve) | On pill tap: `UIImpactFeedbackGenerator(.light)`. Sheet opens immediately with `To:`, `From:`, and `Subject:` populated and a subtle shimmer/placeholder in the body (never block sheet presentation on LLM latency). Draft text streams/fades in (`opacity 0→1`, `160ms` per paragraph/chunk) with the caret placed at the end once ready. |
| **Send → Undo pill** | Sheet dismisses downward (`UISheetPresentationController` dismiss, `320ms`); Undo pill enters over the underlying screen (`zIndex` above tab bar, `bottom: 108pt`) | Pill enters after `80ms` overlap: `translateY(14pt → 0)` + `scale(0.96 → 1)` + `opacity(0 → 1)` with spring (`damping: 0.86, response: 0.32s`). Border path drains linearly (`strokeDashoffset: 0 → 100`) over the configured undo window (default `5.0s`, linear) | On Send tap: `UIImpactFeedbackGenerator(.medium)`. On Undo tap: `UIImpactFeedbackGenerator(.light)`, cancel queued send, pill scales out (`120ms`), and the Compose sheet re-presents immediately with the intact draft & attachments. On expiry: pill fades + translates down `8pt` (`180ms` ease-in). |
| **Swipe archive** | Native `UITableView` / `UICollectionView` trailing `UIContextualAction` (`performsFirstActionWithFullSwipe: true`) | Interactive 1:1 finger tracking; full-swipe threshold at `55%` row width triggers `UIImpactFeedbackGenerator(.rigid)` and expands the Archive tile across the row. On release: row slides offscreen (`220ms` ease-out), then row height collapses to `0` (`240ms`, spring `damping: 0.95, response: 0.28s`) as neighbors slide up smoothly | Suppress top/bottom hairlines on the swiped row while open. Show a compact `Archived · Undo` pill (same bottom `108pt` slot, `4s` non-border toast or quiet drain) if the user wants instant recovery. |
| **Move sheet** | Native `UISheetPresentationController` with detents `[.medium(), .large()]` (`prefersGrabberVisible = true`, `largestUndimmedDetentIdentifier = nil`) | Native iOS sheet spring (`damping: 0.92, response: 0.38s`); full-bleed backdrop dims to `rgb(0 0 0 / 0.22)` light / `0.45` dark without scaling the parent view | Focusing `Find or create` automatically animates the sheet up to `.large()` in sync with the keyboard. Tapping a category triggers `UISelectionFeedbackGenerator`, briefly flashes the checkmark (`120ms`), and dismisses the sheet (`260ms`). |
| **Write sheet** | Nested `UISheetPresentationController` over `05-compose` with keyboard-aware custom detent (`height = contentHeight + keyboardHeight`, keeping the live keyboard continuously attached — no dismiss/reopen) | Native sheet spring (`damping: 0.92, response: 0.34s`); prompt `UITextView` becomes first responder on frame 1 so the keyboard never flickers | Tapping `Write` triggers `UIImpactFeedbackGenerator(.light)`, dismisses the Write sheet (`240ms`), returns first responder to the Compose body seamlessly, and streams/inserts the generated text with a subtle `Undo AI edit` option in the bar until the user edits further. |
| **Search → Ask answer** | Native `UINavigationController` push from Search results into `07-ask-answer` | Standard iOS push (`~350ms`); keyboard dismisses smoothly in parallel (`UIKeyboardWillHide` curve) so the answer and Sources breathe immediately | Tapping `Ask your mail` triggers `UIImpactFeedbackGenerator(.light)`. The question title locks into place immediately; the Whisper card expands smoothly (`height` + `opacity`, `220ms` ease-out) as the answer streams in, followed by Sources fading in (`160ms` stagger, `30ms` offset) once cited. Tapping an inline `[1]` badge scrolls/highlights Source `1` (`--fill` flash `400ms`) or pushes directly into that thread. |
| **What matters Done** | Trailing or leading `UIContextualAction` (`Done`, `var(--ok)` green) on `01-what-matters` rows (plus `Done` in long-press context menu) | Full-swipe (`55%`) triggers `UINotificationFeedbackGenerator(.success)`. Row fades to `0` (`160ms`) and collapses height (`240ms`, spring `damping: 0.95, response: 0.28s`); simultaneously, the `Earlier · N` pill increments `N → N+1` with a subtle numeric roll (`contentTransition(.numericText())`, `200ms`) and brief `scale(1 → 1.04 → 1)` pulse | Never leaves a harsh jump: the `Earlier · N` pill visually absorbs the completed item, teaching the user where finished items go without needing a toast. |

---

## Next Screens & States to Design (Ranked)

1. **`To sort` review screen** — Core differentiator listed in `03-mailboxes` (`To sort · 8`) and the product brief, yet completely undesigned. Needs calm one-tap Confirm / Change category / Skip choreography (with swipe or inline quiet pills) so sorting 8 AI suggestions feels effortless, not like a form.
2. **Thread context menu & `•••` action sheet (including `Remind me` / Follow-ups)** — Mail has no snooze, and `Remind me`, Star, Unread, Spam, Rules, and Print all live in quiet menus. Designing the native iOS `UIMenu` / context preview for both Inbox rows and Reader `•••` proves restraint works without hiding critical actions.
3. **Minimized draft bar & `Drafts` sheet / multi-draft picker** — Compose/reply sheets pull down to keep a draft, and `02-inbox` shows `2 drafts · Re: Lisbon offsite agenda`. We need the pulled-down detent state (how a docked draft coexists with the floating iOS 26 tab bar) and the multi-draft switcher.
4. **Spaces switcher menu (`Everything ⌄`) & filtered Space state** — Spaces are a global lens across all three tabs (`01`, `03`, `08`). Design the native `UIMenu` dropdown (showing spaces with account diamonds + `Manage spaces…`) and how active non-default Spaces (`Work ⌄`) subtly tint or label the chrome without visual noise.
5. **`What matters` swipe actions (`Done` / `Later`) + expanded `Earlier` state + empty "All clear" state** — The flagship view needs its interaction states: swiping right/left for `Done` and `Later`, the `Later` native date picker sheet, expanding `Earlier · 6` inline, and the calm zero-state when nothing needs you.
6. **Per-account mailbox & folder drill-in (from `03-mailboxes` → `Personal` / `Work`)** — Tapping an account in Mailboxes must reveal its IMAP/Gmail/Exchange folders cleanly (including nested folders) while keeping the unified inbox simple.
7. **Send Later picker & scheduled message state** — Long-pressing Send (`↑`) in `05-compose` needs a clean native iOS menu (`Tomorrow 8:00`, `Tomorrow afternoon`, `Pick date & time…`) plus how a scheduled message appears in Drafts/Outbox with cancel/reschedule.
8. **AI writing in-flight / review state & Offline / Syncing state** — What `05-compose` looks like right after `Write` generates a draft (accept / retry / undo cleanly without modal clutter), plus quiet inline indicators for offline reading and queued sends.

---

## Alternatives Produced (`docs/design/mobile/alt/r2/`)

- **`03-mailboxes.html`** (`03-mailboxes-light.png`, `03-mailboxes-dark.png`): Restores `Everything ⌄` to the top-left global Space slot, groups `Compose` + `•••` (`Edit Mailboxes` / `New Category`) beside `LA`, removes the conflicting Space pill row, increases dot/diamond clarity, and brings `Accounts` (`Personal`) cleanly above the tab bar without tightening any rows.
- **`14-write-sheet.html`** (`14-write-sheet-light.png`, `14-write-sheet-dark.png`): Rebuilds the Write sheet around the live `336pt` iOS keyboard so it rises smoothly over the dimmed `05-compose` sheet with zero keyboard bounce, adds a concentric `×` header button, uses Terno's Whisper surface (`var(--tint)`) for the prompt, and anchors `Brief / Warm / Formal` + `Write` directly above the keyboard.
