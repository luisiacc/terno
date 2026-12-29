# 583. A Done finds its item on another email of the conversation, by the email's own words

## The request (owner, 2026-12-29)

> investigatesync issues on my devices, i dismissed and mmark as done soem stuff in the what matters in my phone but on
> the desktop app here they werent dismissed i hadto do it again

> yes go ahead, write the plan and fix it
>
> also find a way to do this in a way that cannot fail, like a mda hash of each message text + sender + recpieient or
> whatever, so it never misses and there is no opportunity to do it wrong

## What happened

- The phone's Done reached the Mac in time (two seconds after it woke) and matched nothing. A service had sent the same
  alert several times in one conversation; the phone had the item on one of those emails, the Mac on another, and an act
  lands only on an item of its own message (`sync/kinds/acts.ts`, `apply`). It waited, silently.
- **The message's identity isn't the fault.** It's exact already: Gmail's or Outlook's id, or a unique Message-ID. The
  *item* differs: each device's own AI reading makes it, and is shown that device's open items at that moment, so a
  repeated alert is a new item on one device and "already listed" on the other.

## The owner's hash, and where it holds

A hash of the email can't name an item two devices read apart. But every dated item keeps the exact words of the email it
was read from (its `quote`), and both devices hold both emails. So the question "is this the same thing?" has an exact
answer in the mail: **does the email the act was made on say, word for word, what this item was read from?**

Measured on the owner's mailbox (a copy, counts only): in all 7 pairs where an act and the Mac's item sat on two emails of
one conversation with the same kind and day, the quote was there verbatim and no rule below refused it.

## Design

**When an act finds no item on its own email**, it lands on an item of another email of the conversation only if:

1. the act closes (Done, Remove, Hand to…) a dated item, and its device read one item of that kind and day on its email
   (`oneKind`, which acts already carry);
2. its email here has no item of that source, kind and day (absent, not ambiguous);
3. the candidate is **open**, of the same kind and day as first read, from the same sender, and its email came before
   the act was made, by the server's clock: a later alert always shows;
4. the act's email says the candidate's quote verbatim (`norm`), in its own text, quoted history left out;
5. **no word tells them apart**: a word of either item that its own email says and the other email doesn't ("water", an
   invoice's number) refuses it; so does, where both emails say everything, one of the act's words from outside the quote
   beside one only the candidate has (a digest of two bills, one read on each device); and so do reference numbers each
   email has and the other lacks. Amounts aren't references: the owner's alert carries a running balance;
6. it's the only such candidate, and a row by itself (nothing merged with it).

Anything else waits, as now. No similarity score decides anything.

**Remembered.** The landing is kept as a local note (`act.landed`, never pushed): the act's key, the item, the moment. The
act is then on that item *as well as* on its own email's, should that one be read later: a repeat the reader lists again
once the first is closed arrives finished. The fold, the linked rows' guard and the past upload all ask the same notes, so
the newest still wins, the closing never goes up as this device's own, and the act's Undo goes back to every row it closed.
An open state (Undo, Later, Change…) reaches another email's item only through that note.

**Looked for again.** An act whose email is here but whose item isn't is remembered (in memory, 200 at most; the engine's
start sweep fills it again). It looks again when any email of its conversation is read, with items or none, and when a row there
is reopened.

**Seen when it fails.** One log line, its source, kind and state, never mail content.

It needs no new field, so acts from the current phone app land too: the Mac's update fixes phone → Mac; the phone's, Mac → phone.

## Tests

`sync/kinds/acts.test.ts`, SQLite and IndexedDB: the owner's case both ways; an item read after the act; the Undo; a newer
decision here, across a restart; never up again under this device's key; and each refusal (water and electricity, a quote only in
quoted history, a later alert, two candidates, another day, another sender, an item of its own there).

## Perf

Only for an act that found nothing on its own email: the conversation's open items and two bodies. No work otherwise, no
new request, no migration.

## Out of scope

- Items already read differently aren't rewritten. A pair whose *kind* differs waits (1 of 9 measured).
- An exact key ignores the day (Codex's 3): one email's two like-worded events, read partly on one device. It predates this.

## Revisions after the Codex review

The first draft also gave every device one shared AI answer per email, keyed by the mail alone, and matched by similar words.

- **Dropped: one answer per email** (Codex 1, 5–9). A reading also settles and moves the device's open items. "Payment
  received", first read on a device without the bill, would leave the bill open on the one that has it. The key keeps the
  whole request.
- **Dropped: similar words** (2). "Pay the water bill" and "Pay the electricity bill" are 0.75 alike. Rules 4 and 5 replace it.
- **Dropped: `seen` and `alone`** (4): neither proves anything the mail's words don't.
- **Taken:** absent isn't ambiguous (3); one resolver for every ordering check (10); Undo only through a kept binding, and no
  merged rows (11); wake by conversation, bounded (12).

## Revisions after the Codex code review

Eleven findings on the first build; tests by number in `acts.test.ts`.

- **1** The fold compares an item's source as well as its id. **2** Reference numbers and short codes. **3** The server's clock.
- **4** A remembered landing on a row merged since waits. **5** A reopened row lets a newer waiting Done look again.
- **6** An act is on both its own email's item and the one it went to. **7** An Undo that overtakes a delayed Done is looked at again.
- **8** An email read with no items wakes its acts too. **9** A landing is followed though the act's own email is gone; one whose item is
  gone counts for nothing. **10** Remembered by message, so a merged conversation keeps them. **11** Bounded, only acts that could
  land, sender and date before any body, stopping at the second candidate.

Its second look, on the fixes:

- **Taken:** once an act went to another email, its own email's item is it only by key, or alike in kind and day; waiting is kept by
  act, not by email; currencies written before an amount; codes in parts ("INV-2026-01"); a Later never lands on a merged row;
  an Undo or a newer Remove that looked too early looks again once the page is written; sender and date before any body.
- **Left, as very rare:** a device whose clock is wrong before its first ever pull; an act's own email read while syncing
  was switched off, after the act had landed on another (that repeat stays open).
