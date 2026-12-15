import { PRO_PRICE, PRO_PRICE_SHORT, usd, YEARLY_MONTH } from "../pro-price.mjs";
import type { BlogPost } from "./types";

/** Batch 1: Cluster 1 (triage, 13 articles) and Cluster 2 (what-matters, 9 articles). */
export const POSTS_BATCH_1: readonly BlogPost[] = [
  // 1. clean-up-crowded-email-inbox
  {
    slug: "clean-up-crowded-email-inbox",
    title: "How to Clean Up a Crowded Email Inbox Without Deleting Anything Important",
    description: "Clear thousands of piled-up messages safely. Separate automated mail from real people, archive in sweeps, and keep every receipt searchable on your computer.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "triage-detail",
      caption: "Scan and archive crowded threads in Terno to keep your Inbox short while every message stays in your archive.",
    },
    tldr: "Clean up a crowded inbox by archiving instead of deleting. Start with your loudest automated senders and oldest bulk mail. Every archived message stays searchable on your computer in under a millisecond, so you can clear hundreds of threads in ten minutes without losing a receipt or contract.",
    sections: [
      {
        id: "archive-not-delete",
        heading: "Why archiving beats deleting during a big cleanup",
        blocks: [
          {
            type: "p",
            text: "People put off cleaning an inbox with 4,000 unread messages for one reason: deleting feels permanent. One wrong click on a bulk selection can wipe out a warranty receipt, a tax form, or a booking code you need next year.",
          },
          {
            type: "p",
            text: "Archiving moves a thread out of your Inbox without erasing it. In a local desktop app like Terno, archived messages stay indexed on your Mac or Linux computer. Local search typically returns matches in about **0.7 ms** across 50,000+ messages. You get an empty Inbox today and a full record whenever you press `/`.",
          },
        ],
      },
      {
        id: "four-pass-cleanup",
        heading: "The four-pass cleanup routine",
        blocks: [
          {
            type: "p",
            text: "Cleaning an inbox one message at a time from top to bottom wears you out after thirty emails. Work in four short passes that clear the biggest piles first:",
          },
          {
            type: "ol",
            items: [
              "**Pass 1: Sweep old automated mail.** Search `in:inbox is:bulk before:30d` to pull up newsletters, store promos, and automated alerts older than a month. Scan the subjects, then archive the batch.",
              "**Pass 2: Clear repeat noisy senders.** Pick the top five stores or services filling your recent Inbox. Archive one message from each, then sweep the other eligible Inbox threads from that sender and let a plain rule catch future copies.",
              "**Pass 3: File records you keep.** Move recurring utility bills, software invoices, and travel confirmations into a category like **Receipts** or **Finance**. That keeps them out of your conversations.",
              "**Pass 4: Clear the old backlog.** Anything older than 90 days that you have not replied to is almost always stale. Search `in:inbox before:90d -is:starred`, check for anything still open, and archive the rest.",
            ],
          },
          {
            type: "shot",
            name: "archive-detail",
            caption: "Archive one store email in Terno to sweep the rest from that sender and add a plain rule for future copies.",
          },
        ],
      },
      {
        id: "queries-that-keep-you-safe",
        heading: "Safe search queries for separating noise from real people",
        blocks: [
          {
            type: "table",
            caption: "Starter search queries to check groups before you archive them.",
            headers: ["Goal", "Search query", "What it finds"],
            rows: [
              ["Old mailing lists", "`in:inbox is:bulk before:30d`", "Newsletters and store promos older than 30 days"],
              ["Unstarred backlog", "`in:inbox before:90d -is:starred`", "Older threads you never starred"],
              ["Real people only", "`in:inbox -is:bulk after:30d`", "Recent messages from people that may still need a reply"],
              ["Files and contracts", "`in:inbox has:attachment before:90d`", "Older threads with PDFs or files to check before archiving"],
            ],
          },
          {
            type: "callout",
            title: "Undo a sweep if it grabs too much",
            text: "In Terno, you can reverse a bulk archive or similar-mail sweep with a single press of `Z`. Terno puts those exact threads back in your Inbox and removes any rule created during the sweep.",
          },
        ],
      },
      {
        id: "keep-it-clean-afterward",
        heading: "Keep the clutter from growing back next week",
        blocks: [
          {
            type: "p",
            text: "A one-time cleanup only holds if you stop the repeat senders. When a store promo or automated alert lands in your Inbox, take two seconds to [unsubscribe cleanly](/blog/unsubscribe-from-emails-fast/) or [archive all emails from that sender with a future rule](/blog/archive-all-emails-from-one-sender/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does archiving free up storage quota in Gmail or Outlook?",
        a: "No. Archiving keeps the message in All Mail or your Archive folder so you can still search it. If you are running low on server storage, search `has:attachment` and delete only the large files you no longer need.",
      },
      {
        q: "What if I accidentally archive an email I still need to answer?",
        a: "Press `Z` right away to undo the batch. You can also press `/` to search your archive by sender or keyword and move that thread back to Inbox.",
      },
      {
        q: "Does Terno charge for bulk archiving or similar-mail rules?",
        a: "No. Bulk archiving, fast local search, and plain sender or list rules are part of the free Terno email app for Mac and Linux.",
      },
    ],
    related: ["archive-all-emails-from-one-sender", "bulk-edit-thousands-of-old-emails", "search-emails-by-date-sender-attachment"],
  },

  // 2. unsubscribe-from-emails-fast
  {
    slug: "unsubscribe-from-emails-fast",
    title: "How to Unsubscribe From Emails Fast (and Why One-Click Unsubscribe Matters)",
    description: "How RFC 8058 one-click unsubscribe works, why to skip third-party inbox cleaner apps, and what to do when a sender ignores you.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Unsubscribing Safely · Header vs. Link vs. Spam",
      subtitle: "How to stop unwanted mailing lists without handing inbox access to third-party cleaners",
      rows: [
        { label: "RFC 8058 one-click", value: "List-Unsubscribe-Post", note: "Sends a direct POST request with no landing page" },
        { label: "Standard list link", value: "List-Unsubscribe header", note: "Opens the sender's preference page on click" },
        { label: "Unverified spam", value: "Mark as Spam instead", note: "Never click links or load remote images" },
      ],
    },
    tldr: "The fastest safe way to leave real mailing lists is your email client's Unsubscribe button. It uses standard `List-Unsubscribe` headers, so you never have to hunt for tiny footer links. Skip third-party bulk-unsubscribe services that ask to read your whole mailbox.",
    sections: [
      {
        id: "how-one-click-unsubscribe-works",
        heading: "Why RFC 8058 one-click unsubscribe matters",
        blocks: [
          {
            type: "p",
            text: "For years, leaving a mailing list meant scrolling to the bottom of a long email and hunting for a faint grey link. Then you had to open a browser tab, untick four boxes, and type your email address again. Many senders made it slow on purpose.",
          },
          {
            type: "p",
            text: "Modern bulk senders have to include `List-Unsubscribe` and `List-Unsubscribe-Post` headers (defined in RFC 8058). When a mail app sees those headers, it shows an Unsubscribe button at the top of the email. Clicking it sends a direct one-click request with no login wall, no browser tab, and no tracking scripts.",
          },
        ],
      },
      {
        id: "skip-third-party-cleaners",
        heading: "Why you should skip third-party inbox cleaner apps",
        blocks: [
          {
            type: "p",
            text: "Services that promise to unsubscribe you from 200 lists at once usually ask for full OAuth access to read your mailbox. Even popular free cleaner apps have mined shopping receipts from users' inboxes to sell market data.",
          },
          {
            type: "ul",
            items: [
              "**Keep your login local:** Your email client syncs directly with Gmail, Outlook, or IMAP. No outside company sits in the middle.",
              "**Spend ten seconds a day instead:** Unsubscribing from three lists each morning clears ninety senders a month without handing anyone a copy of your mail.",
              "**Archive old copies right away:** Pair your unsubscribe click with a similar-mail sweep so older messages from that sender leave your Inbox at once.",
            ],
          },
        ],
      },
      {
        id: "when-to-unsubscribe-vs-rule-vs-spam",
        heading: "When to unsubscribe, when to filter, and when to mark Spam",
        blocks: [
          {
            type: "table",
            caption: "Pick the right action based on who sent the message.",
            headers: ["Sender type", "Best action", "Why"],
            rows: [
              ["Known brand or newsletter you signed up for", "Click **Unsubscribe**, then archive older threads", "Good senders honor `List-Unsubscribe` within a few days"],
              ["Store you still buy from", "Unsubscribe from `offers@` or add an archive rule for promos only", "Keeps order receipts from `orders@` in your Inbox"],
              ["Unknown sender or sketchy pitch", "Mark as **Spam**. Never click Unsubscribe.", "Spammers use unsubscribe clicks to confirm your address is active"],
              ["List that keeps emailing after you unsubscribed", "Archive similar + future-mail rule, or mark Spam", "Keeps the sender out of your Inbox for good"],
            ],
          },
          {
            type: "shot",
            name: "archive-similar",
            caption: "When a sender ignores unsubscribe requests, or sends promos you still want archived for records, Terno sweeps matching Inbox threads and adds a plain rule for future mail.",
          },
        ],
      },
      {
        id: "privacy-note",
        heading: "Check before you click on suspicious mail",
        blocks: [
          {
            type: "callout",
            title: "Unsubscribe only runs when you click it",
            text: "Terno only sends an unsubscribe request when you click the button. AI agents connected over MCP cannot unsubscribe on your behalf. If a message looks fake or unsolicited, read our guide on [how to safely unsubscribe without confirming spam](/blog/safely-unsubscribe-without-confirming-spam/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "How long does it take for emails to stop after clicking Unsubscribe?",
        a: "Most good senders process one-click requests right away. Campaigns already queued to send can still arrive for another 24 to 48 hours.",
      },
      {
        q: "Why do some emails not show an Unsubscribe button at the top?",
        a: "The top button only appears when the sender includes a valid `List-Unsubscribe` header. Personal emails, order receipts, and older lists without that header do not show it.",
      },
      {
        q: "If I unsubscribe from a store's newsletter, will I still get shipping updates?",
        a: "Usually yes. Most retailers separate marketing lists from order confirmations. If you are unsure, add an archive rule on the promo address instead.",
      },
    ],
    related: ["safely-unsubscribe-without-confirming-spam", "archive-all-emails-from-one-sender", "stop-promotions-and-automated-notifications"],
  },

  // 3. email-rules-and-filters-guide
  {
    slug: "email-rules-and-filters-guide",
    title: "How to Set Up Email Rules and Filters That Stay Useful",
    description: "Practical sender, domain, mailing-list, and subject rules that hold up over time without hiding mail you need to see.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Email Rules · Four Patterns That Age Well",
      subtitle: "Keep your filter list under fifteen rules so you always know why a thread moved",
      rows: [
        { label: "Exact sender", value: "from:billing@vendor.com", note: "Safest default for receipts and statements" },
        { label: "Mailing list", value: "List-Id header", note: "Catches newsletters even when From names change" },
        { label: "Domain + keyword", value: "domain + subject match", note: "Routes alerts while keeping human replies in Inbox" },
        { label: "Preview first", value: "Check matching threads", note: "Confirm zero false matches before turning on" },
      ],
    },
    tldr: "Good email rules stay small, specific, and easy to check. Match on exact sender addresses or mailing-list headers instead of broad subject words, and preview matching threads first. Ten clean rules beat a hundred fragile ones that quietly hide real messages.",
    sections: [
      {
        id: "why-most-filters-break",
        heading: "Why most email filter lists turn into a mess",
        blocks: [
          {
            type: "p",
            text: "Most people start with good plans: a rule for `invoice`, a rule for `update`, and a rule for every vendor. Six months later, an important message vanishes into a folder you forgot existed. Then you spend twenty minutes digging through forty overlapping filters to find out why.",
          },
          {
            type: "p",
            text: "Rules work best on **predictable automated mail**: receipts, newsletters, build alerts, shipping updates, and weekly reports. Skip automatic archive rules for real people whose emails change topic from week to week.",
          },
        ],
      },
      {
        id: "four-rule-patterns",
        heading: "Four rule patterns that rarely misfire",
        blocks: [
          {
            type: "table",
            caption: "Reliable match rules and the actions that pair cleanly with them.",
            headers: ["Pattern", "Match condition", "Recommended action"],
            rows: [
              ["Recurring bills and receipts", "Exact sender (`billing@`, `receipts@`) or vendor domain + subject `invoice`", "Move to **Receipts** and archive from Inbox"],
              ["Newsletters you read", "Mailing list header (`List-Id`) or exact newsletter address", "Move to **Reading** and skip Inbox"],
              ["Dev and service alerts", "Exact bot sender (`notifications@github.com`, `noreply@`)", "Move to **Alerts** and archive unless mentioned"],
              ["Noisy store promos", "Exact promo sender (`offers@store.com`)", "Archive right away without deleting"],
            ],
          },
          {
            type: "shot",
            name: "file-similar",
            caption: "Filing one recurring message in Terno lets you file matching Inbox threads and add a plain rule for future mail in one step.",
          },
        ],
      },
      {
        id: "preview-before-applying",
        heading: "Always preview matching threads before activating a rule",
        blocks: [
          {
            type: "p",
            text: "Before turning a rule on for future mail, test the exact match against your existing mailbox. Look at the oldest five and newest five matches:",
          },
          {
            type: "ol",
            items: [
              "**Check for human replies:** Did a support chat or direct email from a person sneak into your domain match?",
              "**Check for security notices:** Password resets and login alerts often share a root domain with marketing mail. Narrow the rule to the exact sender address when they do.",
              "**Check your action:** Filing to a category and archiving is safer than deleting or marking read. Unread counts on the category still show when new bills arrive.",
            ],
          },
          {
            type: "callout",
            title: "Start from a real email instead of a blank form",
            text: "In Terno, you rarely need to write a filter from scratch. Archive or file one email into a category, then use the bottom bar to sweep matching Inbox threads and save a plain rule for future mail. Press `Z` to undo if you change your mind.",
          },
        ],
      },
      {
        id: "quarterly-rule-audit",
        heading: "A two-minute rule check every few months",
        blocks: [
          {
            type: "p",
            text: "Open your rules list once a quarter and remove rules for services you stopped using or lists you left. If you have AI turned on and want a multi-step cleanup without typing filter syntax, see [how to run plain-English cleanup actions safely](/blog/plain-english-email-cleanup-actions/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Should email rules run on the server or in my desktop app?",
        a: "Server rules run even when your laptop is asleep, which helps if you check mail on your phone all day. Local rules in Terno work the same way across Gmail, Outlook, iCloud, and IMAP in one place, so you never have to rebuild filters in four web dashboards.",
      },
      {
        q: "Are plain email rules included in the free version of Terno?",
        a: "Yes. Plain sender, domain, mailing-list, and similar-mail filing rules are built into the free email app and use no AI.",
      },
      {
        q: "What is the biggest mistake people make with keyword rules?",
        a: "Matching a broad word like `receipt` or `order` across all senders. A friend emailing about a dinner order or a client asking about a receipt will skip your Inbox. Always pair keywords with a specific sender or domain.",
      },
    ],
    related: ["automatically-file-bills-and-receipts", "archive-all-emails-from-one-sender", "plain-english-email-cleanup-actions"],
  },

  // 4. organize-email-categories-multiple-accounts
  {
    slug: "organize-email-categories-multiple-accounts",
    title: "How to Organize Your Email Into Categories Across Multiple Accounts",
    description: "Stop duplicating folders across Gmail, Outlook, and IMAP. Use shared categories and drag-to-move to keep receipts, clients, and reading together.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "filed-detail",
      caption: "Categories in Terno gather matching threads from every synced account into one clean view.",
    },
    tldr: "Once you use three or more email accounts, keeping matching folders in each provider falls apart. Shared categories group receipts, clients, travel, or reading across Gmail, Outlook, iCloud, and IMAP in one sidebar. Dragging a thread moves it cleanly into one category.",
    sections: [
      {
        id: "why-per-account-folders-break",
        heading: "Why per-account folders break down past two accounts",
        blocks: [
          {
            type: "p",
            text: "With one email address, folders are easy. Add a work account, a freelance domain, and a personal inbox, and folders multiply fast. Soon you have three **Receipts** folders, two **Travel** folders, and a client project split across two addresses.",
          },
          {
            type: "p",
            text: "When tax season or a flight comes up, you open three sidebars to check whether a hotel booking went to personal Gmail or work Outlook.",
          },
          {
            type: "shot",
            name: "unified-detail",
            caption: "With every account synced in one list, quiet account labels on each row show which mailbox a thread came from.",
          },
        ],
      },
      {
        id: "five-categories-that-cover-most-people",
        heading: "Five cross-account categories that cover almost everything",
        blocks: [
          {
            type: "p",
            text: "Keep your category list short enough to scan at a glance. Five to seven broad buckets beat thirty tiny ones:",
          },
          {
            type: "table",
            caption: "A simple category layout that works across personal and work mail.",
            headers: ["Category", "What goes in it", "Where it comes from"],
            rows: [
              ["**Receipts & Bills**", "Invoices, utility bills, tax forms, order confirmations", "Personal, business, and bank accounts"],
              ["**Travel**", "Flights, hotels, train tickets, rental confirmations", "Work and personal accounts"],
              ["**Reading**", "Long newsletters and digests worth reading later", "Any account you subscribed with"],
              ["**Clients / Active**", "Current project threads you check weekly", "Work and freelance domains"],
              ["**Waiting**", "Manual tracking bucket if you do not use AI Follow-ups", "Any account"],
            ],
          },
        ],
      },
      {
        id: "drag-to-move-vs-multi-category",
        heading: "Exclusive move by default, multi-category when you need it",
        blocks: [
          {
            type: "p",
            text: "Most emails belong in one place. In Terno, dragging a thread onto a category in the sidebar **moves** it exclusively into that category. That keeps every list tidy and avoids duplicates.",
          },
          {
            type: "p",
            text: "Sometimes an email fits two buckets, like a client flight receipt that belongs in both **Travel** and **Receipts & Bills**. Right-click the thread to add more than one category. You can also press `L` on any selected thread to pick a category from the keyboard.",
          },
        ],
      },
      {
        id: "search-inside-one-category",
        heading: "Combine categories with fast search",
        blocks: [
          {
            type: "p",
            text: "Categories work right inside Terno's local search bar. Press `/` and type `category:Receipts` with a vendor name or date range to search every account in milliseconds:",
          },
          {
            type: "code",
            label: "Find Q1 receipts across every connected account",
            copyable: true,
            code: "category:Receipts after:2026-01-01 before:2026-04-01",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does putting a thread in a Terno category move it out of my mail provider?",
        a: "No. Your messages stay where they are on Gmail, Outlook, iCloud, or IMAP. Categories group threads across all your synced accounts in Terno without forcing matching folder trees on every server.",
      },
      {
        q: "What is the difference between dragging to a category and using the right-click menu?",
        a: "Dragging a thread onto a category moves it exclusively to that category. The right-click menu lets you place a thread in more than one category at once.",
      },
      {
        q: "Do cross-account categories require Terno Pro?",
        a: "No. Categories, drag-to-move, keyboard filing (`L`), and similar-mail filing rules are all part of the free email app.",
      },
    ],
    related: ["folders-vs-labels-vs-categories", "automatically-file-bills-and-receipts", "manage-multiple-email-accounts-one-place"],
  },

  // 5. stop-promotions-and-automated-notifications
  {
    slug: "stop-promotions-and-automated-notifications",
    title: "How to Stop Getting Buried in Promotions and Automated Notifications",
    description: "Move store promos, shipping pings, and automated alerts out of your main Inbox while keeping every receipt searchable.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "file-similar",
      caption: "Filing one automated alert lets you move the rest of that sender's threads and future copies out of your Inbox in one step.",
    },
    tldr: "Most people get five automated emails for every message from a real person. Cut the noise at the source: turn off extra app notifications, unsubscribe from store promos, and sweep repeat senders out of your Inbox with plain rules. Your main list stays reserved for people.",
    sections: [
      {
        id: "three-types-of-noise",
        heading: "Separate the three kinds of automated mail",
        blocks: [
          {
            type: "p",
            text: "Different kinds of automated email need different handling. Treating shipping updates like store blasts is how people miss a delivery alert or lose a return label.",
          },
          {
            type: "table",
            caption: "How to handle each kind of automated email cleanly.",
            headers: ["Type", "Examples", "Best handling"],
            rows: [
              ["**Marketing and promos**", "Flash sales, loyalty reminders, product pitches", "Unsubscribe or archive with a future-mail rule"],
              ["**App activity pings**", "Comment digests, social likes, extra calendar alerts", "Turn off inside that app's notification settings"],
              ["**Order and account records**", "Shipping updates, receipts, statements, 2FA codes", "Keep searchable. File to a category or archive after reading."],
            ],
          },
        ],
      },
      {
        id: "cut-noise-in-five-minutes",
        heading: "A five-minute sweep for your loudest senders",
        blocks: [
          {
            type: "p",
            text: "You do not need a complex sorting system to tame your Inbox. In most mailboxes, ten senders produce more than half of all automated mail.",
          },
          {
            type: "ol",
            items: [
              "Search `in:inbox is:bulk` to list automated and mailing-list messages sitting in your Inbox.",
              "Pick the first noisy store or service alert and archive it (`E`) or file it (`L`).",
              "Use Terno's bottom bar to sweep the remaining eligible Inbox threads from that sender and add a plain rule for future mail.",
              "Repeat for the next five to ten noisy senders. Your daily Inbox volume drops right away.",
            ],
          },
          {
            type: "shot",
            name: "archive-detail",
            caption: "Terno shows the exact count of matching Inbox threads before sweeping them and adding a plain rule for future mail.",
          },
        ],
      },
      {
        id: "filter-human-mail-instantly",
        heading: "View only real people when your Inbox is busy",
        blocks: [
          {
            type: "p",
            text: "Even while you are trimming repeat senders, you can hide bulk mail from any search with one operator:",
          },
          {
            type: "code",
            label: "Show unread Inbox messages excluding mailing lists and bulk senders",
            copyable: true,
            code: "in:inbox is:unread -is:bulk",
          },
          {
            type: "callout",
            title: "Receipts stay searchable even when archived",
            text: "Archive shipping alerts and store notices instead of deleting them. Pressing `/` still finds every tracking number and order ID across all your synced accounts in under a millisecond.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Will auto-archiving a company's promotions hide my password resets?",
        a: "Usually no, if you match the exact promo sender (like `news@` or `offers@`) instead of the whole domain. Password resets usually come from `security@`, `noreply@`, or `account@`.",
      },
      {
        q: "How do I stop GitHub, Jira, or Slack from flooding my email?",
        a: "First turn off email digests inside those tools for updates you already check in the app. For alerts you want to keep on file, route them into an **Alerts** category with a plain rule so they skip your Inbox.",
      },
      {
        q: "Does filtering bulk mail require AI?",
        a: "No. The `is:bulk` search operator, similar-mail sweeps, and plain rules all run locally in the free Terno email app with no AI.",
      },
    ],
    related: ["archive-all-emails-from-one-sender", "unsubscribe-from-emails-fast", "stop-missing-important-emails"],
  },

  // 6. realistic-inbox-zero-method
  {
    slug: "realistic-inbox-zero-method",
    title: "How to Reach Inbox Zero Without Treating Your Inbox Like a Second Job",
    description: "A practical take on Inbox Zero: short batch checks, one-key archiving, and keeping automated mail out. No checking email every five minutes.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "inbox-atelier",
      caption: "A short, readable Inbox where only active threads remain and finished mail lives in Archive.",
    },
    tldr: "Treat your Inbox as an arrival tray rather than permanent storage. Check mail in two or three short batches, handle quick replies on the spot, snooze or file what waits, and archive everything done.",
    sections: [
      {
        id: "what-inbox-zero-actually-means",
        heading: "What Inbox Zero really means",
        blocks: [
          {
            type: "p",
            text: "Inbox Zero gets a bad name because people confuse it with living inside their email app all day. Refreshing your inbox thirty times between meetings to keep the badge at zero turns email into a full-time distraction.",
          },
          {
            type: "p",
            text: "The useful habit is much simpler: **stop re-reading the same twenty emails six times a day.** Decide once what each thread needs, move it out of your Inbox, and close the app until your next check.",
          },
        ],
      },
      {
        id: "four-decisions-per-email",
        heading: "Four quick decisions during a triage pass",
        blocks: [
          {
            type: "p",
            text: "Open your Inbox two or three times a day and run down the list with four quick moves:",
          },
          {
            type: "ol",
            items: [
              "**Done or FYI (`E`):** Archive receipts, updates, and finished threads right away. Local search brings them back in milliseconds whenever you need them.",
              "**Under two minutes (`R` or `A`):** Reply inline right now, send, and archive.",
              "**Needs work later:** Snooze it for the morning you can work on it. Or move it into an active category so it stays out of sight today.",
              "**Repeat noise:** Unsubscribe, or sweep similar Inbox mail and add a rule for future copies so you never sort that sender again.",
            ],
          },
          {
            type: "keys",
            items: [
              { keys: ["J", "K"], join: "or", label: "Move down or up through your Inbox list" },
              { keys: ["E"], label: "Archive the selected conversation" },
              { keys: ["R", "A"], join: "or", label: "Reply or Reply All inline" },
              { keys: ["L"], label: "Move the thread to a category" },
              { keys: ["Z"], label: "Undo your last archive or move" },
            ],
          },
        ],
      },
      {
        id: "keyboard-speed-without-stress",
        heading: "Why single-key triage makes short batches stick",
        blocks: [
          {
            type: "p",
            text: "Dragging a mouse across a wide monitor forty times turns a three-minute sweep into a chore. Single-key shortcuts let you clear thirty everyday messages in about a minute without touching menus.",
          },
          {
            type: "shot",
            name: "shortcuts-detail",
            caption: "Press ? in Terno to see the single-key shortcuts for triage, filing, search, and navigation.",
          },
        ],
      },
      {
        id: "start-with-inbox-bankruptcy-lite",
        heading: "Do not try to triage 8,000 old emails first",
        blocks: [
          {
            type: "callout",
            title: "Start from today, not from 2022",
            text: "If your Inbox already holds thousands of old messages, run our [four-pass inbox cleanup](/blog/clean-up-crowded-email-inbox/) and archive unstarred mail older than 30 days. Keeping fresh mail at zero takes ten minutes a day once the old pile is in Archive.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "How many times a day should I check email for this method to work?",
        a: "Two or three set times a day work well for most roles: morning, midday, and late afternoon. Turn off desktop badge counts between passes unless your job requires fast on-call replies.",
      },
      {
        q: "What if I have threads I am waiting on someone else to answer?",
        a: "Archive them right after sending instead of leaving them in your Inbox. Track them in a manual **Waiting** category, or let Terno's AI **Follow-ups** view watch them for you.",
      },
      {
        q: "Is an Inbox with 5 active threads a failure?",
        a: "No. Keeping five active threads in view while automated clutter stays out gives you the same result. You open mail, handle what needs you, and close the app.",
      },
    ],
    related: ["clean-up-crowded-email-inbox", "essential-email-keyboard-shortcuts", "snooze-email-set-reminder"],
  },

  // 7. folders-vs-labels-vs-categories
  {
    slug: "folders-vs-labels-vs-categories",
    title: "Folders vs. Labels vs. Categories: Which Email Organization System Fits You?",
    description: "How IMAP folders, Gmail labels, and cross-account categories differ, and when exclusive moves work better than multi-tagging.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Email Organization Models · Side-by-Side Comparison",
      subtitle: "Understanding what happens on your mail server and across multiple accounts",
      rows: [
        { label: "IMAP Folders", value: "One folder per message", note: "Standard on Outlook, iCloud, Fastmail, and IMAP" },
        { label: "Gmail Labels", value: "Multiple tags on All Mail", note: "One message can carry several labels at once" },
        { label: "Categories", value: "Unified across accounts", note: "Drag moves exclusively; right-click adds multiple" },
      ],
    },
    tldr: "Folders put each email in one box on one server. Gmail labels attach several tags inside one Google account. Cross-account categories group related mail across every provider you use. Default to exclusive moves for clean sorting, and save multi-tagging for the few threads that span two projects.",
    sections: [
      {
        id: "how-the-three-models-work",
        heading: "How folders, labels, and categories differ",
        blocks: [
          {
            type: "p",
            text: "Many people use folder, label, and category as synonyms until a message vanishes in one app or shows up twice in another. Each model works differently:",
          },
          {
            type: "table",
            caption: "Key differences between folders, labels, and cross-account categories.",
            headers: ["Feature", "IMAP Folders", "Gmail Labels", "Cross-Account Categories"],
            rows: [
              ["Messages in multiple places?", "No. Moving leaves the old folder.", "Yes. Any number of labels.", "Exclusive on drag; multi-category via right-click"],
              ["Works across multiple accounts?", "No. Locked inside each account.", "No. Locked to one Gmail account.", "Yes. Spans Gmail, Outlook, iCloud, and IMAP."],
              ["Syncs to webmail?", "Yes. Native IMAP mailboxes.", "Yes. Native Gmail labels.", "Lives in your desktop workspace without reshaping servers"],
              ["Best strength", "Simple mental model", "Flexible tagging in one Gmail account", "One tidy sidebar across 2 to 8 accounts"],
            ],
          },
        ],
      },
      {
        id: "why-exclusive-move-beats-multi-tag",
        heading: "Why exclusive moves stay cleaner day to day",
        blocks: [
          {
            type: "p",
            text: "Multi-tagging sounds useful at first, yet most emails belong in one place. A utility bill is a receipt, a Substack issue is reading, and a hotel booking is travel. When every drag adds another tag instead of moving, threads pile up under three overlapping lists and you still have to clear old labels by hand.",
          },
          {
            type: "p",
            text: "In Terno, dragging a thread onto a category is an **exclusive move** by default. On the rare occasion an email belongs in two buckets, like a client invoice that is also tax paperwork, right-click it to add a second category.",
          },
        ],
      },
      {
        id: "how-to-choose-your-system",
        heading: "Which system should you use?",
        blocks: [
          {
            type: "ul",
            items: [
              "**Use provider folders or labels** if you rely heavily on one provider's webmail or phone app for folder browsing.",
              "**Use cross-account categories** if you juggle work, personal, and side-project accounts and want one **Receipts**, **Travel**, or **Reading** view across all of them.",
              "**Use Archive and Search for everything else:** Skip making folders for every sender or topic. Local search finds any sender, date, or file in under a millisecond, so deep folder trees take more work to keep up than they save.",
            ],
          },
          {
            type: "callout",
            title: "Keep your sidebar under eight buckets",
            text: "Stop adding new folders, labels, or categories once you hit about seven. To find emails from one vendor or quarter, [search operators](/blog/search-emails-by-date-sender-attachment/) are faster and take zero manual filing.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Gmail still have real folders?",
        a: "No. Everything in Gmail lives in All Mail with labels attached. Even Inbox is a label. Archiving in Gmail removes the Inbox label while keeping the message in All Mail and any custom labels.",
      },
      {
        q: "Can I use both my existing IMAP folders and Terno categories?",
        a: "Yes. Your synced provider folders stay available in Terno. Categories add a shared layer across accounts whenever you want to group mail across servers.",
      },
      {
        q: "How do I put one email in two categories in Terno?",
        a: "Right-click the conversation in the list and pick multiple categories from the menu. Dragging a thread onto a category always moves it to that single category.",
      },
    ],
    related: ["organize-email-categories-multiple-accounts", "email-rules-and-filters-guide", "find-old-archived-emails"],
  },

  // 8. automatically-file-bills-and-receipts
  {
    slug: "automatically-file-bills-and-receipts",
    title: "How to Automatically File Recurring Bills, Receipts, and Invoices",
    description: "Set up plain rules to file monthly utility bills, software invoices, and order confirmations into one Receipts category for tax time.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Bills & Receipts · Automated Filing Plan",
      subtitle: "Keep statements out of your Inbox and ready for expense reports or tax season",
      rows: [
        { label: "Category name", value: "Receipts (or Finance)", note: "Shared across personal and business accounts" },
        { label: "Autopay receipts", value: "File + Archive", note: "Skips Inbox; ready when you search" },
        { label: "Bills due manually", value: "File + Keep in Inbox", note: "Stays visible until you pay it" },
      ],
    },
    tldr: "Create one shared **Receipts** category and add plain sender rules as recurring invoices arrive. Auto-archive autopay confirmations, and leave manual bills in your Inbox until you pay them. At tax or expense time, one date-range search pulls every PDF across all your accounts in milliseconds.",
    sections: [
      {
        id: "split-autopay-from-bills-due",
        heading: "Separate autopay receipts from bills you still have to pay",
        blocks: [
          {
            type: "p",
            text: "A common mistake with finance filters is auto-archiving every email from your bank, landlord, or utility company. That works fine for a $12 software receipt on autopay, yet it can cause a late fee when a yearly renewal or manual bill skips your Inbox.",
          },
          {
            type: "table",
            caption: "Match your rule action to whether the bill pays itself.",
            headers: ["Document type", "Rule action", "Why"],
            rows: [
              ["Autopay software, cloud, and phone receipts", "Move to **Receipts** and archive", "No action needed until bookkeeping or taxes"],
              ["Manual invoices and rent or tax notices", "Move to **Receipts** and keep in Inbox", "Stays visible until paid; press `E` once done"],
              ["Card decline or payment failed alerts", "Never auto-archive", "Match only the receipt sender or subject so failure alerts stay in Inbox"],
            ],
          },
        ],
      },
      {
        id: "build-rules-in-one-month",
        heading: "Build the whole system naturally over 30 days",
        blocks: [
          {
            type: "p",
            text: "Do not spend a Sunday typing thirty billing addresses into a settings form. Build your rules as bills arrive over one month:",
          },
          {
            type: "ol",
            items: [
              "Create one category named **Receipts** (or **Finance** if you want bank notices there too).",
              "When a recurring invoice arrives, drag it to **Receipts** (or press `L` and pick **Receipts**).",
              "Use Terno's bottom bar to file matching Inbox threads from that sender and save a plain rule for future mail.",
              "By the end of the month, almost every recurring vendor files itself across every account you connected.",
            ],
          },
          {
            type: "shot",
            name: "filed-detail",
            caption: "Once filed, every recurring statement and receipt sits in one cross-account category without cluttering your Inbox.",
          },
        ],
      },
      {
        id: "export-ready-search-queries",
        heading: "Pull an entire quarter of receipts in two seconds",
        blocks: [
          {
            type: "p",
            text: "When your accountant asks for last quarter's receipts, or you need to submit an expense report, press `/` and filter by category, attachment, and dates:",
          },
          {
            type: "code",
            label: "Every PDF receipt from Q1 across all accounts",
            copyable: true,
            code: "category:Receipts has:attachment after:2026-01-01 before:2026-04-01",
          },
          {
            type: "code",
            label: "All invoices from two specific cloud providers this year",
            copyable: true,
            code: "from:aws,cloudflare invoice,receipt after:2026-01-01",
          },
        ],
      },
    ],
    faq: [
      {
        q: "What if a vendor sends receipts from one address and marketing from another?",
        a: "Match the rule to the exact billing sender (like `billing@` or `invoices@`). That sends receipts to **Receipts** while you unsubscribe from or archive `news@` on its own.",
      },
      {
        q: "Can I keep personal receipts separate from business expenses?",
        a: "Yes. Make two categories (**Personal Receipts** and **Business Receipts**), or keep one **Receipts** category and add `account:studio` in the search bar when you want only business records.",
      },
      {
        q: "Does automatic receipt filing need Terno Pro?",
        a: "No. Categories, drag-to-move, similar-mail filing rules, and local search operators are all part of the free Terno email app.",
      },
    ],
    related: ["email-rules-and-filters-guide", "organize-email-categories-multiple-accounts", "search-emails-by-date-sender-attachment"],
  },

  // 9. organize-newsletters-you-actually-read
  {
    slug: "organize-newsletters-you-actually-read",
    title: "How to Organize Newsletters So You Read Them",
    description: "Move newsletters you enjoy out of your work Inbox into a Reading category, or fold unread issues into one optional daily digest.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Newsletter Hygiene · Two Clean Setups",
      subtitle: "Keep long reads out of your workday without losing the writers you care about",
      rows: [
        { label: "Free setup", value: "Reading category + list rules", note: "Moves newsletters out of Inbox automatically" },
        { label: "Optional AI digest", value: "Once-a-day summary", note: "One line per unread issue (requires AI / Terno Pro)" },
        { label: "Trim rule", value: "30-day archive sweep", note: "If you skipped 4 issues in a row, unsubscribe" },
      ],
    },
    tldr: "Newsletters pile up because they land during work hours when you do not have time for a 1,500-word essay. Route the ones you enjoy into a **Reading** category with plain mailing-list rules. Or turn on the optional daily digest so they wait for reading time instead of crowding your Inbox.",
    sections: [
      {
        id: "why-newsletters-die-in-inbox",
        heading: "Why good newsletters go unread in a regular Inbox",
        blocks: [
          {
            type: "p",
            text: "A great weekly essay arriving at 10:14 AM on Tuesday breaks your focus during work. You leave it unread for later, ten work threads bury it by 2:00 PM, and by Friday you archive four issues without opening any of them.",
          },
          {
            type: "p",
            text: "Moving newsletters into their own bucket fixes the timing. Your Inbox stays short and focused on real replies during work hours, while your reading list waits for coffee or a train ride.",
          },
        ],
      },
      {
        id: "reading-category-method",
        heading: "Option 1: A dedicated Reading category (no AI needed)",
        blocks: [
          {
            type: "ol",
            items: [
              "Create one cross-account category named **Reading**.",
              "Next time a newsletter you enjoy arrives, drag it to **Reading** (or press `L`).",
              "Use Terno's bottom bar to file matching Inbox threads from that mailing list and save a plain rule for future issues.",
              "Pick one reading slot each week (Saturday morning, a commute, or Friday afternoon). Open **Reading**, read what looks good, and archive the rest.",
            ],
          },
          {
            type: "callout",
            title: "Use the four-issue rule to stay selective",
            text: "If you archive four issues in a row from the same newsletter without reading one, click **Unsubscribe** right then. A reading list with eight writers you love gets read. A list with sixty turns into a chore.",
          },
        ],
      },
      {
        id: "optional-daily-digest",
        heading: "Option 2: Fold unread issues into one daily digest (optional AI)",
        blocks: [
          {
            type: "p",
            text: "Maybe you follow dozens of industry briefings and want the headlines without opening forty emails. Terno's **Newsletter digest** sums up unread issues into one short list with one line per newsletter. Open the two worth reading in full and archive the rest together.",
          },
          {
            type: "shot",
            name: "ai-digest",
            caption: "Terno's optional Newsletter digest gathers unread issues into one short list inside What matters.",
          },
          {
            type: "p",
            text: "The daily digest runs on AI. It is included in **Terno Pro** (" + PRO_PRICE_SHORT + "), or you can use your own Claude/OpenAI key or a local model in `Settings → AI`. Read the full walkthrough in [how to turn 40 daily newsletters into one 2-minute digest](/blog/daily-newsletter-digest-email/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Should I set up a separate email address for newsletters?",
        a: "You can, though routing them into a **Reading** category with a mailing-list rule is easier. You do not have to re-subscribe everywhere, and paid subscriptions stay linked to your real address.",
      },
      {
        q: "Can I read my Reading category offline on a flight or train?",
        a: "Yes. Terno stores synced messages locally in SQLite on your Mac or Linux computer, so your Reading category opens and searches without Wi-Fi.",
      },
      {
        q: "Does organizing newsletters into a Reading category require Terno Pro?",
        a: "No. Categories and plain mailing-list rules are part of the free email app. Only the optional AI newsletter digest needs Terno Pro, your own API key, or a local model.",
      },
    ],
    related: ["daily-newsletter-digest-email", "unsubscribe-from-emails-fast", "organize-email-categories-multiple-accounts"],
  },

  // 10. manage-multiple-email-accounts-one-place
  {
    slug: "manage-multiple-email-accounts-one-place",
    title: "How to Manage Multiple Email Accounts in One Place Without Replying From the Wrong Address",
    description: "Run Gmail, Outlook, iCloud, and IMAP in one unified desktop inbox with clear account labels, automatic reply-from matching, and per-account signatures.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "unified-detail",
      caption: "Terno's unified Inbox shows work, personal, and Outlook accounts together with quiet account labels on each row.",
    },
    tldr: "One unified desktop inbox replaces five browser tabs with a single keyboard-driven list across Gmail, Outlook, iCloud, and IMAP. Visible account labels on each row, automatic reply-from matching, and a short undo-send window keep work and personal replies from crossing.",
    sections: [
      {
        id: "why-browser-tabs-cause-mistakes",
        heading: "Why switching browser tabs leads to missed mail and wrong-address replies",
        blocks: [
          {
            type: "p",
            text: "Many people with three or four accounts keep Gmail open in two browser profiles, Outlook in a third tab, and a custom domain on their phone. You check the wrong tab, forget which account got a receipt, and write a new email from whichever tab was in front.",
          },
          {
            type: "p",
            text: "Putting every account into one desktop inbox fixes both issues. New mail lands in one list sorted by time, and pressing `/` searches every account at once.",
          },
          {
            type: "shot",
            name: "find-detail",
            caption: "One local search checks every synced account at once and marks each result with its account name.",
          },
        ],
      },
      {
        id: "four-guardrails-against-wrong-sender",
        heading: "Four habits that prevent sending from the wrong address",
        blocks: [
          {
            type: "ol",
            items: [
              "**Give each account a short name:** Label accounts `Work`, `Personal`, `Studio`, or `Billing` so similar addresses never blur together.",
              "**Match replies to the receiving account:** When you reply (`R` or `A`) to an email sent to `studio@`, Terno sets `studio@` as the sender on its own.",
              "**Set a different signature per account:** A distinct [per-account signature](/blog/email-signatures-per-account/) inside the inline composer makes it clear which address you are writing from.",
              "**Keep Undo Send on:** A brief send delay catches a wrong `From` line or missing file before the message leaves your computer.",
            ],
          },
        ],
      },
      {
        id: "switching-between-all-and-one-account",
        heading: "Switch between All Inboxes and a single account in a second",
        blocks: [
          {
            type: "p",
            text: "Sometimes you want all accounts together. On Saturday morning, or during a client sprint, you may want only one mailbox. Click the account in the sidebar, press `⌘K` to jump straight to it, or narrow any search with `account:`:",
          },
          {
            type: "code",
            label: "Search only inside your Studio account for unpaid invoices",
            copyable: true,
            code: "account:studio invoice has:attachment",
          },
          {
            type: "callout",
            title: "Need to keep a shared or noisy mailbox out of All Inboxes?",
            text: "You can keep a `support@`, `billing@`, or old account synced and searchable on your computer while hiding it from your unified Inbox. See [how to keep a secondary account out of your main inbox](/blog/hide-secondary-account-from-all-inbox/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "How many email accounts can I add to Terno for free?",
        a: "There is no account cap in the free Terno email app on Mac and Linux. Connect as many Gmail, Outlook, iCloud, and IMAP accounts as you use. If you subscribe to Terno Pro, one subscription covers every account.",
      },
      {
        q: "Can I use different default sending addresses or aliases?",
        a: "Yes. Set each account's display name, signature, and sending address in `Settings → Accounts`, and switch the `From` line inline whenever you write a new email.",
      },
      {
        q: "Does connecting Gmail and Outlook to one app mix their mail on the servers?",
        a: "No. Each account syncs directly with its own server. Terno only combines them in your local unified views on your computer.",
      },
    ],
    related: ["hide-secondary-account-from-all-inbox", "multiple-gmail-accounts-mac-linux", "email-signatures-per-account"],
  },

  // 11. hide-secondary-account-from-all-inbox
  {
    slug: "hide-secondary-account-from-all-inbox",
    title: "How to Keep a Secondary or Shared Email Account Out of Your Main Inbox",
    description: "Keep a support@, billing@, or old account synced and searchable on your computer without letting it flood your main Inbox.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Secondary Account Isolation · Synced Without Noise",
      subtitle: "Ideal for support@, billing@, shared team mailboxes, and legacy personal accounts",
      rows: [
        { label: "All Inboxes", value: "Excluded per account", note: "Stays out of your primary daily list" },
        { label: "Direct access", value: "Own sidebar view", note: "Check it on your own schedule" },
        { label: "Local search", value: "Still indexed locally", note: "Search with / or account:support anytime" },
        { label: "Optional AI", value: "Independent toggle", note: "Exclude from What matters and AI if desired" },
      ],
    },
    tldr: "If you watch a `support@`, `billing@`, or old personal account, keep it synced locally and hide it from your unified Inbox in `Settings → Accounts`. It stays one click or `⌘K` jump away when you want to check it, and stays searchable, without flooding your main workday.",
    sections: [
      {
        id: "when-to-exclude-an-account",
        heading: "Which accounts belong outside your main Inbox",
        blocks: [
          {
            type: "p",
            text: "A unified inbox works best when every account inside it has roughly the same urgency. Drop one busy or shared address into the mix and your whole Inbox fills with noise:",
          },
          {
            type: "ul",
            items: [
              "**Shared team addresses (`support@`, `info@`, `jobs@`):** Dozens of automated replies and customer tickets that teammates also handle.",
              "**Billing and vendor accounts (`billing@`, `accounts@`):** Invoices you review once a week, not every hour.",
              "**Old personal accounts:** An old Yahoo or Gmail address that mostly collects sign-ups, past receipts, and the odd real email.",
              "**Client-issued accounts:** A short-term contractor address you only want to check during billed hours for that client.",
            ],
          },
        ],
      },
      {
        id: "configure-isolation-per-account",
        heading: "How to set up a quiet secondary account",
        blocks: [
          {
            type: "p",
            text: "Open `Settings → Accounts`, pick the secondary account, and adjust three separate switches:",
          },
          {
            type: "table",
            caption: "Per-account visibility and notification settings for a quiet secondary mailbox.",
            headers: ["Setting", "Recommended value", "Result"],
            rows: [
              ["**Show in unified Inbox**", "Off", "New mail stays inside that account's own view"],
              ["**Desktop notifications**", "Off (or VIP/direct only)", "No popups breaking your focus"],
              ["**Use AI / Show in What matters**", "Off for shared or private boxes", "AI views ignore that mailbox completely"],
            ],
          },
        ],
      },
      {
        id: "check-it-deliberately",
        heading: "Check it in two seconds when you want it",
        blocks: [
          {
            type: "p",
            text: "Hiding an account from your unified Inbox does not disconnect it. It still syncs in the background and stays indexed on your Mac or Linux machine:",
          },
          {
            type: "ul",
            items: [
              "Click the account in the sidebar, or press `⌘K` and type its name, to open its Inbox once a day.",
              "Press `/` and add `account:billing` (using your account's short name) when you want to search only that mailbox.",
              "Turn off AI on that account on its own if it holds private or shared team mail. See [per-account AI settings](/blog/ai-per-account-email-settings/).",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "If I hide an account from my unified Inbox, can I still search its messages?",
        a: "Yes. Messages within its sync window stay indexed in your local SQLite store, so `/` search finds them whenever you look.",
      },
      {
        q: "Does hiding an account in Terno change anything for teammates who share that mailbox?",
        a: "No. Visibility settings live only on your computer. Teammates still see the shared account as usual on their own devices.",
      },
      {
        q: "What if I want to hide a personal account when sharing my screen at work?",
        a: "Hide it from your unified Inbox and turn off its notifications so personal subjects stay off your screen during meetings. See [keeping email private on a shared or work laptop](/blog/keep-email-private-shared-work-laptop/) for more steps.",
      },
    ],
    related: ["manage-multiple-email-accounts-one-place", "ai-per-account-email-settings", "keep-email-private-shared-work-laptop"],
  },

  // 12. bulk-edit-thousands-of-old-emails
  {
    slug: "bulk-edit-thousands-of-old-emails",
    title: "How to Bulk-Edit Thousands of Old Emails Without Freezing Your Mail App",
    description: "Why archiving or marking 10,000+ emails hangs most apps, how sliced background updates with exact undo stay responsive, and how to clear years of backlog safely.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Bulk Mailbox Operations · Keeping 50k+ Threads Responsive",
      subtitle: "How to archive, categorize, or mark thousands of old conversations without locking up your screen",
      rows: [
        { label: "Local updates", value: "Sliced background batches", note: "Keeps scrolling and reading smooth during large edits" },
        { label: "Server sync", value: "Queued & rate-limit safe", note: "Pushes changes to Gmail/IMAP without hitting quota errors" },
        { label: "Safety net", value: "Exact single-step Undo (Z)", note: "Restores the exact set of modified conversations" },
      ],
    },
    tldr: "Bulk-editing thousands of emails freezes most mail apps because they try to redraw the whole list and send thousands of server calls at once. Work in clear search slices by age, bulk flag, or sender, using a desktop app that runs big edits in background slices with exact undo.",
    sections: [
      {
        id: "why-bulk-edits-freeze-mail-apps",
        heading: "Why selecting 10,000 emails hangs most apps",
        blocks: [
          {
            type: "p",
            text: "Webmail only loads 50 or 100 threads per page. Selecting everything means clicking a hidden banner and waiting while a remote server churns, often timing out halfway through with no clear undo. Older desktop clients freeze for another reason: they lock the main screen while rewriting thousands of database rows and redrawing the whole list.",
          },
          {
            type: "p",
            text: "In Terno, the message list only draws visible rows on screen, and large local writes run in short background slices so the app never stalls. Server updates to Gmail, Outlook, or IMAP then go out in batches that respect provider rate limits.",
          },
        ],
      },
      {
        id: "safe-backlog-queries",
        heading: "Break years of backlog into predictable slices",
        blocks: [
          {
            type: "p",
            text: "Even when your mail app handles big selections smoothly, split a multi-year backlog into three or four narrow searches. That makes it easy to check that nothing important gets swept up:",
          },
          {
            type: "table",
            caption: "Four safe bulk queries for clearing a multi-year inbox backlog.",
            headers: ["Slice", "Query", "Suggested action"],
            rows: [
              ["Old mailing lists", "`in:inbox is:bulk before:2026-01-01`", "Archive all"],
              ["Old read threads", "`in:inbox -is:unread -is:starred before:90d`", "Archive all"],
              ["Specific noisy vendor", "`in:inbox from:notifications@vendor.com`", "Archive all + add future rule"],
              ["Year-by-year cleanup", "`in:inbox after:2024-01-01 before:2025-01-01`", "Scan subjects, then archive"],
            ],
          },
        ],
      },
      {
        id: "verify-before-and-after",
        heading: "How to run a large cleanup without second-guessing",
        blocks: [
          {
            type: "ol",
            items: [
              "**Run the search query first:** Press `/` and enter a narrow query like `in:inbox is:bulk before:90d`. Local search across 50,000+ messages typically finishes in under a millisecond.",
              "**Spot-check top and bottom rows:** Scroll down briefly to check that no personal replies or open bills matched your filter.",
              "**Archive instead of Delete:** Archiving leaves every thread searchable on your computer and prevents accidental loss.",
              "**Keep Undo handy (`Z`):** If you spot a match you wanted to keep in Inbox, press `Z` right away. Terno puts those exact threads back.",
            ],
          },
          {
            type: "callout",
            title: "Server sync catches up quietly in the background",
            text: "After you archive 5,000 threads locally, your Inbox clears right away on screen. Terno sends the matching IMAP or Gmail changes in rate-limited batches in the background, so your phone and webmail catch up soon after without slowing you down.",
          },
        ],
      },
      {
        id: "prefer-plain-english-selection",
        heading: "Using plain-English criteria for trickier batches",
        blocks: [
          {
            type: "p",
            text: "When a cleanup needs exceptions, like archiving shipping notices older than a month except one store, add `-from:vendor` in search or use Terno's optional AI cleanup. It shows a preview list before touching a single thread. See [how to run bulk inbox cleanup using plain-English instructions](/blog/plain-english-email-cleanup-actions/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Will bulk-archiving 10,000 Gmail messages trigger a Google rate limit?",
        a: "Terno batches remote API updates and respects Gmail `Retry-After` cooldowns automatically. Your local Inbox clears right away, and Gmail catches up in the background without dropping changes.",
      },
      {
        q: "Can I close my laptop while a large bulk archive is still syncing to the server?",
        a: "Yes. Pending sync tasks stay queued locally in SQLite and resume on their own the next time Terno opens online.",
      },
      {
        q: "Why does `in:all` behave differently from a plain `/` search?",
        a: "Plain `/` search includes Spam and Trash so you can find a lost message anywhere. Adding `in:all` leaves out Spam and Trash, and `in:inbox` limits a bulk cleanup strictly to your Inbox.",
      },
    ],
    related: ["clean-up-crowded-email-inbox", "why-email-apps-feel-slow", "plain-english-email-cleanup-actions"],
  },

  // 13. stop-missing-important-emails
  {
    slug: "stop-missing-important-emails",
    title: "How to Stop Missing Important Emails When You Get 100+ Messages a Day",
    description: "Practical ways to keep human requests visible in a busy mailbox: move automated mail out, filter for people, and quiet noisy accounts.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "inbox-lumen",
      caption: "A clean message list where real conversations stand out instead of getting buried under automated alerts.",
    },
    tldr: "When 100+ emails arrive every day, automated alerts push real messages off the first screen. Move automated mail out of your Inbox with plain rules, turn off alerts for noisy accounts, and check `-is:bulk` or What matters first.",
    sections: [
      {
        id: "the-scroll-horizon-problem",
        heading: "Why real emails disappear past 100 messages a day",
        blocks: [
          {
            type: "p",
            text: "A laptop screen shows about 12 to 18 email rows at once. When 120 messages arrive in a day, a 9:30 AM client email drops off the screen before lunch. Build alerts, calendar accepts, store promos, and newsletters push it out of view.",
          },
          {
            type: "p",
            text: "Once a thread scrolls past the bottom of the window, it is easy to miss until someone sends a follow-up a week later.",
          },
        ],
      },
      {
        id: "three-layers-of-signal",
        heading: "Three practical changes that cut daily inbox noise by 70%",
        blocks: [
          {
            type: "ol",
            items: [
              "**Move repeat automated senders out of Inbox:** File recurring receipts, build alerts, and newsletters to categories or archive them with plain rules. Save your Inbox for messages from people or ones that need a decision.",
              "**Turn off alerts for everything except real priority:** Constant badges train you to ignore popups. Quiet automated accounts so an alert means something.",
              "**Filter for people when catching up:** After a day of meetings or travel, skip reading from the top down. Filter for unread human threads first so urgent questions get answered before FYI mail.",
            ],
          },
          {
            type: "code",
            label: "Catch up on unread human mail from the last 7 days first",
            copyable: true,
            code: "in:inbox is:unread -is:bulk after:7d",
          },
          {
            type: "shot",
            name: "search-detail",
            caption: "Fast local search and filters narrow a busy multi-account mailbox down to exact threads in milliseconds.",
          },
        ],
      },
      {
        id: "quick-filters-cheat-sheet",
        heading: "Four quick views for high-volume days",
        blocks: [
          {
            type: "table",
            caption: "Fast ways to pull up important threads without scrolling through 100 rows.",
            headers: ["What you need right now", "Query or view", "Best moment to use it"],
            rows: [
              ["Unread messages from people", "`in:inbox is:unread -is:bulk`", "First thing in the morning or after meetings"],
              ["Files and contracts to review", "`in:inbox has:attachment after:14d`", "Midday check for work files and invoices"],
              ["Starred items you flagged earlier", "`is:starred`", "End-of-day wrap-up"],
              ["Open asks, overdue promises, and waiting replies", "**What matters** (optional AI view)", "When you want one list of everything waiting on you"],
            ],
          },
          {
            type: "callout",
            title: "Want a dedicated list of open human requests?",
            text: "Everything above works in the free Terno email app with no AI. Want Terno to pull open questions, due dates, and promises into one short list? See [how to stop forgetting to reply to important emails](/blog/stop-forgetting-to-reply-to-emails/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Should I use Priority Inbox tabs or one clean Inbox?",
        a: "Tabs can hide real messages in an Other or Updates tab you forget to open. Filing known automated senders with explicit rules keeps your single Inbox short while making sure a new person never lands in a hidden tab.",
      },
      {
        q: "How do I stop missing emails sent to a secondary account?",
        a: "Keep active accounts you own in your unified Inbox with clear account labels. Exclude only low-urgency or shared mailboxes that you check on a set schedule.",
      },
      {
        q: "Does `-is:bulk` ever hide a direct reply from a person?",
        a: "The `is:bulk` flag looks for mailing-list and bulk headers, so normal one-to-one replies from people stay visible when you filter with `-is:bulk`.",
      },
    ],
    related: ["stop-forgetting-to-reply-to-emails", "stop-promotions-and-automated-notifications", "search-emails-by-date-sender-attachment"],
  },

  // 14. track-promises-made-in-sent-emails (Cluster 2: what-matters)
  {
    slug: "track-promises-made-in-sent-emails",
    title: "How to Track Promises You Made in Sent Emails",
    description: "Catch commitments like “I will send the updated quote Thursday” from your Sent mail and see them right above the thread on the day they are due.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-promise",
      caption: "Terno surfaces your own commitment right above the conversation with Done, Later, and Change controls.",
    },
    tldr: "Dropped balls often hide in Sent mail, where you wrote “I will send that over Thursday” and archived the thread. Terno's promise tracking reads your outgoing commitments, picks up the date you named, and lists them in **What matters** so you can finish them and press `D`.",
    sections: [
      {
        id: "why-sent-promises-disappear",
        heading: "Why promises in Sent mail are the easiest to drop",
        blocks: [
          {
            type: "p",
            text: "Incoming questions at least leave a thread sitting in your Inbox. Sent promises vanish the second you hit Send. You reply from a cafe (“Sounds good, I will send the revised contract tomorrow afternoon”), archive the thread, and walk into your next meeting.",
          },
          {
            type: "p",
            text: "Unless you stop right then to copy that line into a task app, nothing reminds you until the other person sends a polite nudge three days later.",
          },
        ],
      },
      {
        id: "how-promise-tracking-works",
        heading: "How sent-mail promise tracking works in Terno",
        blocks: [
          {
            type: "p",
            text: "With AI on for an account, Terno checks your sent mail for clear promises. That includes sending a file, making a call, or sharing feedback by a given day. You do not need to add tags or special wording.",
          },
          {
            type: "ol",
            items: [
              "**Automatic capture:** When you send a concrete promise, Terno saves the wording and due date locally.",
              "**Shown in What matters:** Overdue or due-today promises sit at the top of **What matters**, above general incoming asks, with the due date shown clearly.",
              "**Controls right above the thread:** Open the item to read the original thread with your quoted promise pinned above it. Click **Done** (or press `D`) once finished, push it to **Later**, or **Change** the date.",
            ],
          },
          {
            type: "shot",
            name: "ai-what-matters",
            caption: "Overdue promises sit at the top of What matters, separate from incoming questions and newsletters.",
          },
        ],
      },
      {
        id: "what-counts-as-a-promise",
        heading: "What counts as a promise (and what gets ignored)",
        blocks: [
          {
            type: "table",
            caption: "Examples of sent sentences that become tracked promises versus polite sign-offs.",
            headers: ["What you wrote", "Tracked?", "Why"],
            rows: [
              ["“I will send the revised quote by Thursday morning.”", "Yes (due Thursday)", "Specific task with a clear date"],
              ["“Let me check with accounting and get back to you tomorrow.”", "Yes (due tomorrow)", "Clear follow-up promise"],
              ["“I will call you next Tuesday to walk through the scope.”", "Yes (due Tuesday)", "Specific action tied to a day"],
              ["“Let us catch up sometime next month”", "No", "Vague closing with no concrete task"],
              ["“Thanks, let me know if you need anything else.”", "No", "Polite sign-off, not an open task"],
            ],
          },
          {
            type: "callout",
            title: "Requires AI, with per-account privacy",
            text: "Promise tracking runs on AI. It is included in **Terno Pro** (" + PRO_PRICE_SHORT + ", covering all accounts). You can also use your own Claude/OpenAI key or a local model in `Settings → AI` (results depend on the model). Keep any personal or private account out of AI in `Settings → Accounts`.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does promise tracking still work if I archive the conversation right after sending?",
        a: "Yes. Archiving clears your Inbox without cancelling the promise. It still shows up in **What matters** and under that contact in **People**.",
      },
      {
        q: "What if I already fulfilled the promise in a follow-up email or on a phone call?",
        a: "If you follow up by email in the same thread, Terno can spot that it is done. If you handled it on a call or in person, press `D` or click **Done** right above the thread to clear it.",
      },
      {
        q: "Can Terno email the other person automatically if a promise goes overdue?",
        a: "No. Terno's AI never sends an email on its own. It only shows the reminder to you inside the app so you decide what to write.",
      },
    ],
    related: ["stop-forgetting-to-reply-to-emails", "track-emails-waiting-for-reply", "see-everything-open-with-one-person"],
  },

  // 15. see-everything-open-with-one-person
  {
    slug: "see-everything-open-with-one-person",
    title: "How to See Everything Open With One Person Before a Call or Reply",
    description: "Stop searching five threads across three accounts before a meeting. See what you owe someone, what you promised, and what they owe you on one page.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-people",
      caption: "People puts everyone with open items at the top, longest waiting first, with everything open between you shown beside their recent threads.",
    },
    tldr: "Searching a contact's name before a call pulls up raw threads sorted by date, which hides who is waiting on whom. Terno's **People** view puts both sides on one page: what they asked you, what you promised them, and what they owe you, sorted longest waiting first.",
    sections: [
      {
        id: "the-pre-call-scramble",
        heading: "Why date-sorted thread lists fail before a meeting",
        blocks: [
          {
            type: "p",
            text: "Three minutes before a call with a client, investor, or contractor, you search their name to check where things stand. Fourteen threads pop up across two accounts: a calendar invite, an invoice chain, a design review, and a quick question from last Tuesday.",
          },
          {
            type: "p",
            text: "Skimming fourteen subjects does not answer the three questions you need before you speak: **Did they ask me something I missed? Did I promise to send them something? Are they late on something I asked for?**",
          },
        ],
      },
      {
        id: "both-sides-on-one-page",
        heading: "See both sides of the relationship in one glance",
        blocks: [
          {
            type: "p",
            text: "Terno's **People** view gathers every open item with a person across all AI-enabled accounts and puts it right above their recent threads:",
          },
          {
            type: "table",
            caption: "The three open-item states gathered for each contact in People.",
            headers: ["State", "What it means", "Why it helps before a call or reply"],
            rows: [
              ["**Asked you**", "They sent a question or request you have not answered yet", "Prevents awkward “sorry, missed your other email” moments"],
              ["**You promised**", "A commitment you wrote in Sent mail to them", "Reminds you to bring the file or update you offered"],
              ["**Owes you a reply**", "A question you sent that has gone quiet", "Lets you follow up in the same call or email instead of writing twice"],
            ],
          },
          {
            type: "shot",
            name: "ai-followups",
            caption: "When someone owes you a reply, Terno shows how many days have passed and opens an inline follow-up draft in one click.",
          },
        ],
      },
      {
        id: "sorted-longest-waiting-first",
        heading: "Why sorting by longest waiting changes how you triage",
        blocks: [
          {
            type: "p",
            text: "In a normal Inbox, whoever emailed you ten minutes ago sits at the top, while someone waiting six days sits on page three. People flips that order: everyone with an open item rises to the top, **sorted by who has been waiting longest**.",
          },
          {
            type: "p",
            text: "Spend five minutes every Friday morning checking the top five names in People. Clearing the oldest open items stops small delays from turning into awkward conversations.",
          },
          {
            type: "callout",
            title: "Works across accounts, excludes private ones",
            text: "People runs on AI. It is included in **Terno Pro** (" + PRO_PRICE_SHORT + "), or works with your own Claude/OpenAI key or a local model in `Settings → AI`. Any account where you turn off **Use AI with this account** stays completely out of People.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does People work if I email the same person from both my work and personal accounts?",
        a: "Yes. When both accounts have AI enabled, People combines their open items and recent threads on one page so you do not have to check two accounts separately.",
      },
      {
        q: "Can I jump straight from an open item in People to the exact email thread?",
        a: "Yes. Clicking any open item or recent thread on a person's page opens the full conversation so you can read the exact wording and reply inline.",
      },
      {
        q: "Does People require syncing my Google Contacts?",
        a: "No. Terno never requests Google Contacts access. People is built locally from the synced threads already in your mailbox.",
      },
    ],
    related: ["track-emails-waiting-for-reply", "track-promises-made-in-sent-emails", "stop-forgetting-to-reply-to-emails"],
  },

  // 16. summarize-long-email-threads
  {
    slug: "summarize-long-email-threads",
    title: "How to Summarize Long Email Threads Without Missing Decisions or Dates",
    description: "Pull decisions, open questions, and deadlines out of 30-message chains fast, and check exact wording with in-thread search.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-summary",
      caption: "A short thread summary sits right above a long conversation so you see where things stand before scrolling through nested replies.",
    },
    tldr: "When you get CC'd onto a 25-message thread, reading from the top wastes ten minutes on dead ends and repeated signatures. Terno puts a short summary right above long threads, highlighting decisions, dates, and open questions. Short notes and spam are skipped so summaries stay quiet and useful.",
    sections: [
      {
        id: "why-long-threads-waste-time",
        heading: "Why 30-message email chains are hard to read",
        blocks: [
          {
            type: "p",
            text: "Long threads rarely move in a straight line. Message 4 proposes Tuesday, message 9 moves it to Thursday, message 14 loops in finance, and message 22 starts a side question about pricing. Everything gets buried under six layers of indented `>` quotes and phone signatures.",
          },
          {
            type: "p",
            text: "Reading only the newest reply is risky because the key constraint or deadline often landed twelve messages earlier.",
          },
        ],
      },
      {
        id: "what-a-good-thread-summary-includes",
        heading: "What a useful thread summary should show (and when it should stay hidden)",
        blocks: [
          {
            type: "p",
            text: "Putting an AI summary box on top of every two-line email adds clutter instead of saving time. A summary earns its place when a thread is long or tangled, and it should cover four things:",
          },
          {
            type: "ul",
            items: [
              "**Current status:** What has already been decided or agreed.",
              "**Open questions:** What still needs an answer, and from whom.",
              "**Dates and numbers:** Deadlines, dollar amounts, or version numbers mentioned across messages.",
              "**Latest change:** What shifted in the newest replies compared to how the thread began.",
            ],
          },
          {
            type: "table",
            caption: "When Terno runs thread summaries versus leaving a message plain.",
            headers: ["Email type", "Summary behavior", "Reason"],
            rows: [
              ["Long multi-reply threads", "Summarized above the thread", "Saves reading dozens of nested replies"],
              ["Short one- or two-line notes", "Skipped", "Faster to read the sentence itself"],
              ["Spam, Trash, and excluded accounts", "Never summarized", "Protects privacy and avoids wasted work"],
            ],
          },
        ],
      },
      {
        id: "verify-exact-wording-with-cmd-f",
        heading: "Always verify exact clauses and numbers inside the thread",
        blocks: [
          {
            type: "p",
            text: "Treat a summary as a quick overview before you check the source text. Before signing off on a contract clause, pricing quote, or technical spec, jump straight to the exact line with in-thread search:",
          },
          {
            type: "keys",
            items: [
              { keys: ["⌘", "F"], join: "chord", label: "Search inside the open email thread" },
              { keys: ["⌘", "G"], join: "chord", label: "Jump to the next match in the thread" },
              { keys: ["⇧", "⌘", "G"], join: "chord", label: "Jump to the previous match" },
            ],
          },
          {
            type: "callout",
            title: "How summaries run on your account",
            text: "Thread summaries require AI. They are included in **Terno Pro** (" + PRO_PRICE_SHORT + "), or work with your own Claude/OpenAI key or a local model (Ollama, LM Studio) in `Settings → AI`. Results depend on the model you choose, and accounts with AI turned off are never summarized.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can a summary hide or click phishing links inside an email?",
        a: "No. Summaries show plain text and keep links non-clickable, so a bad sender cannot trick you into clicking a hidden link inside a summary.",
      },
      {
        q: "Does summarizing a thread alter the original emails on my server?",
        a: "No. Summaries are stored locally in Terno beside the thread. Every original message stays untouched on Gmail, Outlook, or IMAP.",
      },
      {
        q: "What if I want to ask a specific question across several related threads?",
        a: "Press `⇧⌘K` to use [Ask your mail](/blog/ask-questions-about-your-emails/). It searches your local mailbox and answers with numbered citations linking straight to each source message.",
      },
    ],
    related: ["find-text-inside-long-email-thread", "ask-questions-about-your-emails", "ai-email-replies-in-your-voice"],
  },

  // 17. ai-email-replies-in-your-voice
  {
    slug: "ai-email-replies-in-your-voice",
    title: "How to Use AI to Draft Email Replies That Still Sound Like You",
    description: "Why generic AI replies sound robotic, how opt-in style matching from your sent mail fixes tone, and why every draft stays inline for you to edit.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-draft",
      caption: "Inline AI drafting in Terno puts an editable reply right inside the thread. Nothing ever sends on its own.",
    },
    tldr: "Generic AI replies give themselves away fast with stiff greetings, padded transitions, and eager sign-offs. Match your sent-mail style when you opt in, type a few words of what you want to say, and edit inline before you hit Send.",
    sections: [
      {
        id: "why-generic-ai-replies-sound-fake",
        heading: "Why default AI replies give themselves away in two seconds",
        blocks: [
          {
            type: "p",
            text: "Everyone spots an unedited AI email now: “I hope this email finds you well. Thank you so much for reaching out regarding this matter. Please do not hesitate to let me know if you have any further questions.” Nobody who normally writes “Hi Sam, Thursday at 2 works. See you then.” writes like that.",
          },
          {
            type: "p",
            text: "When a teammate or client spots a canned AI paragraph, it feels like you skipped reading their note. Good drafting help cuts typing time while keeping a two-sentence answer short.",
          },
        ],
      },
      {
        id: "match-your-own-sent-mail",
        heading: "How opt-in voice matching fixes length and tone",
        blocks: [
          {
            type: "p",
            text: "Your Sent folder already shows how you write. It shows if you open with “Hi Maya,” or skip greetings mid-thread, how short your sentences are, and how you sign off.",
          },
          {
            type: "ul",
            items: [
              "**Opt-in only:** Learning from your sent style only runs when you turn it on, and it skips accounts where AI is off.",
              "**Shorter by default:** Matching real replies cuts filler lines and keeps drafts close to your normal length.",
              "**Aware of the thread:** Because the draft runs inside the open thread, it already sees the dates, names, and questions being asked.",
            ],
          },
          {
            type: "shot",
            name: "ai-reply",
            caption: "Drafted replies open inline inside the thread so you can see the message above while editing every word.",
          },
        ],
      },
      {
        id: "before-and-after-examples",
        heading: "Generic AI reply vs. natural human-length draft",
        blocks: [
          {
            type: "table",
            caption: "Notice how cutting filler makes the reply faster to read and sounds like a person.",
            headers: ["Situation", "Generic AI output", "Direct draft in your voice"],
            rows: [
              ["Confirming a call", "“Thank you so much for your flexibility. I would be delighted to confirm our meeting for Thursday at 2 PM.”", "“Hi Maya, Thursday at 2 PM works. Talk then.”"],
              ["Declining a pitch", "“I really appreciate you reaching out and sharing this exciting opportunity. At this time, we are not exploring new vendors.”", "“Thanks for the note, Alex. We are not looking for a new vendor right now, so I will pass.”"],
              ["Requesting a missing file", "“I hope your week is going smoothly. I wanted to kindly follow up to see if you might have a moment to share the updated PDF.”", "“Hi Sam, quick check: could you send over the updated PDF when you have a minute?”"],
            ],
          },
        ],
      },
      {
        id: "human-always-hits-send",
        heading: "Why Terno's AI never sends an email on its own",
        blocks: [
          {
            type: "callout",
            title: "Inline drafts only, never sent on their own",
            text: "Terno's AI never sends an email without you. Every generated reply opens inside Terno's inline composer, never a separate popup. You can see the thread above, change any line, check the `From` address, and decide when to press Send.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can I use AI drafting without turning on sent-mail style learning?",
        a: "Yes. Style matching from sent mail is optional. You can still draft replies from short bullet notes or open suggested drafts and edit them inline.",
      },
      {
        q: "What if I write the exact same reply every week?",
        a: "For repeat replies like scheduling links, pricing, or onboarding steps, try a plain [email snippet](/blog/email-snippets-and-templates-guide/) (`⌘;`). It is faster than AI, rule-based, and part of the free app.",
      },
      {
        q: "Does AI drafting work with my own API key or a local model?",
        a: "Yes. AI drafting is included in **Terno Pro** (" + PRO_PRICE_SHORT + "). You can also use your own Claude/OpenAI key or a local model (Ollama, LM Studio) in `Settings → AI`. Results depend on the model.",
      },
    ],
    related: ["turn-rough-notes-into-email", "email-snippets-and-templates-guide", "what-happens-to-your-mail-with-ai-on"],
  },

  // 18. turn-rough-notes-into-email
  {
    slug: "turn-rough-notes-into-email",
    title: "How to Turn Rough Bullet Notes Into a Finished Email in Seconds",
    description: "Stop staring at a blank composer. Type 5 to 10 words of rough notes with ⌘J to get a clear, editable draft inline in Terno.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-reply",
      caption: "Turn a short line of notes into a complete inline draft right below the message you are answering.",
    },
    tldr: "Most people know what to say right away: “yes to Friday, ask for the invoice PDF, mention the 10-day window.” Turning those notes into polite sentences is what slows you down. Press `⌘J` in Terno's inline composer to turn rough notes into an editable reply in seconds.",
    sections: [
      {
        id: "the-blank-composer-bottleneck",
        heading: "Why knowing the answer still takes five minutes to write",
        blocks: [
          {
            type: "p",
            text: "The slow part of routine email is rarely deciding what to do. You read a note and know the answer in three seconds: move the call to Monday, approve the scope, or ask for the corrected VAT number. What takes time is phrasing it cleanly without rambling.",
          },
          {
            type: "p",
            text: "Writing rough notes first splits thinking from phrasing. You type the exact facts and decision. AI writes the full sentences right inside the inline composer.",
          },
        ],
      },
      {
        id: "five-real-note-to-draft-examples",
        heading: "Five real examples: 8 words of notes to a clean reply",
        blocks: [
          {
            type: "table",
            caption: "Short notes work best when you include the exact dates, names, and decision.",
            headers: ["Rough notes you type (`⌘J`)", "Finished draft ready to review"],
            rows: [
              ["`push thu call to mon 10am, sick kid, keep same agenda`", "“Hi Elena, I need to move our Thursday call to Monday at 10 AM because my kid is home sick. Same agenda works on my end. Let me know if that time fits.”"],
              ["`yes to quote, send revised pdf with updated po number 4812`", "“Hi Marcus, the quote looks good and we are ready to move forward. Could you send an updated PDF with PO number 4812 added?”"],
              ["`cant make launch dinner, traveling, wish team well`", "“Hi Priya, I am traveling that week so I will have to miss the launch dinner. Hope it goes well for you and the team.”"],
              ["`received files, reviewing wednesday, feedback by thu noon`", "“Thanks for sending these over, David. I am reviewing them Wednesday and will send my notes by Thursday at noon.”"],
              ["`decline speaking invite, packed Q2, happy to revisit fall`", "“Thanks for thinking of me, Hannah. My Q2 calendar is full so I need to pass this time, though I would be glad to revisit in the fall.”"],
            ],
          },
          {
            type: "shot",
            name: "ai-draft",
            caption: "Review and tweak the draft inline beside the full conversation before pressing Send.",
          },
        ],
      },
      {
        id: "keyboard-flow-for-fast-drafts",
        heading: "The three-step keyboard flow",
        blocks: [
          {
            type: "keys",
            items: [
              { keys: ["R", "A"], join: "or", label: "Open the inline composer for Reply or Reply All" },
              { keys: ["⌘", "J"], join: "chord", label: "Open the AI draft prompt and enter your rough notes" },
              { keys: ["⌘", "Enter"], join: "chord", label: "Send once you have read and edited the draft" },
            ],
          },
          {
            type: "callout",
            title: "Three tips for sharper drafts",
            text: "Include the clear **decision** (yes, no, or new date), any **numbers or deadlines**, and a one-word **tone cue** only when needed (like `brief` or `formal`). Skip filler words. Shorter notes produce cleaner emails.",
          },
        ],
      },
      {
        id: "always-review-before-sending",
        heading: "You stay in charge of every outgoing message",
        blocks: [
          {
            type: "p",
            text: "Terno's AI never sends an email on its own. Turning notes into a draft fills the inline composer, which autosaves as you edit so you never lose your words if you switch threads to check a date. This runs on AI through **Terno Pro** (" + PRO_PRICE_SHORT + "), your own Claude/OpenAI key, or a local model in `Settings → AI`.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does `⌘J` read the rest of the email thread before drafting?",
        a: "Yes. When replying inside a conversation on an AI-enabled account, it uses the thread context so you do not have to retype names, dates, or what the sender asked.",
      },
      {
        q: "Can I use `⌘J` to draft a new email, not only a reply?",
        a: "Yes. Press `C` to start a new message, add your recipient and subject, and press `⌘J` to expand bullet points into a concise first draft.",
      },
      {
        q: "What if I want to turn off AI drafting on one account?",
        a: "Open `Settings → Accounts`, pick that account, and turn off **Use AI with this account**. Plain composing and `⌘;` snippets keep working normally.",
      },
    ],
    related: ["ai-email-replies-in-your-voice", "email-snippets-and-templates-guide", "essential-email-keyboard-shortcuts"],
  },

  // 19. plain-english-email-cleanup-actions
  {
    slug: "plain-english-email-cleanup-actions",
    title: "How to Run Bulk Inbox Cleanup Using Plain-English Instructions Safely",
    description: "Describe complex inbox cleanups in plain English, check the mandatory preview list before anything moves, and reverse any batch with one undo.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    requiresAi: true,
    hero: {
      type: "spec",
      title: "Plain-English Cleanup · Built-In Safety Gates",
      subtitle: "Turn plain-English instructions into exact local queries with preview and undo",
      rows: [
        { label: "Step 1 · Translate", value: "Plain English → exact filter", note: "Converts your instruction into clear match rules" },
        { label: "Step 2 · Preview", value: "Mandatory match list", note: "Shows every thread that will move before running" },
        { label: "Step 3 · Apply", value: "Archive, file, or mark read", note: "Runs locally in slices; never sends mail" },
        { label: "Step 4 · Undo", value: "Single-key Undo (Z)", note: "Reverses the entire batch cleanly" },
      ],
    },
    tldr: "When a cleanup needs exceptions (like “archive shipping notices older than a month, except Amazon”), typing search syntax by hand is tedious. Plain-English cleanup turns your request into local matches, shows a preview list before changing a single thread, and lets you undo the whole run with one key.",
    sections: [
      {
        id: "when-plain-english-beats-manual-filters",
        heading: "When plain-English cleanup is worth using",
        blocks: [
          {
            type: "p",
            text: "For one noisy sender, you do not need AI at all. Press `E` and sweep similar mail with a plain rule. Plain-English cleanup helps when you want to clear a mixed pile with several rules or exceptions:",
          },
          {
            type: "ul",
            items: [
              "“Archive shipping and delivery updates older than 30 days, except threads with open returns.”",
              "“Move all cloud hosting invoices from this year into Receipts.”",
              "“Archive unread calendar accept emails older than two weeks.”",
              "“Mark all GitHub notifications from last month as read and archive them.”",
            ],
          },
        ],
      },
      {
        id: "mandatory-preview-before-anything-moves",
        heading: "Why a preview list before anything moves matters",
        blocks: [
          {
            type: "p",
            text: "Letting AI quietly move or delete mail behind your back is how important threads vanish. A safe plain-English cleanup separates **finding** from **acting**:",
          },
          {
            type: "ol",
            items: [
              "**Open the command palette (`⌘K`)** and describe what you want to clean up in plain English.",
              "**Check the exact preview list:** Review the count, subjects, and senders that matched. Uncheck or adjust anything that does not belong.",
              "**Confirm the action:** Only when you click apply does Terno archive, categorize, or mark those threads read.",
              "**Reverse in one key (`Z`):** If you spot an edge case right after applying, press `Z` to put every thread back where it was.",
            ],
          },
          {
            type: "shot",
            name: "palette-detail",
            caption: "Open the command palette with ⌘K to jump to actions, views, filters, and cleanup flows from the keyboard.",
          },
        ],
      },
      {
        id: "archive-instead-of-delete",
        heading: "Prefer Archive and Categories over Delete",
        blocks: [
          {
            type: "callout",
            title: "Keep destructive actions off the table during bulk sweeps",
            text: "Even with a preview list, aim your plain-English cleanups at **Archive** or **Move to Category** instead of permanent deletion. Archived messages stay searchable on your computer in under a millisecond and never risk wiping out a tax record.",
          },
        ],
      },
      {
        id: "free-rules-vs-ai-cleanup",
        heading: "Plain rules vs. AI cleanup actions",
        blocks: [
          {
            type: "table",
            caption: "Choose the simplest tool for each cleanup job.",
            headers: ["Cleanup job", "Best tool", "Needs AI?"],
            rows: [
              ["Clear all Inbox mail from one store or newsletter", "Archive similar + future rule (`E`, then `1`)", "No (free app)"],
              ["Bulk archive by exact date or operator", "Search (`/`) + select batch + `E`", "No (free app)"],
              ["Cleanup with exceptions in plain words", "Plain-English cleanup with preview", "Yes (Terno Pro, own key, or local model)"],
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can a plain-English cleanup touch accounts where I turned AI off?",
        a: "No. Accounts with **Use AI with this account** turned off in `Settings → Accounts` are skipped by AI actions.",
      },
      {
        q: "Does plain-English cleanup ever run automatically without showing me a preview?",
        a: "No. You always see the matching threads first and confirm the action yourself, and you can undo it afterward with `Z`.",
      },
      {
        q: "What if I want to run the same cleanup repeatedly every week?",
        a: "Turn steady patterns (like one billing sender or one mailing list) into a plain rule so it runs locally without using AI each time.",
      },
    ],
    related: ["email-rules-and-filters-guide", "bulk-edit-thousands-of-old-emails", "archive-all-emails-from-one-sender"],
  },

  // 20. daily-newsletter-digest-email
  {
    slug: "daily-newsletter-digest-email",
    title: "How to Turn 40 Daily Newsletters Into One 2-Minute Digest",
    description: "Keep industry newsletters from burying human replies. Fold unread issues into one short daily digest, open the two worth reading, and archive the rest.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-digest",
      caption: "Terno's Newsletter digest gives you one clear line per unread issue so you pick the two worth reading and clear the rest together.",
    },
    tldr: "Subscribing to 30 or 40 industry newsletters turns your Inbox into a wall of unread essays you never finish. Terno's **Newsletter digest** condenses unread issues into one short list with one line per newsletter. Open the two worth reading and archive the other thirty-eight in one click.",
    sections: [
      {
        id: "the-newsletter-paradox",
        heading: "Why you keep subscribing to newsletters you barely open",
        blocks: [
          {
            type: "p",
            text: "Most newsletters are useful about once every four issues. You do not want to unsubscribe because that one deep breakdown of a rule change, release note, or market shift is worth ten minutes. Still, opening forty long emails every morning to find it is impossible.",
          },
          {
            type: "p",
            text: "Left in a normal Inbox, those forty sends bury real messages from clients and teammates, making you feel behind before your workday begins.",
          },
        ],
      },
      {
        id: "how-the-two-minute-digest-works",
        heading: "How the daily digest turns 40 issues into a 2-minute scan",
        blocks: [
          {
            type: "p",
            text: "Inside **What matters**, Terno moves unread newsletters out of your active reply list and groups them into one digest row at the bottom. Open it once a day over coffee or late in the afternoon:",
          },
          {
            type: "ol",
            items: [
              "**Scan one plain line per issue:** See what each newsletter covers today instead of vague subject lines like “Issue #142”.",
              "**Open only what earns your time:** Click straight into the full email for the one or two pieces you want to read.",
              "**Clear the rest in one move:** Archive the remaining summarized issues together without clicking through thirty-eight separate messages.",
            ],
          },
          {
            type: "shot",
            name: "ai-what-matters",
            caption: "In What matters, newsletters stay folded into one digest row at the bottom, never competing with overdue promises or human replies.",
          },
        ],
      },
      {
        id: "digest-vs-reading-category",
        heading: "When to use the AI digest vs. a manual Reading category",
        blocks: [
          {
            type: "table",
            caption: "Pair the digest with a Reading category depending on how you read each publication.",
            headers: ["Newsletter type", "Best home", "Why"],
            rows: [
              ["Daily industry news, roundups, release notes", "**Newsletter digest**", "One line tells you right away if today's edition matters"],
              ["Long weekly essays you always read in full", "**Reading** category (free plain rule)", "Waits cleanly for weekend reading with no summary needed"],
              ["Newsletters you skipped for a month straight", "**Unsubscribe**", "Even a digest is better with less noise"],
            ],
          },
          {
            type: "callout",
            title: "Optional AI feature",
            text: "The Newsletter digest runs on AI. It is included in **Terno Pro** (" + PRO_PRICE_SHORT + ", covering all accounts), or works with your own Claude/OpenAI key or a local model in `Settings → AI`. Want zero AI? See our free [guide to organizing newsletters into a Reading category](/blog/organize-newsletters-you-actually-read/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does the Newsletter digest delete my newsletters or move them off my mail server?",
        a: "No. Your newsletters stay untouched in your mailbox until you choose to archive them, and clicking any item in the digest opens the full original email.",
      },
      {
        q: "Will personal emails from friends accidentally end up in the newsletter digest?",
        a: "No. The digest targets mailing-list and newsletter messages, while real human questions stay up top in **What matters**.",
      },
      {
        q: "Can I exclude newsletters from one specific account?",
        a: "Yes. Turning off AI on an account in `Settings → Accounts` keeps that account's messages out of both What matters and the Newsletter digest.",
      },
    ],
    related: ["organize-newsletters-you-actually-read", "unsubscribe-from-emails-fast", "stop-forgetting-to-reply-to-emails"],
  },

  // 21. ai-per-account-email-settings
  {
    slug: "ai-per-account-email-settings",
    title: "How to Use AI on Only One Email Account (and Keep Personal or Sensitive Mail Out)",
    description: "Use What matters, summaries, and follow-ups on a busy work account while keeping personal, medical, legal, or private mailboxes out in Settings → Accounts.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-account",
      caption: "Per-account AI controls in Settings → Accounts let you exclude any mailbox from AI features while keeping it synced locally.",
    },
    tldr: "You do not have to turn AI on for every mailbox. When Terno Pro starts, Terno AI turns on by default so it works right away. Anytime you want, open `Settings → Accounts` and turn off **Use AI with this account** for any personal, medical, legal, or confidential mailbox.",
    sections: [
      {
        id: "why-per-account-boundaries-matter",
        heading: "Why one AI switch for the whole app is not enough",
        blocks: [
          {
            type: "p",
            text: "Most people keep very different kinds of mail in the same desktop app. A busy work inbox full of project threads, client quotes, and scheduling emails gets real help from **What matters**, promise tracking, and thread summaries.",
          },
          {
            type: "p",
            text: "At the same time, you may have a personal account with medical records, bank statements, and family notes, or a client mailbox covered by an NDA. Sending those to cloud AI, or mixing them into your workday What matters list, is rarely what you want.",
          },
        ],
      },
      {
        id: "how-to-exclude-an-account",
        heading: "How to turn AI off on specific accounts in Terno",
        blocks: [
          {
            type: "ol",
            items: [
              "Open **Settings → Accounts** in Terno.",
              "Select the account you want to keep out of AI (for example, your personal mailbox or a confidential client address).",
              "Turn off **Use AI with this account**.",
              "Optionally, turn off **Show in “What matters”** or exclude the account from your unified Inbox if you also want visual separation during work hours.",
            ],
          },
          {
            type: "callout",
            title: "What changes right away when you turn it off",
            text: "Turning off **Use AI with this account** stops Terno from sending messages from that mailbox to any AI provider. That means no summaries, no promise capture, no follow-up tracking, no AI drafting, and no inclusion in Ask your mail searches. Syncing, fast local search (`/`), categories, snippets, and plain rules all keep working as usual.",
          },
        ],
      },
      {
        id: "common-multi-account-setups",
        heading: "Three practical multi-account AI setups",
        blocks: [
          {
            type: "table",
            caption: "How different people split AI across their connected accounts.",
            headers: ["Account role", "Use AI with this account", "Why"],
            rows: [
              ["Primary work or founder inbox", "**On**", "High reply volume, promises, and follow-ups benefit most"],
              ["Personal Gmail / iCloud (banks, health, family)", "**Off**", "Keeps private records strictly local on your computer"],
              ["Client NDA / legal / HR mailbox", "**Off** (or local Ollama model)", "Meets strict confidentiality policies with zero cloud AI traffic"],
              ["Shared `billing@` or `support@` box", "**Off**", "Stops team alerts from crowding your personal What matters list"],
            ],
          },
        ],
      },
      {
        id: "audit-what-ai-reads",
        heading: "Know exactly what leaves your computer when AI is on",
        blocks: [
          {
            type: "p",
            text: "Even on accounts where AI stays on, Terno never uploads your whole mailbox to a server and never sends Spam or Trash to AI. For a full breakdown of how Terno Pro's zero-retention relay and API non-training terms work, read [what happens to your mail when you turn on AI features](/blog/what-happens-to-your-mail-with-ai-on/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Is Terno AI turned on automatically when I start Terno Pro?",
        a: "Yes. When you start Terno Pro, Terno AI turns on by default across your accounts so it works right away. Before or right after starting Pro, open `Settings → Accounts` and turn off **Use AI with this account** for any mailbox you want to exclude.",
      },
      {
        q: "If I exclude an account from AI, does Ask your mail (`⇧⌘K`) still search it?",
        a: "No. Ask your mail skips accounts where AI is turned off. Use normal local search (`/`) whenever you want to search across excluded accounts completely offline.",
      },
      {
        q: "Can I run AI on a sensitive account using a 100% local model instead?",
        a: "Yes. In `Settings → AI`, you can connect a local model through Ollama or LM Studio so prompts stay on your own machine. See [using Ollama with your email](/blog/use-ollama-with-email-local-ai/).",
      },
    ],
    related: ["what-happens-to-your-mail-with-ai-on", "hide-secondary-account-from-all-inbox", "ai-email-costs-subscription-api-local"],
  },

  // 22. ai-email-costs-subscription-api-local
  {
    slug: "ai-email-costs-subscription-api-local",
    title: "How to Keep AI Email Costs Predictable: Subscriptions vs. Your Own API Key vs. Local Models",
    description: "Compare Terno Pro (" + PRO_PRICE_SHORT + "), your own Claude or OpenAI API key, and local Ollama or LM Studio models on your own computer.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    requiresAi: true,
    hero: {
      type: "spec",
      title: "Running AI in Terno · Three Options Compared",
      subtitle: "The email app itself is free on Mac and Linux; choose how (or whether) you run AI",
      rows: [
        { label: "Free email app", value: "US$0 · No account or card", note: "Full desktop mail, local search, rules, snippets, MCP" },
        { label: "Terno Pro", value: usd(PRO_PRICE.month) + "/mo or " + usd(PRO_PRICE.year) + "/yr", note: usd(YEARLY_MONTH) + "/mo yearly · Covers all accounts · 14-day refund" },
        { label: "Own API key", value: "Pay Anthropic / OpenAI", note: "Direct usage billing in Settings → AI" },
        { label: "Local model", value: "US$0 API · Your hardware", note: "Ollama or LM Studio · Results depend on model" },
      ],
    },
    tldr: "Terno's desktop email app is free for Mac and Linux at an organization of any size, with no Terno account or card. For AI tools like **What matters**, promises, follow-ups, and Ask your mail, you have three choices. Use **Terno Pro** (" + PRO_PRICE_SHORT + " covering all accounts), your own Claude or OpenAI API key, or a local model via Ollama or LM Studio.",
    sections: [
      {
        id: "first-what-is-free",
        heading: "First: what works with zero AI and zero subscription",
        blocks: [
          {
            type: "p",
            text: "You do not have to pay for AI to get a fast desktop email client. Terno's email app is free for Mac (Apple chip and Intel) and Linux. Use it for personal or work mail at an organization of any size, with no Terno account or card.",
          },
          {
            type: "p",
            text: "With AI off, you still get a unified Inbox across Gmail, Outlook, iCloud, and IMAP, plus sub-millisecond local search (`~0.7 ms` typical backend search over 50k+ messages). You also get archive-similar and file-similar plain rules, cross-account categories, snippets, keyboard shortcuts, and one-click 2FA code copy. Six designs, twenty-four color themes, and the local MCP server for your AI coding agents are included too.",
          },
        ],
      },
      {
        id: "three-ways-to-run-ai",
        heading: "Side-by-side: Terno Pro vs. own API key vs. local models",
        blocks: [
          {
            type: "table",
            caption: "Comparing cost predictability, setup effort, privacy, and output quality across the three AI paths.",
            headers: ["Factor", "Terno Pro", "Own Claude / OpenAI key", "Local model (Ollama / LM Studio)"],
            rows: [
              ["**Price**", PRO_PRICE_SHORT + " (" + usd(YEARLY_MONTH) + "/month)", "Variable usage billed directly by Anthropic or OpenAI", "US$0 per token (uses your Mac/Linux RAM & GPU)"],
              ["**Accounts covered**", "One subscription covers all your accounts", "All accounts you enable AI on", "All accounts you enable AI on"],
              ["**Setup**", "Subscribe in the app; ready right away", "Paste API key in `Settings → AI`", "Install Ollama or LM Studio, pull model, pick it in `Settings → AI`"],
              ["**Model quality**", "Selected models matched to each task, including top OpenAI and Anthropic models", "Depends on the provider models you pick", "Depends on local model size and machine RAM"],
              ["**Where prompts go**", "Zero-retention relay to model providers (API non-training terms)", "Directly from your computer to Anthropic or OpenAI", "Never leaves your computer"],
              ["**Refund / cancel**", "Cancel anytime; 14-day money-back guarantee", "Controlled in your API provider console", "Nothing to cancel"],
            ],
          },
        ],
      },
      {
        id: "how-api-costs-behave",
        heading: "What drives usage when you bring your own API key",
        blocks: [
          {
            type: "p",
            text: "If you connect your own Anthropic or OpenAI key in `Settings → AI`, your bill depends on how much mail flows through AI-enabled accounts each month:",
          },
          {
            type: "ul",
            items: [
              "**Daily volume:** A light personal inbox with 15 messages a day costs little on pay-as-you-go API billing. A founder inbox getting 250 threads a day across five accounts costs much more.",
              "**Thread length:** Summarizing 40-message chains and running multi-thread Ask searches uses more input tokens than short promise checks.",
              "**Per-account switches:** Turning off **Use AI with this account** on noisy automated or shared mailboxes in `Settings → Accounts` keeps API spend focused on accounts that need it.",
            ],
          },
        ],
      },
      {
        id: "picking-the-right-option",
        heading: "Which option fits your setup best?",
        blocks: [
          {
            type: "ul",
            items: [
              "**Pick Terno Pro** if you run busy multi-account mail and want one flat monthly or yearly bill (" + PRO_PRICE_SHORT + "). You get multi-model routing without managing API keys and a 14-day money-back guarantee.",
              "**Pick your own Claude or OpenAI key** if you have light email volume, already pay for developer API usage, or want direct billing with Anthropic or OpenAI.",
              "**Pick a local model (Ollama or LM Studio)** if your machine has 16 GB+ of unified RAM and you want zero cloud AI calls on private mail. Keep in mind that smaller local models can miss subtler promises or write simpler summaries than frontier cloud models.",
            ],
          },
          {
            type: "callout",
            title: "Switch anytime, and inspect the code",
            text: "Terno is source-available under the Business Source License 1.1 (which becomes GNU AGPL-3.0 three years after each release). You can inspect how AI routing, local models, and per-account switches work in the repository. To try a local setup, read our [Ollama setup guide](/blog/use-ollama-with-email-local-ai/) or [LM Studio setup guide](/blog/use-lm-studio-with-email/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does one Terno Pro subscription cover both my work and personal accounts?",
        a: "Yes. One Terno Pro subscription covers all email accounts connected in Terno. You can still exclude any account from AI in `Settings → Accounts`.",
      },
      {
        q: "If I use my own API key or Ollama, do I still need a Terno Pro subscription?",
        a: "No. You can set up your own Claude/OpenAI key or a local model in `Settings → AI` without subscribing to Terno Pro. Cloud providers bill you directly for usage, and results depend on the model you choose.",
      },
      {
        q: "What happens if I cancel Terno Pro later?",
        a: "Your desktop email app keeps working for free with all your accounts, local search, rules, categories, snippets, shortcuts, and local MCP. Only Terno AI turns off unless you plug in your own key or local model.",
      },
    ],
    related: ["ai-per-account-email-settings", "use-ollama-with-email-local-ai", "what-happens-to-your-mail-with-ai-on"],
  },
];
