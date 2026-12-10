# Terno for iPhone — Round 3 Design Review

Reviewed all 20 screens (light and dark, 2× PNGs in `docs/design/mobile/shots/r3/` alongside `docs/design/mobile/screens/*.html` and `kit.css`).

> **Kit-wide bug affecting 4 screens (`05`, `09`, `13`, `16`):** In `kit.css`, `.pill` (line 161: `height: 34px; background: var(--fill); font-size: 15px`) appears after `.gbtn` (line 85: `height: 44px; background: var(--glass); font-size: 17px`) with equal specificity, silently overriding every `.gbtn.pill` button (`Done`, `Accept all`, `Write`) into a shorter 34pt solid-gray pill instead of a 44pt Liquid Glass bar button. Fix `.gbtn.pill` in `kit.css` (or scope `.pill:not(.gbtn)`) so glass text buttons match adjacent 44pt glass controls.

---

## Screen-by-screen scores and fixes

### `01-what-matters`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 8 | 9 | **8.8** |

- **Misaligned 2-line row (`Sofía`):** Row 5 has class `.one` (`align-items: center`) even though the sentence wraps to 2 lines, pushing `SP` and `Waiting` down below the line-1 baseline used by rows 1, 2, 4, and 7. Remove `.one` from any wrapping row and always top-align `.w` to line 1 (`align-self: flex-start`).
- **Avatar & body size drift from other tabs:** `.item .avatar` is `38pt` with `gap: 14pt` and `.sent` is `16.5pt`, while `02-inbox`, `08-people`, and `16-to-sort` use `40pt` avatars, `12pt` gaps, and `17pt` body. Switch to `40pt` avatar + `12pt` gap (keeps the same `72pt` spine) and `17pt` body (`line-height: 22pt`).
- **Awkward name break:** `Dr. Torres` splits across lines (`Dr.` / `Torres`). Bind titles with a non-breaking space (`Dr.\u00A0Torres`).
- **Z-plane mismatch in top-right nav:** `.avatar-btn` (`LA`) has `box-shadow: none` beside the elevated Liquid Glass `compose` circle (`8pt` away), making them read on different layers (especially in dark mode where `LA` fades into the canvas). Give `.avatar-btn` a matching `0.5px` edge rim and subtle glass-plane elevation.

---

### `02-inbox`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 8 | 8 | 7 | 8 | **8.0** |

- **Missing hairlines around swiped row (`Jonas Krüger`):** Wrapping row 3 in `.swiped` breaks `.row + .row::before` above it, and `.swiped + .row::before { display: none; }` removes the hairline below it. Keep full-width or `left: 72pt` hairlines on both top and bottom edges of `.swiped` so adjacent rows stay separated during a swipe.
- **Ghosting behind home indicator:** Row 5 (`Sofía Peña`) peeks faintly below the floating tab bar right behind the home indicator because `.tabbar::before` only hits 100% opacity at the bottom edge. Ramp the gradient to solid `var(--bg)` by `78%` height (above the home indicator).
- **Drafts banner off the 72pt spine:** `.drafts` text (`2 drafts`) starts at `59pt` (`16 + 16 + 17 + 10`), off-grid from the `72pt` thread text below. Use `padding-left: 16pt` with a `40pt`-wide centered icon slot and `12pt` gap (or `padding-left: 20pt`, `gap: 16pt`) so `2 drafts` aligns to `72pt`.
- **No Space switcher affordance from Inbox:** `Everything · 12 unread` in `.large-sub` looks static; users landing on the Mail tab cannot tell they can switch Spaces without popping back to Mailboxes. Make `Everything` tappable with a trailing `chevron-down` (`xs`) and `--ink-read` weight (`Everything ⌄ · 12 unread`).

---

### `03-mailboxes`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 8 | 9 | **8.8** |

- **Reversed top-right button order:** The glass pair puts `compose` on the left and `more` on the right (`[Compose | More] [LA]`), flipping the order used on `02-inbox` and `08-people` (`[Filter | Compose]`). Keep `compose` in the consistent rightmost action slot before `LA` (`[More | Compose] [LA]`).
- **Bottom rows ghost under tab bar:** `Work` and `More` bleed faintly below the tab bar capsule in light mode. Ramp `.phone.grouped .tabbar::before` to solid `var(--grouped)` by `78%` height.
- **Flat `LA` avatar beside glass capsule:** Same Z-plane fix as `01-what-matters`.

---

### `04-reader`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 8 | 9 | 8 | 7 | **8.2** |

- **3rd intent pill clipped to a blank nub:** `One question first` shows only a ~14pt empty rounded edge at the right of `.answers`, reading like a rendering glitch rather than a scrollable rail. Either trim pill horizontal padding (`padding: 0 11pt; gap: 6pt`) so the first word (`One…`) peeks legibly through the right fade, or show 2 pills cleanly without a stray sliver.
- **Faint dark-mode Whisper card:** `--tint` (`oklch(0.248 0 0)`) on `--bg` (`0.205`) is only a `0.043` L step and barely separates in dark mode. Raise dark `--tint` to `oklch(0.265 0 0)`.
- **Translucent avatar overlap in `2 earlier messages`:** In dark mode, `MR` (`0.16` alpha) overlaps `LA`, letting teal bleed through rose. Paint an opaque `var(--bg)` backing layer (or pre-blended opaque tint, as `01-what-matters` `.mini` does) behind stacked avatars.
- **Archive and destructive Trash paired directly:** `[Archive | Trash]` sits inside one tight capsule with no divider, inviting accidental deletions. Separate Trash into a distinct button (or move Archive + Folder into the pair and keep Trash isolated or in `...`).

---

### `05-compose`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 8 | 8 | 8 | 7 | 8 | **7.8** |

- **`Write` pill shrinks to 34pt solid fill:** Hit by the `.gbtn.pill` cascade bug; `Write` renders `34pt` beige beside the `44pt` frosted glass formatting capsule (`acc .caps`). Restore `44pt` height, `22pt` radius, and `--glass` fill.
- **Inconsistent header row type sizes:** `To:` and `Subject:` are `17pt`, while `Cc/Bcc, From:` (`.cc`) drops to `15pt`. Use one uniform size (`15pt` or `16pt`) across all three header rows, and set `vertical-align: 1px` on the account `.diamond` before `luis@gmail.com`.
- **Right-inset header hairlines:** `.fld` uses `margin: 0 20px`, stopping hairlines `20pt` short of the right edge while all other list dividers bleed to `right: 0`. Use `margin-left: 20px; padding-right: 20px` so hairlines bleed right.
- **Clipped signature smudges behind accessory bar:** `Luis` peeks as a gray smudge behind the top-left of the paperclip capsule in light mode. Extend `.acc::before` solid opaque fade `6pt` higher above the capsule (`inset: -26px 0 0 0` hitting solid at `40%`).
- **Action label collision:** `Write` means "Write with AI" here and in `14-write-sheet`, but means "New email" on `11-person`. Rename `11-person`'s button to `Email` so `Write` consistently means AI drafting (or vice versa).

---

### `06-search-ask`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 7 | 7 | **8.2** |

- **Backwards text fade on active query:** `.searchbar .q` applies `-webkit-mask-image: linear-gradient(to right, #000 85%, transparent)`, dimming the user's active blue caret and last letters (`lisbon|`). Fade the *left* edge only when overflowing (`linear-gradient(to right, transparent, #000 10%)`), never the active cursor.
- **Result title rests flush on search bar edge:** `Sofía Peña` sits right on top of the floating search pill border. Increase `.bar::before` top extent to `-44px` (reaching solid `var(--bg)` before the pill border).
- **Dark-mode Ask card contrast:** Same faint `--tint` (`0.248` on `0.205`) — bump dark `--tint` to `oklch(0.265 0 0)`.
- **Date order mismatch in snippet:** `Mon 14 Dec, 7:40` uses day-before-month while every other screen uses month-before-day (`Nov 28`, `Dec 2`, `Dec 18`). Change to `Mon, Dec 14, 7:40`.

---

### `07-ask-answer`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 9 | 8 | **8.8** |

- **Dim dark-mode Whisper card and citations:** Raise dark `--tint` to `oklch(0.265 0 0)` and increase dark-mode `.cite` background mix from `11%` to `20%` so inline `[1]` `[2]` badges read crisply against the card.
- **Dim follow-up placeholder in dark mode:** `.follow` uses `color-mix(in srgb, var(--ink-2) 80%, transparent)`. Use plain `var(--ink-2)` for AA legibility in dark mode.
- **Card padding drift:** `.ai-card` overrides padding to `16px 18px` (`34pt` inner text line) vs `14px 16px 15px` (`32pt`) in `kit.css` and `04-reader`. Standardize on `14px 16px 15px`.

---

### `08-people`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 8 | 9 | 8 | 8 | 9 | **8.4** |

- **Ambiguous `.gap` and repetitive status prefix:** The `14pt` empty gap between `Ana Navarro` and `Carlos Benítez` (and before `Elena López`) looks like a missing hairline while `"Waiting on you · "` and `"You're waiting · "` repeat on every row. Either replace the silent gap with quiet `13pt` section headers (`Waiting on you`, `You're waiting`, `Caught up` at `padding: 18px 20px 4px`) and drop the repeated row prefix, or widen `.gap` to `24pt` with a subtle hairline so the break reads as intentional.
- **Flat `LA` avatar beside glass capsule:** Same Z-plane fix as `01-what-matters`.

---

### `09-settings`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 8 | 9 | 8 | 9 | **8.6** |

- **`Done` button hit by `.gbtn.pill` bug:** Renders `34pt` solid `--fill` instead of `44pt` Liquid Glass. Fix `.gbtn.pill` to `44pt` with `--glass`.
- **Sheet grabber inconsistency:** Omits `.grabber`, whereas `05-compose` and `18-pro-offer` (same `top: 64px` full sheet) include one. Pick one rule across all full-height modal sheets.
- **Clipped `Snippets` row ghosts above home indicator:** Raise `.sheet::after` solid stop above the home indicator (`height: 54px`, solid by `60%`) so no top pixels of `Snippets` bleed through.

---

### `10-undo-send`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 9 | 9 | **9.0** |

Genuinely finished. (Engineering note only: replace the hardcoded `width: 230px` with content sizing + `max-width: calc(100% - 32pt)` and recipient truncation so the SVG draining border scales to any name length.)

---

### `11-person`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 8 | 8 | 8 | 8 | 8 | **8.0** |

- **`Write` label collides with AI Write:** Rename `Write` to `Email` (or `New email`) so `Write` stays unambiguous for AI drafting in compose.
- **Action pills below 44pt HIG target:** `.acts .pill` is `height: 40px`. Raise to `height: 44px; border-radius: 22px; min-width: 112px` for comfortable tap targets and balanced symmetry between the two buttons.
- **Weak emphasis and unclear tappability inside `Open between you`:** `Waiting on you` at `font-weight: 500` barely separates from `400` in SF Pro; bump to `600` and add a quiet `xs` chevron (`--ink-3`) on tappable open items. Balance vertical card padding (`padding: 14px 16px 8px`, `.h { margin-bottom: 2px }`) so line 1 and line 2 have equal breathing room.
- **Dark-mode Whisper card separation:** Same `--tint` bump to `oklch(0.265 0 0)`.

---

### `12-welcome`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 9 | 9 | 9 | **9.0** |

Genuinely finished.

---

### `13-my-account`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 8 | 9 | 8 | 9 | **8.6** |

- **`Done` button mismatched across from `< Settings`:** Hit by `.gbtn.pill` bug — `Done` is `34pt` solid beige directly opposite `44pt` frosted `< Settings`. Fix `.gbtn.pill` to `44pt` Liquid Glass.
- **Header crowding on pushed Settings sub-screen:** Having both `< Settings` (`114pt` wide) and `Done` beside centered `My Account` leaves only `~19pt` on the left and will collide in Spanish (`< Ajustes` / `Mi cuenta` / `Listo`). Omit `Done` on pushed sub-screens (keep `< Settings` only) or use a `44pt` chevron-only back circle.
- **2-line toggle label crowds switch:** `Sync settings, categories and rules` wraps snug against the toggle. Add `padding-right: 8pt` on `.lbl.wrap` or tighten copy to `Sync settings and rules`.
- **Sheet grabber inconsistency:** Match `09-settings` and other `top: 64px` sheets.

---

### `14-write-sheet`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 8 | 8 | 8 | 7 | 9 | **8.0** |

- **Underlying compose sheet mismatches `05-compose`:** The dimmed compose sheet behind this sheet shows truncated `Re: Lease for Calle Fuencarr...` instead of `Reply`, drops the `Subject:` row, and uses a `17px` (`s`) send arrow instead of `22px`. Align it to the exact `05-compose` markup.
- **Tone pills too small and close to keyboard:** `Brief`, `Warm`, `Formal` are `34pt` tall sitting only `11pt` above the `q w e r t` keys, inviting mis-taps, and show no toggle/selected state. Raise `.bar .pill.ghost` to `36pt` (with `44pt` vertical hit slop), lift `.bar` to `bottom: 340px`, and clarify toggle selection (e.g., show one optional active tone or distinct press state).
- **Non-standard font size:** `.hint` is `12.5px`. Use iOS Footnote `13pt` (`line-height: 18pt`).

---

### `15-move-sheet`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 8 | 8 | 8 | 8 | 8 | **8.0** |

- **Unstyled background behind sheet:** `.under` shows bare text with no reader header/avatar/Whisper card, making the modal context look unfinished. Render the actual `04-reader` view behind `.dim`.
- **Unclear uncategorize / multi-category path:** `Home` has a checkmark with no `Done` button (implying single-tap move + dismiss). Clarify how a user removes a category (e.g. tapping checked `Home` toggles it off, or add an `Inbox / None` row at top when categorized).
- **Name/color collision in sample data:** Category `Work` uses a green dot (`--c4`) while account `Work` uses an amber diamond (`--c2`). Rename the sample category (e.g. `Projects` or `Receipts`) so categories and accounts stay visually distinct.
- **Close button inconsistency with `20-later-sheet`:** Keep `X` top-left on both medium-detent picker sheets (`15` and `20`) or remove it from both.

---

### `16-to-sort` *(alternative provided in `docs/design/mobile/alt/r3/16-to-sort.html`)*
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 6 | 7 | 6 | 6 | 6 | **6.2** |

- **Cramped middle column truncates subjects mid-word:** Placing two `40pt` buttons (`88pt` + `12pt` gap) to the right of the text squeezes the text column to `193pt`, chopping `Your order of Bosch drill h...`, `Your stay in Lisbon: check...`, and `December schedule and h...` so users can't tell *why* a category was suggested. Move the decision controls to a clean second line under the full-width sender + subject (`301pt` wide).
- **Inverted hierarchy:** `● Bills?` (`15pt` medium) sits above `Iberdrola` (`17pt` regular muted), making the eye bounce between lines 1 and 2. Lead with bold `17pt` sender + full `15pt` subject, then put the suggested category right beside `✕` / `✓`.
- **No way to fix a wrong guess (`Gym Ya → Work?`):** Users can only reject and re-file manually later. Make the suggested category a tappable Whisper-tinted dropdown pill (`● Work ⌄`, `36pt` tall) to reassign in one tap.
- **Under-sized, dim dark-mode decision buttons:** `40×40pt` buttons `8pt` apart fall below 44pt HIG width, and dark-mode `.yn .y` (`16%` green mix) is too dim. Use `44×36pt` capsules with `22%` green mix in dark mode.
- **Copy/button mismatch & `.gbtn.pill` bug:** Intro says "Yes / no" while buttons are `✓` / `✕` and nav says `Accept all` (which is also shrunk to `34pt` solid beige by `.gbtn.pill`). Tighten intro to `"Confirm to file and teach Terno, or tap a category to change it."` and fix `Accept all` to `44pt` Liquid Glass.

---

### `17-context-menu`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 8 | 7 | 7 | 7 | 7 | **7.2** |

- **Status bar blurred behind backdrop:** `.blur` (`z-index: 7`) covers `.status` (`z-index: 5`), smudging `9:41` and battery icons. Keep `.status` above `.blur` (`z-index: 9`).
- **Contradictory unread state:** The lifted row is unread (`.row.unread`, bold `Marta Ruiz`), yet the menu reads `Mark as unread`. Change to `Mark as read` with `envelope_open`.
- **Naming mismatch (`Pin to top` vs `Starred`):** Menu says `Pin to top` with a `star` icon while `03-mailboxes` calls the mailbox `Starred`. Use `Star` (matching `Starred` and the star icon) or `Pin` everywhere with a pin icon.
- **Stripped metadata on lifted preview:** The lifted card drops the `.meta` line (`◆ Personal ● Home 📎 1`) present on `02-inbox`. Preserve the row's metadata so lifting feels continuous.
- **Non-native menu dividers & dark border:** Native `UIContextMenu` dividers run full-bleed (`left: 0`, not `left: 16px`), and `.menu` needs `border: 0.5px solid var(--glass-edge)` so its edge stays defined in dark mode.

---

### `18-pro-offer` *(alternative provided in `docs/design/mobile/alt/r3/18-pro-offer.html`)*
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 7 | 7 | 7 | 6 | 5 | **6.4** |

- **Invisible Whisper card in dark mode:** `.sheet` is `oklch(0.24 0 0)` and `.ai-card` (`--tint`) is `oklch(0.248 0 0)` — a `0.008` L difference that disappears completely in `18-pro-offer-dark.png`. Elevate Whisper cards inside dark sheets to `oklch(0.285 0 0)`.
- **`"Summaries and replies"` shows zero replies:** The preview card under `"Summaries and replies"` contains only a 2-line summary with no intent reply pills. Add `"Write a reply that says…"` with `[Signed, attached]` and `[Sign tomorrow]` pills inside the card.
- **Four mismatched left margins & empty top band:** `Terno Pro` / `.lede` sit at `24pt`, captions at `20pt`, cards at `16pt`, card text at `32pt`, and `X` occupies an empty `44pt` row above `Terno Pro`. Align title, lede, captions, and bottom CTA to a single `20pt` spine, and place `X` on the same top row as `Terno Pro`.
- **200pt blank void above CTA:** Adding a compact third Whisper example (`Ask your mail` with an inline `[1]` citation) balances the sheet vertically while illustrating all three Pro AI pillars.
- **Sunken dark preview card & missing hairline:** `.mini-wm` uses `--bg` (`0.205`) inside `--sheet` (`0.24`), sinking darker than the sheet with a boxed outline and no divider between its two rows. Use the same elevated borderless Whisper surface with a `left: 52pt` hairline between rows.

---

### `19-first-sync`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 9 | 8 | 9 | 7 | **8.4** |

- **Invisible progress track in dark mode:** `.bar` uses `--fill` (`oklch(0.29 0 0)`) inside `--glass` (`rgb(42 42 45 / 0.84)`, nearly identical lightness), making the unfilled track vanish so the bar reads as a stray blue dash. Set dark-mode `.bar` background to `rgb(255 255 255 / 0.14)`.
- **No direct path to Inbox:** Copy says `"Your Inbox is ready now."` while the bottom tab is labeled `Mail`. Add a quiet secondary pill (`Open Inbox`, `height: 40–44pt`, `--fill`) `18pt` below the copy so first-time users can jump straight in with one tap.

---

### `20-later-sheet`
| Visual hierarchy | Native iOS 26 feel | Clarity | Polish & alignment | Dark mode | Average |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 9 | 8 | 8 | 7 | 8 | **8.0** |

- **Missing close `X` button:** Unlike `15-move-sheet`, this medium-detent sheet has no top-left `X` glass button. Standardize close chrome across all picker sheets.
- **No disclosure cue on `Pick a day…`:** Reuses the exact same `calendar` icon as `Saturday` above it and omits a trailing chevron (`>`), hiding that it opens a date picker rather than immediately dismissing. Add `<i data-i="chevron-right" class="s chev"></i>` on `Pick a day…`.
- **Excess vertical dead space:** Sheet starts at `top: 430px` (`422pt` tall) for `~320pt` of content, leaving `~100pt` blank below `Pick a day…`. Fit the detent snugly to content (`top: 516px`).
- **Icon column drift & bare background:** `.opt .ic` is `22pt` uncentered (`left: 56pt` hairline) vs `15-move-sheet`'s `24pt` centered (`left: 58pt`). Unify ungrouped sheet rows (`padding: 0 20pt`, centered `24pt` `.ic`, `gap: 12pt`, `left: 56pt` hairline) and render the real `01-what-matters` list behind `.dim`.

---

## Consistency across screens

1. **One content line:** Lock all page titles, subtitles, section captions, and standalone CTA buttons to **`20pt`** outer margins, and all cards/groups/nav bars to **`16pt`**. Standardize all avatar list rows (`01`, `02`, `06`, `07`, `08`, `10`, `16`) to **`20pt` padding + `40pt` avatar + `12pt` gap = `72pt` text spine** (fixing `01-what-matters`'s `38+14`, `02-inbox`'s `59pt` drafts text, and `18-pro-offer`'s `24pt` headings). Standardize ungrouped picker sheets (`15`, `20`) to `20pt` padding + centered `24pt` icon + `12pt` gap = `56pt`.
2. **One hairline inset rule:** Hairlines always start at the text spine and bleed to `right: 0` (`72pt` for avatar rows, `54pt` inside grouped cells, `56pt` on ungrouped picker sheets, `20pt` for avatarless lists like `11-person` and compose fields on `05-compose`). Fix exceptions on `02-inbox` (swiped row loses both hairlines), `05-compose` (`right: 20pt` inset), `17-context-menu` (should be edge-to-edge `0pt` inside `UIContextMenu`), and `18-pro-offer` (missing row hairline).
3. **One header pattern:**
   - **Tab roots (`01`, `03`, `08`):** Left `Everything ⌄` (hidden when only 1 account exists, as on `19-first-sync`); Right `[Secondary | Compose] [LA]`, with `Compose` always rightmost before `LA` (fix `03-mailboxes`) and `LA` matching Liquid Glass elevation. On `02-inbox`, expose `Everything ⌄` as a tappable Space control in the subtitle.
   - **Sheets:** Fix the `kit.css` `.gbtn.pill` bug so every glass text button (`Done`, `Accept all`, `Write`) is `44pt` frosted glass. Pick one grabber rule for `top: 64px` full sheets (`05`, `09`, `13`, `18`), one close-button placement for medium picker sheets (`15`, `20`), and omit `Done` on pushed settings sub-pages (`13-my-account`).
4. **One way to show AI ("Whisper"):** Soft fill (`--tint`), `border-radius: 22pt`, `padding: 14pt 16pt 15pt`, no border, no sparkle icon, `12pt` `--ink-2` provenance (`Written with AI…`). Raise dark-mode `--tint` to **`oklch(0.265 0 0)`** on base backgrounds and **`oklch(0.285 0 0)`** on elevated dark sheets (`04`, `06`, `07`, `11`, `18`). Keep `Write` reserved for AI drafting and rename `11-person`'s button to `Email`.
5. **One way to show time:** Keep the unpadded 24-hour clock (`7:40`, `8:47`, `9:12`, `18:00`) and US month-day order (`Nov 28`, `Dec 2`, `Dec 14`, `Dec 18` — fix `14 Dec` in `06-search-ask`). Standardize trailing list timestamps/due labels to **`15pt`** across all lists (bumping `01-what-matters` `.w` from `14pt` to `15pt`).

---

## Next screens and states to design (ranked)

1. **Spaces switcher popover (`Everything ⌄`) & per-account folder tree (`Mailboxes > Personal`):** Spaces are the global lens on every root screen and per-account folders are required for full parity, yet neither flow exists yet.
2. **Follow-ups view (`Mailboxes > Follow-ups`):** Highlighted with badge `3` in `03-mailboxes` and one of the three places where `Later` lives (plus `Remind me` items from threads).
3. **Reader with HTML/rich marketing mail, remote-image gate, and expanded thread:** HTML mail must never scroll internally on Terno; validating a complex newsletter/receipt with privacy image blocking and expanded earlier messages is high-risk on a 393pt screen.
4. **Minimized draft / Drafts tray & Send Later picker:** Compose pulls down to preserve drafts (`2 drafts` pill in `02-inbox`), and Send Later (long-press Send + Scheduled list) is a core promised capability.
5. **What matters — `Earlier` expanded, Newsletter bundle view, and All-clear empty state:** Completes the flagship tab's primary interactive states (`Earlier · 6 ⌄` and `5 newsletters >`).
6. **Notifications & Rules settings sub-screens:** Managing per-account/VIP notifications and creating/editing sorting rules on iPhone are the two most structurally complex Settings flows.

---

## Alternatives created

- [`docs/design/mobile/alt/r3/16-to-sort.html`](../alt/r3/16-to-sort.html) (`16-to-sort-light.png`, `16-to-sort-dark.png`): Gives sender + subject full `301pt` width (eliminating mid-word truncation), places an editable Whisper-tinted category pill (`● Work ⌄`) on a clean decision row beside `44×36pt` high-contrast `✕` / `✓` controls, tightens the intro copy, and fixes `Accept all` to `44pt` Liquid Glass.
- [`docs/design/mobile/alt/r3/18-pro-offer.html`](../alt/r3/18-pro-offer.html) (`18-pro-offer-light.png`, `18-pro-offer-dark.png`): Fixes the invisible dark-mode Whisper card (`oklch(0.285 0 0)`), locks all headings/captions/CTA to one `20pt` spine with `X` aligned on the title band, adds actual intent reply pills under `"Summaries and replies"`, and adds a compact `"Ask your mail"` preview with `[1]` citation to resolve the 200pt vertical void.
