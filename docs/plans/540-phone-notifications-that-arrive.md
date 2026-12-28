# 540. Phone notifications that arrive, with or without a Mac

## Request

> can you check the notifications if the ywork on the phone? i've never received one in the phone of any what matters
> thing or any at all

> yes, write the plan with encrypted sender and subject
>
> but why can't the phone do the fetching himself, what if the mac if offline

> and what if someone only usees the app and not themac app

So: the iPhone finds, reads and announces its own mail. A Mac that is awake helps, and what it sends is encrypted so only
the phone can read the sender and subject. Nothing may require a Mac.

## What exists (checked 2026-12-22)

- **The phone already fetches by itself.** A push carries no mail: Google or Microsoft tells Terno's server that a mailbox
  changed, the server wakes the phone, and the phone reads the mail from its provider (plan 491). iOS's own background
  refresh runs the same check without a push (plan 381).
- **Until build `202612190717` every background wake crashed** (plan 502). TestFlight has no crash report from that build
  or later.
- **Push needs a second device.** `pushEligible = pro && multipleDevices(core)` (`apps/cloud/src/share/records.ts`), and
  `Phones.register`, `mailbox`, `mail` and `drain` (`apps/cloud/src/share/phones.ts`) all refuse or delete a lone phone. A
  person with only the iPhone never gets a push, with or without Pro.
- **Push is off by default** ("Faster mail checks"). Production's `mail_leases` table is empty: no mailbox is watched.
- **The AI doesn't run in the background.** `FrontGate` holds every background model call while the phone is away (plan 370
  §3). New mail the What matters reader hasn't read is announced only by plan 41's rule (someone you've written to, a reply
  in your conversation, or Gmail's Important). Anything else waits for the app to open, and in front it isn't announced.
- **What matters decides notifications only when it is the opening screen** (`Attention.judge`). That setting starts unset,
  which means the Inbox, and the phone has no control for it. So on a new phone even mail the AI has read is announced by
  plan 41's rule alone.
- **The Mac's reading never reaches a sleeping phone.** The records that wake a phone (`act`, `needsYou`, `reminder`) are
  decisions: Done, Later, Remove, a reminder. A new item isn't one.
- **iOS's permission is offered in a 5-second snack**, on at most three launches (`ui/notify-ask.tsx`).
- **At most one wake every 20 minutes** (`spacing` in `phones.ts`), even for the second email in a quiet day.
- Delivery to a real iPhone has never been measured. Apple accepts the production key (checked with an all-zero address).

## Apple's limits

| Way in | What Apple says | Consequence |
| --- | --- | --- |
| Silent push | Delivery isn't guaranteed; no more than two or three an hour; 30 s to work; a force-quit discards a held one | Good enough for a phone alone, never a promise |
| Visible push + notification service extension | Runs only for an alert with `mutable-content`; about 30 s; otherwise the original text shows; 4 KB | Right for text another device already chose |
| Hiding an alert from the extension | Needs an entitlement Apple grants on request | Without it, an alert per new email would show every newsletter |

Sources: [background updates](https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app),
[modifying content](https://developer.apple.com/documentation/usernotifications/modifying-content-in-newly-delivered-notifications),
[filtering](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.usernotifications.filtering),
[payload](https://developer.apple.com/documentation/usernotifications/generating-a-remote-notification).

The docs don't say whether the extension runs after a force-quit, nor its memory limit. Both are measured on a device.

## Who gets what

| | Mac awake | Mac off, or no Mac |
| --- | --- | --- |
| **Pro** | The first to read it says it: the phone itself, or the Mac's encrypted alert | The phone fetches, reads with AI and says it (stage 2) |
| **Pro, app force-quit** | The Mac's alert still shows | Nothing until the app is opened again |
| **Free** | iOS's background refresh and plan 41's rule, as today | The same |
| **IMAP and iCloud, Pro** | The Mac hears the mail and wakes the phone or alerts it | Background refresh only: no provider push exists for them |

Settings says these limits in one plain line each. It never promises "instant".

## Design

### Stage 0: see what happens on a real phone

A "Notification details" row at the end of the phone's notification settings, copied with one press, as plan 451's
connection details. No mail content, address or token: iOS's permission, Background App Refresh's state (new, from
`terno-lifecycle`), whether push is registered, how many mailboxes are watched, and the time and result of the last
wakes, checks and posts (the newest 20, in one settings row).

This ships first. The owner's phone tells us how often iOS really wakes it, which sets stage 2's budgets.

### Stage 1: ask properly

Built first as a page after setup and a card on What matters, both saying what Google and Microsoft share. The owner, seeing
the card on their iPhone (2026-12-23): "we don't need to say what google sends or what micrisoft does or thatwe discardit, we
can just have a nice popup indicating if they want notifications and it needs to look better than that". So now:

- One pop-up, on the menu sheet, over What matters or the Inbox: a locked phone with a notification on it, "A buzz when it
  matters", "Newsletters don’t get one.", **Turn On Notifications** and **Not Now**. iOS's prompt
  follows the button. It replaces the page and the card.
- It comes up once a launch at most, a moment after the page is seen, never over a mail, another tab, Settings, setup, the
  composer or another menu, and never in the sample mail. Not Now, or closing it, is an answer.
- With Pro, the same button turns on faster checks. Pro that came later is asked once, for those alone, in the same pop-up.
- What faster checks share is said beside their switch in Settings, not in the pop-up. The privacy rule holds: one press by
  the person turns them on, and the same switch turns them off.
- In setup too (the owner, 2026-12-23: "also lets include that in the onboarding as well"): the same picture, words and
  buttons are a step before Add your mail, after the pages and Terno Pro. Either answer goes on, in the step's place, and
  the pop-up then has nothing left to ask. Skip on the first page, "Already have Pro? Add your mail first." and a later
  visit to Add your mail don't pass it: the pop-up asks those people once their mail is there. A purchase made in setup
  turns on faster checks with the same press, as Terno can't be asked about the account yet; one waiting for
  approval doesn't. Show Setup Again shows the step whatever was answered, unless iOS refused; its Not Now notes nothing.
- At very large text the picture gave way to the words, which filled the screen (the owner: "that 2nd picture looks
  terrible fix that"). Now the picture stays, and the title, words and buttons grow only as far as they keep their shape
  (`GROWS`); the smallest phones have the smaller picture in setup, and none on the pop-up.
- Made more fun (the owner: "the buttons look kind of flat and the text as well, lets make that more fun"): the phone has
  the dawn of the desktop's setup as its wallpaper, and buzzes, picture and phone alike, as the notification lands; the
  title says so, its one blue word on a buzzing line that draws itself. The filled button (`PrimaryButton`: all of setup,
  the Pro page, the sample mail's way out) is a key in Terno's blue that sinks under the finger. Every move is within 300 ms,
  and Reduce Motion has none of them.
- The pop-up goes by itself, unanswered, when its question no longer holds or something else takes the screen.

### Stage 2: the phone alone

**2a. Push without pairing (a refactor).** Push registration is tied to sync membership today. It should belong to a
signed-in Pro device; membership is needed only for what is encrypted between devices. "May have mail push" becomes its own
question, answered in one place on each side.

- Server: `Phones` asks `admitted(install, epoch)`: a member of the current epoch, or, for an account that has never set up
  devices (epoch 0), its one solo phone. The newest solo registration replaces the last. `multipleDevices` stays only where
  another device is the point (decision wakes, sealed alerts), so removing the last Mac no longer deletes the phone's row.
- A first purchase leaves a session but no `share_objects` row, and both push routes refuse without one. An opted-in Pro
  registration creates and keeps that row (idempotent). The epoch columns exist, so no migration; the wire accepts epoch 0
  for phones only.
- Client: registration, lease renewal, the cold-wake hint and the Settings switch stop asking for "paired" and ask the new
  question. `MailAccess.engine` already needs only `mailHandle`, `requestedMail` and `identity`; `SoloPush` implements them
  from a random 32-byte secret in this phone's secret store.
- An account whose devices are set up but don't include this phone keeps regular checks until it joins, as now. Google
  doesn't document what a second watch on one mailbox does, so there is never more than one live lease per mailbox.
- Pairing later: the server's bootstrap ends the solo registration, its handles and its hints, even when Apple's token and
  the session are unchanged (today an unchanged pair only extends the expiry). Requests carry the epoch, so a late solo
  renewal is refused. New leases are granted only after the old ones are retired. In between, regular checks go on.

**2b. What matters decides on the phone.** On the phone What matters is the first tab, so wherever it is shown it decides
which mail is announced. The Mac's opening-screen setting no longer matters there, and the settings text follows the same rule.

**2c. The AI reads in the wake.** The rule in plan 370 §3 becomes "no model calls behind, except What matters' reading of
the mail this wake brought".

- A `WakeReading` grant names the messages, the calls left (4, counting repairs and second looks), the deadline and the
  signal. It is carried with the request through both places that wait for the front today: the client's `ready` (which
  runs before the shared lookup) and the limiter's two admission checks. It is not granted by task name, since another
  worker also uses `dated`.
- The one existing drain does the reading, limited to the granted messages and whatever must be read before them (a
  request before its cancellation). No second path. Spam, mutes, switches and ceilings are its own, unchanged.
- A reading starts as soon as a message's body is stored, beside the other accounts' passes, so one slow account can't
  use up the time. It is aborted at `settleBy`. The send drain keeps its 5 s and settling its 4 s.
- Gmail and Outlook store the body with the message. IMAP stores headers first, so the pass takes new Inbox bodies first.
- An aborted reading keeps its mark, gives back its second-look claim (today it would be kept and the message left half
  read), and makes no retry or outage.
- Read by `settleBy`: What matters decides. Not read: plan 41's rule, as today. What neither announced is kept in a stored
  list (ids, at most 200, 24 h). The next wake reads it first and announces it then if it is still unread and counts.
- Shared AI work (plan 320): behind, the phone only looks an answer up. It takes no lease, so a suspended phone never
  holds the Mac up.
- Expired Pro proof is refreshed within 2 s before the hint and the passes; today it would stop the wake. Offline, the
  existing grace holds. A signed-out session can't be fixed behind: regular checks go on and the app says so in front. Terno
  AI also needs its consent and credential; without them, plan 41's rule.

**2d. Wakes when they matter.** A bucket of three wakes, one back every 20 minutes, replaces the fixed gap. The hourly
average is the same and within Apple's advice, and the second email of the day isn't 20 minutes late. Mail goes before
decision-only wakes when both wait. A hint is acknowledged only by a pass that started after the hint came. Today a second
email that arrives during a check can have its hint acknowledged without being fetched.

### Stage 3: a Mac that is awake, encrypted

1. The Mac's `Attention` decides something is worth saying, by the phone's rule (2b), message by message
   before any burst is summed up. Which phones want alerts, for which mailboxes, comes with its records pulls: each phone
   registers that itself, so notifications off, or a mailbox off, means no alert is ever sent.
2. It waits 30 s. Read, archived or done meanwhile (the person is at the Mac): nothing is sent. The
   phone's wish is checked again by the server as it sends.
3. It seals `{ sender, subject, holds, Message-ID, at }` under a new key, `K_notice = HKDF(R, "terno/share/v1/notice")`,
   AES-256-GCM, padded to 512 bytes. The associated data binds the phone's install, the epoch and the notice's id. Sender is
   cut to 80 characters and subject to 200, so it is far under 4 KB.
4. `POST /v1/share/alert` (signed, a member of the epoch, Pro). The object sends one APNs `alert` push, priority 10,
   `mutable-content: 1`, whose own text is localized and generic: "Something needs you". Limits: 30 an hour for each phone,
   and an expiry of 4 hours. The text is not stored after sending; the notice's id is, for a day.
5. A Swift notification service extension (`TernoNotice`) opens it and shows sender and subject. Preview off, a key missing,
   an old epoch, a tamper or no time left: the generic text stays.

**The extension stays tiny.** No JavaScript, database, network, mail token or AI. It reads `K_notice` for the current and
previous epoch and the preview switch from a Keychain group shared with the app, readable after first unlock on this
device only. It never gets the account key `R` or the key that seals records. Sign-out and removal
delete its keys and the registration.

**Said once, as far as possible.** The notice's id is an HMAC under `K_notice` of the phone's install, the mailbox and the
Message-ID. Two Macs and the phone make the same id, and two phones have different ones, so Apple can't link them. It is the
`apns-collapse-id` (Apple makes that the request's identifier) and the id of the phone's own notice. The server sends an id
once a day. The phone checks what is delivered, and a small shared list of shown ids, before posting, and reports what it
has posted. A late push can still repeat a notice; it replaces the first and doesn't stack.

**Tapping** finds the message by mailbox and Message-ID. Not on the phone yet: that account syncs first, then it opens; if
it still isn't there, the account's Inbox. Archive and Mark as Read appear only on notices the phone posted itself.

**What is and isn't private.** The alert's sender and subject are readable only on the person's own devices. The server
learns that this phone got an alert, when, and for which opaque mailbox. Apple sees the phone, the time and the sealed
bytes. This claim is about the alert only: Google's and Microsoft's change notices still name an address or message IDs,
which Terno discards, and Terno AI, for those who use it, still processes the mail it reads. The site's Privacy page and
the disclosure say exactly this.

### Later, not here

With Apple's filtering entitlement the extension could be woken by every new email, fetch it and stay silent when it
doesn't matter. That is the only route that might serve a phone alone more reliably than silent pushes. Decide after stage
0's numbers. Also out: Android (its own transport), push for Free, Terno's server connecting to anyone's mailbox.

## Tests

- **Server:** a solo phone registers, is woken and expires; a second solo phone replaces it; pairing moves it with no
  moment of two leases; an unjoined phone on a set-up account is refused; the wake bucket; alert limits, membership,
  epoch, size, and no alert text stored; a lone Pro account that ends is dropped; the
  whole path from a real purchase with no sharing state; the last Mac removed; an unchanged Apple token across pairing; a
  delayed solo renewal; two Macs sending one id.
- **Backend:** the reading's grant admits only its messages, count and time; a grant that ends mid-call keeps the mark and makes
  no outage and no second-look claim; a request and its cancellation read in order; an IMAP wake cut
  between header and body; one stalled account beside a fast one; a hint that comes mid-check; expired proof with an active
  subscription; fresh settings (no opening screen chosen); Spam, mutes, switches and ceilings still hold behind; a stranger's request with a deadline is announced from a
  cold wake with no other device; the stored list survives a relaunch; the Mac's 30 s wait; one notice when both find it.
- **Crypto:** shared vectors opened by TypeScript and Swift; wrong install, epoch, id and a flipped byte all fail closed.
- **Phone:** the Welcome step, card and settings in both languages; the tap's three outcomes; entitlements of the app and
  the extension in the archive (`testflight.test.ts`).
- **On the owner's iPhone, before each stage is called done:** locked, Mac asleep, a request from a new sender arrives with
  sender and subject; the same with the Mac awake; after a force-quit; in Low Power Mode; airplane mode and back.

## Performance and cost

- A wake stays within 25 s from iOS's grant and makes at most 4 model calls. The reading's real time in a wake is measured
  in stage 2 before its budget is fixed (Haiku's summaries took 1.8 s median, 3.6 s p90, in plan 202; this reading is another
  prompt). If its p90 doesn't fit, the fallback rule stays and the reading moves to the next
  wake.
- With a Mac awake the phone usually finds the Mac's answer and pays nothing. When it doesn't, the phone's own reading can't
  be shared back, so the Mac may read the same mail again: at worst that task's cost doubles for people with both.
- Nothing polls. A lone phone adds one Pub/Sub topic and subscription for each Gmail account, counted against the 10,000
  project limit in plan 491: about 10,000 mailboxes. Alert at 60 %.
- The extension's peak memory and time are measured on a device.

## What the owner does once

- In Apple's developer portal: the extension's App ID (`dev.terno.mobile.notice`) and an App Store profile for it. The
  signing script handles two targets instead of one.
- One look at the disclosure copy in stage 1.

## Decisions for the owner

**Answered 2026-12-22: "yes to all three, start building it in a worktree".** Branch `t3/phone-notifications`.

1. **The refactor in 2a** (push belongs to a signed-in device, not to sync). Recommended: without it a phone alone can't
   have push.
2. **AI in the background** for What matters' reading only, at most 4 calls a wake. This changes plan 370's rule.
   Recommended: it is what makes the phone independent of the Mac.
3. **Free phones stay on iOS's background refresh.** Recommended for now: push needs a Terno account, which Free doesn't
   have.

Order: 0 and 1 together, then 2, then 3. Stage 2 before 3, since it is the one that works for everybody with Pro.

## Revisions after the Codex review

Twelve points, folded in above. 1, 2, 5 and 8 and the last-Mac part of 3 were checked again in the code by hand; the rest are
Codex's reading, to confirm with a failing test as each is built:

1. The phone's What matters rule depended on an opening-screen setting it doesn't have (2b).
2. A first purchase has no `share_objects` row, and the wire refuses epoch 0 (2a).
3. Registration, cold hints and the switch each asked for pairing on their own; removing the last Mac deleted the phone (2a).
4. Expired proof stopped the wake before it could be refreshed (2c).
5. The AI waits for the front in two places, and `dated` isn't one worker's name (2c).
6. Reading after all the passes could leave no time; it now runs beside them (2c).
7. IMAP bodies come after their headers (2c).
8. The separate `readNow` path is gone: the existing drain keeps conversation order and one message in flight; aborted
   second looks give back their claim (2c).
9. An unchanged token kept its old epoch across pairing (2a).
10. A hint could be acknowledged by a check that began before it (2d). This exists today.
11. The Mac can't guess the phone's settings; each phone registers what it wants. "Said once" is best effort (stage 3).
12. The privacy and cost claims were too broad; ids are now per phone (stage 3, cost).

Kept against the advice: the lookup of shared answers behind. It is an existing path with a 1 s budget, and with a Mac awake
it saves the call.

## As built

On `t3/phone-notifications`, in the order above. Where it differs from the design:

- **Wakes an hour (2d).** Three, from a bucket on the server that keeps one for mail, so sync's own wakes never spend it.
- **What a wake didn't finish (2c).** New mail a wake saved but never said is kept, whatever it waited for (its text, its
  reading, the pass itself), and the next wake starts with it: at most two of its four calls, so new mail still gets its turn.
- **IMAP (2c).** What matters didn't wake when an email's text came after its headers. It does now, on the Mac as well.
- **The sealed words (stage 3).** Padded to 1024 bytes, so their length says nothing. The ids both devices share come from a
  key of their own, which the extension never gets. Only the current epoch's key opens an alert: one from just before a device
  was removed shows the general words. Verification codes are never relayed.
- **General words.** The push names them (`loc-key`), so they are in the phone's language even when the extension doesn't run.
- **Paired phones with settings sync off** use the account's shared mailbox handles too: one mailbox, one watch.
- **A mail with no subject** says "(no subject)", in words the app hands the extension with its key.

**Checked on the simulator (iOS 26.1, a Release build, a made-up mailbox):** the page after setup, the card and Settings in
light and dark; iOS's permission; an alert in the general words; a tapped alert opening the Inbox. The simulator's push tool
doesn't run notification extensions, so the extension's own code ran there by itself, on the same payloads and the real
Keychain: words opened, another epoch's stayed general, "Show sender and subject" off hid them.

**Not checked, needs an iPhone:** a real push of either kind; iOS starting the extension, its memory and time; how long What
matters' reading takes in a wake (until it is measured, a reading that doesn't fit falls back to the general rule and is kept
for the next wake).

**Performance.** `test:perf` fails here where `main` fails on the same busy Mac (2026-12-22). Nothing in `packages/db` or
`packages/idb` changed; the backend's gates, run in turn on both, gave the same results.

**Before it ships.** The server first, then the app: an older server refuses what this app asks. The extension's App Store
profile must be named "Terno Notice App Store", on the same certificate as the app's; `testflight.mjs` refuses to sign without
it. The App ID and that profile exist since 2026-12-22 and expire on 2027-12-10. The site's privacy page covers Mac and Linux only; when the phone app is announced it has to say that Terno's server wakes a
Pro phone, that it learns when a mailbox has something new but not what, and that an alert from a Mac passes through Terno and
Apple encrypted.

## Revisions after the code reviews

**First (stages 0–2, twelve findings, all fixed with a test):**

1. Mail saved by a pass that iOS ended was never announced: unscreened mail is kept and finished by the next wake.
2. A wake's permission to use AI could outlive it: it ends with the wake, and the moment the app comes to the front.
3. A cold launch behind started its own passes before Pro was renewed: the wake's check is now the only one.
4. A second look stopped by a wake kept its claim: it is given back.
5. A `listen` from before pairing could undo it: it carries its epoch, and a late one is refused.
6. Signing out left the lone phone's key in memory: it goes with the account.
7. Sync off gave a paired phone handles of its own, so two watches: see above.
8. Mail waiting for a filter that reads text was lost across a restart: kept like the rest.
9. Two unreadable leftovers could hold back all others: only what can be read counts.
10. An ended Outlook subscription went unnoticed for up to a day: asked on opening, at most hourly.
11. Mail already fetched could still spend a wake: acknowledging the last hint cancels it.
12. Ordering many new messages of one chain was quadratic: each chain is walked once.

**Second (stage 3 and the fixes above, ten findings, all fixed with a test):**

1. In an app iOS only suspended, mail kept for the next wake had passed its five minutes: its wait starts over at each wake.
2. The phone told the Mac, and forgot, before iOS took the notification: only what iOS took is said.
3. The first email after a phone turned alerts on was missed: the pass asks at its end, not its start.
4. The leftovers' share counted messages, not calls: a second look counts too.
5. Mail that took long to read went out with no wait at the Mac: the half minute starts when it's worth saying.
6. With settings sync off, or the server out of reach, a switch turned off on the phone left the extension its key.
7. A phone's own word about an alert already sent made room for another in the hour's limit.
8. Fetched mail could cancel the retry of another device's decision.
9. A Mac that left sync kept reading for the phone.
10. While a certificate is being replaced, the signing script takes the newest certificate both profiles have.

### The pop-up's Codex review (2026-12-23)

Five findings, each fixed with a test: it waits for the Mail menu, a modal of its own; it closes when iOS's permission or
the screen under it changes, so an old one can't turn anything on or stay over a mail opened from a notification; for
faster checks alone the button says **Turn On Faster Checks**; once a launch holds even when setup comes back between.
Not covered: iOS's own long-press preview opened within the first 0.9 s, which the app isn't told about.

**The setup step's (four findings, all fixed with a test):** a purchase waiting for approval turned on faster checks; the
purchase's snack covered Not Now; the pop-up went before what was pressed in it was saved; it stayed when a notification
opened the other tab under it.

**The keys' and the buzz's (four findings, all fixed with a test):** the key was felt as a finger landed to scroll, now only
as it acts; one turned off while held still acted; larger text on a small phone hid Not Now; the phone buzzed for someone who
had already closed the pop-up.

## Alerts that kept their general words (2026-12-28)

> on mobiel app, we have a notification for 'tienes correo nuevo que te necesita', we should show the actual content please,
> not this vaguemessages, and it goes directly to that notification, instead of to the inbox.

**Why.** A device that loaded its account key from storage wiped it before `K_notice` and `K_notice_id` were derived, so both
came from zeros. Mac and phone agreed on that wrong key, and alerts opened. `39c6fe3d7` (2026-12-25) derives them from the
real key; the Mac got it with 1.1.15 while the phone stayed on TestFlight 202612230806. Since then the extension could open
nothing the Mac sealed: general words, and a tap with nothing but the Inbox to open. A phone build from after that commit is
the cure. The key from zeros is not tried as a second one: anybody can make it.

**So that one unopened alert doesn't stay that way** (a phone not unlocked since it restarted, no time left, a key it hasn't
got yet):

- It no longer counts as shown. The phone's own notice for that email, with sender and subject, takes its place under the
  same id, without a second sound; before, the general words silenced it. Said together with others, its alert goes.
- A tap opens the email. The alert's id is made from the message, so the phone looks among each Inbox's 50 newest
  conversations for the one it names; not here yet, all mailboxes are checked, for 5 s at most, and the first to bring it
  ends the wait. This also holds when iOS never started the extension.
- With "Show sender and subject" off, the general words stay, as asked, and a tap opens the email.

**Tests.** The extension's own class runs on a Mac against the shared vectors: opened, preview off, another key, no key.
`alerts.test.ts`: an id alone finds its mail. `notify.int.test.ts`: one slow mailbox holds up no tap. `notices.test.ts`: both
kinds of unopened alert open, are swept once read, and don't count as shown.

**The Codex review (seven findings, six fixed with a test):** an email answered since wasn't found, only its conversation's
newest was; two emails said together left both general alerts beside the summary; the replacement sounded again; a cold
launch's tap started a second pass where the first would do; every mailbox's end searched them all; an earlier tap still
being looked for could open over a later one. Not done: alerts the old build left in Notification Center still open the Inbox.

**Its second look (four findings, three fixed):** an answered email past the tenth conversation, an alert left beside a summary
when its other email has no Message-ID, and a mailbox checked after the tap had opened. Left: a summary of emails that each had
an alert makes one more sound.
