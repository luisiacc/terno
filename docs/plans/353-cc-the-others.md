# Plan 353: Cc the others from a reply

## Request (verbatim)

> when in a thread, tehre are multiple people, and i clicked 'reply' , only replying to one, we need a short indication here like a button [screenshot] in the same line as the 'show quoted text' , but at the far end, offering to cc the rest of the people(lets have a better wording), and when clicking it adds the ccs for all other people in the draft.

## What exists

- `autoRecipients` / `reachesSeveral` (`apps/web/src/lib/compose-fields.ts`, plans 27, 29, 34, 173): who Reply and Reply all reach, from the message a reply answers.
- Converting a draft between modes keeps what was written and typed (`convertFields`), reached through `composeLanding(mode, threadId)`: `a` on an open reply, the palette's Reply all. It says "Converted to reply all" with Undo when the draft held words (`compose.ts`).
- The inline composer's `Quote` row: "Show quoted text" (or "Quoted text removed · Add it back") under the signature, left-aligned at the body's margin.

## Design

- **Where:** the `Quote` row of the inline composer takes an `aside`, laid out at the row's far end on the same line (the toggle on the left, the aside on the right). With no quote at all, the row holds the aside alone, right-aligned. The reader's inline composer and the pinned card (the owner, after the first pass); not the floating composer, which is for new messages.
- **When:** the draft is a Reply (`mode === "reply"`), not sending, and Reply all on the message it answers (`inReplyToMessageId`, else the conversation) would add someone who isn't on the draft yet, in To, Cc or Bcc. Pure helper `replyAllAdds(d, detail, identities)` in `compose-fields.ts`, memoized on the recipients, the source and the conversation. A person typed into Cc by hand takes them off the list; everyone typed in hides the button.
- **Words** (the owner asked for better than "cc the rest"): it names who it adds, by first name, as the reply bar's "Reply to Ana" does.
  - one or two: "Add {names} to Cc" with the locale's list ("Ana and Ben"; es "Ana e Inés"); more: "Add Ana and 2 others to Cc".
  - es: "Añadir a {names} en Cc", "Añadir a Ana y 2 más en Cc".
  - Two people sharing a first name are named in full ("Ana Ruiz and Ana Gómez"); someone with no name, by address.
  - A tooltip lists everyone by full name when some are folded into "others". The accessible name is the visible label.
- **Click** (revised after the Codex reviews, below): `ccOthers(key, people)` in `compose.ts` appends the people to Cc as Terno's own (`auto.cc`, so a later a / f recomputes them as Reply all's). Nothing else changes: the mode, To, the quote, the text and where the draft lives stay. Focus goes back to the body (`focusDraft`), and "Added to Cc" comes with an Undo that takes out the people added that are still Terno's (anyone typed back in by hand, or anything else typed in Cc, stays). The button goes once nobody is left to add.
- **Look:** `Button variant="link-secondary"`, the same size and ink as the quote toggle (`size="xs"`, `text-foreground-soft`, no underline), BoardUI's Link Button; no new icon. Its right edge sits on the fields' and the foot's line (see revision 7).

## Tests

- Unit (`reply-all.test.ts`): `replyAllAdds` — nobody when Reply reaches everyone; the others when someone is in To/Cc; minus anyone already on the draft in any field; answers the draft's source message, not the newest; never Reply's own To; nothing when the source is gone; identities and Reply-To cases (revision 3); nothing for a Reply all or a forward.
- e2e (`compose.spec.ts`, a scenario on the shared page): on a conversation with others, `r` shows "Add … to Cc" on the quote row; the offer is on the quote toggle's line; with the quote removed, a click fills Cc and leaves the mode, the text (focused) and the removed quote as they were; the button goes; Undo empties Cc and brings the offer back.
- Screenshots of the row in light and dark, at 900 px, and its tooltip; axe on the composer in both modes.

## Perf

Recipient parsing on the draft's own fields, memoized on the recipients, the source message, the conversation and the accounts: typing in the body recomputes nothing. Showing the offer makes no request; the click is one local draft edit, saved as typing is.

## Out of scope

- The floating composer.
- Choosing some of the others: the button adds everyone; the chips can be removed one by one.

## Revisions after the Codex review (plan)

1. A conversion (`composeLanding("replyAll")`) would put a person taken out of To back in To, and bring back a removed quote. The click now adds to Cc only (`ccOthers`), and the offer lists only Reply all's Cc, never Reply's own To.
2. A reply whose stored source message is gone offers nothing (the conversion would refuse it); only a reply with no source falls back to the conversation's.
3. My identities come from the whole conversation (an alias seen only in a later message of mine), the people from the source message. Unit tests for that, a second account, Reply-To (two outside addresses, only me) and my own message.
4. Only the reader's inline composer, never while sending, in recovery (Review drafts) or pinned; `ccOthers` checks sending and recovery again when it runs.
5. Labels: the locale's list for two, full names when first names collide, a tooltip with everyone when some are folded into "others".
6. Narrow widths: the row wraps, the offer staying at the far end and truncating rather than pushing out of the composer (screenshot at 900 px).
7. Its right edge sits on the fields' and the foot's line ("from …", "Save and close", measured: 20 px in from the card), not the body's 14 px padding.

## Revisions after the Codex code review

1. Left as a Reply, a later `r` kept the added people (its same-mode shortcut). The click now makes the draft a Reply all (`showSourceContext` kept), so `r` converts back and drops them; Undo returns it to Reply.
2. Undo removed by address alone, so a person removed and typed back in by hand went again. It now takes out only addresses still in `auto.cc`.
3. With 999 people in Cc the click wrote more than `MAX_RECIPIENTS` and the draft could no longer save. It refuses and says "Cc can hold up to 1,000 people. Remove some first."
4. Undo during a send or an edit hold did nothing and was used up. It now throws `compose.cantChangeNow`, which keeps it ready.
5. The label and tooltip are memoized on the people, with first-name collisions found in one pass, not worked out again on every keystroke.
6. The e2e checks the offer's right edge against "Save and close", not only its line.

Not changed: Save and close right after the click, with nothing written, discards the draft, as it does after `a`: an unwritten reply whose recipients are all Terno's is still an empty reply.

Tests: `cc-others.test.ts` (each of 1–4 fails without its fix), `reply-all.test.ts` (`replyAllAdds`), and the `compose.spec.ts` scenario. Screenshots: light, dark, 900 px, tooltip; axe clean in both modes.

## The pinned card (the owner: "should show on the pinned draft card too")

- The card's `Quote` takes the same aside. The conversation is the one it was pinned from (`usePinned().threadId`); the reader's composer passes the reader's. The click needs nothing new: `ccOthers` edits the draft directly, and the card honours `draftFocus` for focus.
- The card can outlive its conversation in the reader's cache (it stays while others are read): it asks `loadThread` for it, which answers from the cache with no request when it's there and current, and fetches it once otherwise (a stale copy too). The reader's composer only reads the cache: Review drafts, which renders the slot, fetches nothing for a control it hides.
- Its right edge sits on "Bcc" (20 px in from the card, as inline); screenshots in light and dark, axe clean.

### Codex code review (round 2)

1. A draft whose own `threadId` is null can still show on a conversation: the hook takes the conversation from where it's shown, not from the draft.
2. **The mode no longer changes.** Reply → Reply all counts as another source message in the draft store (`editDraftFields`' `sourceChanged`, and the conversion's copy of it), which resets where a draft lives: a pinned reply over another conversation lost its expired placement, so it could come back without its source checked. Changing that shared rule would move r / a / f, so the click leaves the mode as it is (round 1's item 1 reversed: `r` on a reply resumes it, Cc and all, as it does with Cc typed by hand). Test: an expired placement survives the click (fails with the mode change).
3. A stale cached conversation is refetched (the card asks every time; the cache answers when current).
4. The reader's composer reads the cache only (above).
Not changed: a failed fetch while pinned isn't retried on reconnect (no button until the next change to the draft or the conversation), and there's no e2e for an evicted conversation (it takes filling the cache past its bound).
