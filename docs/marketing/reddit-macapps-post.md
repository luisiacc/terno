# r/macapps post: a draft to keep

Not posted yet. Written 2026-12-14 from Roost's "one month later" post in r/macapps and its comments, then revised the same day with the owner's decisions: Pro at $11.99 a month or $94.99 a year, Windows shipped (Microsoft Store, since 2026-12-11), the iPhone app in late December or early January, "What matters" as the showcase (said plainly to be AI and Pro), and the case against Apple Intelligence and local models.

Every claim about Terno here was checked against the site copy (`apps/site/src/copy/en.ts`, `copy/windows.ts`) and the code on main that day. Section 2 says what still has to happen before posting.

---

## 1. What Roost's post teaches

Roost (native Swift, $49 once, no server) got 16 upvotes and 21 comments on its second post, 81 and 95 on its first. What worked:

- **The sub's structure:** Problem, Comparison, Pricing, Trust. It reads like the house template, so use the same headings.
- **Comparisons with real numbers and fair concessions.** "Where Spark is better… Where Roost is better…" for each rival. Conceding things up front made the rest believable.
- **Trust you can check:** `spctl -a -vv`, a public list of every server the app talks to, "LuLu or Little Snitch will tell you whether that list is honest."
- **"Still not done" in the post itself.** It killed the gotcha comments before they were written.
- **A promise kept:** "folders, four days after they were asked for here." The sub rewards devs who come back having done what was asked.
- **Fast, short, warm replies** under every comment, each ending with a question ("which app would you paste it into?").

What the sub is wary of, and what we have to answer before anyone asks:

1. **Electron.** Roost used it against Spark ("Spark's Mac app moved to Electron in 2022"). Hyperbox (Rust and Qt, "opens mail in 17 ms") got 128 upvotes two days earlier. We are Electron, so we lead with what it costs and our measured numbers, not hope nobody notices.
2. **"A new app hasn't proven it will be around."** That was Roost's top comment the first time. Our answer: Terno is the email client I use every day for my own mail, so it isn't going anywhere. For trust, the code is public, so anyone can check it.
3. **Subscriptions.** The sub likes "pay once". Ours is the easiest story there is: the email app is free, with no account, and only the AI costs money.
4. **AI fatigue, and AI that oversells.** We showcase "What matters" because nobody else has it, so we say in the same breath that it's AI and it's Pro. Never call the AI free.
5. **"Why not Apple Intelligence or a local model?"** Other mail apps there offer these as the way to get AI without paying. We have the evidence for why we don't (plan 336, section 3's AI paragraph).

Other mail apps posted there recently, so expect comparisons: Roost, Hyperbox, bytemail (MCP for every inbox, 230 comments), MailVault, PostEmail, Flectar, plus the usual Mimestream, Spark, Airmail and Apple Mail.

## 2. Before posting

Done:

- [x] Notarized: `spctl -a -vv /Applications/Terno.app` on 1.1.8 says *accepted, source=Notarized Developer ID, origin=Developer ID Application: Luisiacc LLC (49B5PS2NA3)*.
- [x] The list of servers the app talks to: terno.app/privacy/#connections ("Who the app talks to"). It names every kind of connection and why.
- [x] Google Workspace and Google for Education sign in through Google's own sign-in (Google-verified app, CASA passed).
- [x] Windows: on the Microsoft Store since 2026-12-11, and the site already says so.
- [x] **The numbers for the Electron paragraph**, measured 2026-12-14 on 1.1.8. "How the numbers were measured" below has the method, so a reply can quote it.

Also done:

- [x] **terno.app shows $11.99 / $94.99** (deployed 2026-12-14, run 49453149188): English and Spanish home pages, and the Terms dated December 14, 2026. A production deploy now refuses to go live unless the site's price matches the catalog's (plan 462).
- [x] **The "0 archived" row** no longer shows (`2bd6b09a4`).

Waiting:

- [ ] **A release (1.1.9) before posting.** Copy link (plan 458, `fd1ad8525`), invitation answers (plan 464, `bf25d69cb`) and the "0 archived" fix are on main but not in 1.1.8. The post says both features exist, so they must be in the version people download. If the release slips, drop the copy-link line from "What's free" and change the invitation line in "Not done yet" to "No calendar, and no Accept/Decline on invitations yet."
- [ ] **After the release:** paste a copied link into Apple Notes and into a to-do app, and check that a click opens the email. Answer one invitation from an iCloud account and check the organizer's calendar shows the answer.
- [ ] **The video** (v7, rendering as of this writing): `~/projects/terno-launch-films/renders/1080p/Terno - L What matters - 1080p.mp4`, with the poster PNG beside it. Free first: the unified inbox labelled free, search, archive one, then archive everything like it. Then What matters, ending on "What matters: available with Terno Pro". About 25 s. Watch it once with sound before posting (nobody has listened to the mix yet). Earlier versions are in `renders/previous/`.
- [ ] Read the sub's current rules and flair list in a browser (our fetcher is blocked from Reddit). Pick the pricing flair that fits "free app, optional subscription" (likely Free or Freemium). Not `[OS]`: BSL is source-available, not open source, and someone will say so. Check too that a video post may carry body text; if not, make it a text post with the clip's link on the first line.
- [ ] Look at the Dock icon in macOS 26's dark and tinted modes (`resources/icon.icon` has no dark specialization). Draw one only if the automatic one looks wrong.
- [ ] The iPhone line: if it's on the App Store by posting day, change "coming in the next few weeks" to the link.
- [ ] Post on a weekday morning, US Eastern, and keep the next 6 hours free to reply (section 4 has the replies).

### How the numbers were measured

Measured 2026-12-14 on a MacBook Pro with an M2 Max and 32 GB, macOS 26.6.2, Terno 1.1.8. Each run used a copy of the app and a throwaway profile (`TERNO_USER_DATA`), with the demo mailbox and AI off (the demo sets the AI provider to none, as a fresh install has it). The machine was not idle: other agents were running tests on it, with a 1-minute load between 5 and 30, and macOS was paging (millions of pageouts since boot). The timings on a quiet Mac would be the same or a little better.

Two mailboxes, both generated by the app's own demo seeding (`seedDemo`, the demo edition):

- **3,000 conversations** (5,228 messages, 4 accounts): what `TERNO_DEMO=1` seeds on a first launch, and what the startup and UI gates use.
- **50,000 conversations** (87,497 messages, 8 accounts): the same seeding at 50,000 threads, written into a profile before the launch.

**Memory at rest.** The shipped, notarized 1.1.8 (`/Applications/Terno.app`, copied out), launched in the background and left alone for 4 minutes (3 for the small mailbox), then sampled every 10 s for 2 minutes. The figure is the sum of `footprint -p <pid>` (macOS's phys_footprint, what Activity Monitor's Memory column shows) over every process under the app: main, renderer, GPU, the network service, and the mail engine (the Node utility process).

| Mailbox | Total | Main | Renderer | GPU | Mail engine | Network |
|---|---|---|---|---|---|---|
| 3,000 conversations, 6–8 min after launch | **308–310 MB** | 51 | 77 | 99 | 73–74 | 8 |
| 50,000 conversations, 4–10 min after launch | **453–461 MB** | 52–53 | 85–91 | 100 | 207–209 | 8 |

The difference between the two is the mail engine: its search index and SQLite's cache grow with the mailbox. RSS summed over the same processes read lower (190–310 MB on the 50k mailbox, and it moved by 50 MB between samples) because macOS had compressed part of the app's memory under pressure. Footprint counts compressed memory, so it is the honest number, and the one Activity Monitor shows. A real mailbox with heavy HTML newsletters and attachments sits higher in the engine than this generated one: plan 338's gate (2,500 IMAP messages with PDFs and heavy newsletters) rests at 116–190 MB in the engine alone.

**Launch.** A shipped build can't be attached to (its inspector fuse is off, plan 283), so this ran on `pnpm dist:mac` of the v1.1.8 tag, the same code with only that fuse on, signed with the same identity. The method is `apps/desktop/e2e/startup.perf.ts`'s: the time from starting the process to the frame that paints the first rows (`terno:first-rows`), read by the page's own clock, not by a locator. The app was not running, and its mailbox was on disk from an earlier launch. That is a normal launch, not the first one after a reboot.

| Mailbox | Launches to first rows | Median |
|---|---|---|
| 3,000 conversations | 1,157 / 1,001 / 1,035 / 1,013 / 1,039 / 1,001 / 1,026 ms (load 5) | **1.03 s** |
| 50,000 conversations | 1,153 / 1,027 / 1,033 / 1,028 / 1,125 / 1,052 / 1,046 ms (load 9) | **1.05 s** |

An earlier run at load 13–25 gave medians of 1.09 s and 1.05 s. A key pressed (j) the moment the rows appeared moved the selection 10–33 ms later. The first launch of a fresh copy took 4.1–5.2 s. That covers macOS checking a newly copied app and, on the small mailbox, seeding it.

**Search.** On the same build, the UI gate's method (`apps/web/e2e/perf.spec.ts`): typed into the search field at 110 ms a key, searching all accounts (archive included). The time is from the keystroke's input event to the list holding that query's results (`data-results-for`), plus the next painted frame. Five queries ("presupuest", "invoice", "meeting tomorrow", "flight", "project update"), typed twice each: 102 keystrokes per run.

| Mailbox | Keystroke → results, p50 / p95 / max | → painted, p50 / p95 |
|---|---|---|
| 3,000 conversations | 8.4 / 27.2 / 38 ms | 15 / 32 ms |
| 50,000 conversations | 7.4 / 29.7 / 36 ms | 17 / 34 ms |

The run at load 13–25 gave 8.0 / 26 ms (3,000) and 11.2 / 44 ms (50,000), with one paint at 574 ms on the 50k mailbox. The renderer gate in `docs/PERFORMANCE.md` (~9 ms p50, ~20 ms p95, Chromium on the web build) agrees.

The scripts were throwaway, not checked in: a shell loop over `footprint -p` and `ps -o rss`, and a Playwright script built on `startup.perf.ts`'s launch and `perf.spec.ts`'s search observer.

## 3. The post

The final title and body are in [reddit-macapps-post-ready.md](reddit-macapps-post-ready.md), ready to paste. Edit them there, so only one copy exists.

Title options that were weighed:

1. Terno: a free email app for Mac (and Windows) that keeps your mail on your computer, and shows you only the email that needs you **(picked: it names the price, the privacy and the one thing nobody else does)**
2. Terno: one inbox for Gmail, Outlook, iCloud and any IMAP, free and local, with an optional "What matters" view that finds what needs you
3. I built Terno, a free mail app with instant search across every account, and a "What matters" view for the few emails that actually need you

In the final body, "What's free" comes before "What matters", the same order as the clip. That way the reader knows what's free before reaching the AI part, and doesn't read the Pro feature as covered by "free".

Keep it this length or shorter. If something has to go, cut the Apple Mail and Mimestream comparisons first, then the free list down to four lines (keep the unified inbox, search, archive-similar and copy link). Never cut the "(this part is AI, and it's in Pro)" label or the Apple Intelligence paragraph.

Left out on purpose: that Apple knows its model is bad or that its own staff avoid it. We can't show it, and the sub will ask for a source. Our own test numbers make the point better, and nobody can argue them away.

## 4. Replies to have ready

- **"Electron, no thanks."** Don't argue. "Fair. Here are the numbers on my Mac (M2 Max): about 310 MB at rest with 3,000 conversations and 460 MB with 50,000, every process summed from `footprint`, which is what Activity Monitor shows. About 1 s to an inbox that takes keys, and about 10 ms per keystroke for search. If you try it and it feels like an Electron app, tell me where and I'll fix it." If asked how: section 2's "How the numbers were measured".
- **"Why a subscription?"** "The app is free and always will be. The subscription only pays for the AI models it runs, and you can skip it with your own key or a local model."
- **"Just let me use Apple Intelligence."** "I tested it on every task Terno has, and it wasn't close: half its summaries had something wrong in them, and two in three drafts made things up. I'll test it again as it improves." Link the FAQ (terno.app, "Why doesn't Terno use Apple Intelligence?").
- **"I'd rather run a local model."** "You can: Settings → AI, any compatible local server, no Pro needed. It's never picked for you, because a model that's good enough is heavy to run all day."
- **"Is it open source?"** "The code is public, under the BSL: free to use for personal and work email, and you can read it and build it. Selling it needs permission, so I don't call it open source."
- **"Will you be around in a year?"** "It's my own email client. I use it every day, so of course."
- **"Why should I trust it with my mail?"** "Check the code. It's all on GitHub: what it stores, what it sends and where." Link the repo and /privacy/#connections.
- **"What does the AI see?"** Point to the privacy page: only the text a task needs, a switch per account, nothing kept by the relay, no training under Anthropic's and OpenAI's API terms. Spam never reaches the AI.
- **"Google Workspace / school accounts?"** "Yes, both work, through Google's own sign-in (the app is Google-verified and passed its CASA security assessment). If your admin blocks third-party apps, Terno says so, and your admin can allow it."
- **"Can I answer invitations?"** "On iCloud and other IMAP accounts, yes: Accept, Maybe and Decline right in the email. Gmail and Outlook keep invitations in their own calendars, and an answer sent by email doesn't update those, so for now you answer there. Answering them from Terno needs calendar access, which I haven't added yet."
- **"Can I link to an email from Notes / Things / my CRM?"** "Yes: right-click the email (or ⌘K) → Copy link. A click on the link opens that email in Terno."
- **"Phone app?"** "iPhone in the next few weeks. Android isn't planned yet."
- **"vs Roost / Hyperbox / bytemail?"** Be generous: name what they do better, then one line on ours ("What matters", free app, Google-verified sign-in, Windows, the MCP).

## 5. What users asked for (Roost's thread, mapped to Terno)

| Request (who) | Terno today | What to do |
|---|---|---|
| A wider, adjustable reading pane (SteveJoubs) | Panes resize by dragging (`pane-handle.tsx`). | Nothing. Check the reader has no hard maximum width that defeats the drag, then say so in a reply if asked. |
| Read status from Mac to phone (SteveJoubs) | Read, archive and folders sync through the provider, so any phone mail app stays in step. | Nothing for now. Keep it true for our own iPhone app (plan 376 engine). |
| A dark-friendly app icon (SteveJoubs) | `resources/icon.icon` (Icon Composer) has no dark or tinted specializations, so macOS 26 makes its own. | Look at the Dock icon in dark and tinted modes, and draw a dark variant if the automatic one looks wrong. Small. |
| Copy a link to an email and paste it into Notes, a CRM or a to-do app (MulayamChaddi, with follow-up replies) | `terno://message/<Message-ID>` links exist and open the email (plan 201), but only agents hand them out. | **Built** (plan 458): "Copy link to this message" and "Copy link to conversation" in the menus and ⌘K. Plain text is the bare `terno://` link; rich text is the link titled with the subject. Not hand-tested in Notes yet. |
| Google Workspace and Google for Education (mac_gregor) | Works: Gmail OAuth, app verified by Google, CASA passed. Workspace admin blocks are explained (plan 28). | Say it in the post. |
| Android (elshan_) | None. iPhone coming in late December or early January. | Note the demand; promise nothing. |
| Folders in the sidebar, drag an email onto any folder (Roost's first thread) | Folders with unread counts and actions (plans 105, 107), and drag onto categories. | Check that dragging a conversation onto a provider folder works for every kind of account. |
| A calendar, and Accept/Maybe/Decline on invitations | **Built** (plan 464): one line above the invitation, with when (in your time) and Accept · Maybe · Decline, on iCloud and other IMAP accounts. Nothing on Gmail and Outlook: an emailed answer doesn't update their calendars. | Answering Gmail and Outlook invitations needs calendar permissions (Google re-verification, Microsoft Calendars.ReadWrite). That's the owner's call. No calendar view. |
| Send later with the Mac shut | Sends only while Terno is open (plan 94). | Leave it; that's the price of no server. Say it in "Not done yet". |
| Older mail beyond the sync window | A sync window per account, in Settings. | Nothing. |
| Dictation in a reply (Roost's voice feature) | macOS dictation works in Terno's fields. | Nothing, unless people ask. |
| "Does it handle Yandex / QQ / odd IMAP?" | Any IMAP and SMTP with a password or an app password. | Invite odd setups in the post, as Roost did. It brings bug reports we want. |
