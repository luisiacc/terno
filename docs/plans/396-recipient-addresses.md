# 396 · Recipients' addresses in the reader

## Request (verbatim)

> its annoying i can't see their address in here, we need to show it somehow or maybe on hover, also show it at the top of the 3 dots menu, show me screenshots with the ui after changes

(Screenshots: an open message header reading "To: Roger Bogantes Zamora" with no address, and its ⋯ menu.)

## What exists

- `Recipients` (`components/message-head.tsx`) draws "To: … · Cc: …" from names only (the address when there's no name).
  It is used by `OpenHead` (each open message, a held send, the Pro examples) and Lumen's sender card.
- The sender's address already sits beside their name, muted.
- The person chip's menu (plan 180/281) opens with who it's about: avatar, name, address (`person-menu-who`).
  A message's ⋯ (plan 194) offers the same person's items (`PersonItems`) but not that head.

## Design

- **One named recipient** (To, Cc and Bcc together): their address beside the name on the To line, as the sender's
  is (`recipient-address`). The common one-to-one case needs no hover.
- **Several, by name**: the line is unchanged; hovering it (the words, not the empty end of the line: `w-fit`) shows
  a BoardUI tooltip with everyone, one person a line, To and Cc in their own column (`recipients-addresses`). This also
  shows those the truncated line cuts off. No address on the line when none has a name (nothing hidden).
- **⋯ menu**: the chip menu's head, extracted as `PersonWho`, at the top of a message's ⋯ for the person
  `messagePerson` picks (the menu's own "New message to Roger…" person), then a separator. The menu grows for a long
  address (`w-auto min-w-60 max-w-80`), as the chip menu does. The right-click menu is unchanged (it is about what
  was clicked).
- No new strings; no data or backend change.

## Tests

- `message-head.test.tsx`: a sole named recipient has the address; an address alone, or several people, don't.
- `sender-header.spec.ts`: the card's To line carries the address (received and sent); a message's ⋯ opens with
  Yuki's name and address.

## Perf

One Base UI tooltip root per open message header with several named recipients; nothing on the list's hot path.

## Out of scope

Per-name hover targets, click-to-copy on the line (the ⋯ has Copy address).

## Revisions after the Codex code review

Seven findings; four fixed, the rest recorded.

1. **Fixed** · A click inside the addresses' tooltip folded the message: the portaled popup is the header button's
   child in React, so the click bubbled to the toggle. The popup stops it (`sender-header.spec.ts` clicks it and
   checks the message stays open; it fails without the fix).
2. **Fixed** · Every open header worked out the ⋯'s person up front (Expand all: once per message). The menu is
   controlled now and asks only while open.
3. **Fixed** · The ⋯ menu had no name saying whom the address belongs to: it is labelled with the person's full name
   and address, as the chip's menu is (e2e checks `aria-label`).
4. **Fixed** · A long name could push the sole address off the line: name and address are cut separately, the address
   keeping up to 60 %. A long tooltip list scrolls within the window's height, and a list of addresses with no names
   (cut by the line) gets the tooltip too.
5. **Known limit** · The tooltip is hover-only: Tab and touch don't open it (its trigger sits inside the header's
   button, which can't hold another control). The ⋯ (keyboard reachable) shows the person's address and copies it.
6. **Known limit** · Copying the sole-recipient line as text runs name and address together (the gap is layout, not a
   space). Copy address in the ⋯ is the way to take it.

## Owner change after landing

> in n1, lets only show the email when they hover, not always

The To line says names only, one recipient too. Hovering it shows everyone's name and address (one person by name
included); only a line that is a single bare address has no tooltip. Review finding 4's sole-address layout and the
copy limit (6) are gone with it.
