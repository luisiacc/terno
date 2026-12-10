# Terno for iPhone — Round 1 Design Review

Reviewed all 9 screens (`docs/design/mobile/screens/01–09`, 18 light/dark 2× PNGs in `docs/design/mobile/shots/r1/`). Two alternative mockups demonstrating the recommended direction for the flagship list and thread reader are in `docs/design/mobile/alt/r1/01-what-matters.html` and `docs/design/mobile/alt/r1/04-reader.html` (rendered in light and dark PNGs beside them).

---

## Kit-Wide Issues (Affecting Multiple Screens)

Before individual screens, four systemic issues in `kit.css` hurt every view:

1. **No iOS 26 soft scroll-edge effect under floating bars (`kit.css:99`)**: `.tabbar::before` has `opacity: 0`, and scroll containers have no bottom clearance. Content bleeds directly behind the Liquid Glass tab bar and gets slashed by the home indicator on `01`, `02`, `03`, `04`, `06`, and `09`.
   - **Fix**: Apply iOS 26's native `scrollEdgeEffectStyle = .soft` over the bottom `96pt` (`linear-gradient(to bottom, transparent 0%, color-mix(in oklch, var(--bg) 82%, transparent) 55%, var(--bg) 100%)`), drop `.tabbar` bottom padding from `34pt` to `28pt` (matching native iOS 26 clearance above the `5pt` home indicator), and enforce `104pt–112pt` bottom `contentInset` on scrollable lists.
2. **Dark-mode avatar contrast failure (`kit.css:58–59`)**: `--c2` (`oklch(0.8 0.12 75)`), `--c3` (`0.78`), `--c4` (`0.74`), and `--c5` (`0.76`) are paired with hardcoded `color: #fff` initials. `SP` (`~1.8:1`), `CB`, `AN`, and `LA` fail WCAG AA and glow louder than the typography on graphite.
   - **Fix**: Lower dark-mode avatar fills to `oklch(0.50–0.54 ...)` (keeping white initials at `>= 4.5:1` and restoring Atelier calm), or split `--avatar-c*` from `--mark-c*` so tiny `7pt–8pt` account diamonds and category dots stay bright (`0.72–0.80`) while `36pt–56pt` avatars stay restrained (`0.50–0.54`).
3. **Light-mode Whisper `--tint` is nearly invisible (`kit.css:15`)**: `oklch(0.965 0 85 / 0.65)` composited over pure white yields `~0.977` — barely `2%` off white. On `04-reader` and `06-search-ask`, Whisper cards and white pills inside them nearly vanish.
   - **Fix**: Raise light-mode `--tint` to solid `oklch(0.958 0.004 91)` (`~4%` warm Atelier paper tint). Give interactive pills resting inside a Whisper card `box-shadow: 0 1px 2px rgb(0 0 0 / 0.05), 0 0 0 0.5px rgb(0 0 0 / 0.07)` in light mode so they read as tappable without adding a border to the Whisper card itself.
4. **Inconsistent top-level chrome (Compose & Settings disappear across tabs)**: Settings (`LA` avatar) only exists on `01-what-matters`; Compose only exists on `02-inbox` (and weirdly inside `04-reader`'s bottom bar). A user landing on the flagship screen (`What matters`) cannot compose an email without switching tabs first.

---

## Score Summary

| Screen | Hierarchy | iOS 26 Feel | Clarity | Polish & Alignment | Dark Mode |
| --- | :---: | :---: | :---: | :---: | :---: |
| **01 What matters** | 7 | 6 | 6 | 5 | 5 |
| **02 Inbox** | 7 | 7 | 7 | 5 | 5 |
| **03 Mailboxes** | 8 | 7 | 7 | 6 | 7 |
| **04 Reader** | 5 | 6 | 7 | 5 | 6 |
| **05 Compose** | 7 | 7 | 6 | 6 | 7 |
| **06 Search & Ask** | 7 | 6 | 6 | 6 | 6 |
| **07 Ask Answer** | 7 | 7 | 6 | 7 | 7 |
| **08 People** | 5 | 7 | 6 | 6 | 5 |
| **09 Settings** | 6 | 6 | 7 | 4 | 3 |

---

## Screen-by-Screen Critique

### 01 — What matters (`01-what-matters.html`)
- **Visual hierarchy**: 7/10 · **Native iOS 26 feel**: 6/10 · **Clarity**: 6/10 · **Polish & alignment**: 5/10 · **Dark mode**: 5/10
- **Alternative mockup**: `docs/design/mobile/alt/r1/01-what-matters.html`

**Most important problems & concrete fixes:**
1. **Newsletters card collides with the tab bar and breaks vertical chronology**: The boxed `.digest` card (`Newsletters · 5 today`) sits *below* the `Earlier · 6` (completed items) pill, so fresh unread newsletters appear below finished items, and `"Brew…"` bleeds below the tab bar right into the home indicator.
   - **Fix**: Convert Newsletters into a quiet hairline row *above* `Earlier · 6`, sharing the exact `70pt` text start (`20pt` margin + `36pt` stacked mini-avatar slot + `14pt` gap) with a trailing `chevron-right`. Keep `Earlier · 6` centered underneath with `padding-bottom: 110pt` and soft edge fade.
2. **Avatar vertical offset (`margin-top: -4px`) floats avatars above the text**: On single-line items (`Pay the Iberdrola bill`, `Flight to Lisbon`), the `36pt` circle sits only `9pt` from the hairline above it and visibly high relative to the baseline.
   - **Fix**: Remove `margin-top: -4px`. Use `margin-top: 1pt` on multi-line items (`align-items: flex-start`) and `align-items: center` (`margin-top: 0`) on single-line items so every `36pt` circle sits optically centered or cap-height aligned.
3. **Top-right avatar inside `.gbtn` creates a thick double-ring target**: A `32pt` `LA` circle inside a `44pt` glass circle leaves a `6pt` frosted donut around the initials, clashing with iOS 26's native profile button style (Photos, App Store).
   - **Fix**: Render the user avatar as a flush `40pt × 40pt` circle (centered in a `44pt` hit target) with a `0.5pt` hairline edge and subtle drop shadow (`0 2px 10px rgb(0 0 0 / 0.08)`).
4. **No Compose button and unclear Filter icon**: On Terno's flagship landing screen, there is no way to start a new email, and the top-right 3-line filter glyph gives no hint of what it filters (Spaces? Waiting? Snoozed?).
   - **Fix**: Put a quiet Space switcher glass pill (`Everything ⌄`, `40pt` height) top-left when ≥2 Spaces exist (hidden for single-Space users), and put `[Compose]` (`40pt` glass circle) + `[LA]` avatar top-right.
5. **Flat temporal column reduces 0.5-second scannability**: `Today`, `Waiting`, `Mon`, and `Dec 18` all render in the exact same `--sentence` weight and color as the item prose.
   - **Fix**: Keep `Yesterday` in `--danger` (`500`), `Today` in `--ink-2` (`500`), and soften `Waiting` / future dates (`Mon`, `Dec 18`) to `--ink-3` (`400`, `14pt`). Overdue and today items immediately separate without adding section headers.
6. **Dark mode**: `SP`, `AN`, and `LA` avatars fail contrast against `#fff` initials (see Kit-Wide #2).

---

### 02 — Inbox (`02-inbox.html`)
- **Visual hierarchy**: 7/10 · **Native iOS 26 feel**: 7/10 · **Clarity**: 7/10 · **Polish & alignment**: 5/10 · **Dark mode**: 5/10

**Most important problems & concrete fixes:**
1. **Four conflicting left margins break the content line**: `.large` ("Inbox") starts at `20pt`, `.drafts` card starts at `16pt` (icon at `30pt`), `.ud` unread dot starts at `10pt`, and `.row` avatar starts at `28pt`. Nothing aligns down the left edge.
   - **Fix**: Establish one `20pt` leading content line: align `.large`, `.large-sub`, `.drafts` (`margin: 2pt 16pt 4pt` with `padding: 10pt 14pt`, or `margin: 2pt 20pt 4pt`), and the **avatar** leading edge at `20pt`. Tuck an `8pt × 8pt` unread dot cleanly in the leading gutter at `left: 6pt`, vertically aligned to the sender line (`top: 19pt` with `12pt` row top padding). Set row hairlines to `left: 72pt` (`20pt + 40pt avatar + 12pt gap`).
2. **Bare thread count (`3 8:47`) reads like a typo next to the time**: On Marta Ruiz's row, `3` sits in muted text `6pt` left of `8:47` and visually merges into `38:47`.
   - **Fix**: Wrap the thread count in a subtle `min-width: 19pt; height: 18pt; padding: 0 5pt; border-radius: 9pt; background: var(--fill); font: 500 12pt/18pt` pill, and keep `8pt` gap before the timestamp.
3. **Swiped row drops both surrounding hairlines & fails dark-mode contrast**: Wrapping Jonas Krüger's `.row` in `.swiped` breaks `.row + .row::before`, removing the hairlines above Jonas and above Iberdrola. In dark mode, `--swipe-later` (`oklch(0.68 0.12 70)`) with `#fff` text yields `~3.3:1` contrast (fails WCAG AA).
   - **Fix**: Apply separators to `.row, .swiped` (or native `UITableView` / `List` separators). Darken `--swipe-later` in dark mode to `oklch(0.55 0.12 65)` (`>= 4.6:1` with white) and `--swipe-archive` to `oklch(0.52 0.11 150)`.
4. **Row height (`~130pt`) crowds the viewport to 3.5 threads**: Dedicating a full `21pt` meta row just to say `◆ Personal` on every row pushes Sofía Peña straight under the tab bar and home indicator.
   - **Fix**: Tighten `.row` vertical padding to `10pt 20pt 11pt 20pt` and `.meta` to `margin-top: 3pt; font-size: 12.5pt`. Keep the `7pt` account diamond + short label only when viewing unified "All accounts", or move the account diamond inline before the date on rows without categories/attachments, recovering ~20pt per row.
5. **Drafts bar lacks truncation**: `.drafts` text (`2 drafts · Re: Lisbon offsite agenda`) has no `overflow: hidden; text-overflow: ellipsis; white-space: nowrap`, so longer subjects will wrap to 2 lines. Add single-line truncation and `min-width: 0`.
6. **Tab label contradiction (`< Mailboxes` inside an `Inbox` tab)**: Tapping `< Mailboxes` leaves the `Inbox` tab highlighted on the `Mailboxes` screen. Rename the tab to **`Mail`** (see Navigation & IA).

---

### 03 — Mailboxes (`03-mailboxes.html`)
- **Visual hierarchy**: 8/10 · **Native iOS 26 feel**: 7/10 · **Clarity**: 7/10 · **Polish & alignment**: 6/10 · **Dark mode**: 7/10

**Most important problems & concrete fixes:**
1. **Inactive Space pills (`Work`, `Home`) are nearly invisible in light mode**: `.pill` uses `--fill` (`oklch(0.961 0.004 91)`) over `.phone.grouped` (`oklch(0.97 0.004 91)`) — a `0.009` lightness difference.
   - **Fix**: On `.grouped` backgrounds in light mode, style inactive `.pill` with `background: var(--cell)` (`#fff`) and `border: 0.5pt solid var(--hair)` (or `box-shadow: 0 1px 2px rgb(0 0 0 / 0.04)`).
2. **Excessive blank gap (`35pt`) above the first group shoves Accounts under the tab bar**: Empty `<div class="section-h"></div>` adds `29pt` on top of `.spaces`'s `6pt` bottom padding.
   - **Fix**: Remove the empty `.section-h`; use `padding: 0 20pt 14pt` on `.spaces`. That pulls `Accounts` (`Personal`, `Work`) cleanly into view above the tab bar.
3. **Cell hairline sticks out `2pt` left of the label text (`kit.css:138–139`)**: `.cell` has `padding: 0 18pt`, `.ic` is `24pt`, `gap` is `14pt` → text starts at `56pt`, while `.cell + .cell::before` starts at `left: 54pt`. Also `.section-h` uses `padding-left: 36pt` instead of `32pt`.
   - **Fix**: Set `.cell { padding: 0 16pt; }` (standard iOS 26 inset grouped cell padding), `.cell + .cell::before { left: 54pt; }` (`16 + 24 + 14 = 54pt`, exact text alignment), and `.section-h { padding: 18pt 32pt 6pt; }` (`16pt` card margin + `16pt` cell inset = aligns directly with the leading icon edge).
4. **Missing `Drafts` and `Later` (Snoozed) / `Scheduled` mailboxes**: Users can swipe to `Later` on Screen 02 and have `2 drafts`, plus the product supports Send later — yet `Mailboxes` omits `Drafts`, `Later`, and `Scheduled`.
   - **Fix**: Add `Drafts` (visible when `> 0` or always), `Later` (snoozed/reminders), and `Scheduled` (visible when `> 0`) to the top mailbox group (or let `Edit` toggle them, with `Drafts` and `Later` on by default).
5. **No Compose button or Settings avatar on Mailboxes**: Top-left should hold `Edit`, top-right should hold `[Compose]` + `[LA]` avatar so Mailboxes behaves like a real root screen.

---

### 04 — Reader (`04-reader.html`)
- **Visual hierarchy**: 5/10 · **Native iOS 26 feel**: 6/10 · **Clarity**: 7/10 · **Polish & alignment**: 5/10 · **Dark mode**: 6/10
- **Alternative mockup**: `docs/design/mobile/alt/r1/04-reader.html`

**Most important problems & concrete fixes:**
1. **Whisper card consumes ~55% of content height, burying the email and PDF under the toolbar**: Because `.answers` wraps vertically into 3 stacked rows (`120pt` tall), Marta's message doesn't begin until `y = 515pt`, `"Thanks! Marta"` collides with the Archive glass button, and `Lease_Fuencarral_12.pdf` is cut in half by the home indicator.
   - **Fix**: Place the reply-intent pills in a **single horizontal scrollable rail** (`flex-wrap: nowrap; overflow-x: auto; margin: 8pt -16pt 0; padding: 0 16pt;`) with a subtle right-edge fade mask (`92% → 100%`). Tighten subject to `24pt/30pt`, summary text to `15.5pt/21.5pt`, and `.ai-card` padding to `13pt 16pt 14pt`. This recovers `~86pt` and brings the entire email plus the PDF card cleanly above the bottom toolbar.
2. **Light-mode Whisper card and white reply pills nearly disappear**: `var(--tint)` (`0.965 / 0.65`) on white is barely visible, and borderless `#fff` pills inside it have almost zero figure-ground separation.
   - **Fix**: Use `oklch(0.958 0.004 91)` for the Whisper card (zero border, zero sparkle) and `background: var(--bg); box-shadow: 0 1px 2px rgb(0 0 0 / 0.05), 0 0 0 0.5px rgb(0 0 0 / 0.07)` on the intent pills.
3. **Bottom toolbar fuses unrelated actions (`Move` + `Compose`) and lacks `Later` / `Trash`**: Pairing `folder` (acts on this thread) and `compose` (starts a brand-new unrelated thread) inside one Liquid Glass pill violates iOS 26 grouping semantics.
   - **Fix**: Group thread-triage actions on the left as a paired pill (`[Archive | Later]`), keep `[↩ Reply]` centered as the hero glass pill (long-press for Reply All / Forward), and put `[Folder]` (Move/Categorize) as a single glass circle on the right. Trash, Star, Mark Unread, and Follow-up live in top-right `…` (or swap `Later` for `Trash` per user swipe/toolbar preference).
4. **Mixed hairline widths between folded messages and current message**: `.folded` has `margin: 8pt 20pt 0` (inset hairline) right above `.msg` which has a full-bleed `0..393pt` `border-top`. Also `.folded` lacks a disclosure cue (`chevron-right`) and only shows 1 avatar (`LA`) for "2 earlier messages".
   - **Fix**: Make `.folded` full-bleed (`padding: 11pt 20pt; margin: 0; border-top: 0.5pt solid var(--hair)`), show overlapped `24pt` avatars (`LA`, `MR`), and add a trailing `--ink-3` `chevron-right`.
5. **Fixed-width attachment card (`width: 250px`)**: Looks arbitrary and truncates long PDF names prematurely. Make `.att` `width: 100%` (within the `20pt` message margins) with a trailing `chevron-right` signaling Quick Look preview.

---

### 05 — Compose (`05-compose.html`)
- **Visual hierarchy**: 7/10 · **Native iOS 26 feel**: 7/10 · **Clarity**: 6/10 · **Polish & alignment**: 6/10 · **Dark mode**: 7/10

**Most important problems & concrete fixes:**
1. **Asymmetric header button sizes (`44pt` Close vs `36pt` Send)**: `.sh` uses `.gbtn` (`44pt`) on the left and `.send` (`36pt`) on the right, making the Send button look visually underweighted and misaligned vertically with the subject.
   - **Fix**: Make `.send` `44pt × 44pt` (`border-radius: 22pt`, matching `.gbtn.primary`) — or standardize both sheet nav buttons to `40pt × 40pt`.
2. **Fragmented keyboard accessory bar (`4` separate glass circles)**: Four individual `40pt` circles (`Attach`, `Photo`, `Aa`, `Snippets`) with `4pt` gaps create overlapping drop shadows and visual jitter, and `.acc` uses `padding: 0 10pt` instead of matching the `16pt` sheet margin.
   - **Fix**: Group the 4 formatting/insertion icons into **one continuous Liquid Glass capsule** (`height: 44pt; border-radius: 22pt; padding: 0 4pt` with `40pt`-wide icon targets inside), align `.acc` to `padding: 0 16pt`, and keep the `Write` AI pill separate on the right.
3. **Vivid `--ai` indigo on `Write` clashes with Atelier navy/sky-blue**: In dark mode, `--ai` (`oklch(0.7 0.16 268)`) sits right below `--accent` (`oklch(0.74 0.13 237)`) on the Send button and caret — two competing blues that look slightly off-key.
   - **Fix**: Render `Write` in calm `--ink` (monochrome icon + semibold text on Liquid Glass) or `--accent` so the compose sheet holds Atelier restraint.
4. **Cc/Bcc and Send Later are undiscoverable**: A new user cannot tell how to add Cc/Bcc or schedule a send.
   - **Fix**: Follow Apple Mail's quiet convention: show `Cc/Bcc, From` on row 2 (`Cc/Bcc` in `--ink-3`, expanding to separate `Cc`, `Bcc`, and `From` fields on tap — zero extra height at rest!). For **Send later**, support long-pressing the Send (`↑`) button (native iOS Mail pattern) plus an optional `Send later` entry in a quiet `…` menu or subtle clock icon when scheduling is active.
5. **Missing attachment chip for `"Signed and attached."` & missing sheet grabber**: Add a `36pt × 5pt` `.grabber` at `top: 6pt` (signaling pull-down to minimize draft into the bottom tray), and show how inline attachment chips sit cleanly above the signature without cluttering the editor.

---

### 06 — Search & Ask (`06-search-ask.html`)
- **Visual hierarchy**: 7/10 · **Native iOS 26 feel**: 6/10 · **Clarity**: 6/10 · **Polish & alignment**: 6/10 · **Dark mode**: 6/10

**Most important problems & concrete fixes:**
1. **No way to exit Search (`Cancel` / `×` missing)**: The keyboard hides the tab bar, and the `×` inside the search pill only clears the query string. Users look trapped.
   - **Fix**: Follow iOS 26's native `UISearchTab` layout: place a separate `48pt × 48pt` circular glass **`×`** (dismiss search) button `8pt` to the right of the floating search pill (`[🔍 when is my flight… (clear)] [×]`), and shrink the inner text-clear button from `34pt` to a native `22pt` muted circle inside a `36pt` tap target.
2. **Ask card violates the "no AI sparkle mark" constraint**: `.ask-row` displays an indigo chat bubble containing a 4-point sparkle (`kit.js:41`), and uses the barely-visible light-mode `--tint`.
   - **Fix**: Remove the sparkle icon completely. Style `.ask-row` as a true **Whisper** card (`oklch(0.958 0.004 91)` light / `oklch(0.248 0 0)` dark, zero border), with a clean monochrome `--ink-2` SF Symbol (`text.bubble` or `magnifyingglass`) or pure typographic treatment: `"When is my flight to Lisbon?"` + quiet `"Ask your mail"` subtitle + trailing chevron.
3. **Result row avatars are misaligned by `8pt` (`padding-left: 28pt`)**: `.hit` inherits `.row`'s `28pt` left padding (reserved for Inbox's unread dot), indenting TAP Air Portugal's and Sofía's avatars `8pt` right of `"Search"`, the chips, and `"Messages"`.
   - **Fix**: Set `.hit.row { padding-left: 20pt; }` and `.hit.row + .hit.row::before { left: 72pt; }` so avatars align flush with `"Search"` and `"Messages"` at `20pt`.
4. **`All mail` chip wastes `78pt` of prime horizontal space**: Showing a selected `All mail` default pushes `Unread` off the right edge (`Ur`).
   - **Fix**: Drop `All mail` as a chip (no chip selected = all mail). Show toggleable operator chips directly (`From people`, `Has attachment`, `Unread`, `Starred`, `Account…`), and when a user types an operator (`from:marta`, `has:pdf`), tokenize it cleanly into an inline pill inside the search bar.
5. **Result text smudges behind the floating search bar**: `"Lisbon office…"` on Sofía's row sits directly under the search capsule. Add a `24pt` soft fade above the search bar (`bottom: 336pt`) and `16pt` scroll clearance.

---

### 07 — Ask Answer (`07-ask-answer.html`)
- **Visual hierarchy**: 7/10 · **Native iOS 26 feel**: 7/10 · **Clarity**: 6/10 · **Polish & alignment**: 7/10 · **Dark mode**: 7/10

**Most important problems & concrete fixes:**
1. **Visual grammar is inverted from Terno's Whisper rule**: Here, the AI-written answer sits bare on `--bg`, while the *real source emails* sit inside a `--fill` card. Everywhere else in Terno, **soft fill = AI** and **hairlines on canvas = real mail**.
   - **Fix**: Place the AI answer and `"Written with AI from 2 emails"` provenance inside a quiet, borderless Whisper card (`margin: 4pt 16pt 16pt; border-radius: 22pt; padding: 16pt 18pt; background: var(--tint)`), and render the cited emails beneath a quiet `"Sources"` label (`13pt`, `--ink-2`) as standard hairline rows (with sender avatar/logo + citation number badge + trailing `chevron-right`) so users immediately recognize them as tappable emails!
2. **Source rows lack disclosure chevrons & inline citations look inert**: Neither `(1)`/`(2)` in the prose nor the source rows below signal tappability.
   - **Fix**: Add a trailing `--ink-3` `chevron-right` to each source row. Tint inline citation pills subtly (`color: var(--accent); background: color-mix(in oklch, var(--accent) 11%, transparent)`) so they clearly read as interactive jumps/links without shouting.
3. **Top-right `Star` button is ambiguous**: Does starring an Ask answer star the two underlying emails, or bookmark the Q&A? Since `Mailboxes → Starred` holds starred emails, this icon creates a mental-model clash.
   - **Fix**: Remove the standalone Star button (upholding restraint: *"other mail apps have too many buttons"*). Keep only `[···]` top-right (containing `Copy answer`, `Share`, `Save to Ask history`, `New question`).
4. **Placeholder contrast in `Ask a follow-up`**: `--ink-3` (`0.6` alpha on `--ink-2`) is `~2.6:1` in light mode — slightly too faint. Use `--ink-2` at `0.78` opacity (`>= 3.8:1`).

---

### 08 — People (`08-people.html`)
- **Visual hierarchy**: 5/10 · **Native iOS 26 feel**: 7/10 · **Clarity**: 6/10 · **Polish & alignment**: 6/10 · **Dark mode**: 5/10

**Most important problems & concrete fixes:**
1. **Row data contradicts `"Who's waiting, longest first"`**: Ana (`Today`) is placed above Jonas (`Yesterday`), and Sofía (`Tue`) is placed above Carlos (`Dec 3`). Fix ordering (`2 days` → `Yesterday` → `Today`, then `Dec 3` → `Tue`) so the screen immediately teaches its own rule.
2. **Zero typographic separation between `"Waiting on you"`, `"You're waiting"`, and `"Nothing open"`**: All 6 rows share identical font weight, color, and contrast, so urgent people waiting on you blend visually into dormant contacts (`Elena López · Nothing open`).
   - **Fix**: Keep the screen calm (no loud badges or heavy section headers), using subtle typographic contrast:
     - *Waiting on you*: `600` `--ink` name, `--ink-2` (`500`) duration, `"Waiting on you"` prefix in `--ink` (`500`).
     - *You're waiting*: `500` `--ink-read` name, `--ink-3` duration, subtitle in `--sentence`.
     - *Nothing open*: `400` `--ink-2` name, `--ink-3` subtitle, with an extra `10pt` top breathing gap before the first dormant person.
3. **Right-column duration unnecessarily truncates line 2 (`feedback o…`)**: Because `.w` (`Yesterday`) is a sibling of `.m` in a horizontal flex row, it carves a `76pt` vertical void out of line 2!
   - **Fix**: Match `02-inbox`'s `.l1` pattern: put Name + Duration in a line-1 flex row so line 2 (`Waiting on you · feedback on the Q1 brief`) runs full-width to the `20pt` right margin.
4. **Inconsistent top-bar chrome**: Only a lone Filter button sits top-right (no Compose, no Settings avatar). Add `[Compose]` + `[LA]` avatar (or Space pill top-left when ≥2 Spaces exist, `[Filter]` + `[LA]` top-right).
5. **Dark mode avatar contrast**: `SP`, `CB`, and `AN` fail contrast with `#fff` initials (Kit-Wide #2).

---

### 09 — Settings (`09-settings.html`)
- **Visual hierarchy**: 6/10 · **Native iOS 26 feel**: 6/10 · **Clarity**: 7/10 · **Polish & alignment**: 4/10 · **Dark mode**: 3/10

**Most important problems & concrete fixes:**
1. **CRITICAL CSS specificity bug breaks the top profile card in both Light and Dark mode (`09-settings.html:5`)**: `.me span { font: 400 15px/20px; color: var(--ink-2); }` overrides both `.avatar` (`color: #fff`) and `.pro` (`color: var(--on-accent); font: 700 11px/20px`). Result: `LA` renders dark gray on teal (and is nearly invisible gray-on-cyan in dark mode!), and `PRO` renders unreadable dark gray on navy (light) and gray on sky-blue (dark) at `15pt`!
   - **Fix**: Replace `.me span` with `.me .sub` (a dedicated class on `"Terno account · 2 devices"`). Restore `#fff` on `.avatar` (with calmed dark-mode `--c5`) and `11pt bold` `--on-accent` on `.pro`.
2. **Rainbow System-Settings squircles clash with Atelier & include an AI sparkle**: Eleven differently colored squircles (`envelope`, `bell`, `sparkle`, etc.) break the quiet visual cohesion of `03-mailboxes` (which uses clean monochrome accent glyphs) and violate the owner's "no AI sparkle" rule on the `AI` row.
   - **Fix**: Match `03-mailboxes`'s calm monochrome `--accent` SF Symbols (no colored boxes, no sparkle — use a calm `cpu` / `wand`/speech-free symbol or `slider.horizontal.3` / Terno mark for `AI`). If keeping squircles, restrict them to 2–3 muted Atelier tones and remove the sparkle.
3. **Hairline inset is `2pt` off (`left: 62px` vs `60px` text start)**: `18pt` cell padding + `30pt` icon box + `14pt` gap − `2pt` negative margin = `60pt`, so every divider starts `2pt` right of the first letter.
   - **Fix**: Standardize `.cell` to `padding: 0 16pt` with `24pt` monochrome icons (`left: 54pt` hairline, identical to `03-mailboxes`), or set `left: 60pt` if keeping `30pt` boxes.
4. **Illogical grouping & missing section headers**: `Spaces` (groups of accounts) is buried at the bottom beside `Signatures` and `Snippets` and gets sliced by the home indicator, while `29pt` blank gaps separate unlabeled groups.
   - **Fix**: Tighten inter-group headers (`padding: 16pt 32pt 6pt`) with brief plain labels, and reorganize:
     - **Profile card**: `Luis Acosta [PRO]` · `Terno account · 2 devices` (opens **My Account, Pro & Devices**)
     - **Mail**: `Accounts (2)`, `Spaces`, `Notifications`, `General`
     - **Intelligence**: `What matters`, `Categories`, `Rules`, `AI (Terno AI)`
     - **Writing**: `Signatures`, `Snippets`
     - **App**: `Storage (1.2 GB)`, `About Terno`
5. **Modal sheet framing**: Since Settings has a `Done` button top-right (modal sheet presentation), present it as an iOS 26 `.pageSheet` with behind-screen peek and `38pt` top corners (matching `05-compose`) plus bottom scroll clearance so `Spaces`/`Storage` never collide with the home indicator.

---

## Navigation & Information Architecture

### Verdict on the Tab Bar
**Keep iOS 26's 3+1 Liquid Glass tab bar, with one rename and consistent top chrome:**

```
[  What matters  |  Mail  |  People  ]    ( 🔍 )
```

- **Why 3+1 is right**: Three core mental models — *What needs me* (`What matters`), *Browse & triage mail* (`Mail`), *Relationships* (`People`) — plus iOS 26's separated `UISearchTab` (`🔍`) for instant Search & Ask. Adding a 4th tab inside the capsule would cram labels (`What matters` is already tight at `10pt`) and violate Terno's restraint.
- **Rename `Inbox` → `Mail`**: Currently the `Inbox` tab pushes `Inbox` on top of `Mailboxes` (Apple Mail's proven pattern), which causes the `Inbox` tab to stay selected while viewing `Mailboxes`, `Sent`, `Archive`, or `Categories`. Naming Tab 2 **`Mail`** (still landing directly on `Inbox` on launch, with `< Mailboxes` one swipe/tap back) resolves the contradiction cleanly.

### Where Every Key Feature Should Live

| Feature | Proposed Home | Why |
| --- | --- | --- |
| **Settings, My Account, Pro, Devices** | Flush `40pt` **`LA` Avatar** top-right on root tabs (`What matters`, `Mailboxes`, `People`) → opens Settings `.pageSheet`. Top card pushes to **My Account & Devices**. | Native iOS 26 pattern (Photos, App Store). Always 1 tap from any root view without wasting a tab. |
| **Compose** | Top-right `40pt` glass button on **`What matters`**, **`Inbox`**, and **`Mailboxes`** (plus contextual Compose inside a Person detail view). | Opening Terno to write a quick email should never require switching tabs first. Remove stray Compose from `04-reader`'s bottom bar. |
| **Spaces** | **Global Space lens**: pill switcher top-left on `What matters` & `People` (`Everything ⌄`, hidden if user only has 1 Space) AND horizontal pills on `Mailboxes` (`Everything`, `Work`, `Home`). Switching a Space scopes *all* tabs and updates subtitles (`Work · 4 things need you today`). | A Space is a context switch (Work vs Home), not a single-screen filter. Hiding it for 1-Space users preserves zero-clutter calm. |
| **Follow-ups & Reminders** | **Proactively surfaced** in `What matters` and `People`; **managed in full** under `Mail → Mailboxes → Follow-ups` (and `Later` for snoozed threads). | Users rarely want a separate tab for Follow-ups; they want reminders to appear when due, and one predictable mailbox to audit or edit them. |
| **Ask (AI Q&A)** | **Unified inside the `🔍` Search tab**: typing any question shows instant local keyword hits below and a single Whisper Ask card at top; tapping it (or pressing Return on a question) pushes `07-ask-answer`. Search zero-state shows Recent Searches + Recent Ask Answers. | On mobile, deciding "search vs ask" upfront is friction. One thumb-reachable bottom bar serves both seamlessly. |
| **To sort (AI category suggestions)** | `Mail → Mailboxes → To sort` with quiet unread/pending count (`8`), plus a fast swipe/triage card flow inside it. | Keeps Inbox clean while giving AI suggestions a clear, calm review queue. |
| **Drafts & Undo Send** | Active drafts sit in the compact `2 drafts` pill at the top of `Inbox` and in `Mailboxes → Drafts`. Swiping a compose sheet down minimizes it into that tray. **Undo Send** appears as a floating Liquid Glass pill directly above the tab bar (or bottom edge in Reader) whose **outer stroke/border drains smoothly over the undo window** (`5s`–`10s`, never `"Sending in 5s"` countdown text), with `Undo` on the right. | Exact match to owner's Undo Send constraint and native Apple Mail draft ergonomics. |

---

## Transitions, Gestures & Haptics

| Interaction | Native iOS 26 Transition / Gesture | Concrete Thresholds & Haptics |
| --- | --- | --- |
| **Tap row in `What matters` / `Inbox` / `Search`** | Standard `UINavigationController` horizontal push (`04-reader`) with interactive edge-swipe back (and full-screen swipe-right from leading `44pt` edge when not swiping a message). | No haptic on tap; subtle `.selection` tick only on `∧ / ∨` next/prev thread jump inside Reader. |
| **Tap `What matters` row action vs check-off** | **Tap** pushes directly to the linked thread (`04-reader`) with the relevant message scrolled into view. **Swipe right** marks the item Done (collapses row into `Earlier · N` with spring animation). **Swipe left** reveals `Later` (reschedule/snooze sheet). | Short swipe (`72pt`) reveals action; full swipe (`>= 45%` width, `~176pt`) triggers Done immediately with `UINotificationFeedbackGenerator(.success)` on completion and `UIImpactFeedbackGenerator(.light)` at the commit threshold. |
| **Swipe row in `Inbox`** | **Swipe left**: `Later` (`78pt`) + `Archive` (`78pt`), full-swipe (`>= 45%` width) commits `Archive` (configurable to Trash). **Swipe right**: `Mark Read/Unread` (`78pt`) + `Star` (`78pt`), full-swipe commits Read/Unread. | `.light` impact when crossing full-swipe commit detent; smooth height collapse (`220ms` spring) + brief Undo pill if archived. |
| **Long-press any thread / person / attachment** | Native `UIContextMenuInteraction` (live peek preview + contextual actions: Reply, Archive, Later, Move, Categorize, Mark Unread, Star, Trash). | Native iOS system context-menu haptic. |
| **Tap `Compose` / `Reply` / AI Intent Pill** | Native `.pageSheet` presentation (`38pt` top corner radius, dimmed behind-card scale `0.94`). When opened from an AI intent pill (`Signed, attached`), the sheet opens with the drafted body pre-populated and subtle Whisper shimmer while generating if not cached. **Swipe down** on the sheet header minimizes it into the `Drafts` bar without data loss. | `.light` impact on Send tap; `.soft` impact when Undo Send drains or is tapped. |
| **Long-press `Send` (`↑`) in Compose** | Native `UIMenu` anchored to the Send button: `Send Now`, `Tonight 20:00`, `Tomorrow 08:00`, `Next Monday 08:00`, `Pick Date & Time…` (opens `.medium` detent date-picker sheet). | Native menu haptic. |
| **Tap `Later` (Snooze / Follow-up) or `Folder` (Move) or `Write` (AI)** | Native bottom sheet with `.medium` (`~45%` height) detent, expandable to `.large` if searching folders or writing a custom AI prompt; `38pt` corner radius, grabber visible. | `.selection` tick when picking a date/category/tone. |
| **Tap `🔍` Search tab** | Native iOS 26 `UISearchTab` morph: the circular `62pt` search glass button expands horizontally into the floating bottom search pill (`left: 16pt`, `height: 48pt`) alongside a `48pt` circular `×` dismiss button as the keyboard rises (`keyboardWillShow` curve-matched). | No haptic. |
| **Tap `Earlier · 6 ⌄` in `What matters`** | Smooth inline layout spring expansion (`UISpringTimingParameters`, `0.32s`, `dampingRatio: 0.88`) revealing completed items in muted `--ink-3` with strikethrough/checkmarks; chevron rotates `180°`. | `.selection` haptic. |
| **Tap PDF / image attachment in `04-reader`** | Native `QLPreviewController` (Quick Look) **zoom transition** (`UIViewController.Transition.zoom`) expanding directly from the `.att` card frame, with native Share/Markup/Sign PDF support! | Seamless for the `"Signed, attached"` lease workflow — users can sign the PDF right in Quick Look Markup and attach it. |
| **Tap `LA` Avatar** | Native `.pageSheet` (`09-settings`) with `Done` button; pushes inside Settings use standard horizontal stack push. | None. |

---

## Missing Screens & States for v1 (Ranked by Priority)

1. **Undo Send Pill (overlay state across `Inbox` & `Reader`)** — Non-negotiable product signature. Must mock the floating Liquid Glass pill with its **draining border progress ring** (never `"Sending in 5s"` text) + `Undo` tap target, positioned cleanly above the tab bar / reader toolbar.
2. **Person Detail View (pushed from `08-people`)** — Tapping `Marta Ruiz` currently has no destination. Needs a calm person header (avatar, email, quick `Write` button), a Whisper summary of open loops ("Waiting on you for the signed lease"), and chronological hairline thread history with Marta.
3. **First-Run Onboarding & Initial Sync / Loading State** — How a new user connects Gmail/Outlook/IMAP (BoardUI Social Buttons with official Google/Microsoft marks), optionally signs into their Terno Pro account to pull shared AI work from their Mac, and watches `What matters` populate calmly without a blank spinner or jarring skeleton flash.
4. **AI `Write` Sheet & Streaming Draft State (from `05-compose`)** — Tapping `Write` above the keyboard needs a `.medium` detent sheet (short prompt field + quiet tone/length pills like `Shorter`, `Warmer`, `Direct`) and a calm diff/preview before inserting into the draft.
5. **`Later` (Snooze / Follow-up) & `Move / Categorize` Sheets** — Triggered constantly from swipes and Reader toolbar. Needs calm preset rows (`Later today`, `Tomorrow morning`, `Next week`, `Pick date…`) and category dot + folder pickers.
6. **`To sort` AI Category Review Screen (`Mailboxes → To sort`)** — Core Terno AI feature mentioned in the brief (`8` items). Needs a fast, calm list or single-tap confirm/change flow showing the email + suggested category dot (`● Bills`, `● Travel`) with `Accept` / `Change` / `Skip`.
7. **Empty States (Inbox Zero, Clear `What matters`, Zero Search Hits)** — For a calm client, empty states set the emotional tone: e.g., `What matters` empty (`"Nothing needs you right now"` + `Earlier · 6 ⌄`), `Inbox` empty (`"All caught up"`), and Search zero-state (recent searches + recent Ask questions + operator hints).
8. **Offline & Sync Error Banners (plus Auth Expired)** — Minimal top hairline or subtle glass status pill (`"Offline · showing synced mail"`, `"Can't reach Work account · Reconnect"`) that states what happened and the exact next tap, plus queued-outbox visibility when sending offline.
9. **My Account, Devices & Pro Upsell (`Settings` top card destination)** — Needs two states:
   - *Pro member*: Plan details, connected devices (`MacBook Pro · Active now`, `This iPhone`), and a one-line explanation that AI runs once and syncs across devices.
   - *Free user*: Calm, transparent Whisper-style explanation of what Pro unlocks (`What matters`, `Ask`, summaries, shared across devices) with native Apple StoreKit sheet — zero dark-pattern popups.
10. **Search Zero-State & Active Operator Token State** — What the Search tab looks like *before* typing (recent queries, recent Ask answers, tappable operator starters) and with active filter tokens (`from:Marta`, `has:attachment`).

---

## Alternative Mockups Produced

Both mockups link `../../kit.css` and `../../kit.js` with scoped `<style>` overrides and are rendered at 2× in light and dark mode:

- **What matters**: `docs/design/mobile/alt/r1/01-what-matters.html` (`-light.png`, `-dark.png`) — Adds top-left Space pill (`Everything ⌄`), top-right `[Compose]` + flush `40pt` `LA` avatar, fixes avatar alignment on single- and multi-line rows, moves Newsletters to a quiet hairline row above `Earlier · 6`, differentiates `Yesterday` / `Today` / `Waiting` scannability, renames `Inbox` tab to `Mail`, fixes dark-mode avatar contrast, and adds the iOS 26 soft bottom scroll-edge fade.
- **Reader**: `docs/design/mobile/alt/r1/04-reader.html` (`-light.png`, `-dark.png`) — Moves reply-intent pills into a single horizontal scroll rail (recovering `~86pt` so Marta's full message and `Lease_Fuencarral_12.pdf` sit cleanly above the toolbar), raises light-mode Whisper card and pill separation without adding a card border, makes message hairlines consistently full-bleed, adds overlapped avatars + disclosure chevron to `2 earlier messages`, regroups the bottom toolbar logically (`[Archive | Later]`, `[↩ Reply]`, `[Folder]`), and adds the soft scroll-edge fade.
