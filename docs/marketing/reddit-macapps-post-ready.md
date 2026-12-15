# r/macapps post: ready to paste

Final text, 2026-12-14. The reasoning, the checklist and the prepared replies are in [reddit-macapps-post.md](reddit-macapps-post.md). It is written for the release that carries copy link and invitation answers (1.1.9). Before posting, glance at section 2 there: if the iPhone app is in the App Store by then, swap "coming in the next few weeks" for its link.

**Post type:** a video post with the clip and this body as its text. If the sub's rules want a text post, post this body and put the clip's link on the first line.

**Video:** `~/projects/terno-launch-films/renders/1080p/Terno - L What matters - 1080p.mp4`. The poster frame is `Terno - L What matters - poster.png` beside it.

**Flair:** whichever of the sub's flairs means "free, with an optional subscription". Not `[OS]`.

---

## Title

Terno: a free email app for Mac (and Windows) that keeps your mail on your computer, and shows you only the email that needs you

## Body

I'm the developer. Terno is an email app for Mac (Apple chip or Intel, macOS 13 or later), Windows and Linux. The email app is free, with no account and no sign-up, and your mail stays on your computer.

**Problem**

I have four inboxes, and the emails that mattered kept getting buried under receipts and newsletters. Terno puts Gmail (Google Workspace and school accounts included), Outlook (Microsoft 365 work and school too), iCloud and any IMAP account in one keyboard-first window, and keeps a searchable copy on your computer.

**What's free, with no AI at all**

- One inbox for every account, and every row says which account it's for, so you never reply from the wrong one.
- Search every account, archive included, as you type, even offline. About 10 ms from a keystroke to results, even with 50,000 conversations.
- Archive one promotion, and Terno offers to archive every one like it, plus whatever comes next. A plain rule, not AI. One key, one undo.
- Everything from the keyboard, a command palette, snippets (⌘;), and sign-in codes with a copy button right on the message.
- Copy a link to any email, paste it into Notes or your to-do app, and a click opens that email in Terno.
- Six designs and twenty-four color themes, light and dark.
- Claude Code, Codex, Cursor or Claude Desktop can read your mail through Terno, on your computer. They can only read unless you allow more.

**"What matters"** *(this part is AI, and it's in Pro)*

This is the thing I built Terno for. It reads your email as it arrives and lists only what needs you, one plain sentence each, with when: "Review Joaquín's draft, by Friday." "You said you'd call Emma." "Javier is waiting on your answer about the payments API." What you missed comes first, then what's due today and who's waiting on you, then the week ahead.

- Write "I'll send it Tuesday" in a reply, and it's on the list for Tuesday.
- Newsletters fold into one row at the end. A bill that's already paid gets no line at all.
- Press D when something's done. When nothing's left, it tells you: "You're free until 3:00 PM."
- When someone is waiting on you, a reply is ready under their message, in your voice, for you to edit and send. Terno's AI never sends an email on its own.

Your Inbox still has everything. "What matters" is a view on top of it, and you can leave any account out of it, or out of AI entirely.

**Why not Apple Intelligence or a local model?**

I tested Apple's on-device model on Terno's own tasks (macOS 26, this month). About half the summaries it wrote held a claim that could make you act wrongly. Two in three of its drafts added a fact or a promise you never made. It put mail in the right category about 3 times in 10. "What matters" didn't fit in its 4,096-token window at all. In email, a wrong summary is worse than none.

A local model that's good enough needs gigabytes of memory and a busy GPU, all day, just so your email app can read your mail. I don't want my email app to do that to my computer, and I don't think you do either.

So Pro runs on Claude and OpenAI models, each chosen for its job by testing on real mail. They're far more accurate at finding what needs you, much better at drafting in your voice, and they sort mail the way you asked. If you'd still rather use your own Claude or OpenAI key, or a local model, that's in Settings → AI, and it doesn't need Pro.

**Comparison**

*Apple Mail:* it's already on your Mac, and it's native. Terno is better at searching across accounts, at the keyboard, and at clearing out the mail you don't need.

*Mimestream:* better if you only use Gmail. It speaks the Gmail API and has years of polish. Terno covers Outlook, iCloud and IMAP too, and the app is free (Mimestream is $49.99 a year).

*Spark:* better if you need Android, iPad or shared team inboxes today, and its servers give it real push. Terno has no server that holds your mail or your logins: it syncs straight from your computer to your provider.

*Roost:* native Swift, pay once, and it has an iPhone app and a calendar today. Terno's app is free, and it runs on macOS 13 and on Windows. Gmail, Google Workspace and school accounts sign in with Google's own sign-in, with no app passwords: Google verified the app, and it passed Google's security assessment.

*About Electron:* yes, Terno is Electron, and I know how this sub feels about that. Here's what it costs, measured on 1.1.8 on my M2 Max. Memory at rest is about 310 MB with 3,000 conversations and about 460 MB with 50,000, with every process added up the way Activity Monitor counts it and AI off. It takes about 1 second from opening it to an inbox that takes keys, and about 10 ms from a keystroke to search results. Lists are virtualized, and nothing runs while it's idle. If it ever feels slow, tell me where and I'll treat it as a bug.

**Pricing**

The email app is free, for personal and work email, for good. Pro adds the AI: $11.99 a month or $94.99 a year (about $7.92 a month), one subscription for all your accounts, with a 14-day money-back guarantee. https://terno.app

**Trust**

- Don't take my word for any of this: the code is public on GitHub, under the Business Source License. Read what it stores and what it sends: https://github.com/luisiacc/terno
- Every connection the app makes, and why: https://terno.app/privacy/#connections. LuLu or Little Snitch will tell you whether that list is honest.
- Signed and notarized by Apple (`spctl -a -vv /Applications/Terno.app`).
- Your mail, the addresses you write to and the search index live on your computer. With Pro, each AI feature sends only the text it needs to Anthropic or OpenAI through Terno's relay, which keeps none of it. Spam never reaches the AI.
- It's the email client I use every day for my own mail, so it's not going anywhere.

**Not done yet**

- The iPhone app is coming in the next few weeks. Android isn't planned yet. Until then, your phone's mail app keeps working with the same accounts, and everything you archive or file syncs back.
- There's no calendar. Invitations in iCloud and other IMAP accounts get Accept, Maybe and Decline right in the email. For Gmail and Outlook invitations, answer in their own calendar for now.
- Send later needs Terno open at the time it sends. If it's closed, the email goes out when you open it.
- Shared or delegated Microsoft mailboxes aren't supported.

Questions, bug reports and odd IMAP setups very welcome.
