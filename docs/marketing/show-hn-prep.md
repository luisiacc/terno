# Show HN: prep kit (write the post yourself)

HN's moderators now ask that a Show HN be written by hand, with no LLM generating or even editing it, and readers there spot and flame LLM phrasing. So this file has no post text. It holds the facts, the questions your text should answer, what to leave out, and what people will ask. Write the title and the text yourself, in your own voice, rough is fine.

## Submission fields

- **Title:** starts with `Show HN: `, at most 80 characters. Name the thing and say plainly what it is. No adjectives like "fast", "beautiful", "AI-powered", no "for you". HN strips some words and may edit titles that read like marketing.
- **URL:** `https://terno.app` (the download is right there: no sign-up, no email, no account). Put the GitHub link in the text, not as the URL.
- **Text:** shows above the thread. If it doesn't appear, post it as the first comment.
- **Earlier HN threads:** none. Algolia has no story or comment about Terno (checked 2026-12-15), so there's nothing to link.

## Questions your text should answer

Answer them in this order, in a few short paragraphs. Plain sentences, no bold headings, no bullet lists of features.

1. **What is it?** One sentence a stranger understands: what kind of app, which platforms, which accounts.
2. **Why did you build it?** Your own story: four inboxes, the email that mattered getting buried. What you tried before and why it didn't work for you.
3. **What's different?** Pick two or three things, not ten. Good candidates for this crowd: mail and search index stay on your machine, with no server in the middle; search at 50k conversations; the "What matters" idea; the MCP access for coding agents.
4. **How is it built?** HN likes this part most. A few concrete details (see the fact sheet).
5. **What does it cost, and what's free?** One flat sentence. The app is free, AI is a paid subscription, or bring your own key.
6. **What's not done, and what feedback do you want?** Be specific about what you'd like people to try.

## Fact sheet (check each is still true on the day)

**What ships**
- Desktop: macOS 13+ (Apple chip and Intel, separate builds, signed and notarized), Windows 10+ through the Microsoft Store, Linux `.deb` and `.rpm`. Electron.
- Accounts: Gmail and Google Workspace (Google's own sign-in, app verified by Google, CASA assessment passed 2026-11-30), Outlook and Microsoft 365, iCloud, any IMAP.
- No phone app yet (iPhone on TestFlight, internal only).
- Started 2026-10-22. You use it every day for your own mail.

**Free, no AI**
- Unified inbox, each row shows its account.
- Search across every account and folder, offline: about 10 ms from keystroke to results at 50,000 conversations.
- "Archive one promotion, offer to archive all like it": a plain rule, not AI.
- Keyboard-first, command palette, snippets, sign-in-code copy, copy-link-to-email.
- Coding agents (Claude Code, Codex, Cursor, Claude Desktop) can read your mail through a local MCP server, read-only unless you allow more.

**Pro (AI)**
- "What matters": a list of only what needs you, one sentence each with when; your own promises ("I'll send it Tuesday") become items.
- Reply drafts in your voice; AI never sends mail by itself.
- $11.99/month or $94.99/year. Or your own Claude/OpenAI key, or a local model, without Pro.
- Calls go through Terno's relay to Anthropic/OpenAI; the relay keeps nothing. Spam never reaches AI.

**Technical details people may like**
- Mail syncs straight from your computer to the provider; there is no Terno server holding mail or logins.
- SQLite store on desktop, built and tested to stay fast at 50k+ conversations; perf gates in CI.
- Virtualized lists, nothing runs while idle (no timers, no polling where an event exists).
- No lazy loading anywhere: one plain bundle; launch to an inbox that takes keys in about 1 s.
- Memory on 1.1.8, M2 Max, every process added up like Activity Monitor, AI off: about 310 MB at 3,000 conversations, about 460 MB at 50,000.
- Apple Intelligence benchmark (plan 336): on Terno's own tasks, about half its summaries held a misleading claim, two in three drafts invented a fact or promise, categorization right about 3 in 10, and "What matters" didn't fit its 4,096-token window. That's why Pro uses hosted models.
- Every network connection the app makes is listed at https://terno.app/privacy/#connections.

**Code**
- https://github.com/luisiacc/terno, Business Source License. Call it "source-available", never "open source": HN will correct that immediately, and not kindly.

## Leave out (from the Reddit post)

- The comparison section (Apple Mail, Mimestream, Spark, Roost). On HN it reads as a sales sheet. If someone asks "how is this different from X", answer in the thread.
- The pricing details beyond one sentence, the money-back line, "about $7.92 a month".
- The "Trust" bullet list and "it's not going anywhere".
- Bold headings, feature bullets, quotes like "You're free until 3:00 PM."

## What people will ask (have an answer, in your own words)

- **"It's Electron."** Give the numbers above, and say where it falls short.
- **"BSL isn't open source."** Agree, say why you chose it (no resale), and what's allowed.
- **"Was this written by AI?"** The repo makes this obvious: about 6,500 commits since 2026-10-22, AGENTS.md, Codex reviews named in commit messages. Decide beforehand how you'll describe how you built it, and say it plainly, ideally in the post itself. Being upfront goes over far better than being found out in the comments.
- **"What does the relay see?"** Exactly what's sent per feature, what's logged (nothing of the content), where it runs.
- **"Why a subscription?"** Hosted model costs; bring-your-own-key is free.
- **"Why not a local model?"** The benchmark, and the RAM/GPU cost of running one all day.
- **"Linux / iPhone / Android?"** What exists today, honestly.
- **"Name clash with Tern."** Have a short answer ready.

## Before you post

- Your HN username is a person, not "terno". Put an email in your profile.
- Download and sign in on a clean machine for each platform: Mac (both chips), the Store install on Windows, the Linux packages. Gatekeeper must pass with no warnings.
- Make sure the site, the update server and the Pro relay can take a spike.
- Post on a weekday morning US time, and stay in the thread for the next several hours. Answer everyone, including the harsh ones, briefly and without getting defensive.
- Don't ask anyone to upvote or comment, and tell friends not to.
