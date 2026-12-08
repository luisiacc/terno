import type { BlogPost } from "./types";

/** Batch 2 articles: Cluster "search" (8) + Cluster "agents" (11) = 19 articles (plan 361). */
export const POSTS_BATCH_2: readonly BlogPost[] = [
  {
    slug: "read-and-search-email-offline",
    title: "How to Read and Search Your Email Offline on a Flight or Bad Wi-Fi",
    description: "Why browser webmail stalls on flights and weak Wi-Fi, how local SQLite storage keeps search and replies working offline, and what syncs once you reconnect.",
    cluster: "search",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "search",
      caption: "Local search in Terno stays active across every synced account even when Wi-Fi is off.",
    },
    tldr: "Browser webmail needs a live server call for search, attachments, and archiving, so it stalls the moment airplane mode turns on. A local-first desktop app stores synced messages and a full-text index on your computer. You can search, read, triage, and queue replies offline, and everything syncs once you land.",
    sections: [
      {
        id: "why-webmail-fails-offline",
        heading: "Why browser tabs stall as soon as Wi-Fi drops",
        blocks: [
          {
            type: "p",
            text: "Webmail depends on a live connection. Even if a browser tab caches the top of your inbox, searching an older thread or opening an archived booking needs another server call. Switching between work and personal accounts does too.",
          },
          {
            type: "p",
            text: "On a flight, in a train tunnel, or on patchy hotel Wi-Fi, simple tasks turn into spinning loaders. Typing a reply in a flaky tab also risks losing your draft if the page reloads.",
          },
        ],
      },
      {
        id: "what-works-offline",
        heading: "What works offline in a local-first desktop app",
        blocks: [
          {
            type: "p",
            text: "When your mail lives in a local SQLite database on your Mac or Linux computer, your inbox does not wait on the network. Terno indexes every message inside your sync window on disk before you board.",
          },
          {
            type: "table",
            caption: "What you can do with Wi-Fi completely turned off, and what happens once you reconnect.",
            headers: ["Action while offline", "Works without Wi-Fi", "When you reconnect"],
            rows: [
              ["Search all synced accounts (`/`) and inside threads (`⌘F`)", "Yes, full speed", "No server call needed"],
              ["Read synced messages and previously opened attachments", "Yes", "Unopened remote images stay blocked until you ask"],
              ["Archive (`E`), mark read, star, or file into categories (`L`)", "Yes, updates locally at once", "Queued changes replay to Gmail, Outlook, or IMAP in order"],
              ["Write new drafts and inline replies (`R`)", "Yes, autosaved locally", "Drafts stay safe; queued sends leave automatically"],
              ["Search mail older than your local sync window", "No, requires server", "Click **Search older mail on your servers** once online"],
            ],
          },
          {
            type: "shot",
            name: "storage-detail",
            caption: "Settings → Storage shows the local mailbox footprint kept on your computer for offline reading and search.",
          },
        ],
      },
      {
        id: "pre-flight-checklist",
        heading: "A 60-second checklist before a long flight",
        blocks: [
          {
            type: "ol",
            items: [
              "Open Terno while you still have Wi-Fi so recent mail finishes syncing across all your accounts.",
              "Open any travel PDFs, boarding passes, or hotel attachments you need on the plane so they stay cached locally.",
              "Check your sync window in `Settings → Accounts` if you want older months of a work archive searchable mid-flight.",
              "In the air, clear your inbox with `J`/`K` and `E`, write replies inline, and queue them to send when Wi-Fi returns.",
            ],
          },
          {
            type: "callout",
            title: "Your drafts and actions are never lost on a drop",
            text: "Drafts autosave straight to your local database as you type. Every archive, star, or move saves locally first, then syncs to your mail provider. If your connection drops halfway through clearing fifty threads, nothing disappears or reverts.",
          },
        ],
      },
      {
        id: "reconnecting-cleanly",
        heading: "What happens when Wi-Fi comes back",
        blocks: [
          {
            type: "p",
            text: "Once your laptop gets back online, Terno sends your queued replies and replays your archive and read-state changes to each provider. It also pulls new mail that arrived while you were offline. Your phone and webmail show every change within seconds.",
          },
          {
            type: "p",
            text: "To see how local disk storage keeps mail private and fast, read [What Does Local-First Email Mean?](/blog/what-is-local-first-email/). You can also tune your disk footprint with [How to Keep a Local Copy of Your Gmail and IMAP Mail](/blog/keep-local-copy-of-gmail-and-imap/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can I search across multiple accounts at once while offline?",
        a: "Yes. Press `/` to search across every synced Gmail, Outlook, iCloud, and IMAP account together. The local index runs on your computer without touching the network.",
      },
      {
        q: "Will replies I send offline go out later?",
        a: "Yes. Messages you send offline wait in your local queue and go out once your computer reconnects. You can edit or cancel any queued message before it leaves.",
      },
      {
        q: "Do I need Terno Pro for offline reading and search?",
        a: "No. Local storage, instant offline search, archiving, and offline composing are part of the free email app on Mac and Linux.",
      },
    ],
    related: ["keep-local-copy-of-gmail-and-imap", "search-emails-by-date-sender-attachment", "what-is-local-first-email"],
  },

  {
    slug: "find-text-inside-long-email-thread",
    title: "How to Find a Specific Line Inside a 50-Message Email Thread",
    description: "Use in-conversation find (⌘F) to jump straight to a tracking number, date, or clause in a long thread without expanding folded messages by hand.",
    cluster: "search",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Find in Conversation · Keyboard & Match Rules",
      subtitle: "Search inside long plain-text and HTML threads without losing your scroll position",
      rows: [
        { label: "Open find bar", value: "⌘F (Ctrl+F on Linux)", note: "Works even when focus is inside an HTML email" },
        { label: "Step matches", value: "⌘G / ⇧⌘G or Enter", note: "Wraps cleanly through the open thread" },
        { label: "Matching", value: "Substring + accent-folded", note: "Spans inline HTML tags and opens folded replies when needed" },
      ],
    },
    tldr: "Press `⌘F` (`Ctrl+F` on Linux) inside any open conversation to search that thread instead of your whole inbox. Terno searches both plain-text and HTML bodies and steps through matches with `⌘G` and `⇧⌘G`. If a phrase only appears inside a folded earlier reply, Terno expands that message for you.",
    sections: [
      {
        id: "why-inbox-search-is-only-half",
        heading: "Why inbox search gets you to the thread, not the sentence",
        blocks: [
          {
            type: "p",
            text: "Global search gets you to the right conversation fast. Still, a contract thread, incident report, or trip itinerary can hold thirty to fifty messages. Scrolling past repeated signatures and collapsed quotes to find one confirmation code or dollar amount wastes minutes.",
          },
          {
            type: "p",
            text: "Standard browser find struggles with email for two reasons. It scans your sidebar and inbox list along with the open thread, and it often misses text inside sandboxed HTML frames or styled inline spans.",
          },
        ],
      },
      {
        id: "how-in-thread-find-works",
        heading: "How in-conversation find works in Terno",
        blocks: [
          {
            type: "p",
            text: "With a conversation open, press `⌘F` (or `Ctrl+F` on Linux). A slim find bar opens right beneath the reader toolbar without shifting the layout.",
          },
          {
            type: "ul",
            items: [
              "**Starts where you are reading:** the first match sits at or below your current scroll position. Pressing `⌘F` halfway down a long email does not yank you back to the top.",
              "**Finds substrings and folded accents:** typing `cafe` matches `Café`. Typing `$425` still matches even if the HTML splits the currency sign and digits across separate `<span>` tags.",
              "**Unfolds collapsed messages only when needed:** if none of the open messages contain your phrase, Terno expands the first collapsed reply that holds it. It never pops open twenty old replies on your first keystroke.",
              "**Pre-fills from your selection:** highlight a short phrase in an email and press `⌘F` to search for it right away.",
              "**Keeps your place on close:** press `Esc` or click **Done** to clear highlights and stay scrolled at your last match.",
            ],
          },
        ],
      },
      {
        id: "reader-find-shortcuts",
        heading: "Shortcuts for stepping through long threads",
        blocks: [
          {
            type: "keys",
            items: [
              { keys: ["⌘", "F"], join: "chord", label: "Open Find in conversation (or re-select the find box)" },
              { keys: ["⌘", "G"], join: "chord", label: "Jump to the next match in the thread" },
              { keys: ["⇧", "⌘", "G"], join: "chord", label: "Jump to the previous match" },
              { keys: ["Enter"], label: "Step forward while the find box is focused (⇧Enter steps back)" },
              { keys: ["Esc"], label: "Close the find bar and stay at the current scroll position" },
            ],
          },
          {
            type: "shot",
            name: "shortcuts-detail",
            caption: "Press ? in Terno to view every reader and search shortcut, including ⌘F, ⌘G, and ⇧⌘G.",
          },
        ],
      },
      {
        id: "when-you-forgot-the-word",
        heading: "When you remember the decision, not the exact wording",
        blocks: [
          {
            type: "p",
            text: "In-thread find is exact and instant when you know a word, number, or name. Sometimes a 50-message chain uses three different terms for the same deadline. Try an operator query (see [How to Search Emails by Date, Sender, and Attachment](/blog/search-emails-by-date-sender-attachment/)). With Terno Pro or your own AI model, you can also summarize the thread to pull out decisions and dates in one card (see [How to Summarize Long Email Threads](/blog/summarize-long-email-threads/)).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does ⌘F work inside richly formatted HTML newsletters and receipts?",
        a: "Yes. Terno forwards `⌘F`, `⌘G`, and `⇧⌘G` out of sandboxed HTML email frames. It also searches across inline formatting tags so styled prices, tracking codes, and table cells match.",
      },
      {
        q: "What happens if I opened the thread from a global `/` search?",
        a: "Your global search highlights pause while the `⌘F` bar is open, so you only see one set of marks at a time. When you close the find bar, the global marks return without moving your scroll position.",
      },
      {
        q: "Does Find in conversation work offline and in the free app?",
        a: "Yes. It runs locally in the free email app on Mac and Linux, with no internet connection or AI required.",
      },
    ],
    related: ["search-emails-by-date-sender-attachment", "summarize-long-email-threads", "essential-email-keyboard-shortcuts"],
  },

  {
    slug: "why-email-apps-feel-slow",
    title: "Why Your Email App Feels Slow (and What Makes Desktop Mail Fast)",
    description: "Why email clients lag: server round-trips, huge DOM lists, offset pagination, and blocking background jobs, and how measured budgets fix each one.",
    cluster: "search",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Measured Desktop Mail Latency (50,000+ Messages)",
      subtitle: "Enforced performance budgets on an M-series Mac across 8 synced accounts",
      rows: [
        { label: "Warm launch to first mail", value: "~0.5 s", note: "Packaged desktop app from local SQLite" },
        { label: "Backend search RPC", value: "~0.7 ms typical", note: "≤ 5 ms p95 target across 50,000+ messages" },
        { label: "Holding j to move down", value: "~1 ms commit", note: "≤ 33 DOM rows mounted while scrolling 2,000 threads" },
      ],
    },
    tldr: "Most email apps feel sluggish for four reasons: remote server search, thousands of rows in the DOM, blocking sync work, and slow offset queries. Storing mail in local SQLite, virtualizing the list, and testing strict millisecond budgets keeps email fast.",
    sections: [
      {
        id: "four-bottlenecks",
        heading: "The four reasons email clients lag",
        blocks: [
          {
            type: "p",
            text: "Slow email is rarely about your laptop hardware. A modern Mac or Linux machine can scan tens of thousands of records in under a millisecond if software lets it. Mail apps feel heavy when four common shortcuts pile up:",
          },
          {
            type: "ol",
            items: [
              "**Remote search round-trips:** every keystroke waits 150–600 ms for a cloud server to parse, query, and send JSON back. That lag breaks your typing rhythm.",
              "**Unbounded DOM lists:** rendering hundreds or thousands of message rows at once forces the browser engine to lay out huge trees on every scroll or click.",
              "**Offset pagination (`LIMIT 50 OFFSET 10000`):** SQL databases have to walk and discard every earlier row as you page deeper into an archive.",
              "**Blocking the UI during background work:** importing a large folder, rebuilding an index, or archiving 5,000 messages in one giant transaction stalls clicks and keystrokes for seconds.",
            ],
          },
        ],
      },
      {
        id: "measured-benchmarks",
        heading: "What fast looks like when every hot path has a budget",
        blocks: [
          {
            type: "p",
            text: "Speed has to be built in from the start. Terno tests every hot path against a seeded **50,000+ message mailbox across 8 accounts** with realistic bodies, long threads, and shared timestamps. Here are the measured numbers from `docs/PERFORMANCE.md`:",
          },
          {
            type: "table",
            caption: "Measured latencies enforced by automated performance tests on an M-series Mac.",
            headers: ["Operation", "Budget (p95)", "Typical measured"],
            rows: [
              ["Warm app launch → first mail painted", "Packaged smoke", "~0.5 s"],
              ["Open a view or page deep (keyset pagination)", "≤ 5 ms", "~0.3 ms"],
              ["Backend search RPC while typing (50k+ messages)", "≤ 5 ms", "~0.7 ms"],
              ["Renderer keystroke → results painted (3,000 threads)", "≤ 100 ms", "~9 ms p50 · ~20 ms p95"],
              ["Full-text search fallback on SQLite FTS5", "≤ 25 ms", "0.05–20 ms"],
              ["Holding `j` to move selection (300 presses)", "≤ 16 ms", "~1 ms commit"],
              ["DOM rows mounted while scrolling 2,000 threads", "Bounded", "≤ 33 rows"],
              ["Select-all archive of 18,792 threads (longest stall)", "≤ 50 ms", "~24 ms stall · ~0.5 ms list RPC"],
            ],
          },
          {
            type: "shot",
            name: "inbox-atelier",
            caption: "A virtualized message list keeps DOM rows bounded to 33 or fewer while scrolling across thousands of threads.",
          },
        ],
      },
      {
        id: "how-the-architecture-works",
        heading: "Four techniques that keep the app responsive at 50,000+ messages",
        blocks: [
          {
            type: "ul",
            items: [
              "**Local SQLite and a compact prefix index:** your durable archive sits in SQLite with FTS5. A small in-memory prefix index (~39 MiB RAM, built in ~1.3 s in the background) answers keystrokes in under a millisecond.",
              "**Keyset pagination instead of offsets:** paging deep into a category or archive jumps straight to the last row’s timestamp and ID index. Deep pages stay around ~0.3 ms instead of slowing down as you scroll.",
              "**Virtualized rows and isolated re-renders:** scrolling 2,000 threads mounts at most 33 DOM rows. Moving selection with `j` re-renders about 3 rows, and switching color themes repaints with 0 row renders.",
              "**Time-sliced background work:** heavy jobs like first-sync imports, index builds, and bulk archives yield between small slices. Search and scrolling stay responsive even during a 14,000-message import.",
            ],
          },
        ],
      },
      {
        id: "why-speed-changes-habits",
        heading: "Why sub-millisecond speed changes how you use email",
        blocks: [
          {
            type: "p",
            text: "When opening your inbox takes half a second and searching 50,000 emails finishes as you type, you stop leaving forty messages in your Inbox as reminders. You archive right away because finding any thread later takes a second. To see how the search index works, read [How to Search 50,000+ Emails Without Waiting for the Server](/blog/search-50000-emails-instantly/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does an Electron desktop app have to feel slow or heavy?",
        a: "No. Most desktop slowness comes from remote round-trips, huge DOM trees, and extra re-renders. Local SQLite storage, 33 or fewer mounted rows, and sliced background work give Terno ~0.5 s warm starts and ~1 ms selection updates.",
      },
      {
        q: "Does speed drop once I add five or eight email accounts?",
        a: "No. Terno’s performance tests seed 50,000+ messages across 8 accounts. Multi-account queries, unread counts, and category views stay under 5 ms p95 even on large unified mailboxes.",
      },
    ],
    related: ["search-50000-emails-instantly", "email-app-battery-and-memory-usage", "what-is-local-first-email"],
  },

  {
    slug: "search-50000-emails-instantly",
    title: "How to Search 50,000+ Emails Without Waiting for the Server",
    description: "How local full-text search pairs a ~39 MiB in-memory prefix index with SQLite FTS5 to search 50,000+ messages in under a millisecond, plus when to query the server.",
    cluster: "search",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "search-detail",
      caption: "Typing in Terno highlights matches across every synced account as each keystroke arrives.",
    },
    tldr: "Waiting on your mail provider for every query makes a multi-year archive slow to search. Terno keeps synced mail locally with a compact prefix index (~39 MiB RAM) backed by SQLite FTS5. Backend search answers in about **0.7 ms** across 50,000+ messages, and results paint in about **9 ms** median.",
    sections: [
      {
        id: "two-layer-local-search",
        heading: "How two-layer local search stays fast on huge archives",
        blocks: [
          {
            type: "p",
            text: "Full-text search on a large mailbox faces a trade-off. Disk indexes can hesitate on the first two letters of a word, while holding every raw email body in RAM would eat gigabytes.",
          },
          {
            type: "p",
            text: "Terno splits the work into two local layers on your computer:",
          },
          {
            type: "ul",
            items: [
              "**Instant prefix index in RAM (~39 MiB at 50k+ messages):** builds in the background in about **1.3 seconds**, with stalls under 12 ms. It answers keystrokes (`p`, `pr`, `pre`, `presupuesto`) in ≤ 0.2 ms cold and ≤ 0.1 ms warm, and handles phrases in 0.2–2 ms.",
              "**SQLite FTS5 durable fallback (≤ 25 ms p95):** lives inside your local SQLite mailbox file on disk. It handles complex queries and covers search right after launch while the instant index warms up.",
            ],
          },
        ],
      },
      {
        id: "numbers-on-50k-mailbox",
        heading: "Real numbers on a 50,000+ message mailbox",
        blocks: [
          {
            type: "table",
            caption: "Search timings measured across 50,000+ messages in 8 accounts on an M-series Mac.",
            headers: ["Search path", "Target (p95)", "Typical measured"],
            rows: [
              ["Instant index engine (every keystroke)", "≤ 2 ms cold · ≤ 1 ms warm", "≤ 0.2 ms · ≤ 0.1 ms"],
              ["Instant index phrase match", "≤ 5 ms", "0.2–2 ms"],
              ["Backend search RPC end to end", "≤ 5 ms", "~0.7 ms"],
              ["SQLite FTS5 fallback", "≤ 25 ms", "0.05–20 ms"],
              ["Renderer keystroke → results painted (3,000 threads)", "≤ 100 ms", "~9 ms p50 · ~20 ms p95"],
              ["Search while importing 14k messages + bulk filter", "≤ 45 ms", "~35 ms"],
            ],
          },
          {
            type: "shot",
            name: "find-detail",
            narrow: true,
            caption: "A single query returns threads across multiple synced accounts side by side with clear account labels.",
          },
        ],
      },
      {
        id: "narrowing-a-large-archive",
        heading: "Narrowing 50,000 messages down to one email",
        blocks: [
          {
            type: "p",
            text: "Even with instant search, a broad word like `invoice` or `flight` can match hundreds of threads across five years. Combine short operators to isolate the thread you need in one pass:",
          },
          {
            type: "code",
            label: "Three high-precision queries for large archives",
            copyable: true,
            code: "from:stripe has:attachment after:2025-01-01 before:2026-01-01\nin:all subject:\"lease\" -is:bulk\nfrom:alex,sam account:work after:90d",
          },
          {
            type: "p",
            text: "Two defaults help here. Plain `/` search checks Inbox, Archive, folders, Spam, and Trash together so nothing stays hidden. Add `in:all` to search every folder except Spam and Trash, and use a comma (`from:alex,sam`) for any-of matching. See the full operator list in [How to Search Emails by Date, Sender, and Attachment](/blog/search-emails-by-date-sender-attachment/).",
          },
        ],
      },
      {
        id: "reaching-older-server-mail",
        heading: "What if an email is older than your local sync window",
        blocks: [
          {
            type: "p",
            text: "If you set a shorter sync window to save SSD space, local search covers everything inside that window right away. When you need a ten-year-old message that is not on disk yet, Terno queries your mail server on demand and pulls matching threads into your local store.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "How much memory does indexing 50,000 emails use?",
        a: "In Terno’s 50k-message test across 8 accounts, the instant in-memory index uses about **39 MiB** of RAM (budget ≤ 64 MiB). It builds in the background in roughly 1.3 seconds.",
      },
      {
        q: "Does local search freeze while a big folder is syncing?",
        a: "No. Sync imports run in budgeted background slices. Even during a 14,000-message import with bulk filter evaluation running, search stays around ~35 ms (budget ≤ 45 ms).",
      },
      {
        q: "Are partial word prefixes matched as I type?",
        a: "Yes. Words match from their start (`pres` finds `presupuesto`), and accents and case fold automatically (`jose` finds `José`).",
      },
    ],
    related: ["why-email-apps-feel-slow", "search-emails-by-date-sender-attachment", "find-old-archived-emails"],
  },

  {
    slug: "keep-local-copy-of-gmail-and-imap",
    title: "How to Keep a Local Copy of Your Gmail and IMAP Mail on Your Computer",
    description: "Syncing Gmail, Outlook, iCloud, and IMAP directly to SQLite on Mac or Linux gives you offline access, fast search, and clear disk control.",
    cluster: "search",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "storage-detail",
      caption: "Settings → Storage reports the exact disk space your local SQLite mailbox uses on your computer.",
    },
    tldr: "Keeping a local copy of Gmail, Outlook, and IMAP mail means your computer syncs straight with your mail servers and stores messages in SQLite on disk. You get offline reading, sub-millisecond search, and exact disk totals in `Settings → Storage`, with no extra cloud holding your inbox.",
    sections: [
      {
        id: "why-keep-local-copy",
        heading: "Why a local copy matters even when you trust your mail provider",
        blocks: [
          {
            type: "p",
            text: "Cloud mailboxes work fine until Wi-Fi drops, a work account closes after you leave a job, or you need to search four accounts at once. Keeping a live local copy on your Mac or Linux computer solves three problems at once:",
          },
          {
            type: "ul",
            items: [
              "**Instant access offline:** every synced message and search index sits on your SSD instead of behind a login screen and network round-trip.",
              "**One searchable store across providers:** Gmail, Outlook, iCloud, Fastmail, and self-hosted IMAP accounts all live in one local database so one search covers all of them.",
              "**No middleman cloud:** your computer talks straight to your mail servers, never through an app vendor’s proxy server.",
            ],
          },
          {
            type: "shot",
            name: "unified-detail",
            caption: "Gmail, Outlook, iCloud, and IMAP accounts sync directly to one local database and unified list.",
          },
        ],
      },
      {
        id: "where-mail-lives-on-disk",
        heading: "Where Terno stores your local mailbox and credentials",
        blocks: [
          {
            type: "p",
            text: "Everything Terno stores sits inside one profile folder on your computer, keeping your messages separate from your sign-in secrets:",
          },
          {
            type: "table",
            caption: "Local storage locations and security defaults on macOS and Linux.",
            headers: ["Item", "macOS", "Linux"],
            rows: [
              ["Mailbox SQLite database, rules, drafts, cache", "`~/Library/Application Support/Terno`", "`~/.config/Terno` (or `$XDG_CONFIG_HOME/Terno`)"],
              ["OAuth tokens and IMAP passwords", "Encrypted in profile, key in macOS Keychain (`Terno Safe Storage`)", "Encrypted in profile, key in your Linux keyring"],
              ["Disk usage breakdown", "`Settings → Storage`", "`Settings → Storage`"],
              ["Full removal", "Remove an account in `Settings → Accounts` or delete the profile folder", "Same: per-account removal wipes that account’s mail and tokens"],
            ],
          },
        ],
      },
      {
        id: "choosing-a-sync-window",
        heading: "Balancing disk space against full history with sync windows",
        blocks: [
          {
            type: "p",
            text: "Text email is compact. Tens of thousands of messages often take a few hundred megabytes in SQLite, while attachments make up most of a mailbox’s size. Terno downloads attachment files only when you open them, instead of pulling gigabytes of old videos during first sync.",
          },
          {
            type: "p",
            text: "In `Settings → Accounts`, pick how far back each account syncs locally. Keep full history for your main personal or work account, and use a shorter window for a noisy alerts inbox.",
          },
        ],
      },
      {
        id: "back-up-your-computer-normally",
        heading: "How local mail fits with your regular computer backups",
        blocks: [
          {
            type: "p",
            text: "Your mailbox sits in your standard user application-support folder. Time Machine on macOS and regular home-folder backups on Linux include your local archive, unsent drafts, snippets, and rules automatically. Removing an account in `Settings → Accounts` wipes its local messages, cached pictures, and tokens without touching your mail server.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "If I delete or archive an email in Terno, does it change on Gmail or my IMAP server?",
        a: "Yes. Terno runs two-way sync with your mail provider. Archiving, marking read, moving, and sending sync back so your phone stays in step. Removing an account in `Settings → Accounts` deletes only the local copy on your computer and leaves your server mailbox intact.",
      },
      {
        q: "How much disk space does a 50,000-message mailbox take?",
        a: "Plain text, HTML bodies, headers, and the SQLite FTS5 index are compact compared to raw attachments. You can inspect the exact megabytes used per account anytime in `Settings → Storage`.",
      },
      {
        q: "Does Terno work with both Gmail OAuth and standard IMAP accounts?",
        a: "Yes. You can keep local copies of Gmail, Outlook/Microsoft 365, iCloud, Fastmail, Yahoo, Zoho, Proton Bridge, and custom IMAP accounts side by side in the free app.",
      },
    ],
    related: ["what-is-local-first-email", "read-and-search-email-offline", "multiple-gmail-accounts-mac-linux"],
  },

  {
    slug: "gmail-sync-delays-and-rate-limits",
    title: "How to Deal With Sync Delays and Rate Limits on Large Gmail Accounts",
    description: "Why huge Gmail accounts stall in desktop mail apps: API quota units, Retry-After cooldowns, and flag backlogs, and how arrival-first syncing fixes them.",
    cluster: "search",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Gmail Sync Pacing & Arrival-First Catch-Up",
      subtitle: "How desktop mail clients keep new mail flowing during large historical backfills",
      rows: [
        { label: "Common bottleneck", value: "Gmail per-user quota", note: "Bursting full-message GETs triggers 429 / Retry-After" },
        { label: "Priority order", value: "New arrivals first", note: "Fresh mail peeks ahead of old backfill chunks" },
        { label: "Bad-message isolation", value: "Held without blocking", note: "One malformed message never stalls the whole inbox" },
      ],
    },
    tldr: "Large Gmail accounts stall in desktop apps when first-sync backfills or huge label edits burn through Gmail’s per-user API quota. New mail then gets stuck at the back of the queue. Arrival-first syncing, paced requests, and isolating broken messages keep fresh mail showing up right away while history catches up.",
    sections: [
      {
        id: "why-large-gmail-stalls",
        heading: "Why a 100,000-message Gmail account can suddenly stop updating",
        blocks: [
          {
            type: "p",
            text: "Gmail enforces strict per-user API rate limits measured in quota units per second. Listing messages is cheap, but fetching full bodies or re-checking thousands of flags burns that budget fast.",
          },
          {
            type: "p",
            text: "When a desktop mail app treats old history and brand-new mail as one queue, three problems show up:",
          },
          {
            type: "ul",
            items: [
              "**New verification codes arrive late:** your client is busy downloading messages from three years ago while a sign-in email sits waiting in Inbox.",
              "**Rate-limit loops (`429 Too Many Requests`):** aggressive parallel retries hit Google’s cooldown repeatedly instead of honoring `Retry-After` and pacing steadily.",
              "**Bulk edits block fresh mail:** archiving 10,000 promotions at once creates thousands of flag updates. That backlog clogs the sync loop before it checks for new arrivals.",
            ],
          },
        ],
      },
      {
        id: "how-arrival-first-sync-works",
        heading: "How arrival-first syncing keeps new mail at the front",
        blocks: [
          {
            type: "p",
            text: "Any email app’s first job is delivering new mail on time. Terno’s Gmail sync follows four rules so a huge archive never hides today’s inbox:",
          },
          {
            type: "table",
            caption: "Sync failure modes on large Gmail mailboxes and how arrival-first design avoids them.",
            headers: ["Failure mode", "What naive clients do", "How Terno handles it"],
            rows: [
              ["First sync of years of mail", "Download oldest-to-newest or block arrivals until backfill ends", "Peeks at fresh Gmail history between backfill chunks so new mail lands immediately"],
              ["Gmail API rate limits", "Hammer endpoints in parallel until blocked for minutes", "Paces requests within per-user quota and respects `Retry-After` cooldowns"],
              ["Huge flag or label backlog", "Drains every pending flag update before checking new mail", "Checks fresh arrivals ahead of background flag updates"],
              ["One corrupted or over-limit MIME email", "Abort the whole batch and retry the same failing cursor forever", "Records a per-message capture repair or holds that single item while siblings continue"],
            ],
          },
        ],
      },
      {
        id: "practical-tips-for-huge-gmail",
        heading: "Practical steps if your Gmail account is huge",
        blocks: [
          {
            type: "ol",
            items: [
              "**Start with a modest sync window:** if you have 15 years of Gmail, syncing the last 1–2 years first finishes fast. Older mail stays reachable on demand through server search.",
              "**Avoid running three desktop clients against the same Gmail account at once:** every connected app shares Google’s per-user quota for that Gmail address.",
              "**Watch for bulk webmail rules:** labeling 50,000 threads in Gmail’s web UI creates a huge history burst that every connected device must sync.",
              "**Keep Terno open during first catch-up:** once the initial backfill ends, ongoing sync uses small history deltas and barely touches your quota.",
            ],
          },
        ],
      },
      {
        id: "gmail-api-vs-imap",
        heading: "Direct Gmail API sync vs. generic IMAP for Gmail",
        blocks: [
          {
            type: "p",
            text: "Generic IMAP treats Gmail labels as separate folders. A single message with three labels can download three times, multiplying bandwidth and quota use. Terno talks to Gmail through Gmail’s API, keeping labels, archive state, and thread IDs accurate without duplicates. For multi-account tips, see [How to Use Multiple Gmail Accounts on Mac and Linux](/blog/multiple-gmail-accounts-mac-linux/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Will a massive Gmail first sync stop me from receiving 2FA codes today?",
        a: "No. Terno checks for new messages between historical backfill chunks. Fresh inbox mail appears right away while older messages finish syncing in the background.",
      },
      {
        q: "Can one broken email attachment freeze my whole Gmail sync?",
        a: "No. Messages that hit MIME depth or part limits are held aside as per-message capture repairs, visible in Settings with a retry button. The rest of your inbox keeps syncing.",
      },
      {
        q: "Why did my Gmail sync slow down right after I archived 15,000 old messages?",
        a: "Bulk label edits create a large history delta on Gmail’s servers. Paced syncing spreads those updates within Google’s quota while letting new incoming mail jump to the front.",
      },
    ],
    related: ["multiple-gmail-accounts-mac-linux", "keep-local-copy-of-gmail-and-imap", "email-app-battery-and-memory-usage"],
  },

  {
    slug: "find-old-archived-emails",
    title: "How to Find Old Emails You Archived Years Ago",
    description: "Why archived messages disappear from Inbox, how Archive differs from All Mail and Trash, and how to search local and older server mail in seconds.",
    cluster: "search",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "find-detail",
      caption: "Searching across all synced accounts pulls archived work and personal threads into one list.",
    },
    tldr: "Archiving an email removes the Inbox label without deleting the message. Press `/` in Terno to search Inbox, Archive, Sent, folders, Spam, and Trash at once. Add `in:all` to skip Spam and Trash, or query your mail server directly if the message is older than your local sync window.",
    sections: [
      {
        id: "where-archived-mail-goes",
        heading: "Where archived emails go (Gmail, Outlook, and IMAP)",
        blocks: [
          {
            type: "p",
            text: "Many people hesitate to archive because they are not sure where the message goes. Mail providers store archived mail in two slightly different ways:",
          },
          {
            type: "table",
            caption: "How each major mail provider stores archived conversations.",
            headers: ["Provider", "What Archive does", "Where to find it later"],
            rows: [
              ["Gmail / Google Workspace", "Removes the `INBOX` label; keeps the message in `All Mail`", "Search (`/`), `All Mail`, or any category/label it belongs to"],
              ["Outlook / Microsoft 365", "Moves the message into the `Archive` folder", "Search (`/`) or the `Archive` folder"],
              ["iCloud, Fastmail, and IMAP", "Moves the message into the account’s `Archive` mailbox", "Search (`/`) or `Archive`"],
              ["Trash / Spam (different)", "Auto-purged by most providers after 30 days", "Never use Trash as storage; use Archive instead"],
            ],
          },
        ],
      },
      {
        id: "searching-archive-fast",
        heading: "Search across Archive and every account in one step",
        blocks: [
          {
            type: "p",
            text: "In Terno, you never have to switch into an Archive folder first. Press `/` from anywhere and start typing a name, company, domain, or attachment type.",
          },
          {
            type: "shot",
            name: "search",
            caption: "Ordinary / search covers Archive, folders, Spam, and Trash by default; add in:all to skip Spam and Trash.",
          },
          {
            type: "p",
            text: "Plain `/` search includes Inbox, Archive, Sent, folders, Spam, and Trash across every synced account. A warranty receipt archived two years ago shows up right beside recent mail. If Spam or Trash results add noise, add `in:all` to search everything except Spam and Trash.",
          },
          {
            type: "code",
            label: "Useful queries for digging up old archived mail",
            copyable: true,
            code: "in:all from:delta has:attachment before:2025-01-01\nin:all tax,1099,w2 after:2024-01-01 before:2025-05-01\nin:all account:personal warranty,receipt,serial",
          },
          {
            type: "callout",
            title: "Use commas instead of OR",
            text: "In Terno’s search bar, a comma means any of (`warranty,receipt,serial` or `from:ana,bob`). `OR` is treated as a regular word rather than an operator.",
          },
        ],
      },
      {
        id: "older-than-local-window",
        heading: "Finding mail older than your local sync window",
        blocks: [
          {
            type: "p",
            text: "What if you only sync the last year or two on your laptop and need a lease from 2019? You do not need to open webmail.",
          },
          {
            type: "ol",
            items: [
              "Search locally first with `/` to see if the thread is already on disk.",
              "If it is older than your sync window, run remote server search or click **Search older mail on your servers** in [Ask your mail](/blog/ask-questions-about-your-emails/). Terno queries your mail provider on that click.",
              "Matching threads download to your local store so you can read, print, or reply right away.",
            ],
          },
        ],
      },
      {
        id: "if-you-still-cannot-find-it",
        heading: "Three reasons an old email still does not show up",
        blocks: [
          {
            type: "ul",
            items: [
              "**Different email address:** check whether it arrived at an old personal Gmail, an iCloud alias, or a previous domain you have not connected yet.",
              "**Text trapped inside a scanned PDF:** full-text search indexes message text and attachment file names. If a number sits inside a scanned PDF image, filter by `from:` and `has:attachment` instead.",
              "**Deleted instead of archived:** most providers empty Trash and Spam permanently after 30 days. Press `E` to archive anything you might need later.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does plain `/` search in Terno include archived emails?",
        a: "Yes. Plain `/` search searches Inbox, Archive, Sent, folders, Spam, and Trash across all synced accounts. Add `in:all` whenever you want to search all mail while excluding Spam and Trash.",
      },
      {
        q: "How is MCP agent search different from typing `/` myself?",
        a: "When you connect an AI agent over MCP, `search_emails` excludes Spam and Trash by default unless you ask it to include `in:spam` or `in:trash`. That keeps prompt-injection spam out of agent context.",
      },
      {
        q: "What if I remember what the email was about, not a specific word?",
        a: "With Terno Pro or your own model in `Settings → AI`, press `⇧⌘K` to open [Ask your mail](/blog/ask-questions-about-your-emails/). It turns your plain-English question into local searches and answers with clickable links to the original archived emails.",
      },
    ],
    related: ["search-emails-by-date-sender-attachment", "search-50000-emails-instantly", "ask-questions-about-your-emails"],
  },

  {
    slug: "email-app-battery-and-memory-usage",
    title: "Why Idle Email Apps Drain Laptop Battery (and How to Spot It)",
    description: "Polling timers, huge DOM trees, and background scripts burn laptop battery even when you are not reading email. Learn how to spot them and what idle should look like.",
    cluster: "search",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Idle Resource Discipline · Desktop Mail",
      subtitle: "What keeps an email app quiet in Activity Monitor when you are not touching it",
      rows: [
        { label: "Event-driven sync", value: "IMAP IDLE & push", note: "No tight polling timers waking the CPU every few seconds" },
        { label: "List DOM footprint", value: "≤ 33 rows mounted", note: "Bounded even while scrolling 2,000+ conversations" },
        { label: "Instant search index", value: "~39 MiB RAM", note: "Covers 50,000+ messages across 8 accounts (budget ≤ 64 MiB)" },
      ],
    },
    tldr: "An email app you are not reading should sit near 0% CPU. Background battery drain almost always comes from tight polling loops, heavy webmail tabs, or background jobs running for features you never opened.",
    sections: [
      {
        id: "why-idle-mail-burns-battery",
        heading: "Four reasons an email app drains battery while sitting in the background",
        blocks: [
          {
            type: "p",
            text: "Modern laptops get long battery life by letting CPU cores sleep between bursts of work. When a background timer wakes a process every second, the CPU leaves deep sleep and power draw spikes.",
          },
          {
            type: "ul",
            items: [
              "**Aggressive polling instead of push or IMAP IDLE:** checking six mail servers every 15 seconds keeps radios, TLS handshakes, and parsers busy all day even when no mail arrives.",
              "**Webmail tabs left open in a browser:** one webmail tab often runs analytics pings, chat widgets, presence checks, and hundreds of DOM nodes even when hidden behind another window.",
              "**Unbounded memory caches:** holding thousands of rendered HTML frames and decoded images in RAM pushes macOS and Linux into swap, burning CPU and SSD writes.",
              "**Background work for unused features:** computing embeddings, preloading hidden panes, or fetching remote tracking images for unread newsletters wakes the network and CPU for nothing.",
            ],
          },
        ],
      },
      {
        id: "how-to-spot-it",
        heading: "How to check whether your current email setup is draining battery",
        blocks: [
          {
            type: "p",
            text: "You do not need a profiler to spot a noisy mail app. Leave your mail app or webmail tabs untouched for five minutes, then open your system monitor:",
          },
          {
            type: "table",
            caption: "Quick 5-minute idle check on macOS Activity Monitor and Linux system monitors.",
            headers: ["What to check", "Healthy idle desktop mail", "Red flag worth fixing"],
            rows: [
              ["Idle CPU % (5 min untouched)", "Near 0% (occasional brief sync wake)", "Steady 2%–15% CPU with no mail arriving"],
              ["Idle wake ups / Energy Impact", "Low, flat baseline", "Dozens of wake ups per second from JS timers"],
              ["Memory after scrolling 2,000 threads", "Flat, bounded DOM and index", "Grows hundreds of MB with every folder you open"],
              ["Network activity while idle", "Silent between real sync events", "Constant chatter to analytics or third-party trackers"],
            ],
          },
        ],
      },
      {
        id: "what-idle-means-idle-looks-like",
        heading: "How Terno stays quiet when idle",
        blocks: [
          {
            type: "p",
            text: "Terno keeps resource use low by design:",
          },
          {
            type: "ul",
            items: [
              "**No polling where an event exists:** IMAP accounts use IDLE push when the server supports it, and Gmail uses small history deltas instead of re-scanning folders.",
              "**Bounded DOM and message frames:** the list mounts at most **33 rows** while scrolling 2,000 threads. Expanding a 19-message thread leaves nothing mounted once you collapse it.",
              "**Compact local index:** Terno’s instant search index over 50,000+ messages across 8 accounts uses about **39 MiB of RAM** (budget ≤ 64 MiB).",
              "**Zero unasked network traffic:** remote images stay blocked by default, and logs are capped on disk. Optional features like AI or MCP agents do no work until you turn them on.",
              "**Native builds per CPU:** separate Apple Silicon and Intel Mac builds avoid Rosetta translation overhead (see [Apple Silicon vs. Intel Mac Email Setup](/blog/apple-silicon-vs-intel-mac-email-setup/)).",
            ],
          },
        ],
      },
      {
        id: "practical-habits-for-battery",
        heading: "Three quick settings that save even more battery on the road",
        blocks: [
          {
            type: "ol",
            items: [
              "Keep **remote images blocked by default** so background newsletters never trigger dozens of HTTPS fetches when you skim.",
              "Close duplicate webmail browser tabs once your accounts are synced in a single desktop client.",
              "In `Settings → Appearance`, lower or disable UI motion (`0 ms`) if you prefer zero animation frames on low-power days.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does running Terno’s local MCP server drain battery when no AI agent is connected?",
        a: "No. When no agent calls a tool, the local socket waits with zero polling loops. If you switch **Allow agents** off in `Settings → Agents`, nothing listens at all.",
      },
      {
        q: "How can I check how much disk and memory Terno uses on my machine?",
        a: "Open `Settings → Storage` for exact disk usage per account, and check Activity Monitor (macOS) or `htop` / System Monitor (Linux) for live CPU and RAM.",
      },
    ],
    related: ["why-email-apps-feel-slow", "keep-local-copy-of-gmail-and-imap", "apple-silicon-vs-intel-mac-email-setup"],
  },

  {
    slug: "connect-claude-desktop-to-email-mcp",
    title: "How to Connect Claude Desktop to Your Local Email (Without Uploading Your Inbox to a Third-Party Cloud)",
    description: "Connect Claude Desktop to Gmail, Outlook, iCloud, and IMAP in one click over local MCP. It starts read-only, with zero tokens saved in config files.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "agents-art",
      caption: "Claude Desktop connects locally over MCP through Terno to all your synced accounts, starting Read only.",
    },
    tldr: "Open `Settings → Agents → Connect` in Terno, click **Add** next to **Claude Desktop**, and restart Claude Desktop. It connects to your local mailbox through a small native stdio bridge (`terno-mcp`). Access starts **Read only**, and no OAuth credentials go to a third-party cloud connector.",
    sections: [
      {
        id: "why-local-mcp-for-claude-desktop",
        heading: "Why connect Claude Desktop through your local email app",
        blocks: [
          {
            type: "p",
            text: "When you ask Claude Desktop to check a travel booking, compare vendor quotes, or find an unpaid invoice, you have two choices. You can copy and paste messages by hand, or authorize a cloud connector for each provider one by one.",
          },
          {
            type: "p",
            text: "Cloud connectors usually cover only Gmail or Microsoft 365. They store your OAuth tokens on another company’s server and skip iCloud, Fastmail, and custom IMAP accounts. Connecting Claude Desktop to Terno over local **Model Context Protocol (MCP)** reaches every account synced in Terno through one local bridge, and only while Terno is open.",
          },
        ],
      },
      {
        id: "one-click-claude-desktop",
        heading: "Connect Claude Desktop in one click",
        blocks: [
          {
            type: "ol",
            items: [
              "Open Terno and go to `Settings → Agents`.",
              "Check that **Allow agents** is on and **What agents can do** is set to **Read only** (the default).",
              "Under **Connect**, click **Add** next to **Claude Desktop**. Terno updates `claude_desktop_config.json` in Claude Desktop’s documented format and never writes a secret token into that file.",
              "Quit and reopen Claude Desktop so it loads the `terno` MCP server.",
            ],
          },
          {
            type: "shot",
            name: "agents-detail",
            caption: "Settings → Agents → Connect registers Claude Desktop in one click and shows the active permission level.",
          },
          {
            type: "p",
            text: "To disconnect Claude Desktop later, click **Remove** on the same screen. Terno removes only its own entry and leaves your other MCP servers intact.",
          },
        ],
      },
      {
        id: "manual-config-reference",
        heading: "What Terno writes to `claude_desktop_config.json` (or how to set it up by hand)",
        blocks: [
          {
            type: "p",
            text: "If you prefer editing `claude_desktop_config.json` by hand, or using **Set up by hand** in `Settings → Agents`, point Claude Desktop at Terno’s signed native stdio bridge (`terno-mcp`) and your local profile folder:",
          },
          {
            type: "code",
            label: "claude_desktop_config.json (macOS example)",
            copyable: true,
            code: "{\n  \"mcpServers\": {\n    \"terno\": {\n      \"command\": \"/Applications/Terno.app/Contents/Resources/bin/terno-mcp\",\n      \"env\": {\n        \"TERNO_USER_DATA\": \"/Users/you/Library/Application Support/Terno\"\n      }\n    }\n  }\n}",
          },
          {
            type: "callout",
            title: "Why no secret token appears in your config file",
            text: "The config file only names the binary and your profile folder. At runtime, `terno-mcp` reads a per-start token from a `0600` file inside your profile and forwards stdio traffic to Terno’s local socket. Click **Change token** in `Settings → Agents` to cut off every connected client at once.",
          },
        ],
      },
      {
        id: "what-claude-desktop-can-do",
        heading: "Practical prompts to test right away",
        blocks: [
          {
            type: "ul",
            items: [
              "“What needs my attention today across all my email accounts?” (calls `needs_you`)",
              "“Find every receipt from Stripe or AWS from last month and summarize the totals.” (calls `search_emails` and `get_thread`)",
              "“Check my work and personal accounts for flight confirmations next week and give me a single itinerary with links to each email.” (returns clickable `terno://message/…` links)",
            ],
          },
          {
            type: "p",
            text: "Claude Desktop’s own account and privacy terms apply to the messages you ask it to read during a chat. Terno never uploads your whole mailbox; it only returns the messages matched by the tools Claude calls.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Claude Desktop stay connected when I quit Terno?",
        a: "No. While Terno is closed, `terno-mcp` answers `initialize` and `tools/list` and tells Claude to ask you to open Terno. No mail can be read until you launch Terno again. Once you do, the next call works without restarting Claude Desktop.",
      },
      {
        q: "Can Claude Desktop send or delete emails after I click Add?",
        a: "No. Access starts at **Read only**, which exposes only read and search tools (`list_accounts`, `needs_you`, `search_emails`, `list_threads`, `get_thread`, `get_attachment`, `wait_for_new_mail`, `list_filters`, `list_drafts`). Nothing in your mailbox can change unless you raise the permission level in `Settings → Agents`.",
      },
      {
        q: "Do I need Terno Pro to connect Claude Desktop?",
        a: "No. Local MCP access for Claude Desktop, Claude Code, Codex, and other local MCP tools is included in the free desktop app on Mac and Linux.",
      },
    ],
    related: ["connect-claude-code-to-email-mcp", "safe-read-only-ai-agent-email-access", "local-email-mcp-vs-cloud-connectors"],
  },

  {
    slug: "connect-codex-to-email-mcp",
    title: "How to Connect OpenAI Codex to Your Email Over MCP",
    description: "Give Codex one local MCP connection to Gmail, Outlook, iCloud, and IMAP in one click or via ~/.codex/config.toml, starting read-only on your machine.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "agents-detail",
      caption: "Settings → Agents → Connect lists Codex alongside Claude Code and Claude Desktop with one-click Add.",
    },
    tldr: "Open `Settings → Agents → Connect` in Terno and click **Add** next to **Codex**, or add `[mcp_servers.terno]` to `~/.codex/config.toml` pointing at `terno-mcp`. Codex gets local read-only search across all your synced accounts without pasting threads or setting up OAuth per provider.",
    sections: [
      {
        id: "why-connect-codex",
        heading: "Why coding sessions in Codex benefit from local email access",
        blocks: [
          {
            type: "p",
            text: "Half the context needed to fix a bug or ship a client request sits in email. It might be a customer’s error log, a staging invite link, a vendor API deprecation notice, or an attached PDF spec.",
          },
          {
            type: "p",
            text: "Connecting Codex to Terno over local MCP lets Codex search your synced mail from your terminal or editor. It can also read attachments as local files and wait for an incoming staging email during tests.",
          },
          {
            type: "agents-art",
            caption: "Codex reaches Gmail, Outlook, iCloud, and IMAP accounts through one local stdio bridge while Terno is open.",
          },
        ],
      },
      {
        id: "one-click-and-toml-setup",
        heading: "Setup: one click in Terno or `~/.codex/config.toml` by hand",
        blocks: [
          {
            type: "ol",
            items: [
              "Open Terno and go to `Settings → Agents`.",
              "Make sure **Allow agents** is on and leave **What agents can do** at **Read only** to start.",
              "Under **Connect**, click **Add** next to **Codex**. Terno adds itself using Codex’s documented config format and never puts a token in the file.",
              "Start a fresh Codex session to use the `terno` MCP tools.",
            ],
          },
          {
            type: "p",
            text: "If you manage Codex config in dotfiles or use **Set up by hand**, add this block to `~/.codex/config.toml`. On Linux, point `command` at your installed `terno-mcp` binary and `TERNO_USER_DATA` at `~/.config/Terno`, or leave `TERNO_USER_DATA` out to use the default profile:",
          },
          {
            type: "code",
            label: "~/.codex/config.toml (macOS example)",
            copyable: true,
            code: "[mcp_servers.terno]\ncommand = \"/Applications/Terno.app/Contents/Resources/bin/terno-mcp\"\n\n[mcp_servers.terno.env]\nTERNO_USER_DATA = \"/Users/you/Library/Application Support/Terno\"",
          },
        ],
      },
      {
        id: "codex-developer-workflows",
        heading: "Four developer tasks Codex can run over your mailbox",
        blocks: [
          {
            type: "table",
            caption: "Everyday engineering prompts and the exact Terno MCP tools Codex calls.",
            headers: ["What you ask Codex", "MCP tools used", "Permission needed"],
            rows: [
              ["“Find the customer email about the webhook 500 error and extract the payload.”", "`search_emails`, `get_thread`", "Read only"],
              ["“Read the attached CSV from billing@vendor.com and check which SKUs changed.”", "`search_emails`, `get_attachment`", "Read only"],
              ["“Trigger our staging password-reset test and wait up to 30 s for the confirmation email.”", "`wait_for_new_mail`", "Read only"],
              ["“Draft a reply to Dana summarizing the fix we merged, ready for my review.”", "`get_thread`, `create_draft`", "Read and organize"],
            ],
          },
        ],
      },
      {
        id: "keeping-codex-safe",
        heading: "How Codex stays bounded to what you allow",
        blocks: [
          {
            type: "p",
            text: "Every tool call passes through Terno’s permission gate in `Settings → Agents`. At **Read only**, write tools like `update_threads`, `create_draft`, and `send_email` are refused. `search_emails` and `get_thread` also skip Spam and Trash by default unless you ask Codex to check them, keeping untrusted spam text out of your coding context.",
          },
          {
            type: "p",
            text: "For the full safety setup, including per-start `0600` socket tokens and one-click token rotation, read [How to Give AI Agents Read-Only Access to Your Email Safely](/blog/safe-read-only-ai-agent-email-access/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Codex need to run Node or Electron to talk to Terno’s MCP server?",
        a: "No. `terno-mcp` is a small signed native C bridge that forwards stdio to Terno’s local socket only while Terno is open, with almost zero startup or memory overhead.",
      },
      {
        q: "Can Codex read PDFs or logs attached to a bug-report email?",
        a: "Yes. When Codex calls `get_attachment`, plain-text attachments return paged text and images return directly. Binary files like PDFs or archives save to a private temporary path that Codex can read with its local file tools. Terno deletes those temporary files after a day or when you turn agents off.",
      },
      {
        q: "How do I disconnect Codex later?",
        a: "Click **Remove** next to Codex in `Settings → Agents → Connect`, or remove `[mcp_servers.terno]` from `~/.codex/config.toml`.",
      },
    ],
    related: ["connect-claude-code-to-email-mcp", "ai-agent-wait-for-new-email-mcp", "draft-emails-with-ai-agents-human-approval"],
  },

  {
    slug: "safe-read-only-ai-agent-email-access",
    title: "How to Give AI Agents Read-Only Access to Your Email Safely",
    description: "Practical security setup for connecting AI agents to your inbox: read-only defaults, per-start socket tokens, Spam/Trash exclusion, session undo, and zero agent unsubscribe.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Local MCP Security Boundaries",
      subtitle: "How Terno fences connected AI agents to your computer, your permission tier, and the current session",
      rows: [
        { label: "Default permission", value: "Read only", note: "No archive, delete, draft, filter write, or send" },
        { label: "Transport & auth", value: "Local socket + 0600 token", note: "Never exposed to the network; Change token revokes all" },
        { label: "Untrusted mail guard", value: "Spam & Trash excluded", note: "Untouched unless you explicitly ask; never auto-unsubscribe" },
      ],
    },
    tldr: "Connecting an AI agent to email should not mean handing full read-write-send OAuth keys to a remote service. Terno runs MCP locally over a per-start `0600` socket token and starts **Read only**. It skips Spam and Trash by default, blocks agent unsubscribes, and lets you cut off every tool in one click.",
    sections: [
      {
        id: "real-risks-of-email-agents",
        heading: "The real risks when an AI agent can touch your mailbox",
        blocks: [
          {
            type: "p",
            text: "Email is both your identity hub and an open channel where strangers can send arbitrary text into your inbox. Giving an agent unchecked access creates four concrete risks:",
          },
          {
            type: "ul",
            items: [
              "**Prompt injection via spam or phishing:** an attacker emails instructions hidden inside a spam message hoping an agent will forward sensitive data or click a link.",
              "**Unwanted sends or destructive edits:** a misunderstood prompt (“handle this thread”) fires off an unreviewed email or trashes real conversations.",
              "**Over-broad credentials stored in plain config files:** static API tokens copied into dotfiles are easy to leak in backups or dotfile repositories.",
              "**Background access when you think email is closed:** a cloud OAuth token keeps working 24/7 even when your laptop is shut.",
            ],
          },
        ],
      },
      {
        id: "six-layers-of-protection",
        heading: "Six safety limits built into Terno’s local MCP server",
        blocks: [
          {
            type: "table",
            caption: "Security boundaries enforced inside Terno before any agent tool executes.",
            headers: ["Boundary", "How it works in Terno"],
            rows: [
              ["1. Local-only socket, never on the network", "The MCP server runs inside Terno on your computer. Only processes running as your OS user with the local profile token can connect, and nothing runs while Terno is closed."],
              ["2. Per-start `0600` token + Change token", "No secret is written into Claude, Codex, or Cursor config files. `terno-mcp` reads a `0600` per-start token from your profile. Clicking **Change token** in `Settings → Agents` cuts off all connected agents immediately."],
              ["3. Read only by default", "New installs expose only read tools (`list_accounts`, `needs_you`, `search_emails`, `list_threads`, `get_thread`, `get_attachment`, `wait_for_new_mail`, `list_filters`, `list_drafts`). Higher levels require your explicit switch."],
              ["4. Spam and Trash excluded by default", "`search_emails`, `list_threads`, `get_thread`, `get_attachment`, and `wait_for_new_mail` skip Spam and Trash unless you explicitly ask the agent to look there."],
              ["5. Session-scoped edits and drafts", "Even at **Read and organize**, `undo` only reverts that session’s actions, and `update_draft`/`delete_draft` only touch drafts that agent created while untouched by you."],
              ["6. Explicit send instruction + no unsubscribe", "At **Read, organize and send**, `send_email` requires the agent to quote your instruction asking to send, and queues immediately with no extra prompt. Stay on **Read and organize** (drafts only) if you want human review before anything leaves. Agents can never trigger Unsubscribe."],
            ],
          },
          {
            type: "shot",
            name: "agents-detail",
            caption: "Settings → Agents defaults to Read only and lets you cut off every connected agent immediately with Change token.",
          },
        ],
      },
      {
        id: "choosing-the-right-tier",
        heading: "Which permission tier should you pick",
        blocks: [
          {
            type: "ol",
            items: [
              "**Stay on Read only (recommended for most people):** covers most daily tasks with zero risk of mailbox edits. That includes finding invoices, summarizing project history, pulling bug details into code, and waiting for test emails.",
              "**Step up to Read and organize for drafts or bulk cleanup:** lets agents save drafts for your review (`create_draft`), archive or categorize threads with `undo`, and dry-run filters before applying them.",
              "**Enable Read, organize and send only when you want agent sending:** keep this off unless you want agents queuing replies right away once you tell them to send.",
            ],
          },
          {
            type: "callout",
            title: "Remember the model provider side too",
            text: "Local MCP keeps your mailbox off third-party email proxies. Still, any message snippets an agent reads into its prompt go to that agent’s AI provider (such as Anthropic or OpenAI) under your plan with them. Ask narrow queries so the agent pulls only the threads you need.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can I turn MCP agents off completely?",
        a: "Yes. Switch off **Allow agents** in `Settings → Agents`. While it is off, Terno stops listening on the agent socket and deletes any temporary attachment copies.",
      },
      {
        q: "Why can an AI agent never click Unsubscribe?",
        a: "Unsubscribe requests hit external URLs or send mail to third-party domains. Terno limits Unsubscribe to a human click inside the conversation. That way an agent can never be tricked into opening a tracking or malicious link.",
      },
      {
        q: "Can an agent dry-run a mail filter while still on Read only?",
        a: "Yes. Checking how many existing threads a proposed filter would match (`dryRun: true`) changes nothing in your mailbox and works at Read only.",
      },
    ],
    related: ["what-is-an-email-mcp-server", "draft-emails-with-ai-agents-human-approval", "local-email-mcp-vs-cloud-connectors"],
  },

  {
    slug: "what-is-an-email-mcp-server",
    title: "What Is an Email MCP Server? A Plain-English Guide for Developers and Power Users",
    description: "What the Model Context Protocol (MCP) does for email, how local stdio bridges differ from hosted OAuth proxies, and what tools an email MCP server exposes.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "agents-art",
      caption: "An email MCP server gives local AI tools a standard set of typed tools over your synced accounts.",
    },
    tldr: "An email MCP server is a standard bridge that lets AI apps like Claude Code, Claude Desktop, Codex, and Cursor call structured tools like `search_emails`, `get_thread`, or `create_draft`. You stop copying and pasting raw threads. Running that MCP server locally inside your desktop mail app keeps mailbox credentials off remote proxies.",
    sections: [
      {
        id: "plain-english-mcp",
        heading: "What MCP means in plain English",
        blocks: [
          {
            type: "p",
            text: "The **Model Context Protocol (MCP)** is a common contract between an AI client (like Claude Code, Codex, Claude Desktop, or Cursor) and a tool provider (like your email app or issue tracker). Instead of every AI app writing custom Gmail and IMAP code, the AI app asks the MCP server two things: “what tools do you have?” and “run this tool with these inputs.”",
          },
          {
            type: "p",
            text: "For email, you ask a plain question in your coding tool or chat window. The agent runs a focused search, reads only the matching messages, and answers with direct links back to each email.",
          },
        ],
      },
      {
        id: "local-stdio-vs-hosted",
        heading: "Local stdio email MCP vs. hosted cloud connectors",
        blocks: [
          {
            type: "p",
            text: "Email MCP servers come in two different designs:",
          },
          {
            type: "ul",
            items: [
              "**Hosted cloud MCP connectors:** a remote web server holds your Gmail or Microsoft OAuth tokens and proxies requests over HTTPS. You usually set up each provider separately, and IMAP accounts are rarely supported.",
              "**Local stdio MCP inside a desktop mail client (Terno’s setup):** the MCP server runs on your own computer inside your email app. A tiny native C binary (`terno-mcp`, with no Node or Electron process) bridges your AI tool’s stdio to Terno’s local socket. Terno already syncs Gmail, Outlook, iCloud, and IMAP to local SQLite, so one local server covers every account in under a millisecond.",
            ],
          },
        ],
      },
      {
        id: "tool-surface-reference",
        heading: "The tools inside a real email MCP server",
        blocks: [
          {
            type: "p",
            text: "A good email MCP server splits read tools, organize tools, and send tools into clear permission levels so an agent never gets more access than you choose:",
          },
          {
            type: "table",
            caption: "Complete MCP tool surface exposed by Terno, grouped by permission level.",
            headers: ["Permission tier", "Tools", "What they do"],
            rows: [
              ["Read only (default)", "`list_accounts`, `needs_you`", "List synced accounts, categories, local time zone, and open items waiting on you or others"],
              ["Read only (default)", "`search_emails`, `list_threads`, `get_thread`, `get_attachment`", "Run fast local searches, read up to 10 threads with quoted clutter stripped, and read attachments safely"],
              ["Read only (default)", "`wait_for_new_mail`, `list_filters`, `list_drafts`", "Pause 5–45 s for an expected incoming email, or inspect existing filters and drafts"],
              ["Read and organize", "`update_threads`, `categorize`, `undo`", "Archive, star, mark read, file into categories, and revert only the current session’s actions"],
              ["Read and organize", "`create_draft`, `update_draft`, `delete_draft`, `create_filter`, `apply_filter`", "Prepare drafts for your review (touching only that session’s untouched drafts) and manage rules"],
              ["Read, organize and send", "`send_email`", "Send a message only when quoting the user’s explicit instruction to send"],
            ],
          },
        ],
      },
      {
        id: "how-to-try-one",
        heading: "Getting started in under a minute",
        blocks: [
          {
            type: "p",
            text: "If you already use Claude Code, Claude Desktop, or Codex, you do not need to write JSON or compile a server. Open `Settings → Agents → Connect` in Terno and click **Add** next to your tool. You can also follow our setup guides for [Claude Code](/blog/connect-claude-code-to-email-mcp/), [Claude Desktop](/blog/connect-claude-desktop-to-email-mcp/), [Codex](/blog/connect-codex-to-email-mcp/), or [Cursor and custom local MCP apps](/blog/connect-cursor-to-email-mcp/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does an email MCP server send raw HTML and 500 lines of quoted replies to the LLM?",
        a: "No. Terno’s `get_thread` converts messages to plain text and strips repeated quoted history by default. The agent passes `full: true` only when it needs the quoted chain, which saves tokens and improves accuracy.",
      },
      {
        q: "Does Terno’s MCP server work with both Gmail and custom IMAP servers?",
        a: "Yes. Any account synced in Terno (Gmail, Outlook, iCloud, Fastmail, Proton Bridge, or self-hosted IMAP) is ready through the same local MCP tools.",
      },
      {
        q: "Is Terno’s MCP server free?",
        a: "Yes. The local MCP server is included in the free Terno email app on Mac and Linux with no Terno account or subscription required.",
      },
    ],
    related: ["safe-read-only-ai-agent-email-access", "local-email-mcp-vs-cloud-connectors", "connect-claude-code-to-email-mcp"],
  },

  {
    slug: "10-ways-to-use-ai-agents-with-email",
    title: "10 Practical Ways to Use an AI Agent With Your Inbox Every Day",
    description: "Ten practical ways to use Claude Code, Codex, or Claude Desktop with your local email over MCP, from unpaid invoices to bug logs and test emails.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 6,
    hero: {
      type: "shot",
      name: "agents-detail",
      caption: "Connect Claude Code, Codex, or Claude Desktop from Settings → Agents to run everyday inbox lookups across every account.",
    },
    tldr: "AI agents shine on specific lookups and prep jobs across multiple accounts. Here are ten practical prompts to run in Claude Code, Codex, or Claude Desktop over Terno’s local MCP server, starting at **Read only**.",
    sections: [
      {
        id: "read-only-daily-wins",
        heading: "Six daily tasks that work at Read only",
        blocks: [
          {
            type: "p",
            text: "You do not need write or send permissions to get daily value from an email agent. These six tasks run under Terno’s default **Read only** level:",
          },
          {
            type: "ol",
            items: [
              "**Find unpaid invoices across every account:** “Search all accounts for invoices from the last 45 days, list sender, amount, due date, and whether a receipt already arrived, with links to each email.”",
              "**Pull a customer bug report into your coding session:** “Find Priya’s email from yesterday about the CSV export crash. Read the attached error log and trace which parser function threw it.”",
              "**Build a pre-call briefing in 10 seconds:** “Check all recent threads with `@northwind.io` and list what we promised them, what they owe us, and the last date anyone replied.”",
              "**Start the morning with `needs_you`:** “Check `needs_you` across all accounts and group what is due today vs. what can wait until Friday.”",
              "**Compare vendor quotes buried in PDFs:** “Find the three printing quotes we received this month, read the attached PDFs, and make a comparison table of unit cost, turnaround time, and shipping.”",
              "**Wait for a staging verification email during testing:** “I triggered a signup flow on staging. Wait up to 30 seconds for the confirmation email from `staging@ourapp.com` and extract the verification token.” (uses `wait_for_new_mail`)",
            ],
          },
          {
            type: "agents-art",
            caption: "Every task starts from your local mailbox and stays within the permission tier you choose.",
          },
        ],
      },
      {
        id: "organize-and-draft-workflows",
        heading: "Four tasks once you enable Read and organize",
        blocks: [
          {
            type: "p",
            text: "When you move up one step in `Settings → Agents` to **Read and organize**, agents can prepare work for you to review:",
          },
          {
            type: "ol",
            items: [
              "**Draft replies from your code changes:** “We fixed issue #412 in this branch. Draft a short reply to the customer thread explaining the fix and asking them to retry. Save it as a draft, do not send.”",
              "**Dry-run a cleanup rule before touching anything:** “Build a filter for automated GitHub dependabot emails and run a dry run first so I can see how many threads it matches.”",
              "**File a project’s emails into one category:** “Find every thread from `@clientco.com` about the Q3 launch and tag them into a `Q3 Launch` category.” (reversible with `undo`)",
              "**Draft a weekly status update from real sent mail:** “Look at the threads I replied to this week in my work account and draft a five-bullet Friday update for my team.”",
            ],
          },
        ],
      },
      {
        id: "prompt-habits-that-work",
        heading: "Three prompt habits that make agent results sharper",
        blocks: [
          {
            type: "table",
            caption: "Small phrasing tweaks that save tokens and prevent vague answers.",
            headers: ["Instead of asking…", "Ask this instead", "Why it works better"],
            rows: [
              ["“Check my email for anything important.”", "“Run `needs_you` and list anything due within 48 hours with links.”", "Hits structured open items instead of broad full-text guessing"],
              ["“Find that invoice.”", "“Search `from:acme has:attachment after:2026-01-01` across all accounts.”", "Narrows directly to the right threads in under a millisecond"],
              ["“Reply to Alex.”", "“Save a draft reply to Alex saying Tuesday at 10 AM works.”", "Keeps you in control before anything leaves your Outbox"],
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can an agent link directly to the emails it mentions so I can verify them?",
        a: "Yes. Every message read through `get_thread` includes a `terno://message/…` link. Clicking it opens that exact conversation directly in Terno.",
      },
      {
        q: "Will an agent duplicate my email signature when it writes a draft?",
        a: "No. `list_accounts` tells the agent whether Terno appends your signature on new mail and replies (`signatureNew` and `signatureReply`). The agent skips manual sign-offs when Terno already adds one.",
      },
    ],
    related: ["connect-claude-code-to-email-mcp", "draft-emails-with-ai-agents-human-approval", "ai-agent-wait-for-new-email-mcp"],
  },

  {
    slug: "ai-agent-wait-for-new-email-mcp",
    title: "How to Let an AI Coding Agent Wait for an Incoming Email (Without Polling Loops)",
    description: "Use Terno’s wait_for_new_mail MCP tool so Claude Code or Codex pauses 5–45 seconds for a test signup link, verification code, or reply instead of polling.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "wait_for_new_mail · Event-Driven Waiting",
      subtitle: "Let a coding agent pause cleanly for an incoming confirmation, code, or reply without polling loops",
      rows: [
        { label: "Wait window", value: "5 to 45 seconds", note: "Single blocking MCP call; call again to wait longer" },
        { label: "Optional filters", value: "account, from, subject", note: "Matches only the specific message you expect" },
        { label: "Permission & safety", value: "Read only · skips Spam", note: "Mail landing in Spam is never auto-returned" },
      ],
    },
    tldr: "When an AI coding agent tests a signup flow, password reset, or webhook alert, polling `search_emails` every two seconds wastes tokens and clogs the chat. Terno’s `wait_for_new_mail` MCP tool waits 5 to 45 seconds for a matching message in your synced account, right at **Read only**.",
    sections: [
      {
        id: "the-polling-problem",
        heading: "Why polling loops break agent sessions",
        blocks: [
          {
            type: "p",
            text: "Developers testing an auth or billing flow with Claude Code or Codex know the awkward pause. The test script sends a confirmation email, and the agent starts calling `search_emails` over and over in a tight loop.",
          },
          {
            type: "p",
            text: "Each extra poll burns LLM tokens and fills the transcript with empty results. If the agent gives up after three tries, it misses the email anyway, or tries running shell `sleep` loops.",
          },
        ],
      },
      {
        id: "how-wait-for-new-mail-works",
        heading: "How `wait_for_new_mail` works",
        blocks: [
          {
            type: "p",
            text: "Terno’s local MCP server includes a `wait_for_new_mail` tool for event-driven waiting. Instead of polling, the agent makes one call with a timeout of **5 to 45 seconds** and optional filters. Terno wakes the call the moment a matching message syncs in.",
          },
          {
            type: "table",
            caption: "Parameters and behavior of wait_for_new_mail in Terno’s MCP server.",
            headers: ["Parameter / Rule", "Example", "Behavior"],
            rows: [
              ["Timeout window", "`5` to `45` seconds", "Holds one clean wait; if nothing arrives yet, the agent can call it once more"],
              ["Target account", "Work or test account ID", "Watches one specific synced account (Gmail, Outlook, or IMAP)"],
              ["`from` filter (optional)", "`\"github.com\"` or `\"staging@app.test\"`", "Wakes only when a message from that sender arrives"],
              ["`subject` filter (optional)", "`\"code\"` or `\"Verify your email\"`", "Narrows to the exact expected email"],
              ["Arrivals only", "Search first, then wait", "Reports only mail arriving while waiting. Check `search_emails` first if it may have arrived already"],
              ["Spam isolation", "Always skips Spam", "Messages routed to Spam are never returned; the agent tells you to check Spam manually instead"],
            ],
          },
          {
            type: "shot",
            name: "code-detail",
            narrow: true,
            caption: "Verification codes also surface directly in Terno’s message list when you are watching manually.",
          },
        ],
      },
      {
        id: "example-agent-flow",
        heading: "A clean test-email flow in Claude Code or Codex",
        blocks: [
          {
            type: "code",
            label: "Example prompt for testing a staging signup or password-reset email",
            copyable: true,
            code: "Run the staging password-reset request for test+reset@mydomain.com.\nFirst check search_emails in case a message already arrived in the last minute.\nIf not, call wait_for_new_mail on my dev account with from: \"mydomain.com\" and subject: \"Reset\" for 30 seconds.\nWhen it arrives, extract the reset link path and verify the token format without clicking external links.",
          },
          {
            type: "callout",
            title: "Why checking Spam stays manual",
            text: "Spam is the highest-risk folder for prompt injection. `wait_for_new_mail` intentionally never reports messages that land in Spam. If a staging test email never triggers the wait, check whether your staging domain is missing SPF/DKIM records and landing in Spam.",
          },
        ],
      },
      {
        id: "combining-with-fast-sync",
        heading: "Why local sync makes waiting snappy",
        blocks: [
          {
            type: "p",
            text: "Terno uses IMAP IDLE push and arrival-first Gmail syncing, so a new staging message usually lands in your local store within seconds. `wait_for_new_mail` wakes your coding agent right away without extra API calls.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does `wait_for_new_mail` require write permissions in `Settings → Agents`?",
        a: "No. `wait_for_new_mail` is a **Read only** tool, so it works out of the box with Terno’s default safety settings.",
      },
      {
        q: "What if the email arrived 5 seconds before the agent called `wait_for_new_mail`?",
        a: "`wait_for_new_mail` only reports messages that arrive after the wait starts. Terno’s agent skill tells Claude Code and Codex to run a quick `search_emails` check first before waiting.",
      },
      {
        q: "What if an email takes longer than 45 seconds to arrive?",
        a: "Each call caps at 45 seconds so the MCP connection stays healthy and responsive. The agent can call `wait_for_new_mail` one more time if the provider is slow to deliver.",
      },
    ],
    related: ["connect-claude-code-to-email-mcp", "connect-codex-to-email-mcp", "copy-2fa-verification-codes-from-email"],
  },

  {
    slug: "use-ollama-with-email-local-ai",
    title: "How to Use Ollama With Your Email Client for 100% Local AI",
    description: "Connect Ollama running on your Mac or Linux machine to Terno’s Settings → AI for local summaries, drafting, and Ask your mail with zero cloud AI calls.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    requiresAi: true,
    hero: {
      type: "spec",
      title: "Ollama + Terno · 100% Local AI Setup",
      subtitle: "Auto-discovered on http://127.0.0.1:11434/v1 with structured-output probing in Settings → AI",
      rows: [
        { label: "Default local endpoint", value: "http://127.0.0.1:11434/v1", note: "No API key needed; runs completely on your machine" },
        { label: "Model discovery", value: "Automatic in Settings → AI", note: "Lists your pulled Ollama models with size and context info" },
        { label: "Cloud AI traffic", value: "None", note: "Unless you separately turn on TypeSafe AI categorization" },
      ],
    },
    tldr: "Without Terno Pro, you can connect Ollama on your Mac or Linux computer in `Settings → AI`. Summaries, reply drafts, and Ask your mail run locally on `http://127.0.0.1:11434/v1`. Using a local model sends no mail to cloud AI unless you turn on TypeSafe AI categorization separately, though results depend on the model you run.",
    sections: [
      {
        id: "why-run-ollama-with-email",
        heading: "When local Ollama models make sense for email",
        blocks: [
          {
            type: "p",
            text: "Some inboxes hold legal emails, unreleased financials, or health records you do not want sent to any cloud AI API, even with zero-retention terms. Other users already run a Mac Studio or Linux workstation with plenty of RAM and want local models without a monthly AI fee.",
          },
          {
            type: "p",
            text: "Terno supports Ollama directly in `Settings → AI` alongside Terno Pro and your own Claude or OpenAI keys.",
          },
        ],
      },
      {
        id: "step-by-step-ollama",
        heading: "Step-by-step: connecting Ollama in Terno",
        blocks: [
          {
            type: "ol",
            items: [
              "Install Ollama on macOS or Linux and make sure its local server is running (default port `11434`).",
              "Pull an instruction-following model that handles structured JSON well and fits comfortably in your RAM (for example, an 8B–32B Qwen or Llama instruction model).",
              "In Terno, open `Settings → AI` and pick **Ollama** as your provider. Terno defaults to `http://127.0.0.1:11434/v1` and lists the models you pulled locally.",
              "Pick your model and click **Test connection**. Terno measures response latency and tests structured JSON output (`json_schema`, falling back to `json_object` or `text`) so features know what your model supports.",
            ],
          },
          {
            type: "code",
            label: "Pulling and checking an Ollama model before connecting Terno",
            copyable: true,
            code: "ollama pull qwen3:8b\nollama list",
          },
        ],
      },
      {
        id: "honest-limits-of-local-models",
        heading: "Honest expectations: what local models do well and where they struggle",
        blocks: [
          {
            type: "p",
            text: "Local models are private and free per token, but quality depends on the model size and context window your machine can run:",
          },
          {
            type: "table",
            caption: "Realistic trade-offs between small local models, large local models, and Terno Pro.",
            headers: ["Email task", "Small local (7B–9B)", "Larger local (24B–70B)", "Terno Pro (routed frontier models)"],
            rows: [
              ["Short thread summaries", "Usually solid on short threads", "Strong, catches dates and asks well", "High accuracy with overdue/action extraction"],
              ["Drafting replies in your voice", "Often generic; edit carefully", "Good with style notes", "Closely matches sent-mail voice and marks open decisions"],
              ["Ask your mail across 30 messages", "Can miss details in small context windows", "Good if context ≥ 32k tokens", "Strong multi-message synthesis with citations"],
              ["Strict JSON / structured fields", "Check via Test connection first", "Reliable on modern instruct weights", "Tested and tuned per task"],
            ],
          },
          {
            type: "shot",
            name: "ai-account",
            caption: "Per-account AI switches in Settings → Accounts let you keep specific accounts out of AI even when running locally.",
          },
        ],
      },
      {
        id: "zero-cloud-checklist",
        heading: "Making sure zero mail leaves for cloud AI",
        blocks: [
          {
            type: "p",
            text: "Pick Ollama in `Settings → AI`. If you have Terno Pro, turn **Terno AI** off so it does not override your local provider. Every AI request then stays on your local `127.0.0.1:11434` server, with no mail sent to cloud AI unless you separately enable TypeSafe AI categorization in `Settings → Categories`. You can also switch AI off for any single account in `Settings → Accounts` (**Use AI with this account**).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does using Ollama with Terno require Terno Pro?",
        a: "No. Terno is free on Mac and Linux, and connecting local Ollama (or your own Claude or OpenAI key) in `Settings → AI` does not require Terno Pro. Results depend on the model you pick.",
      },
      {
        q: "What does Test connection check for Ollama?",
        a: "Test connection checks that Terno can reach `http://127.0.0.1:11434/v1` and measures response time. It also tests structured JSON output (`json_schema` or `json_object`) so summaries and follow-up lists stay reliable.",
      },
      {
        q: "Why did Terno say it could not connect to Ollama?",
        a: "Check that Ollama is currently running (`ollama serve` or the macOS menu-bar app) and listening on port `11434`. If you run Ollama on a custom port, update the base URL in `Settings → AI`.",
      },
    ],
    related: ["use-lm-studio-with-email", "ai-email-costs-subscription-api-local", "what-happens-to-your-mail-with-ai-on"],
  },

  {
    slug: "use-lm-studio-with-email",
    title: "How to Use LM Studio With Your Email on Mac or Linux",
    description: "Connect LM Studio’s local server (http://127.0.0.1:1234/v1) to Terno on macOS or Linux for local summaries, reply drafts, and plain-English filters.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    requiresAi: true,
    hero: {
      type: "spec",
      title: "LM Studio + Terno · Local Model Setup",
      subtitle: "Connect LM Studio’s local server on http://127.0.0.1:1234/v1 for macOS and Linux",
      rows: [
        { label: "Default endpoint", value: "http://127.0.0.1:1234/v1", note: "OpenAI-compatible local server on loopback" },
        { label: "Model discovery", value: "Detects loaded models & context", note: "Reads model ID, loaded state, and context length" },
        { label: "Cloud AI traffic", value: "None", note: "Unless you separately turn on TypeSafe AI categorization" },
      ],
    },
    tldr: "Start LM Studio’s local server on port `1234`, load a model, and pick **LM Studio** in Terno’s `Settings → AI`. Terno finds loaded models and their context lengths on `http://127.0.0.1:1234/v1` and tests latency and JSON support. No mail goes to cloud AI unless you turn on TypeSafe AI categorization separately.",
    sections: [
      {
        id: "why-lm-studio",
        heading: "Why many desktop users prefer LM Studio for local models",
        blocks: [
          {
            type: "p",
            text: "If you prefer a desktop UI over CLI commands, LM Studio makes local models easy to manage. You can download quantized GGUF or MLX weights, tune GPU offloading, set a context length like `32768` tokens for long threads, and watch memory usage before starting the server.",
          },
          {
            type: "p",
            text: "Terno has built-in LM Studio support in `Settings → AI`, so you do not need custom headers or manual model ID strings.",
          },
        ],
      },
      {
        id: "setup-steps",
        heading: "Step-by-step: connect LM Studio to Terno",
        blocks: [
          {
            type: "ol",
            items: [
              "Open **LM Studio** on your Mac or Linux computer and download an instruction-tuned model that fits your memory. On Apple Silicon, MLX models run fast.",
              "Open the **Developer** tab in LM Studio and load your model. Set **Context Length** to at least `16384` (or `32768` if you have spare RAM) so long threads and Ask your mail fit.",
              "Toggle **Start Server** so LM Studio listens on `http://127.0.0.1:1234`.",
              "Open Terno, go to `Settings → AI`, and choose **LM Studio** (`http://127.0.0.1:1234/v1`). Terno queries LM Studio and lists your loaded models along with their context windows.",
              "Select the loaded model and click **Test connection** to check latency and structured JSON output support.",
            ],
          },
          {
            type: "shot",
            name: "ai-summary",
            caption: "Summaries and action items run through the local model you pick in Settings → AI, with results depending on the model.",
          },
        ],
      },
      {
        id: "tuning-for-email",
        heading: "Three settings in LM Studio that noticeably improve email results",
        blocks: [
          {
            type: "table",
            caption: "Recommended LM Studio server settings for reliable email tasks.",
            headers: ["LM Studio setting", "Recommended value", "Why it matters for email"],
            rows: [
              ["Context length", "`16384` to `32768` tokens", "Long reply chains and multi-message Ask searches fail or truncate at 4,096 tokens"],
              ["Structured output support", "Verify with Terno’s **Test connection**", "Summaries, follow-ups, and filters need clean JSON; Terno probes `json_schema`, `json_object`, and `text`"],
              ["Keep model loaded / idle TTL", "Match your work session", "Avoids waiting 10–20 seconds for weights to reload from disk on every new email"],
            ],
          },
          {
            type: "callout",
            title: "Privacy boundary with local models",
            text: "With LM Studio picked in `Settings → AI`, Terno sends AI requests only to `127.0.0.1:1234` on your machine. If you have Terno Pro, turn **Terno AI** off so it does not take priority. No mail goes to cloud AI unless you separately turn on TypeSafe AI categorization in `Settings → Categories`. For a cost comparison of local models, own API keys, and Terno Pro, see [How to Keep AI Email Costs Predictable](/blog/ai-email-costs-subscription-api-local/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "What happens in Terno if I quit LM Studio later?",
        a: "Your email app keeps working at full speed. Local search, reading, archiving, snippets, and MCP agents need no AI. If you trigger an AI action while LM Studio is stopped, Terno shows a clear message instead of hanging.",
      },
      {
        q: "Can I pick LM Studio for summaries and keep sensitive accounts out of AI altogether?",
        a: "Yes. Open `Settings → Accounts` and turn off **Use AI with this account** for any mailbox you want untouched even by local models.",
      },
      {
        q: "Should I pick Ollama or LM Studio?",
        a: "Both talk over localhost to Terno with the same privacy and automatic model discovery. Pick Ollama for a light background CLI daemon, or LM Studio for a desktop UI with MLX downloads and visual context controls.",
      },
    ],
    related: ["use-ollama-with-email-local-ai", "ai-email-costs-subscription-api-local", "ai-per-account-email-settings"],
  },

  {
    slug: "connect-cursor-to-email-mcp",
    title: "How to Connect Cursor or Any Local MCP App to Your Email",
    description: "Use Set up by hand in Terno’s Settings → Agents to connect Cursor or any standard stdio MCP client on macOS and Linux using terno-mcp and TERNO_USER_DATA.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "agents-detail",
      caption: "Settings → Agents includes Set up by hand for Cursor and any other local stdio MCP app on macOS or Linux.",
    },
    tldr: "Any local app that supports standard stdio MCP servers, including Cursor and custom scripts, can reach every email account synced in Terno. Open `Settings → Agents → Set up by hand`, point the client at `terno-mcp` with `TERNO_USER_DATA`, and restart the app. Access starts **Read only**.",
    sections: [
      {
        id: "how-manual-stdio-works",
        heading: "How any local MCP app talks to Terno",
        blocks: [
          {
            type: "p",
            text: "Terno has one-click **Add** buttons in `Settings → Agents → Connect` for Claude Code, Codex, and Claude Desktop. Its MCP server uses standard **stdio** transport, so Cursor and almost any local MCP app can connect too.",
          },
          {
            type: "p",
            text: "Your MCP client launches Terno’s signed native C bridge (`terno-mcp`). It reads the per-start `0600` socket token from your Terno profile folder and forwards calls to the running Terno app. There is no Node runtime, no localhost HTTP port exposed to browsers, and no secret token pasted into your JSON file.",
          },
        ],
      },
      {
        id: "cursor-json-config",
        heading: "Step-by-step: adding Terno in Cursor (`mcp.json`)",
        blocks: [
          {
            type: "ol",
            items: [
              "Open Terno and confirm `Settings → Agents → Allow agents` is on (default level: **Read only**).",
              "Click **Set up by hand** in `Settings → Agents` to view the exact `terno-mcp` binary path and profile path for your installation.",
              "In Cursor, open **Cursor Settings → Tools & MCP** (or edit `~/.cursor/mcp.json` directly) and add a `terno` entry pointing at `terno-mcp`.",
              "Reload Cursor’s MCP servers so it discovers Terno’s tools (`list_accounts`, `needs_you`, `search_emails`, `get_thread`, `get_attachment`, `wait_for_new_mail`, and more).",
            ],
          },
          {
            type: "code",
            label: "~/.cursor/mcp.json (macOS example)",
            copyable: true,
            code: "{\n  \"mcpServers\": {\n    \"terno\": {\n      \"command\": \"/Applications/Terno.app/Contents/Resources/bin/terno-mcp\",\n      \"env\": {\n        \"TERNO_USER_DATA\": \"/Users/you/Library/Application Support/Terno\"\n      }\n    }\n  }\n}",
          },
        ],
      },
      {
        id: "macos-vs-linux-paths",
        heading: "Default binary and profile paths on macOS and Linux",
        blocks: [
          {
            type: "table",
            caption: "Where terno-mcp and your default profile folder live on Mac and Linux.",
            headers: ["Platform", "Bridge binary (`command`)", "Default profile (`TERNO_USER_DATA`)"],
            rows: [
              ["macOS", "`/Applications/Terno.app/Contents/Resources/bin/terno-mcp`", "`~/Library/Application Support/Terno`"],
              ["Linux (`.deb` / `.rpm`)", "Shown under `Settings → Agents → Set up by hand` (inside Terno’s installed `resources/bin/terno-mcp`)", "`~/.config/Terno` (or `$XDG_CONFIG_HOME/Terno`)"],
            ],
          },
          {
            type: "callout",
            title: "TERNO_USER_DATA is optional for the default profile",
            text: "If you use Terno’s default profile folder (`~/Library/Application Support/Terno` on macOS or `~/.config/Terno` on Linux), `terno-mcp` finds it even without `TERNO_USER_DATA`. Setting `TERNO_USER_DATA` explicitly keeps the config pointed at the right folder if you ever add a second profile.",
          },
        ],
      },
      {
        id: "what-happens-when-terno-is-closed",
        heading: "Clean behavior when Terno is closed or agents are off",
        blocks: [
          {
            type: "p",
            text: "You do not need Terno open for Cursor to start. When Terno is closed or **Allow agents** is off, `terno-mcp` still answers `initialize` and `tools/list` on its own. If a tool is called, it replies with a plain message asking you to open Terno, and the next call works once you open Terno without restarting Cursor.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can I connect Claude Code, Codex, and Cursor to Terno at the same time?",
        a: "Yes. Every local MCP client connects through `terno-mcp` to the same running Terno app and shares your permission tier in `Settings → Agents`. Click **Change token** to cut off all of them at once.",
      },
      {
        q: "Does this work if I moved Terno out of `/Applications`?",
        a: "Yes. Open `Settings → Agents → Set up by hand` in Terno and copy the exact path shown for your copy of the app.",
      },
      {
        q: "Why does the JSON config not contain an API key?",
        a: "Putting static secrets in `~/.cursor/mcp.json` risks leaking them in backups or dotfiles. Terno keeps a per-start `0600` token inside your local profile directory that `terno-mcp` reads at runtime.",
      },
    ],
    related: ["connect-claude-code-to-email-mcp", "what-is-an-email-mcp-server", "safe-read-only-ai-agent-email-access"],
  },

  {
    slug: "draft-emails-with-ai-agents-human-approval",
    title: "How to Draft Emails With Claude Code or Codex Without Letting the Agent Hit Send",
    description: "Use Terno’s Read and organize MCP level so AI agents can save and edit drafts for your review while you control sending and keep your own drafts untouched.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Read and Organize · Draft-Only Limits",
      subtitle: "Let coding agents prepare replies and new messages while you keep final control over sending",
      rows: [
        { label: "Permission level", value: "Read and organize", note: "Allows create_draft, update_draft, delete_draft; blocks send_email" },
        { label: "Draft isolation", value: "Session-only untouched drafts", note: "Agents can never edit or delete drafts you wrote or edited" },
        { label: "Review in Terno", value: "Inline composer + deep link", note: "Click the draft link, edit anything, and press Send yourself" },
      ],
    },
    tldr: "Set `Settings → Agents` to **Read and organize** instead of allowing send. Claude Code, Codex, or Claude Desktop can save replies and new emails into Terno’s local drafts (`create_draft`) and refine them before you touch them. The agent gives you a link so you review and send every message yourself.",
    sections: [
      {
        id: "why-draft-first-wins",
        heading: "Why draft-only works best for email agents",
        blocks: [
          {
            type: "p",
            text: "An AI coding agent that spent twenty minutes diagnosing a customer’s bug already has the commit, root cause, workaround, and customer question in context. Retyping that explanation by hand in your email app wastes time.",
          },
          {
            type: "p",
            text: "At the same time, almost nobody wants an agent hitting Send to a real customer, investor, or teammate without a human reading the message first. Separating **drafting** from **sending** gives you the speed without the risk.",
          },
        ],
      },
      {
        id: "how-draft-isolation-works",
        heading: "How Terno fences agent drafts from your own drafts",
        blocks: [
          {
            type: "p",
            text: "When you choose **Read and organize** in `Settings → Agents`, `send_email` stays blocked. Terno puts four safety limits on the draft tools:",
          },
          {
            type: "ul",
            items: [
              "**Replies pick the right account:** when an agent calls `create_draft` on a thread, Terno binds it to the account that received that thread. You never reply from a personal address on a work conversation.",
              "**Signatures are not duplicated:** `list_accounts` tells the agent whether Terno automatically adds your signature on new mail or replies (`signatureNew` / `signatureReply`), preventing double sign-offs.",
              "**Your own drafts stay off-limits:** `update_draft` and `delete_draft` only work on drafts that agent created in the current session, and only before you edit them yourself.",
              "**Editing a draft locks out the agent:** the moment you open a draft in Terno and change a single word, the agent can no longer edit or delete it.",
            ],
          },
          {
            type: "shot",
            name: "ai-draft",
            caption: "Drafts stay inline in the conversation so you can read the full context, edit any wording, and press Send yourself.",
          },
        ],
      },
      {
        id: "workflow-example",
        heading: "A human-in-the-loop drafting routine",
        blocks: [
          {
            type: "ol",
            items: [
              "In `Settings → Agents`, set **What agents can do** to **Read and organize**.",
              "In Claude Code or Codex, ask: *“Read the thread from Marcos about the webhook retry fix and draft a short reply explaining what changed in v2.4. Tell him he can turn retries back on, and include the thread link.”*",
              "If you want the tone tighter, ask the agent to call `update_draft` before you open it.",
              "Click the `terno://message/…` link in your agent’s reply, check the inline draft under Marcos’s message, make any final edit, and press Send yourself.",
            ],
          },
          {
            type: "callout",
            title: "Even if you ever turn on sending",
            text: "If you later switch to **Read, organize and send**, `send_email` queues immediately once the agent quotes the exact words from your prompt asking it to send (`userAskedToSend`). Asking an agent to “reply to Marcos” still defaults to `create_draft` unless you tell it to send, and staying on **Read and organize** guarantees human review.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can an agent delete a draft I started writing yesterday?",
        a: "No. `update_draft` and `delete_draft` are limited to drafts created by that agent in the current session that you have not edited.",
      },
      {
        q: "Do drafts created by Claude Code or Codex sync to my mail server?",
        a: "No. Agent-created drafts stay in Terno’s local store on your computer and do not sync to your mail server’s Drafts folder. They appear in Terno’s Drafts view and inline under the thread, ready for you to edit and send from Terno.",
      },
      {
        q: "What if I also want Terno itself to draft replies without running Claude Code?",
        a: "Terno Pro (or your own model in `Settings → AI`) includes inline AI drafting (`⌘J` and Reply ready) inside Terno. Read [How to Use AI to Draft Email Replies That Still Sound Like You](/blog/ai-email-replies-in-your-voice/).",
      },
    ],
    related: ["safe-read-only-ai-agent-email-access", "connect-claude-code-to-email-mcp", "10-ways-to-use-ai-agents-with-email"],
  },

  {
    slug: "local-email-mcp-vs-cloud-connectors",
    title: "Local Email MCP vs. Cloud Email Connectors: Privacy, Speed, and Multi-Account Trade-Offs",
    description: "A plain comparison of running a local email MCP server over your synced desktop mailbox versus authorizing hosted cloud OAuth email connectors.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Local Email MCP vs. Cloud Email Connectors",
      subtitle: "Side-by-side look at privacy, speed, account reach, and access control",
      rows: [
        { label: "Where OAuth keys live", value: "Your OS Keychain", note: "vs. third-party connector cloud servers" },
        { label: "Account coverage", value: "Gmail + Outlook + iCloud + IMAP", note: "One local connection across every synced mailbox" },
        { label: "Search latency", value: "~0.7 ms local RPC", note: "vs. remote API calls subject to per-provider quotas" },
      ],
    },
    tldr: "Hosted cloud email connectors work from a phone or web browser, but they store OAuth tokens on a third-party server, usually skip IMAP and iCloud, and hit remote rate limits. A local email MCP server inside Terno keeps credentials on your computer. It searches 50,000+ messages across every provider in under a millisecond and stops the moment you close the app.",
    sections: [
      {
        id: "side-by-side-comparison",
        heading: "Side-by-side comparison: local MCP vs. hosted cloud connectors",
        blocks: [
          {
            type: "table",
            caption: "How local stdio MCP (Terno) compares to hosted cloud email connectors.",
            headers: ["Dimension", "Hosted cloud email connector", "Local email MCP (Terno)"],
            rows: [
              ["Where mailbox credentials live", "Stored as OAuth tokens on the connector vendor’s servers", "Encrypted locally on your machine with OS Keychain / Linux keyring"],
              ["Supported email providers", "Usually Gmail or Microsoft 365 only, one account per connector", "Gmail, Outlook, iCloud, Fastmail, Proton Bridge, and any IMAP account together"],
              ["Search speed", "Remote API round-trip per query; subject to provider rate limits", "Local SQLite + instant index (~0.7 ms typical backend RPC across 50k+ messages)"],
              ["When access is active", "24/7 from the cloud until you revoke OAuth", "Only while Terno is open on your computer with **Allow agents** on"],
              ["Revocation", "Visit Google/Microsoft account security settings per account", "One click (**Change token** or toggle **Allow agents** off) cuts off every client"],
              ["Mobile / browser-only chats", "Works when your laptop is shut", "Requires your Mac or Linux computer running Terno"],
            ],
          },
          {
            type: "agents-art",
            caption: "A local stdio bridge reads your already-synced mailbox on disk instead of storing OAuth tokens on a third-party server.",
          },
        ],
      },
      {
        id: "why-multi-account-matters",
        heading: "Why multi-account reach is the hidden advantage of local MCP",
        blocks: [
          {
            type: "p",
            text: "Most people use more than one email address. A developer, founder, or consultant often checks a Google Workspace address, a personal Gmail or iCloud address, a Microsoft 365 client mailbox, and an IMAP `billing@` or `support@` inbox.",
          },
          {
            type: "p",
            text: "With cloud connectors, asking “which invoices are unpaid this month?” means setting up multiple cloud integrations while leaving IMAP accounts out. Terno already syncs all of those accounts into one local SQLite store, so one local MCP server answers cross-account questions in one call.",
          },
        ],
      },
      {
        id: "honest-tradeoffs",
        heading: "When a cloud connector still makes sense (and when local wins)",
        blocks: [
          {
            type: "ul",
            items: [
              "**Cloud connectors make sense when** you need an automated cloud job running at 3 AM while your laptop is closed, or you only use a mobile chat app away from your computer.",
              "**Local MCP wins when** you work on a Mac or Linux laptop with Claude Code, Codex, Claude Desktop, or Cursor. It keeps OAuth keys off third-party servers, covers IMAP alongside Gmail and Outlook, and gives you instant search with one-click local kill switches.",
            ],
          },
          {
            type: "callout",
            title: "Keep the model boundary clear",
            text: "Local MCP removes the third-party email proxy and keeps full-mailbox credentials on your disk. Any specific messages an agent reads during a chat still go to that agent’s AI model provider under its terms, unless the agent runs on a local model.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Terno’s local MCP server expose an HTTP port on my local network?",
        a: "No. `terno-mcp` communicates over a local socket protected by a per-start `0600` token file inside your profile folder. Nothing is reachable from the network.",
      },
      {
        q: "Can I verify how Terno’s MCP bridge works?",
        a: "Yes. Terno is source-available under the Business Source License 1.1 on [GitHub](https://github.com/luisiacc/terno), including `apps/desktop/native/terno-mcp.c` and the MCP server tool handlers.",
      },
      {
        q: "Does local MCP work offline on a flight?",
        a: "Local reads (`search_emails`, `get_thread`, `list_threads`, `needs_you`) work over your synced mailbox with no internet. Your AI client (Claude Code, Codex, or a local model) still needs access to whichever LLM you run.",
      },
    ],
    related: ["what-is-an-email-mcp-server", "safe-read-only-ai-agent-email-access", "what-is-local-first-email"],
  },
];
