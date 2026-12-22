# 538 · A quieter conversation header

## Request

> i'd like to see a cleaner version of this, maybe we hide some details and only show them on hover, like email
> addresses, only shown on hover, maintaining this view clean

(A screenshot of a two-message conversation in Atelier, dark: the account's address and "2 messages · Expand all" above
the subject with an Ius Pro chip and its ×, the sender's name and address on the open message, a chevron on each message,
and the reply bar's "Reply to Mariana from luis@iuspro.com R".) "do this in a worktree, its an idea i had": built on
`t3/quiet-reader-header` to try, not landed.

## What exists

- `ThreadChips` (reader.tsx): the account (`ThreadAccount`: its diamond and its display name, else its address), the
  message count with Expand all (`MessageCount`), the category chips with their ×, the suggestions, and Hide follow-ups
  at the line's end (plan 296). Above the subject in Atelier (`chips-display`), under it elsewhere.
- `OpenHead` (message-head.tsx): an open message's avatar, name, the address beside a named sender, To/Cc (names; their
  addresses already only in the tooltip, the owner's rule), and `trailing` (the date and the `Disclosure` chevron).
  Lumen's sender card (plan 59) draws the same parts.
- The folded message row: avatar, name, snippet, date and the chevron.
- `ReplyBar`: Reply to *name*, "from *account*" when there's a choice of sender, the R key, Reply all, Forward, AI.
- The message's own actions (⋯) already appear only on the header's hover or keyboard focus (`MessageActions`).

## Design: names at rest; addresses and controls on hover

One rule, extending the owner's existing one for recipients: what the header *says* (who, when, where it's filed) stays;
addresses and controls for rarer acts appear where the pointer is, or the keyboard is.

| Part | At rest | Revealed by |
| --- | --- | --- |
| Sender's address (open message, Lumen's sender card, setup's picture of it) | hidden, its place kept (no shift); a sender without a name shows the address as the name, as before | the message header's hover, or keyboard focus in it (`REVEAL`, the ⋯'s pattern) |
| Account in the chips line | the display name if it has one; an account known only by its address (no name, or the address as its name) shows its diamond alone | the diamond's tooltip, on hover or Tab (it's a tab stop, `role="img"`, named "In *address*") |
| "N messages · Expand all" | hidden, at the chips line's end, outside the line that wraps (beside Hide follow-ups), so it never makes an empty line or moves anything | the header's hover (subject, chips line, people), or Tab reaching Expand all; ⇧E unchanged |
| A category chip's × | the chip is its dot and name | the × takes the dot's place on the chip's hover or Tab; the chip keeps its size |
| An open message's chevron | hidden, its place kept | the header's hover or keyboard focus |
| A folded message's chevron | **shown** (plan 158: without it raters couldn't tell it opens) | — |
| Reply bar's "from *account*" and R | hidden, their place kept (nothing follows them in the button) | the bar's hover or keyboard focus |
| A held send's address (Undo window) | **shown**: which account it goes from is what Undo is there to check | — |

Unchanged: subject, names, To/Cc line (already names only), dates, the summary card, suggestion chips (they ask a
question: y/n), the follow-ups toggle, the toolbar, the "N more messages" row.

Everything hidden is `opacity-0`, so it's still read by screen readers and still in the tab order. Transitions use
`duration-fast` (≤ 100 ms; none when motion is reduced or off, the tokens' own rule). Reveals by keyboard use
`focus-reveal` / `:focus-visible` (plan 54's rule: `focus-visible:` paints rings only).

### Chip

The reader's category chip passes `Chip` no `onRemove`; its `dot` is a 16 px slot (pulled in 4 px each side so the dot
and the name stay where a bare dot puts them) holding the Close Button over the dot. A deliberate deviation, recorded in
`packages/ui/BOARDUI.md`; every other chip keeps BoardUI's visible ×.

## Tests

- `message-head.test.tsx`: the address is rendered (accessible) and carries the hover-reveal classes.
- e2e `reader.spec.ts`: at rest the address, the count and the open chevron have opacity 0 and a folded chevron 1;
  hovering reveals them without moving the subject; Tab reaches Expand all and shows it; an address-only account is its
  diamond, named "In *address*", its tooltip on Tab.
- e2e `categorize.spec.ts`: the chip's × is hidden at rest, shows on the chip's hover, the chip's box unchanged, and
  removes. `smart-categorization.spec.ts` names the × it clicks (it's now before the auto mark).

## Perf

CSS only: no new state, no listeners, no renders.

## Out of scope

- The toolbar's Reply / Forward pair (the reply bar repeats it): a separate question.
- Hiding the To line when it only repeats the previous sender.
- The phone.

## Rating

Not run while this is an idea on a branch: `pnpm ui:rate` on the reader before it lands.

## Revisions after the Codex review

Codex (12 points) changed the design before it was built:

1. Folded messages keep their chevron (plan 158 restored it after raters lost the cue); only the open one's waits.
2. "Address-only" follows `account-label.ts`: the address stored as the name on a clash counts, not just an empty name.
3. The diamond's tooltip is a tab stop with its own accessible name ("In *address*", not "In *address* (*address*)").
4. The chip's × no longer grows (it would move the next chip, or wrap the line and push Atelier's subject): it takes the
   dot's place.
5. Reveals use `group-has-[:focus-visible]`, `focus-reveal` and `peer-focus-reveal`, never `focus-visible:` (source scan).
6. The count sits outside the wrapping line, beside Hide follow-ups, which keeps its column (plan 296).
7. `Disclosure`'s other caller (the "N more" row) is untouched: the reveal is passed by the open message only.
8. A held send keeps its address shown. The reply bar's From still hides: the account is above the subject and the
   composer's From row says it once open; a departure from plan 194's R hint, on the owner's request.
9. One `SenderAddress` for the open message, Lumen's card and setup's picture (they differed on a name equal to the address).
10. The inert pictures take the reader's resting look; no hover is added to them.
11. Specs that click the chip's × are updated.
12. `ui:rate` and `ui:gate` are still owed before this lands.

## What the Codex code review changed

Nine findings on 5f95514a3; fixed with a test each where one could fail:

1. Narrow, the count's kept room squeezed the chips (Spanish worst): below 560 px Expand all is its glyph alone, named.
2. A touch screen has no hover: everything revealed shows there (`pointer-coarse`, task-row's rule), and a chip shows its
   × instead of its dot, so a tap on the dot is never a hidden removal.
3. The reply bar's From and R reveal on the whole bar (Reply all and Forward too), and on Tab anywhere in it.
4. The address-only diamond takes the text line's 16 px, so it centres with the line as the name did.
5. A long address wraps inside the tooltip.
6. e2e: the address is asserted in the header's accessible name, not just its text.
7. (not taken) running the no-shift check in Atelier too: the reveal is the same CSS in every arrangement, and the count
   sits outside the wrapping line by construction.
8. e2e: Shift+Tab from the auto mark puts the × in the dot's place.
9. e2e (compose): a held send's address shows unhovered.
