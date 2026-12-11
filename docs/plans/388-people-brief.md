# Plan 388: People, the Brief

- **Status:** plan.
- **Builds on:** plan 281 (People), plan 287 (its filter), plan 354 (Open's order), plan 355 (the reader's item rows: the round tick, ⋯ on hover), plan 210 (the reader's items), plan 251 (morph), plan 113 (no new tips here).

## The request

The owner, on People (screenshot of today's list and Priya's page): "i think we cando a cleaner view of this people view … both in the list and on the details of the contact, i think it can be way cleaner, work on 5 new proposals for a cleanr Apple-level deetailed design". Of the eight proposals (five by Claude, three by Gemini Neon), the owner chose **5 · Brief**:

> i want to do n5 Brief, with the avatars, but using our current avatar colors, which i think are different from those more accentuated colors.
>
> some notes tehre, for the pending tasks there we will use the same ui as we have todos on the emails which is this one [the reader's item card: round tick, "Due Jan 12, 2027 · Renew …", ⋯], so we keep and are consistent.
>
> now some changs, on teh current ui, we will show the 'done' button on hover as well to the left of the 3 dots menu, and we keep using the checkbox at the beggingin, they will have 2 ways of marking it as done, lets not use the full rounded buttons and use the current theme buttons, like the done that would be show, lets make sure that component is resusable and follows good patterns like composable patterns in props.
>
> for the conversations view, we will use the one from version 3 one stream that has more spacing.

Asked two questions, the owner answered:

- **A row's second line in the list:** "do the Kind + AI Task, but remove the name with a regex (or try to if it exists so the name is not repeated)".
- **Where the page's tasks sit:** "Rows on the page" (the reader's row, without the card's tinted surface).

The Brief mockup: `/private/tmp/…/scratchpad/mock/p5-light.png` (built by `mock/build.mjs`).

## What exists

- **The list** (`components/people/people-list.tsx`): a header (title, filter button), a subtitle line of jumps ("6 with something open · 2 more you write to"), the search, then one virtualized list of headings and rows. A heading (`Heading`) has its title, a count `Badge` and its order (Open's a menu, `OpenOrderMenu`, plan 354; Everyone's plain text). A row (`PersonRow`): `SenderAvatar`, name, the age (or "Last email …") at the end, and under it the first open item as a glyph (`itemGlyph`, tinted by `itemTone`), "Label · text" (`itemParts`) and a `+N` badge; Everyone's, the address.
- **The person page** (`components/people/person-page.tsx`): a header band (avatar, name, "address · Last email …", New message, Copy address), "Open between you" with a count badge, its items (`PersonItemLine`: glyph, text, "Label · subject · when", Done and Later buttons on hover, the line a button that opens its conversation), a "Later" group for what's put off, then "Conversations" (rows of subject, date, snippet, hairline between, unread dot in the gutter) and "All conversations with …".
- **The reader's item card** (`components/thread-items.tsx`, plan 355): rows on the AI card's surface. Each row (`ItemRow`, `WaitingRow`) is a `RowFrame` (an `li` that folds away), a `RowTick` (BoardUI's round `Checkbox`: Done, kept struck, unticks through the Done's Undo), the words, and `RowControls` (⋯ on hover: `ItemActionItems`' Later ▸, Hand to…, Remove; its Later picker; `b` opens it). All of it is private to that file, wired to the reader's state (`useReaderChoice`, `useDoneHere`, the feed's keys).
- **Acts:** the page acts through `actOnPersonItem(item, action, at, via)` (`lib/people.ts`: holds the list, takes the item off at once, keeps the keyboard, one snack, exact Undo); the reader through `actOnReaderItem` / `actOnTodayRow`. Later's moments: `personLaterPresets` and `pickPersonLater` (What matters' picker).
- **Avatars:** `SenderAvatar` with `person` draws the app's own tints (the "current avatar colors" the owner means): nothing changes there.

## Design

### 1. A reusable task row (`components/task-row.tsx`)

The reader's row, lifted out as compound parts that share one context, so the reader's card and the person page draw the same thing and each place brings only its own acts:

```tsx
<TaskRow state="live" fold={ms} done={() => act("done")} untick={undo} label={text} {...liProps}>
  <TaskTick />
  <TaskBody>
    <TaskText>…words…</TaskText>          {/* or any child: the page's opening button */}
    <TaskControls picking={picking}>        {/* shown on hover, focus, an open menu, touch; room kept at rest */}
      <TaskDone />                          {/* NEW: the theme's ghost Button, "✓ Done", left of ⋯ */}
      <TaskMenu acts={…} span={…} testPrefix="…" open={…} onOpenChange={…} />
    </TaskControls>
  </TaskBody>
</TaskRow>
```

- `TaskRow` is the `li` frame (`RowFrame` today: fold, `group/item`, inert while leaving) and the context: `label` (the item's words, for the controls' names), `done()` and `untick()`, and the tick's asked state (`ticked`, `tick()`), so the tick and the Done button are one act with one optimistic tick: pressing Done ticks the round box at once, as clicking the box does.
- `TaskTick`: today's `RowTick` (BoardUI `Checkbox target="round"`), reading the context.
- `TaskDone`: BoardUI's `Button` (`variant="ghost" size="sm"`, the theme's own shape, never a pill), `Check` icon and "Done", muted till hovered (the reader's ⋯ ink), named "Done: {text}" for screen readers, its key hint in a tooltip where the place has one (`shortcut` prop). Only while the row is live and open.
- `TaskMenu`: the ⋯ trigger, its `DropdownMenu` of `ItemActionItems` (without Done) and the Later picker (`WhenForm` in a `Popover`) anchored to ⋯. Controlled or not (`open`/`onOpenChange`): the reader keeps its `b` key and its menu-open flag by controlling it; the page leaves it alone. `finalFocus` passes through (Hand to…'s composer keeps the focus).
- `TaskControls`: today's `ROW_CONTROLS` classes (opacity 0 at rest on a wide row, shown on hover, focus within, an open menu or picker, always on touch).
- Styles (`ROW`, `ROW_BODY`, `ROW_TEXT`, the fold) move with the parts; `thread-items.tsx` keeps only the reader's wiring (which item, its acts, the keys, the card's fold).

The reader's card gains the Done button (the owner: "on the current ui"), on hover beside ⋯, in every design. Nothing else on the card changes.

### 2. The person page

Top to bottom, in the reading column:

1. **Header:** `SenderAvatar` (48 px), name (pane title), "address · Last email {when}" (one date, as everywhere); New message (outline `sm`) and Copy address as an icon button (ghost `icon-sm`, tooltip "Copy address"): quieter than today's labelled ghost button.
2. **The brief:** one paragraph in the large text size, made only from what the page already has (no AI request): a sentence per kind of open item, then how long the oldest has waited, quieter. Examples: "Priya asked you 2 things in Homepage concepts, round two. Open since yesterday." / "You promised Daniel 1 thing. Leo owes you a reply." Rules:
   - one in the singular is "something" ("You promised Daniel something"), never "1 thing";
   - kinds in the page's order: asked (a person's request), waiting on your reply, your promise, a reply they owe you, other dated items ("sent you 1 thing to do");
   - "in {subject}" only when every item of that sentence is in one conversation;
   - the first name (`firstName`), the address's local part when there's no name;
   - the tail from the oldest item now open (`personItemSince`): `people.ageSaid` / `people.ageSaidToday` ("Open for 3 days", "Open since today");
   - only what's open now (put-off items are under Later and say nothing here); with nothing open the brief is "Nothing open between you." (today's line) and no rows.
3. **The tasks:** rows on the page (no card surface), each a `TaskRow`: the tick; the words, "{Label} · {task}" with the name taken out (§4), as one button that opens its conversation (`person-item-open`, `data-place`, the page's place kept, as today); at the end, quiet, the when (`itemWhen`, Missed's ink when late); then on hover `TaskDone` and `TaskMenu` (Later ▸ with `personLaterPresets` and Pick a date… (`pickPersonLater`), Remove; no Hand to…). The tick and Done call `actOnPersonItem(item, "done", …, via)`; the morph and the keyboard's next place are today's.
   - one put off: under the "Later" heading as today, quieter words, its when "Back {when}".
   - the step of 30 and "Show 30 more" stay.
4. **Conversations** (proposal 3's rows): the heading in the section label's type (as "Later"), rows with more room (16 px above and below), the subject in medium weight with the date at the line's end, the snippet under it, a hairline between rows (inset to the text), the unread dot hanging in the gutter, hover's row tint; "{Name} wrote last ·" kept; "All conversations with {name}" after them.

No count badges on the page (the brief says how many).

### 3. The list

- **Header:** title and filter button, then the search. The subtitle line of jumps goes (the headings say the same).
- **Headings:** plain section labels, no count badge, no order text: "Open" and "Everyone you write to". Open's order (plan 354) moves into the filter's menu as its first group, "Sort Open" with the two choices (same store, same key, same e2e). Everyone's order said in its title.
- **A row:** `SenderAvatar` as today, the name, the age (or "Last email …") at the end; under it, for an Open person, one clause: "{Label} · {task without the name}", then "and N more" in the same muted words, a word space after the task (no comma: a cut task ends in its ellipsis, a question in its mark) when more is open now (no glyph, no `+N` badge); Everyone's, the address. A search hit found by its address shows the address, marked, as today; a hit with something open but not drawn says "N open" in words.
- Rows keep their height (62 px estimate), selection, keys, morph names, the render probe.

### 4. The name out of the task

`withoutName(text, person)` (`lib/people-text.ts`, pure): the AI writes "Answer Priya about trying C with A’s colors." under Priya's name; the row says "Answer them about trying C with A’s colors." Per locale, from the catalog:

- the full name, then the first name, matched as whole words, case-insensitive, Unicode letters (`\p{L}`), possessives included (English "Priya’s"/"Priya's" → "their");
- English replaces it with "them" / "their" (the owner asked for the name gone; a pronoun keeps "Call them to go over the details" a sentence, where dropping it would leave "Call to go over…"); Spanish has no safe pronoun (gender, clitics), so it drops the name with a preceding preposition from a short list ("a", "con", "para", "de") and tidies the spaces. Whether a language replaces or drops, and its prepositions, is grammar: a table in code keyed by locale (`NAME_RULES`, every locale must say); the words shown are the catalog's (`people.nameObject`, `people.namePossessive`), which can't be empty;
- nothing found, the text as it was; a name of one letter or none, untouched; the result never empty (else the text as it was).

Used by the list's clause and the page's rows; the brief names the person itself. The reader's card and What matters keep the AI's words.

### 5. Copy (en / es)

| key | en | es |
| --- | --- | --- |
| `people.section.everyoneYouWrite` | Everyone you write to | Todos a quienes escribes |
| `people.andMore` | `{one: "and # more", other: "and # more"}` | `{one: "y # más", other: "y # más"}` |
| `people.brief.asked` | `{one: "{name} asked you something", other: "{name} asked you # things"}` | `{one: "{name} te pidió algo", other: "{name} te pidió # cosas"}` |
| `people.brief.waiting` | `{one: "{name} is waiting on your reply", other: "{name} is waiting on # replies"}` | `{one: "{name} espera tu respuesta", other: "{name} espera # respuestas"}` |
| `people.brief.promise` | `{one: "You promised {name} something", other: "You promised {name} # things"}` | `{one: "Le prometiste algo a {name}", other: "Le prometiste a {name} # cosas"}` |
| `people.brief.awaiting` | `{one: "{name} owes you a reply", other: "{name} owes you # replies"}` | `{one: "{name} te debe una respuesta", other: "{name} te debe # respuestas"}` |
| `people.brief.todo` | `{one: "{name} sent you something to do", other: "{name} sent you # things to do"}` | `{one: "{name} te envió algo por hacer", other: "{name} te envió # cosas por hacer"}` |
| `people.brief.in` | {sentence} in {subject} | {sentence} en {subject} |
| `people.sort` | Sort Open | Ordenar Pendiente |
| `people.nameObject` | them | esa persona (unused: Spanish drops the name) |
| `people.namePossessive` | their | su (unused: Spanish drops the name) |
| `people.menu.remove` | Remove | Quitar |
| `people.menu.removeNote` | Takes it off People and “What matters”. The mail stays. | Lo quita de Personas y de «Lo importante». El correo se queda. |
| `people.menu.laterNote` | Moves it under Later until then. | Lo pasa a Más tarde hasta entonces. |
| `dated.doneItem` (exists) | Done: {text} | — |

Keys that go: `people.openLine`, `people.everyoneLine` (the jumps), `people.more` and `people.moreSaid` (the +N badge), `people.openOrder.button` (the heading's menu button), `people.everyoneOrder` and `people.section.everyone` (the old headings).

## Tests

- **Unit:** `withoutName` (full, first, possessive, case, accents, no match, one-letter name, never empty, Spanish preposition); the brief (`personBrief(page, now)`: each kind, one subject vs two, first name vs address, put-off excluded, nothing open, the tail's age); the list clause ("and N more" counts only what's open now).
- **Component** (Vitest + Testing Library, `task-row.test.tsx`): the tick and Done are one act (Done ticks the box at once; a failed act unticks it; a struck row has no Done or ⋯; Space on the tick); `TaskMenu` controlled and not.
- **e2e:** `people-view.spec.ts` updated in its existing scenario: no `+N` badge and no subtitle line; a row's clause has no name; the page's brief; Done on hover takes the item off (and Undo brings it back); the tick still does; Sort Open in the filter's menu switches the order and survives a reload (replacing the heading menu's steps). The reader's card (`thread-items` spec): Done on hover ticks and strikes the row as the tick does. Axe in light and dark on the page and the menu.
- **Visual:** screenshots of the list and Priya's page in Atelier, Lumen, Graphite, light and dark; the reader's card on hover.
- **UI rating (plan 158):** `pnpm ui:rate --screens people --ai stub`, then `pnpm ui:gate`.

## Performance

Nothing new is read: the brief and the clauses come from the page and list the renderer already holds. `withoutName` runs per drawn row (virtualized) and per page item: two regex passes over a short string, its patterns compiled once per person (memoized by name). The row's render count stays asserted (`PeopleRow` probe). The reader's card gains one button per row, rendered only while the row is live.

## Out of scope

- A short topic from the AI (the owner chose the regex).
- Folding conversations that share a subject (they are different conversations; each opens its own).
- What matters' rows and the person card (chip menu) keep their look.
- Merging the asks into their conversations (proposal 3's stream): only its spacing is taken.

## Revisions after the Codex review

Codex's critique (12 points) against the code, and what each changed:

1. **One act, its modality, one guard.** `TaskTick` tells a pointer from the keyboard (Space is the keyboard's, so the page's 350 ms pointer shield only follows a click); `TaskDone` reads the click's `detail` the same way. The row's optimistic `asked` state is the one in-flight guard for the tick and Done. `D` goes through `actOnPersonItem` as before, which takes the item off the page at once. `PersonItemLine` keeps its `actable` check: an item with no task has a blank tick space and no controls.
2. **Focus after removal and Undo.** Remove from the ⋯ menu (drawn in a portal) counts as focus in the row. The next focus is the next *drawn* row (its DOM neighbour), never an item past the 30 shown. Undo's `run()` sits in `try/finally`, so a failed Undo gives back its `settling` count (else every later sync would wait forever). e2e: Remove by the keyboard lands on the next item.
3. **`b` on the page** opens the item's ⋯, as `b` does on the reader's card (one rule in both places): Later is its first item, Enter opens its presets. `personKeyAct` returns false when the item has no ⋯, leaving `b` to What matters. The page passes its own presets (`personLaterPresets`) and picker (`pickPersonLater`); the reader keeps its anchored picker.
4. **The reader's waiting row** gets `useFocusStaysInRow` too: struck with the focus on its Done, the focus goes to its tick (unit test, fails without the fix). Both reader suites list the new button (`thread-dated-done-button`).
5. **Copy from the caller:** `ItemActionItems` takes optional `words`; People says "Remove", "Takes it off People and “What matters”. The mail stays." and "Moves it under Later until then." The reader keeps What matters' words, its `LINE_PORTALS`, its menu-open flag and Hand to…'s `finalFocus`.
6. **Sort in the filter menu** keeps `setPeopleOrder` as the only write; the menu now sets the app's `menuOpen` while open (mail keys wait) and clears it on unmount. The order is not a filter: it doesn't light the button or add a chip. e2e: the radio's state, persistence after a reload, Escape back to the button, and ⌘⌫ with a conversation open trashing nothing.
7. **The subtitle** stays while searching (the polite count and the capped hint); the first-run sample and the rating capture no longer use the jumps or the badge (`person-row-more` finds a person with more than one item).
8. **Edge states kept:** the put-off fallback with its "Back …" date, the cleared row's "Nothing open", an address hit's "N open". "and N more" never shrinks. Losing the Everyone jump is accepted: Everyone is one scroll or one search away, and the owner asked for a quieter header.
9. **The name only out of AI task words** (`itemParts` says which: `task`), never a subject. A name leading the words is their subject and stays ("Priya will send…" is never "Them will send…"). Tests: accents, apostrophes, regex characters in a name, names that are addresses.
10. **The brief and the rows share their rules:** `itemParts` takes its label from `briefKind`, so the two can't drift; the brief counts the page's own open partition with one `now`, groups by thread id (not subject), and falls back to the address's local part.
11. **Layout:** the page's lists are `@container/items` (the row's wide and narrow forms), with the lists' 2 px gap between lit rows; Copy is BoardUI's `IconButton`; hidden controls show on focus within; the page's motion is its existing morph.
12. **A render-count gate:** `people-view.spec.ts` asserts that choosing another person redraws at most four `PeopleRow`s (theirs and the one left, plus their page's last-email date), never the list. The regex cache is bounded (500 names).

## What the Codex code review changed

Seven findings, all fixed:

1. **The People ⋯ menu let the mail's keys through** (⌘Z ran the last Undo behind it). The menu now holds the app's keys itself (`TaskMenu` sets `menuOpen` while open and clears it on close or unmount), so every place gets it; the reader keeps only its `b` cleanup. Unit test in `task-row.test.tsx`.
2. **Focus after an item went could leave the list** when the next item sat under Later (a sibling lookup stopped at its list). The next is now the next drawn item across the page's groups. Unit test in `state/people.test.ts` (fails without the fix).
3. **Shift+Tab skipped Done and ⋯** (hidden with `display: none`). They're now faded, never out of the tab order, laid over the date's slot (`TaskControls rest="over"`, `TASK_SLOT`); the date fades for them. e2e: Shift+Tab from the first conversation reaches the last item's ⋯, then Done, shown.
4. **The date left the accessibility tree on focus**: with the fade it stays (opacity, not `hidden`).
5. **The AI demo's People step** (`apps/desktop/scripts/demo-ai-prepare.mjs`) waited on the removed count line, clicked the removed Later trigger and looked for the badge: it now settles on the rows, opens ⋯ → Later, and reads `person-row-more`. (Checked for syntax; not run, as it prepares a whole demo profile.)
6. **Name removal** missed "García, Ana" (first name after the comma, `firstName`'s rule; the name turned "Ana García" too) and rewrote addresses ("ana@example.com" → "them@…"): a name inside an address or another hyphenated name is never touched. Unit tests.
7. **The render-count gate passed with no probe**: it now requires a count above zero and settles on the probe's count holding, not fixed waits.

Seen while testing, not from this change: `today.spec.ts`'s "Coming up's pill…" scenario fails on main as well (a What matters ink comparison), and `hand-to.spec.ts`'s palette scenario flakes under load on main's code and this branch alike.
