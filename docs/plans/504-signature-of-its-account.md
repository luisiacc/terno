# Plan 504: a signature stays with the account it was used from

## The request (owner, 2026-12-20, verbatim)

> when doign a signature, it remembers it the next time i make a draft, and that's cool as long as the account i'm
> writing from, is the account that i used the signature, in this case the signature was added on an email from
> 'luis@iuspro.com' , but now im writing as lccpacc@gmail.com, so the signature should not have been automatically added,
> unless i've actually used it with that account, which i didn't.
>
> in here, it should have beenblank signature, and if i selected luis@iuspro.com it should then have shown the signature

## What exists

Plan 351 §2.2: the first signature made becomes both defaults (new messages, replies) of every account that has neither
(`SignatureBook.save`). "Create a signature…" in a draft only opens Settings, so the account it was made from is lost.
A signature picked in a draft is that message's alone. An import from Gmail already fills its own address's empty slots
(`forAccount`, `forAlias`). A draft with no choice of its own follows its From's default, live (`resolveSignature`).

## Design

One rule: **an address starts using a signature by using it.**

- **Made from a draft** ("Create a signature…"): it becomes the defaults of that draft's From (the account, or its alias),
  where empty, through the import's own `forAccount`/`forAlias`. The draft shows it at once; other accounts stay blank.
- **Picked in a draft** whose From has neither default: it becomes both of that address's (`signatures.use`, new). An
  address with either default set keeps its choices: the pick is that message's alone, as before.
- **Made in Settings**: with one account and no aliases it is that account's (nobody else it could be for). Else it is nobody's
  until picked or set, and the editor says so. The editor's line under the text says where a signature is used.
- **The backend decides** (one place, `giveTo`), so the desktop, the web and the phone agree.
- The phone's composer picks through the same call, and its Settings say the same.

**Not changed:** defaults already set stay. The old rule's can't be told from chosen ones, so they aren't cleared; Settings
→ Accounts → the account → None does it.

## Tests

Backend: several accounts and the first signature (nobody's), one account (its own), `forAccount` from a draft, `use` (both
slots, never over a choice, an alias apart from its account, a gone signature). Client: a new signature's first save names
its From, the later ones don't. E2E (`signatures.spec`): made from a draft of one account; another account's draft is
blank; switching From shows it; a pick is remembered for that address.

## Performance and out of scope

One local call on a pick, nothing at draft open. Out of scope: remembering separately for new messages and replies on a
pick (Settings has both).

The phone (owner, 2026-12-21): no "Create a signature…" in its composer. Its composer is a sheet over Settings, so that
would need the editor in a sheet of its own; signatures start in Settings → Signatures there, and a pick in a draft gives
one to its From.

## Codex code review

Fixed: a message's own edited copy was cleared by "Create a signature…" (1); one account with aliases counts as several
addresses (3); the list told after a save is the list as it is by then, not the save's own (4, with a test); an account's
default whose signature is still on its way from another device isn't empty (6, with a test); the phone's Settings list
each alias's two choices, so what a pick set can be unset there (7); the empty and unused lines promise only what happens (8).

Left: (2) defaults the old rule already set (see "Not changed"); (5) two windows picking for one blank address within the
same few milliseconds: the second wins.
