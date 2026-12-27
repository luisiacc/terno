# 577 · Who a message went to, on the phone's sender card

## Request

> we sre not showing to who is this email to, if i have multiple accounts i cannot see this, lets show that when the
> click on the avatar or the sender name or address as well

(A screenshot of the phone reader: one message from "API OAuth Dev Verification", its address under the name, the
summary card; nothing says which of the owner's accounts, or which address, it came to.)

## What exists

- The phone reader's header (`ui/message-header.tsx`, plan 436, Astra's "In Place"): face, name, date; the address under a
  named sender. A tap or long press on the name or face opens the sender's card (`usePersonMenu`, plan 422) in the menu
  sheet; a tap or long press on the address copies it ("Copied" in its place). The newsletter byline (`ui/reader-byline.tsx`,
  plan 440) opens the same card.
- The card (`ui/person-card.tsx`, `PersonCard`): who they are, what's open between you, recent conversations; entries New
  message, Copy address, Open in People. Nothing about the message itself.
- Nothing on the phone shows To or Cc, nor the account a message came to. The desktop shows "To: names · Cc: names" under
  the sender (`Recipients`, `message-head.tsx`, addresses in its tooltip) and the account in the chips line (plan 539).

## Design

1. **The card says who the message went to**, under who sent it, before what's between you: a block of rows in a label
   column (the desktop's `To:` / `Cc:` words, `reader.to` / `reader.cc`):
   - `To:` and `Cc:`, one person a row: their name in ink and their address after it in the secondary ink (a person
     without a name: the address alone), two lines at most, selectable (no hover on a phone: the card is where addresses
     show). A list with nobody in it has no row (Bcc'd or "undisclosed recipients": the account row says where it came).
   - More than five people in all: the first five, then "N more", a button that shows twenty more in place (a list's
     hundred Cc never pushes the entries off the sheet).
   - **The account it came to**, first, when there's more than one account or nobody in To and Cc: its diamond in its
     color (accounts are diamonds) in the label column, its display name, and its address after it when the name isn't
     the address. Named for VoiceOver "Received in {account}".
2. **The address opens the card too**: a tap on the address under the name opens the sender's card, as the name and face
   do; a long press on it still copies (felt, "Copied" in its place), and so does VoiceOver's "Copy address" action on it.
   Where there's no card (your own message, one sent from here) the address copies on a tap as before.
3. What the card keeps of the message grows by its To, Cc and account (still no body).

## Tests

- `person-card.test.tsx`: the To and Cc rows (names with addresses, an address alone, an empty list draws no row);
  the account row only with two accounts, its name and address, named "Received in"; more than five people folds the
  rest under "N more", which shows them.
- `message-header.test.tsx`: the address opens the card on a tap (unfelt), copies on a long press and on VoiceOver's
  action; your own address still copies on a tap; the card carries the message's To and Cc.
- `reader-byline.test.tsx` unchanged (it opens the same card).

## Perf

No reads: To, Cc and the account are already in the message and the boot. A few more views in a sheet's head, drawn only
while it's open.

## Out of scope

- To and Cc on the header itself (the owner asked for it on the tap; the header stays In Place).
- Your own sent messages (no card) and the desktop.

## Revisions after the Codex review

Codex's critique of the plan (12 points):

1. *Mail from one of your own accounts to another has no card at all (`mine`).* Not taken here: the card is the sender's;
   a recipients-only sheet for your own mail is its own change. Noted as a follow-up.
2. *One line lets a long name hide the address.* Taken: a recipient's row and the account's wrap to two lines.
3. *"N more" showing everyone renders hundreds of views in the sheet's one header.* Taken: each press shows twenty more
   (`RECIPIENTS_STEP`), named "Show N more people" for VoiceOver.
4. *The account sinks under an expanded list.* Taken: it comes first, above To.
5. *Bcc'd with one account says nothing.* Taken: with nobody in To or Cc the account is drawn even when it's the only
   one (`deliveredOf`).
6. *Selectable text bypasses the clipboard helper's local-only copy.* Not taken: the card's sender address is selectable
   already (plan 422); the same rule for the rows beside it.
7. *VoiceOver can't tell a Cc row after the first from a To row.* Taken: each row is one element read with its list
   ("Cc: Bo bo@x.test").
8. *"N more" needs context and a way back.* The label is taken (3); folding back isn't: the sheet closes.
9. *"Copy address" is ambiguous with several addresses shown.* Not taken: it sits under the sender's own heading.
10. *Keep the nameless sender's and the byline's gestures.* Kept: only the named sender's address line changed.
11. *Test the account through the opener.* Taken: `deliveredOf` is tested (two accounts, one, a missing id, Bcc'd)
    and the header's test reads what the opened card carries.
12. *Look at it.* See Verification.

## Revisions after the Codex code review

Codex's review of the commit (6 points), each fixed with a test:

1. *Selectable rows copy the name too, onto the general pasteboard (Universal Clipboard).* Fixed: the rows aren't
   selectable text; a long press on one, or VoiceOver's "Copy address", copies its address through `copyText`
   (local-only), "Copied" in its place.
2. *A long name can take both lines and hide the address.* Fixed: name and address are two texts on one line, the name at
   most half of it, the address shortened in the middle where it must. The account row the same.
3. *The opener's closure kept the whole message (its body) alive in the menu.* Fixed: `deliveredOf` runs before the
   opener is made, from the account id, To and Cc alone.
4. *Selectable text inside an accessible row is a second stop on Android.* Gone with 1.
5. *Rows were made for everyone, then sliced.* Fixed: `recipientRows` slices first. Virtualizing an expanded list isn't
   taken: twenty more a press, inside a sheet the person opened.
6. *The phone's generated workers bundle was stale.* Regenerated (`pnpm --filter @terno/mobile workers`).

## Verification

The JS of this change in the last Release simulator build (Dec 21's native code, re-signed ad hoc) with the sample
mailbox: a tap on Natasha's and Hamish's addresses opens their cards with the account row ("Acme Studio
luis@acme.example", "Personal luis.cordero@gmail.com") and To; light and dark checked.

