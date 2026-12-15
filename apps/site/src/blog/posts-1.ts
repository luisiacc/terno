import { PRO_PRICE_SHORT } from "../pro-price.mjs";
import type { BlogPost } from "./types";

/** Launch articles 1–5 (plan 361). */
export const POSTS_PART_1: readonly BlogPost[] = [
  {
    slug: "archive-all-emails-from-one-sender",
    title: "How to Archive All Emails From One Sender (and Keep Future Ones Out)",
    description: "Clear every newsletter or store promo from one sender at once and add a plain rule for future mail. One undo puts the whole batch back.",
    cluster: "triage",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "archive-similar",
      caption: "Archiving a single store promotion in Terno brings up the similar-mail sweep bar across your Inbox.",
    },
    tldr: "Archive one email from a noisy sender, then sweep their other Inbox threads and add a plain rule for future mail in one step. Your receipts stay searchable in Archive instead of disappearing into Trash, and one undo puts everything back.",
    sections: [
      {
        id: "why-archive-beats-delete",
        heading: "Why archiving works better than deleting",
        blocks: [
          {
            type: "p",
            text: "Most inbox clutter comes from a handful of repeat senders: clothing stores, shipping alerts, software updates, and newsletters you stopped reading months ago. Deleting them feels tidy until you need an order number or warranty receipt six months later.",
          },
          {
            type: "p",
            text: "Archiving moves those threads out of your Inbox while keeping them searchable on your computer. Local search runs in under a millisecond, so keeping old receipts in Archive costs nothing and beats digging through Trash.",
          },
        ],
      },
      {
        id: "one-pass-sweep",
        heading: "Clear past and future mail in one step",
        blocks: [
          {
            type: "p",
            text: "Clearing one sender usually takes four separate steps. You search for the address, select every page, archive the pile, and then open Settings to build a filter for future promos.",
          },
          {
            type: "p",
            text: "When you archive one thread in Terno, it checks for other Inbox threads from the same sender, domain, or mailing list. If it finds any, a bar pops up at the bottom so you can clear the rest and file future mail with one key.",
          },
          {
            type: "shot",
            name: "archive-detail",
            caption: "After archiving one promotion from Outfitter Co., Terno offers to archive the remaining Inbox threads and future mail from that sender.",
            callouts: [
              {
                n: 1,
                box: { x: 16, y: 51, w: 214, h: 28 },
                pin: { x: 274, y: 65 },
                tip: { x: 232, y: 65 },
                label: "Shows the count of other eligible Inbox threads from the same sender before you run it.",
              },
              {
                n: 2,
                box: { x: 394, y: 51, w: 92, h: 28 },
                pin: { x: 350, y: 65 },
                tip: { x: 392, y: 65 },
                label: "Press 1 (or click) to archive those threads and add a plain rule for future mail (+ new mail). Press Z to undo.",
              },
            ],
          },
          {
            type: "callout",
            title: "What the sweep skips on purpose",
            text: "The similar-mail sweep only touches eligible threads in your Inbox. It skips threads you starred or replied to unless you select them yourself, so a support thread with the same store stays put. It uses a plain rule by sender, domain, or mailing list, with no AI.",
          },
        ],
      },
      {
        id: "sender-vs-domain-vs-list",
        heading: "When to match by sender, domain, or mailing list",
        blocks: [
          {
            type: "table",
            caption: "Choosing the safest match scope for recurring mail.",
            headers: ["Scope", "Best for", "Watch out for"],
            rows: [
              ["Exact sender address", "Store promos (`offers@store.com`) when receipts come from `orders@store.com`", "Companies that rotate sender subdomains"],
              ["Mailing list header", "Newsletters and forum digests that share a `List-Id` header", "One-off transactional emails from the same brand"],
              ["Whole domain", "Vendors where you never want anything in your Inbox", "Hiding password resets or billing notices from that domain"],
            ],
          },
        ],
      },
      {
        id: "fast-cleanup-routine",
        heading: "A 5-minute weekly habit that keeps your Inbox short",
        blocks: [
          {
            type: "ol",
            items: [
              "Open your Inbox and press `J` or `K` to find the first repeat store promo or alert.",
              "Press `E` to archive that one message.",
              "When the bottom bar offers **Archive N more … + new mail**, press `1` to clear the pile and stop future copies.",
              "If you want one of those emails back, press `Z` right away. Terno puts the batch back and removes the rule.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does archiving similar mail require Terno Pro or AI?",
        a: "No. Archiving similar mail and adding the future-mail rule are part of the free email app. They match on sender, domain, or mailing list with plain rules, not AI.",
      },
      {
        q: "Will archiving all emails from a store hide my order confirmations?",
        a: "If the store sends promos from `news@` and receipts from `orders@`, matching by exact sender keeps receipts in your Inbox. The sweep also leaves starred threads and threads you replied to alone.",
      },
      {
        q: "What happens when I press Undo after a sweep?",
        a: "Undo puts the archived threads back in your Inbox and removes the new rule for future mail.",
      },
    ],
    related: ["search-emails-by-date-sender-attachment", "stop-forgetting-to-reply-to-emails", "email-snippets-and-templates-guide"],
  },

  {
    slug: "stop-forgetting-to-reply-to-emails",
    title: "How to Stop Forgetting to Reply to Important Emails",
    description: "Stars and unread badges break down once your inbox passes 20 messages. See how one short list of open requests keeps real replies visible.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-what-matters",
      caption: "What matters lists missed commitments first, then people waiting on your reply with how long they have waited, and folds newsletters into one row.",
      callouts: [
        {
          n: 1,
          box: { x: 502, y: 54, w: 242, h: 36 },
          pin: { x: 430, y: 72 },
          tip: { x: 500, y: 72 },
          label: "At the top, one plain count tells you what is overdue and how many people are waiting on you.",
        },
        {
          n: 2,
          box: { x: 1020, y: 108, w: 152, h: 36 },
          pin: { x: 1244, y: 126 },
          tip: { x: 1174, y: 126 },
          label: "Missed deadlines and promises sit at the very top with a clear date.",
        },
        {
          n: 3,
          box: { x: 504, y: 380, w: 266, h: 38 },
          pin: { x: 848, y: 399 },
          tip: { x: 772, y: 399 },
          label: "Newsletters stay out of your way in one digest row at the bottom.",
        },
      ],
    },
    tldr: "Marking emails unread stops working as soon as alerts mix with real people. Keep your Inbox for everything that arrives, and use one short list of open requests and promises so you handle what needs you and close your mail.",
    sections: [
      {
        id: "why-unread-fails",
        heading: "Why “mark as unread” stops working",
        blocks: [
          {
            type: "p",
            text: "Everyone tries the same trick first. You read an important email on your phone, see it needs ten minutes, and mark it unread for later. By afternoon, twelve receipts, four GitHub alerts, and three newsletters have pushed that bold line off the screen.",
          },
          {
            type: "p",
            text: "Starring fails more slowly. You star twenty emails over two weeks, stop checking the Starred view, and lose trust in it. A chronological stream of mixed mail makes a poor to-do list.",
          },
        ],
      },
      {
        id: "one-list-of-what-needs-you",
        heading: "Separate what needs you from everything else",
        blocks: [
          {
            type: "p",
            text: "Terno’s **What matters** view scans incoming mail across your accounts and writes one plain line for each item that needs you. That includes a question waiting for your answer, a bill with a due date, or a promise you made in a sent email. Your Inbox still holds everything else.",
          },
          {
            type: "p",
            text: "Once you reply, pay the bill, or make the call, press `D` to mark the item Done. It moves down to Earlier. When nothing is left, you can close your email app knowing you did not miss a reply.",
          },
        ],
      },
      {
        id: "catch-promises-you-made",
        heading: "Keep track of promises you wrote in sent mail",
        blocks: [
          {
            type: "p",
            text: "Half the emails people forget are quick replies they already sent. You write “I’ll call you tomorrow to go over the details” on Tuesday, archive the thread, and Wednesday disappears.",
          },
          {
            type: "shot",
            name: "ai-promise",
            caption: "Opening a promise from What matters shows your commitment right above the thread, with Done, Later, and Change controls.",
            callouts: [
              {
                n: 1,
                box: { x: 38, y: 74, w: 438, h: 32 },
                pin: { x: 498, y: 42 },
                tip: { x: 452, y: 73 },
                label: "Terno quotes the promise you made and the day it was due, right above the thread.",
              },
              {
                n: 2,
                box: { x: 44, y: 106, w: 138, h: 32 },
                pin: { x: 244, y: 122 },
                tip: { x: 184, y: 122 },
                label: "Mark it Done once finished, or push it to Later if the plan moved.",
              },
            ],
          },
        ],
      },
      {
        id: "how-ai-runs",
        heading: "How the AI behind What matters works",
        blocks: [
          {
            type: "callout",
            title: "Requires AI (Terno Pro, own key, or local model)",
            text: "What matters, promise tracking, Follow-ups, and People run on AI. They come ready to use with **Terno Pro** (" + PRO_PRICE_SHORT + ", covering all your accounts). Without Pro, you can connect your own Claude or OpenAI key, or a local model like Ollama or LM Studio, in `Settings → AI`. You can also keep any sensitive account out of AI in `Settings → Accounts`.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does What matters move or delete emails in my Gmail or Outlook account?",
        a: "No. What matters is a separate view on your computer. Your Inbox, Archive, and folders stay unchanged on your mail server.",
      },
      {
        q: "Can I leave a personal or private account out of What matters?",
        a: "Yes. Open `Settings → Accounts`, pick the account, and turn off **Use AI with this account** or **Show in “What matters”**.",
      },
      {
        q: "What if I want to use Terno without AI?",
        a: "The email app is free for Mac and Linux with no Terno account and no card. Without AI, you still get a unified inbox, instant local search, archive-similar rules, snippets, shortcuts, and local MCP.",
      },
    ],
    related: ["track-emails-waiting-for-reply", "ask-questions-about-your-emails", "archive-all-emails-from-one-sender"],
  },

  {
    slug: "track-emails-waiting-for-reply",
    title: "How to Keep Track of Emails Waiting for a Reply",
    description: "Stop BCC-ing yourself or scanning Sent mail. Compare simple ways to track unanswered emails and follow up on time.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-people",
      caption: "People puts everyone with something open at the top, longest waiting first, with their full open items and conversation history beside it.",
      callouts: [
        {
          n: 1,
          box: { x: 484, y: 132, w: 130, h: 26 },
          pin: { x: 428, y: 145 },
          tip: { x: 482, y: 145 },
          label: "Sorted longest waiting first so older unanswered threads never sink to the bottom.",
        },
        {
          n: 2,
          box: { x: 256, y: 230, w: 356, h: 58 },
          pin: { x: 162, y: 259 },
          tip: { x: 254, y: 259 },
          label: "Shows “Owes you a reply” right beside “Asked you” and “You promised”.",
        },
        {
          n: 3,
          box: { x: 658, y: 218, w: 502, h: 148 },
          pin: { x: 1212, y: 292 },
          tip: { x: 1162, y: 292 },
          label: "Clicking any person gathers everything still open between you above their recent threads.",
        },
      ],
    },
    tldr: "The easiest manual way to track unanswered mail is a “Waiting” category you check twice a week. To track them automatically, Terno’s Follow-ups and People views watch your sent questions and bring quiet threads back after a few days with a follow-up button ready.",
    sections: [
      {
        id: "manual-method",
        heading: "The manual way (works in any email client)",
        blocks: [
          {
            type: "p",
            text: "If you want zero AI, create one category or label named **Waiting**. Whenever you send a client quote, vendor request, or document review that needs an answer, tag the thread **Waiting** and archive it.",
          },
          {
            type: "ul",
            items: [
              "Check **Waiting** every Tuesday and Friday morning.",
              "When someone replies, remove the **Waiting** tag as you answer.",
              "Keep the list short. Only tag emails where silence blocks your work.",
            ],
          },
          {
            type: "p",
            text: "This holds up well for about ten open threads. The catch is remembering to tag every email the moment you hit Send, and busy days are when you forget.",
          },
        ],
      },
      {
        id: "automatic-followups",
        heading: "Automatic follow-ups when a thread goes quiet",
        blocks: [
          {
            type: "p",
            text: "With AI turned on in Terno (via **Terno Pro**, your own API key, or a local model), **Follow-ups** watches your sent mail for unanswered questions. Archive the thread and move on. If nobody replies after a few days, it comes back.",
          },
          {
            type: "shot",
            name: "ai-followups",
            caption: "An unanswered request from six days ago returns in Follow-ups with a one-click button to write a nudge.",
            callouts: [
              {
                n: 1,
                box: { x: 42, y: 78, w: 260, h: 30 },
                pin: { x: 378, y: 93 },
                tip: { x: 304, y: 93 },
                label: "Names who has not replied and exactly how many days have passed.",
              },
              {
                n: 2,
                box: { x: 46, y: 142, w: 130, h: 36 },
                pin: { x: 244, y: 196 },
                tip: { x: 140, y: 179 },
                label: "Opens an inline follow-up draft for you to edit and send. Nothing sends on its own.",
              },
            ],
          },
        ],
      },
      {
        id: "people-view-before-calls",
        heading: "See every open thread with one person before you write back",
        blocks: [
          {
            type: "p",
            text: "Sometimes you are waiting on someone while they wait on you in another thread. Before a call or a reply, searching their name across four accounts takes too long.",
          },
          {
            type: "p",
            text: "Terno’s **People** view (shown at the top) groups both sides under each person’s name. You see what you owe them, what you promised, and the replies they owe you, ordered by who has waited the longest.",
          },
        ],
      },
      {
        id: "short-followup-script",
        heading: "A plain follow-up message that gets answered",
        blocks: [
          {
            type: "p",
            text: "Keep nudges short and concrete. Skip vague “circling back” notes and name the exact decision they need to make:",
          },
          {
            type: "code",
            label: "Reusable follow-up snippet",
            copyable: true,
            code: "Hi {first_name}, quick check on the files from last week. Are you still good to send those over by Thursday?",
          },
          {
            type: "p",
            text: "Save lines like that as a [snippet](/blog/email-snippets-and-templates-guide/) so `{first_name}` fills in automatically when you press `⌘;`.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Terno ever send a follow-up email automatically?",
        a: "No. Terno’s AI never sends an email on its own. **Write a follow-up** opens an inline draft for you to read, edit, and send.",
      },
      {
        q: "Do Follow-ups survive if I archive the thread right after sending?",
        a: "Yes. Archive the thread right after you send your question. Follow-ups still tracks it and brings it back if no answer arrives.",
      },
      {
        q: "Which plan includes Follow-ups and People?",
        a: "Follow-ups and People run on AI. They are included in **Terno Pro** (" + PRO_PRICE_SHORT + "), or you can use your own Claude/OpenAI key or a local model in `Settings → AI`.",
      },
    ],
    related: ["stop-forgetting-to-reply-to-emails", "email-snippets-and-templates-guide", "ask-questions-about-your-emails"],
  },

  {
    slug: "ask-questions-about-your-emails",
    title: "How to Ask Questions About Your Own Emails in Plain English",
    description: "When you remember what was agreed but not the exact keyword or account, ask your mail in plain words and check every fact with linked sources.",
    cluster: "what-matters",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-ask",
      caption: "Ask your mail answering a payment question by combining two separate threads from Isabella Grant, with clickable citations.",
      callouts: [
        {
          n: 1,
          box: { x: 316, y: 141, w: 26, h: 24 },
          pin: { x: 278, y: 184 },
          tip: { x: 315, y: 162 },
          label: "Numbered chips tie every date and dollar amount back to the specific message it came from.",
        },
        {
          n: 2,
          box: { x: 360, y: 202, w: 222, h: 28 },
          pin: { x: 465, y: 174 },
          tip: { x: 465, y: 200 },
          label: "If an older email is outside your local sync window, search your own mail servers on demand with one click.",
        },
        {
          n: 3,
          box: { x: 30, y: 270, w: 620, h: 68 },
          pin: { x: 586, y: 374 },
          tip: { x: 540, y: 339 },
          label: "Click any listed source to jump straight to that thread in Terno.",
        },
      ],
    },
    tldr: "Keyword search misses when an email says “bank transfer” instead of “payment” or splits details across two threads. Terno’s Ask your mail (`⇧⌘K`) turns your plain-English question into local searches on your computer, then answers with numbered links to the exact emails.",
    sections: [
      {
        id: "when-keywords-fail",
        heading: "When normal search is not enough",
        blocks: [
          {
            type: "p",
            text: "Keyword search is hard to beat when you know a word or sender. Terno runs local search in under a millisecond as you type, but real questions are often fuzzier:",
          },
          {
            type: "ul",
            items: [
              "“What is the door code for the Lisbon apartment?” (the email says *keypad* or *entry PIN*)",
              "“What did Isabella say about paying the invoice?” (the terms were agreed in one thread, and the transfer confirmation landed in another)",
              "“When does our office lease renew?” (buried on page four of an email from eighteen months ago)",
            ],
          },
        ],
      },
      {
        id: "how-ask-works",
        heading: "How Ask your mail finds and cites the answer",
        blocks: [
          {
            type: "p",
            text: "Press `⇧⌘K`, or open the command palette with `⌘K` and type a question. Instead of uploading your mailbox to the cloud, Terno turns your question into local search queries and runs them against the SQLite store on your computer.",
          },
          {
            type: "p",
            text: "To build those local queries, Ask sends your question, your recent questions for context, today’s date and time zone, your account names and addresses, and your category names. Terno then runs the searches locally and sends passages from up to 30 matching messages (with sender, date, and subject, never Spam or Trash) to write the answer. Every fact gets a numbered citation chip so you can check the source email in one click.",
          },
        ],
      },
      {
        id: "privacy-and-verification",
        heading: "Privacy and why citations matter",
        blocks: [
          {
            type: "p",
            text: "Ask your mail keeps you from pasting sensitive threads into a web chatbot. Under **Terno Pro**, Ask routes through Terno’s zero-retention relay to Anthropic, which under its API terms does not train on your data. Without Pro, you can use your own Claude or OpenAI key, or a local model like Ollama or LM Studio, in `Settings → AI`.",
          },
          {
            type: "p",
            text: "Your saved question history stays on your computer, and you can clear it anytime. Follow-up questions include your recent questions so the model keeps context. Links inside an AI answer stay non-clickable so a phishing URL cannot slip into a summary.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Ask your mail upload my entire mailbox to an AI server?",
        a: "No. Searches run locally on your computer first. Ask sends your question, your recent questions, today’s date and time zone, your account names and addresses, and your category names. Terno then sends passages from up to 30 matching messages (skipping accounts with AI turned off).",
      },
      {
        q: "What if the email I need is older than my local sync window?",
        a: "Click **Search older mail on your servers** right inside the Ask panel. Terno queries your own mail servers on that click only and pulls matching messages into your local store.",
      },
      {
        q: "Can I ask follow-up questions in the same panel?",
        a: "Yes. Use the **Ask a follow-up…** field at the bottom of the answer card to narrow down dates, amounts, or specific people.",
      },
    ],
    related: ["search-emails-by-date-sender-attachment", "stop-forgetting-to-reply-to-emails", "what-is-local-first-email"],
  },

  {
    slug: "search-emails-by-date-sender-attachment",
    title: "How to Search Emails by Date, Sender, and Attachment Across Every Account",
    description: "A plain-English cheat sheet for combining sender, date range, attachment, and bulk-mail filters across all your accounts, even offline.",
    cluster: "search",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "search",
      caption: "Instant local search across all accounts and your archive in Terno.",
    },
    tldr: "Press `/` to search every synced account and your archive at once. Combine operators like `from:isabella has:attachment after:2026-01-01 before:2026-04-01` to narrow 50,000+ messages down to one receipt in milliseconds. Dates use your local time zone, with `after:` inclusive and `before:` exclusive.",
    sections: [
      {
        id: "instant-local-search",
        heading: "Why searching locally feels different",
        blocks: [
          {
            type: "p",
            text: "In webmail, every search waits on a remote server, and each tab only checks one account. When your synced mail lives on your Mac or Linux computer, search updates on every keystroke across Gmail, Outlook, iCloud, and IMAP. It even works on a plane with Wi-Fi off.",
          },
          {
            type: "p",
            text: "In Terno’s benchmarks on an M-series Mac with 50,000+ messages across 8 accounts, backend search typically answers in about **0.7 ms** (p95 ≤ 5 ms). In the real app, results paint in about **9 ms** median (**~20 ms** p95 across 3,000 threads).",
          },
          {
            type: "shot",
            name: "search-detail",
            narrow: true,
            caption: "Typing “hopper ride” highlights every matching word across your synced accounts as you type.",
            callouts: [
              {
                n: 1,
                box: { x: 14, y: 42, w: 234, h: 22 },
                pin: { x: 298, y: 53 },
                tip: { x: 250, y: 53 },
                label: "Counts matching conversations across every account, archive included.",
              },
              {
                n: 2,
                box: { x: 214, y: 134, w: 110, h: 24 },
                pin: { x: 164, y: 186 },
                tip: { x: 226, y: 158 },
                label: "Every matched term is highlighted directly in the subject and snippet.",
              },
            ],
          },
        ],
      },
      {
        id: "search-operators-table",
        heading: "Search operators cheat sheet",
        blocks: [
          {
            type: "table",
            caption: "Operators supported in Terno’s search bar (all work offline across every synced account).",
            headers: ["Operator", "Example", "What it matches"],
            rows: [
              ["`from:`", "`from:isabella` or `from:ana,bob`", "Sender name or address (use a comma for *any of*)"],
              ["`to:`", "`to:billing@`", "Recipient name or address"],
              ["`subject:`", "`subject:\"invoice 2026\"`", "Exact words or phrase in the subject line"],
              ["`has:attachment`", "`has:attachment pdf`", "Threads with a file attachment"],
              ["`after:` / `before:`", "`after:2026-01-01 before:2026-04-01`", "Date range in your local time zone (`after:` inclusive, `before:` exclusive)"],
              ["Relative dates", "`after:30d`", "Messages from the last 30 days"],
              ["`is:unread` / `is:starred`", "`is:unread -is:bulk`", "Unread messages from real people, skipping mailing lists"],
              ["`account:` / `category:`", "`account:studio category:Receipts`", "Narrow to one account or cross-account category"],
              ["`in:`", "`in:all`, `in:inbox`, `in:spam`, `in:trash`", "Scope to one view (`in:all` searches all mail except Spam and Trash; plain search includes both)"],
              ["Exclude `-`", "`invoice -newsletter`", "Leave out any thread matching the excluded word or operator"],
            ],
          },
          {
            type: "callout",
            title: "Two small syntax rules worth remembering",
            text: "Use a **comma** for “any of” (`from:ana,bob` or `invoice,receipt`). `OR` is not an operator. For dates, `after:` includes that day and `before:` stops right before it, so `after:2026-03-01 before:2026-04-01` matches all of March in your local time zone.",
          },
        ],
      },
      {
        id: "worked-examples",
        heading: "Four worked queries you can copy and adapt",
        blocks: [
          {
            type: "code",
            label: "Find Q1 PDF invoices from Isabella across all accounts",
            copyable: true,
            code: "from:isabella has:attachment after:2026-01-01 before:2026-04-01",
          },
          {
            type: "code",
            label: "Unread human emails from the last 14 days (no newsletters or bulk alerts)",
            copyable: true,
            code: "is:unread -is:bulk after:14d",
          },
          {
            type: "code",
            label: "Receipts or invoices from either of two vendors",
            copyable: true,
            code: "from:acme,northwind invoice,receipt",
          },
          {
            type: "shot",
            name: "find-detail",
            narrow: true,
            caption: "A single search for “payment” returns Studio and Outlook threads side by side with clear account labels.",
            callouts: [
              {
                n: 1,
                box: { x: 324, y: 150, w: 54, h: 24 },
                pin: { x: 274, y: 162 },
                tip: { x: 322, y: 162 },
                label: "Work email from your Studio account.",
              },
              {
                n: 2,
                box: { x: 316, y: 228, w: 62, h: 24 },
                pin: { x: 264, y: 240 },
                tip: { x: 314, y: 240 },
                label: "Bank notice from your Outlook account in the exact same list.",
              },
            ],
          },
        ],
      },
      {
        id: "find-inside-thread",
        heading: "Finding one line inside a long thread",
        blocks: [
          {
            type: "p",
            text: "Inside a long 30-message thread, press `⌘F` to search that conversation. Press `⌘G` and `⇧⌘G` to step through every match without opening collapsed quotes by hand.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does search include archived emails by default?",
        a: "Yes. Plain `/` search covers Inbox, Archive, Sent, folders, Spam, and Trash across all synced accounts. Add `in:all` whenever you want to search everything except Spam and Trash.",
      },
      {
        q: "Does search work without an internet connection?",
        a: "Yes. Every message within your sync window is indexed in SQLite on your computer, so search works at full speed offline.",
      },
      {
        q: "What if I remember the meaning of an email, not the exact word?",
        a: "Use [Ask your mail](/blog/ask-questions-about-your-emails/) (`⇧⌘K`) to ask in plain English and get an answer with clickable links to the matching threads.",
      },
    ],
    related: ["ask-questions-about-your-emails", "what-is-local-first-email", "copy-2fa-verification-codes-from-email"],
  },
];
